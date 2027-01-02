import { AsyncLocalStorage } from 'node:async_hooks'
import type { DatabaseSync } from 'node:sqlite'
import type { AiCode } from '../shared/agent.ts'

const API = 'https://generativelanguage.googleapis.com/v1beta'
/** 검색용 벡터의 길이 */
export const VECTOR = 768

/**
 * 100만 토큰당 달러 [입력, 캐시된 입력, 출력(생각 포함)]. 2027-01-01부터의 유료 가격이다.
 * https://aistudio.google.com/docs/pricing
 */
const PRICES: Record<string, [number, number, number]> = {
  'gemini-helium': [1.5, 0.075, 7.5],
  'gemini-3.8-flash': [1.5, 0.15, 7.5],
  'gemini-3.6-flash': [1.5, 0.15, 7.5],
  'gemini-3.5-flash-lite': [0.3, 0.03, 2.5],
  'gemini-3.1-flash-lite': [0.25, 0.025, 1.5],
  'gemini-embedding-2': [0.2, 0.2, 0],
  'gemini-decision-2': [0.1, 0.1, 0],
}

export class AiError extends Error {
  code: AiCode
  /** 서버가 알려 준, 다시 해도 되는 때까지의 시간 */
  retryMs: number
  constructor(code: AiCode, message: string = code, retryMs = 0) {
    super(message)
    this.code = code
    this.retryMs = retryMs
  }
}

/** 작업 대기열 안에서 부른 것인지. 사람이 기다리는 호출과 재시도, 하루 한도가 다르다. */
export const background = new AsyncLocalStorage<boolean>()

/** Gemini가 주고받는 조각. 함수 호출을 이어 갈 때는 받은 것을 thoughtSignature까지 그대로 돌려준다. */
export type Part = {
  text?: string
  thought?: boolean
  thoughtSignature?: string
  /** data는 base64 */
  inlineData?: { mimeType: string; data: string }
  functionCall?: { id?: string; name: string; args?: Record<string, unknown> }
  functionResponse?: { id?: string; name: string; response: Record<string, unknown> }
  [more: string]: unknown
}
export type Content = { role: 'user' | 'model'; parts: Part[] }

export type Prompt = {
  /** 무엇에 쓰는 호출인지. 기록과 가짜 응답을 찾는 이름이다. 예: 'answer.plan' */
  use: string
  /** fast: 빠르고 싼 것, smart: 판단이 필요한 것, tutor: 학생이 기다리는 답변(평가 모음으로 고른 것), read: 흘려 쓴 글씨 읽기(docs/recognize.md의 비교로 고른 것). 기본은 fast */
  model?: 'fast' | 'smart' | 'tutor' | 'read'
  system?: string
  /** 글 하나, 조각들, 또는 주고받은 대화 전체 */
  input: string | Part[] | Content[]
  /** JSON Schema */
  schema?: object
  thinking?: 'minimal' | 'low' | 'medium' | 'high'
  maxTokens?: number
  /** functionDeclarations, googleSearch 등 */
  tools?: object[]
  toolConfig?: object
  /** 그림을 얼마나 자세히 볼지 */
  resolution?: 'low' | 'medium' | 'high'
  signal?: AbortSignal
}
/** 글자는 글 응답, 객체는 JSON 응답, Part[]는 함수 호출 같은 조각 */
export type Fakes = Record<string, (prompt: Prompt) => string | object | Part[]>

export type Gemini = ReturnType<typeof createGemini>
export type GeminiOptions = { key?: string; fakes?: Fakes; fetch?: typeof fetch }

/** fakes를 주면 밖으로 나가지 않고 가짜로 답한다. */
export function createGemini(db: DatabaseSync, { key, fakes, fetch: send = fetch }: GeminiOptions) {
  const models = {
    fast: process.env.GEMINI_FAST || 'gemini-3.5-flash-lite',
    smart: process.env.GEMINI_SMART || 'gemini-3.8-flash',
    tutor: process.env.GEMINI_TUTOR || 'gemini-3.6-flash',
    read: process.env.GEMINI_READ || 'gemini-helium',
    embed: process.env.GEMINI_EMBED || 'gemini-embedding-2',
  }
  let badKey = false
  const insert = db.prepare(`INSERT INTO ai_calls
    (at, use, model, background, inTokens, cachedTokens, outTokens, usd, firstMs, ms, error) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)

  const state = () => (fakes ? 'fake' : !key ? 'none' : badKey ? 'key' : 'ready')

  function record(use: string, model: string, start: number, first: number | undefined, usage: any, error?: unknown) {
    const input = (usage?.promptTokenCount ?? 0) + (usage?.toolUsePromptTokenCount ?? 0), cached = usage?.cachedContentTokenCount ?? 0
    const output = (usage?.candidatesTokenCount ?? 0) + (usage?.thoughtsTokenCount ?? 0)
    // 표에 없는 모델은 비싼 쪽으로 쳐서 하루 한도를 넘기지 않게 한다.
    const [a, b, c] = PRICES[model] ?? PRICES['gemini-3.8-flash']
    const usd = fakes ? 0 : ((input - cached) * a + cached * b + output * c) / 1e6
    const now = performance.now()
    insert.run(Date.now(), use, model, background.getStore() ? 1 : 0, input, cached, output, usd,
      first === undefined ? null : Math.round(first - start), Math.round(now - start), error ? String((error as AiError).code ?? error) : null)
  }

  async function post(path: string, body: object, signal: AbortSignal | undefined) {
    if (!key) throw new AiError('none')
    if (badKey) throw new AiError('key')
    const limit = AbortSignal.timeout(background.getStore() ? 180_000 : 60_000)
    const fail = (error: unknown) => {
      if (signal?.aborted) return signal.reason
      return limit.aborted ? new AiError('timeout') : new AiError('network', String((error as Error).cause ?? error))
    }
    // 작업 대기열은 스스로 다시 시도하므로 여기서는 사람이 기다리는 호출만 다시 해 본다.
    for (let left = background.getStore() ? 0 : 2; ; left--) {
      let error: AiError
      try {
        const response = await send(`${API}/${path}`, {
          method: 'POST', body: JSON.stringify(body), signal: signal ? AbortSignal.any([signal, limit]) : limit,
          headers: { 'content-type': 'application/json', 'x-goog-api-key': key },
        })
        if (response.ok) return { response, fail }
        error = explain(response.status, await response.text())
      } catch (thrown) {
        const reason = fail(thrown)
        if (!(reason instanceof AiError) || reason.code === 'timeout') throw reason
        error = reason
      }
      if (error.code === 'key') badKey = true
      if (left <= 0 || !['busy', 'network'].includes(error.code) || error.retryMs > 3000) throw error
      await new Promise((done) => setTimeout(done, error.retryMs || (left === 2 ? 300 : 1000)))
      signal?.throwIfAborted()
    }
  }

  function request({ system, input, schema, thinking, maxTokens, tools, toolConfig, resolution }: Prompt) {
    const contents = typeof input === 'string' ? [{ role: 'user', parts: [{ text: input }] }]
      : input.length && 'parts' in input[0] ? input : [{ role: 'user', parts: input }]
    return {
      contents, tools, toolConfig,
      systemInstruction: system && { parts: [{ text: system }] },
      generationConfig: {
        maxOutputTokens: maxTokens,
        thinkingConfig: thinking && { thinkingLevel: thinking.toUpperCase() },
        mediaResolution: resolution && `MEDIA_RESOLUTION_${resolution.toUpperCase()}`,
        ...(schema && { responseMimeType: 'application/json', responseJsonSchema: schema }),
      },
    }
  }

  /** 만들어지는 대로 조각을 내놓는다. 생각(thought) 조각은 뺀다. */
  async function* stream(prompt: Prompt): AsyncGenerator<Part> {
    const model = models[prompt.model ?? 'fast']
    const start = performance.now()
    let first: number | undefined
    let usage: any
    let problem: unknown
    try {
      if (fakes) {
        for (const part of fakeParts(prompt, fakes)) {
          prompt.signal?.throwIfAborted()
          first ??= performance.now()
          yield part
          await new Promise((done) => setTimeout(done, 5))
        }
        return
      }
      const { response, fail } = await post(`models/${model}:streamGenerateContent?alt=sse`, request(prompt), prompt.signal)
      let finish = ''
      try {
        for await (const chunk of events(response.body!)) {
          if (chunk.error) throw explain(chunk.error.code, JSON.stringify(chunk))
          usage = chunk.usageMetadata ?? usage
          const candidate = chunk.candidates?.[0]
          finish = candidate?.finishReason ?? chunk.promptFeedback?.blockReason ?? finish
          for (const part of candidate?.content?.parts ?? []) {
            if (part.thought) continue
            first ??= performance.now()
            yield part
          }
        }
      } catch (error) {
        throw error instanceof AiError ? error : fail(error)
      }
      if (finish === 'MAX_TOKENS') throw new AiError('bad', '답이 maxTokens에서 잘렸다')
      if (!finish) throw new AiError('network', '답이 끝나기 전에 연결이 끊겼다')
      if (finish !== 'STOP') throw new AiError('blocked', finish)
    } catch (error) {
      problem = error
      throw error
    } finally {
      record(prompt.use, model, start, first, usage, problem)
    }
  }

  async function parts(prompt: Prompt) {
    const all: Part[] = []
    for await (const part of stream(prompt)) all.push(part)
    return all
  }
  const text = async (prompt: Prompt) => (await parts(prompt)).map((part) => part.text ?? '').join('')

  return {
    models,
    state,
    stream,
    /** 함수 호출까지 다뤄야 할 때. 답한 조각을 모두 준다. */
    parts,
    text,
    /** schema에 맞춘 값. 모양은 Gemini가 맞추지만 내용(아이디, 좌표)은 부른 쪽이 검사한다. */
    async json<T>(prompt: Prompt & { schema: object }): Promise<T> {
      const answer = await text(prompt)
      try {
        return JSON.parse(answer) as T
      } catch {
        throw new AiError('bad', `JSON이 아니다: ${answer.slice(0, 200)}`)
      }
    },
    /** 위의 것으로 안 되는 창구를 직접 부른다. 재시도와 기록은 똑같이 한다. path는 v1beta/ 뒤쪽이다. */
    async raw<T>({ use, model, path, body, signal }: { use: string; model: string; path: string; body: object; signal?: AbortSignal }): Promise<T> {
      const start = performance.now()
      let result: any
      let problem: unknown
      try {
        if (fakes) return (fakes[use]?.({ use, input: JSON.stringify(body), signal }) ?? {}) as T
        const { response, fail } = await post(path, body, signal)
        result = await response.json().catch((error) => { throw fail(error) })
        return result
      } catch (error) {
        problem = error
        throw error
      } finally {
        record(use, model, start, undefined,
          result?.usageMetadata ?? { promptTokenCount: result?.usage?.total_input_tokens }, problem)
      }
    },
    /** 뜻이 가까운 글을 찾는 벡터. 길이가 1이라 내적이 곧 비슷한 정도다. 질문은 query, 찾을 글은 document로 만든다. */
    async embed(texts: string[], kind: 'query' | 'document', signal?: AbortSignal): Promise<Float32Array[]> {
      const vectors: Float32Array[] = []
      for (let i = 0; i < texts.length; i += 100) {
        const some = texts.slice(i, i + 100)
        const start = performance.now()
        let problem: unknown
        try {
          if (fakes) {
            vectors.push(...some.map(fakeVector))
            continue
          }
          const { response, fail } = await post(`models/${models.embed}:batchEmbedContents`, { requests: some.map((value) => ({
            model: `models/${models.embed}`,
            content: { parts: [{ text: kind === 'query' ? `task: search result | query: ${value}` : `title: none | text: ${value}` }] },
            embedContentConfig: { outputDimensionality: VECTOR },
          })) }, signal)
          const body: any = await response.json().catch((error) => { throw fail(error) })
          vectors.push(...body.embeddings.map((e: { values: number[] }) => unit(Float32Array.from(e.values))))
        } catch (error) {
          problem = error
          throw error
        } finally {
          // 응답에 토큰 수가 없을 수 있어 한글 한 글자를 한 토큰으로 친다.
          record('embed', models.embed, start, undefined, { promptTokenCount: some.join('').length }, problem)
        }
      }
      return vectors
    },
  }
}

function explain(status: number, body: string) {
  const message = `${status} ${body.slice(0, 500)}`
  // 그 모델만 쓸 수 없는 403이면 키는 멀쩡하다. 키 오류로 보면 다른 모델까지 모두 멈춘다.
  const onlyModel = status === 403 && /\bmodels?\b/i.test(body) && !/api[ _]key/i.test(body)
  if (!onlyModel && (status === 401 || status === 403 || body.includes('API_KEY_INVALID'))) return new AiError('key', message)
  if (status === 429 || status === 503) {
    return new AiError('busy', message, Number(/"retryDelay":\s*"([\d.]+)s"/.exec(body)?.[1] ?? 0) * 1000)
  }
  return new AiError('bad', message)
}

async function* events(body: ReadableStream<Uint8Array>): AsyncGenerator<any> {
  let rest = ''
  const decoder = new TextDecoder()
  for await (const bytes of body) {
    const lines = (rest + decoder.decode(bytes, { stream: true })).split('\n')
    rest = lines.pop()!
    for (const line of lines) if (line.startsWith('data:')) yield JSON.parse(line.slice(5))
  }
  if (rest.startsWith('data:')) yield JSON.parse(rest.slice(5))
}

function unit(v: Float32Array) {
  const length = Math.hypot(...v) || 1
  return v.map((n) => n / length)
}

// ---- 가짜 응답 ----
function fakeParts(prompt: Prompt, fakes: Fakes): Part[] {
  const answer = fakes[prompt.use]?.(prompt) ?? (prompt.schema ? sample(prompt.schema) : '가짜 응답이에요. GEMINI_API_KEY를 넣으면 진짜로 답해요.')
  if (Array.isArray(answer) && !prompt.schema) return answer
  const text = typeof answer === 'string' ? answer : JSON.stringify(answer)
  return (text.match(/[^]{1,12}/gu) ?? []).map((piece) => ({ text: piece }))
}

/** JSON Schema에 맞는 가장 단순한 값 */
function sample(schema: any): any {
  if (schema.enum) return schema.enum[0]
  if (schema.const !== undefined) return schema.const
  if (schema.anyOf) return sample(schema.anyOf[0])
  const type = Array.isArray(schema.type) ? schema.type[0] : schema.type
  if (type === 'object') return Object.fromEntries(Object.entries(schema.properties ?? {}).map(([name, rule]) => [name, sample(rule)]))
  if (type === 'array') return Array.from({ length: schema.minItems ?? 0 }, () => sample(schema.items))
  if (type === 'string') return '가짜'
  return type === 'boolean' ? false : type === 'null' ? null : schema.minimum ?? 0
}

/** 같은 글자가 많이 겹칠수록 가까워지는 벡터 */
function fakeVector(text: string) {
  const v = new Float32Array(VECTOR)
  for (const letter of text.toLowerCase()) v[letter.codePointAt(0)! % VECTOR]++
  return unit(v)
}
