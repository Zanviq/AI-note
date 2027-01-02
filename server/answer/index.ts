import { randomUUID } from 'node:crypto'
import { MAX_PIECES, pieceOf } from '../../shared/sheet.ts'
import type { Ask, Block, MarkStyle, Region, Step } from '../../shared/agent.ts'
import type { Box } from '../../src/ink.ts'
import type { Area, Ctx } from '../area.ts'
import { history as talks } from '../ask.ts'
import { AiError, background, type Part } from '../gemini.ts'
import { readNow } from '../recognize/index.ts'
import { habits } from '../style/index.ts'
import { findSpace, locate } from './ground.ts'
import { createHistory } from './history.ts'
import { createLibrary, type PageInfo } from './library.ts'
import { HINT, SHEET, SYSTEM, sheet, type Sheet } from './prompt.ts'
import { createSearch, split, type Passage } from './search.ts'
import { createVectors } from './vectors.ts'

/** 답을 마친 뒤의 정리. 제너레이터의 return 값이다. */
export type Outcome = {
  /** no: 자료에 없음, failed: 답을 만들지 못함. 둘 다 미리 준비한 답으로 내밀지 않는 편이 낫다 */
  found: 'yes' | 'partial' | 'no' | 'failed'
  intent: string
  topic: string
  question: string
  answer: string
  /** 답을 만들 때 본 쪽 전부. 이 가운데 하나라도 바뀌면 답이 낡은 것이다 */
  reads: { noteId: string; pageId: string }[]
  /** 짚은 줄이 질문에 맞을 확률 가운데 가장 낮은 것. 짚은 곳이 없으면 0 */
  confidence: number
  /** 공부 물음이 아닌 것으로 보고 자료를 찾지 않았는지 */
  quiet: boolean
  /** 모델이 짚으려 했지만 걸러 낸 것. 평가할 때 본다 */
  dropped: { quote: string; score?: number }[]
}

const SEARCHES = 1        // 처음 말고 더 찾는 횟수
const PASSAGES = 8
const SKIM_CHARS = 24_000 // 한 번에 훑는 글자 수
const SKIM_MAX = 120      // 한 번에 훑는 묶음 수
const CLOSE = 40          // 뜻이 가까운 것 가운데 훑는 수
const CONTENTS = 60
const UNSURE = 0.8        // 짚은 글이 이보다 흐리게 읽혔으면 다시 읽는다
/** 물음이 어떤 것인지 한 번에 묻는 말. 답은 0~1이다. */
const SENSES = {
  study: '학생이 누른 글이 공부에 관한 것인가? 과목에서 배우는 말, 공부 내용, 풀이, 그에 대한 물음이면 그렇다. 인사, 혼잣말, 감정, 약속, 낙서면 아니다.',
  how: '여러 단계로 이어지는 과정이나 방법을 설명해야 답이 되는가?',
  calc: '식을 세우거나 여러 줄로 계산을 전개해야 답이 되는가?',
  compare: '둘 이상의 것을 견주거나 관계를 묻는가?',
  picture: '그래프의 모양, 물체의 움직임, 위치나 방향, 여러 단계의 흐름처럼 그려서 보여 줘야 이해되는 내용인가? 낱말의 뜻, 날짜, 이름, 수치처럼 말로 끝나는 것이면 아니다.',
  looks: '실제 사물의 생김새나 구조를 그림으로 봐야 답이 되는가?',
  short: '한두 문장이면 충분히 답이 되는가?',
}
type Senses = Partial<Record<keyof typeof SENSES, { noul: number }>>
const DECISION = 'gemini-decision-2'
const STYLES = ['underline', 'circle', 'box', 'highlight', 'arrow', 'star']

const keyOf = (r: { noteId: string; pageId: string }) => `${r.noteId}/${r.pageId}`
const overlaps = (a: Box, b: Box) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h
const letters = (text: string) => text.replace(/[^\p{L}\p{N}]/gu, '')
/** 종이에 쓴 것을 글로. 이어 묻는 말에 답할 때와 종이 위의 글을 짚을 때 쓴다. */
const wordsOf = (v: unknown): string => (typeof v === 'string' ? v : v && typeof v === 'object' ? Object.entries(v).filter(([key]) => key !== 'kind').map(([, one]) => wordsOf(one)).filter(Boolean).join(' ') : '')
const textOf = (steps: Step[]) => steps.flatMap((s) => (s.do === 'say' || s.do === 'write' ? s.text : s.do === 'sheet' ? `(종이에 쓴 것) ${s.title}:` : s.do === 'put' ? wordsOf(s.piece) : [])).join(' ')

const pairs = (text: string) => { const t = letters(text); return Array.from({ length: Math.max(0, t.length - 1) }, (_, i) => t.slice(i, i + 2)) }
/** 글자 대부분이 앞에서 한 말에 이미 나왔는가 */
function repeats(text: string, said: string[]) {
  const before = new Set(said.flatMap(pairs)), now = pairs(text)
  return now.length > 0 && now.filter((pair) => before.has(pair)).length / now.length > 0.55
}

/** LaTeX의 역슬래시를 한 번만 쓴 것(\rightarrow, \frac)을 줄바꿈 같은 제어 글자로 읽지 않게 두 번으로 고친다. */
const escaped = (text: string) =>
  text.replace(/\\\\|\\(?=[a-zA-Z]{2})(?!u[\da-fA-F]{4})(?!n[A-Z])|\\(?![\\"/bfnrtu])/g, '\\\\').replace(/[\n\r\t]/g, ' ')

/**
 * 도착하는 조각에서 {…} 하나가 닫히는 대로 JSON으로 읽는다.
 * 모델이 한 줄에 여럿을 쓰거나 코드 표시를 섞어도 된다. 하나도 없으면 글로 답한 것으로 본다.
 */
async function* objects(parts: AsyncIterable<Part>): AsyncGenerator<Record<string, unknown>> {
  let all = ''
  let i = 0
  let start = -1
  let depth = 0
  let quoted = false
  let found = false
  for await (const { text = '' } of parts) {
    all += text
    for (; i < all.length; i++) {
      const c = all[i]
      if (quoted) {
        if (c === '\\') i++
        else if (c === '"') quoted = false
      } else if (c === '"') quoted = depth > 0
      else if (c === '{' && depth++ === 0) start = i
      else if (c === '}' && depth && --depth === 0) {
        try {
          yield JSON.parse(escaped(all.slice(start, i + 1)))
          found = true
        } catch { console.error('답의 한 줄을 읽지 못했다:', all.slice(start, i + 1)) }
      }
    }
  }
  if (!found && all.trim() && start < 0) yield { say: all.trim() }
}

/** 종이에 쓰고 그릴 물음인가. 자료에 답이 있으면 짚는 것이 먼저이므로, 그려야만 보이는 때로 좁힌다. */
function needsSheet(senses: Senses | undefined, has: boolean) {
  const at = (id: keyof typeof SENSES) => senses?.[id]?.noul ?? 0
  // 생김새를 묻는 것은 상자와 동그라미로 그리면 더 헷갈린다. 그림을 만들 수 있을 때까지는 말로 답한다.
  if (at('study') < 0.5 || (at('looks') >= 0.6 && at('how') < 0.6)) return false
  return has ? at('picture') >= 0.88 || at('calc') >= 0.6 || (at('compare') >= 0.6 && at('short') < 0.3 && at('picture') >= 0.5)
    : Math.max(at('picture'), at('calc'), at('how')) >= 0.6
}

/** 늦거나 실패하면 undefined. 곁들이는 확인이 답을 막지 않게 한다. */
function within<T>(ms: number, work: Promise<T>) {
  let timer: NodeJS.Timeout
  const late = new Promise<undefined>((done) => { timer = setTimeout(done, ms, undefined) })
  return Promise.race([work.catch(() => undefined), late]).finally(() => clearTimeout(timer))
}

function createEngine(ctx: Ctx) {
  const library = createLibrary(ctx.db)
  const { search, all: passagesOf } = createSearch(library)
  const history = createHistory(ctx.db)
  const vectors = createVectors(ctx.db)
  const later = (noteId: string) => ctx.jobs.add('answer.index', noteId, { noteId }, { delay: 5000, noteId })

  /** 질문마다 '그렇다'일 확률. 글을 쓰지 않는 결정 모델이라 수백 개를 물어도 0.15초쯤이다. */
  async function decide(use: string, input: string, questions: Record<string, string>, signal: AbortSignal) {
    const { answers = {} } = await ctx.gemini.raw<{ answers?: Record<string, { noul: number }> }>({
      use, model: DECISION, path: 'decisions', signal,
      body: { model: DECISION, input, questions: Object.fromEntries(Object.entries(questions).map(([id, instructions]) => [id, { type: 'noul', instructions }])) },
    })
    return answers
  }

  /**
   * 말이 달라도 뜻이 맞는 묶음을 고른다. 벡터가 가까운 것, 낱말이 걸린 것, 질문한 노트, 최근에 고친 노트 순서로
   * 앞부분을 모아 결정 모델에게 한 번에 묻는다.
   */
  async function skim(question: string, near: string, first: Passage[], signal: AbortSignal): Promise<{ passage: Passage; score: number }[]> {
    const every = passagesOf(near)
    for (const noteId of vectors.missing(every)) later(noteId)
    // 다 훑을 수 있을 만큼 적으면 벡터를 기다리지 않는다.
    const [query] = (every.length > SKIM_MAX && await within(1200, ctx.gemini.embed([question.slice(0, 2000)], 'query', signal))) || []
    const close = query ? vectors.nearest(query, every, CLOSE) : []
    const all = [...new Map([...close, ...first, ...every].map((passage) => [passage.blocks[0].id, passage])).values()].slice(0, query ? CLOSE * 1.5 : SKIM_MAX)
    if (!all.length) return []
    const room = Math.max(60, Math.floor(SKIM_CHARS / all.length))
    const input = `[학생의 질문]\n${question}\n\n[자료]\n${all.map(({ page, blocks }, i) =>
      `#${i} <${page.title}> ${blocks.map((b) => b.text).join(' / ').slice(0, room)}`).join('\n')}`
    const scores = await within(1500, decide('answer.skim', input, Object.fromEntries(all.map((_, i) =>
      [`s${i}`, `#${i}가 질문의 답에 직접 쓰이는가?`])), signal))
    return all.map((passage, i) => ({ passage, score: scores?.[`s${i}`]?.noul ?? 0 }))
      .filter(({ passage, score }) => score >= 0.3 || (!scores && close.slice(0, 4).includes(passage)))
      .sort((a, b) => b.score - a.score).slice(0, 6)
  }

  /** 물음의 성격. 찾는 동안 함께 묻고, 늦거나 실패하면 모르는 것으로 둔다. */
  const sense = (question: string, above: string, signal: AbortSignal): Promise<Senses | undefined> =>
    within(1500, decide('answer.sense', `[바로 위에 쓴 글]\n${above}\n\n[학생이 누른 글]\n${question}`, SENSES, signal))

  /** 보여 준 줄 하나하나가 이 질문에서 짚을 만한 줄인지 확률로 받아 둔다. 답을 쓰는 동안 함께 돈다. */
  const rate = (question: string, { lines }: Sheet, signal: AbortSignal) =>
    decide('answer.rate', `[학생의 질문]\n${question}\n\n[자료]\n${[...lines].map(([id, b]) => `${id}: ${b.text}`).join('\n')}`,
      Object.fromEntries([...lines.keys()].map((id) => [id, `선생님이 학생의 질문에 답하면서 ${id} 줄을 짚는다면 알맞은가? 답의 근거이거나, 질문이 까닭을 묻는 바로 그 사실이 적힌 줄이면 알맞다.`])), signal)
      .catch(() => undefined)

  async function* answer(ask: Ask, signal: AbortSignal): AsyncGenerator<Step, Outcome> {
    const state = ctx.gemini.state()
    if (state === 'none' || state === 'key') throw new AiError(state)
    const { noteId, pageId, box } = ask.region
    const outcome: Outcome = { found: 'failed', intent: '', topic: '', question: '', answer: '', reads: [], confidence: 0, quiet: false, dropped: [] }

    const pages = library.pages()
    const asked = pages.find((p) => p.noteId === noteId && p.pageId === pageId)
    const ids = new Set(ask.blockIds)
    let own: Block[] = []
    let target: Block[] = []
    const look = () => {
      own = library.blocks(noteId, pageId)
      target = own.filter((b) => ids.has(b.id))
      if (!target.length) target = own.filter((b) => overlaps(b.box, box))
    }
    yield { do: 'status', text: '노트를 살펴보고 있어요' }
    // 방금 쓴 글까지 이 컴퓨터에서 읽는다. 새로 쓴 것이 없으면 바로 끝난다.
    await readNow(ctx, { noteId, pageId }, true)
    look()
    if (!ask.text?.trim() && (!target.length || target.some((b) => b.confidence < UNSURE))) {
      // 흐리게 읽혔으면 질문을 잘못 알아듣지 않게 Gemini가 읽은 것을 조금 기다린다.
      await within(3000, readNow(ctx, { noteId, pageId }))
      look()
    }
    signal.throwIfAborted()
    const typed = ask.text?.trim() ?? ''
    const picked = target.map((b) => b.text).join(' ')
    if (!asked || (!typed && !picked)) {
      yield { do: 'say', text: '아직 이 글을 읽지 못했어요. 잠시 뒤에 다시 눌러 주세요.', where: 'bubble' }
      return outcome
    }

    const question = outcome.question = typed && picked && !picked.includes(typed) ? `${typed} (짚은 글: ${picked})` : typed || picked
    // 물음이나 풀이는 줄 전체를 묻는 것으로 본다. 그 밖의 줄에서는 어느 낱말을 눌렀는지도 알린다.
    const word = ask.at && target.filter((b) => b.role !== 'question' && b.role !== 'solution').flatMap((b) => b.words ?? [])
      .find(({ box: b }) => ask.at!.x >= b.x && ask.at!.x <= b.x + b.w && ask.at!.y >= b.y - 10 && ask.at!.y <= b.y + b.h + 10)?.text
    const bare = !typed && !target.some((b) => b.role === 'question') && !/[?？]|뭐|뭘|무슨|무엇|읽어|썼|적혀/.test(picked)
    /** 짚은 글과 글자가 똑같은 줄. 같은 말이 또 있을 뿐 그 말을 설명해 주지 않는다. */
    const same = (b: Block) => (word ? [word] : [picked, ...target.map((t) => t.text)]).some((text) => letters(text) && letters(text) === letters(b.text))
    const before = talks(ctx, ask.followUpOf, 4).map((talk) => ({
      question: talk.ask.text || library.blocks(talk.ask.region.noteId, talk.ask.region.pageId).filter((b) => talk.ask.blockIds.includes(b.id)).map((b) => b.text).join(' '),
      answer: textOf(talk.steps).slice(0, 1200),
    }))

    // "여기서부터 모르겠음"처럼 글 자체에 찾을 말이 없을 때를 위해 바로 앞 줄들도 본다.
    const first = own.indexOf(target[0])
    const lead = first > 0 ? own.slice(Math.max(0, first - 4), first).map((b) => b.text).join(' ') : ''
    const stuck = target.some((b) => b.role === 'solution') || /모르겠|막힘|막혔|여기서|왜\s*이|이거|이게/.test(question)
    const around = own.length <= 40 || first < 0 ? own.slice(0, 40) : own.slice(Math.max(0, first - 20), first + 20)
    const context = [question, stuck && lead && `바로 앞에 쓴 것: ${lead}`, before.length && `앞서 물은 것: ${before.at(-1)!.question}`].filter(Boolean).join('\n')

    const byWords = search([question, ...(stuck && lead ? [lead] : []), ...before.slice(-1).map((talk) => `${talk.question} ${question}`)], { near: noteId, limit: PASSAGES })
    const above = own.slice(Math.max(0, first - 4), Math.max(0, first)).map((b) => b.text).join('\n')
    const sensing = sense(question, above, signal)
    const skimming = skim(context, noteId, byWords, signal)
    skimming.catch(() => {}) // 아래에서 기다리지 않을 때도 있다
    // 물음도 아니고 공부에 관한 것도 아닌 글. 자료를 건네지 않아야 엉뚱한 곳을 짚을 일이 없다.
    const quiet = outcome.quiet = bare && !ask.find && ((await sensing)?.study?.noul ?? 1) < 0.5
    const skimmed = quiet ? [] : await skimming
    const byMeaning = skimmed.map(({ passage }) => passage)
    const drawable = !quiet && ask.mode !== 'hint' && needsSheet(await sensing, skimmed.some(({ score }) => score >= 0.5))
    signal.throwIfAborted()
    const passages = new Map<string, Passage>()
    const take = (found: Passage[], limit: number) => {
      for (const passage of found) if (passages.size < limit && !(bare && passage.blocks.every(same))) passages.set(passage.blocks[0].id, passage)
    }
    take(byMeaning, PASSAGES)
    if (!quiet) take(byWords, PASSAGES)

    const titles = new Map<string, { page: PageInfo; heads: string[] }>()
    const heads = new Map<string, number>()
    for (const { page, blocks } of quiet ? [] : passagesOf(noteId)) {
      const key = keyOf(page)
      if (key === keyOf(asked) || (titles.size >= CONTENTS && !titles.has(key))) continue
      const head = blocks[0].text
      const id = `${page.noteId}/${head}`
      heads.set(id, (heads.get(id) ?? 0) + 1)
      const old = titles.get(key)
      if (!old) titles.set(key, { page, heads: [head] })
      else if (blocks[0].role === 'heading') old.heads.push(head)
    }
    // 쪽마다 되풀이되는 머리글은 목차에서 뺀다.
    const contents = [...titles.values()].map(({ page, heads: all }) =>
      ({ page, heading: all.filter((head) => heads.get(`${page.noteId}/${head}`)! < 4).join(', ') || all[0] }))

    const hard = stuck || target.some((b) => b.role === 'question' && /[=^∫√²³]|구하|미분|적분|계산|증명/.test(b.text)) || /증명|풀어|계산/.test(question)
    const reads = new Map([[keyOf(ask.region), { noteId, pageId }]])
    const styles = habits(ctx).marks
    const said: string[] = []
    const adds: { text: string; latex?: string }[] = []
    let where: 'bubble' | 'sidebar' = 'bubble'
    let planned = false
    let open = keyOf(ask.region) // 지금 펼쳐 둔 쪽
    let marks = 0
    let paper: { id: string; at: number; texts: string[] } | undefined // 펴 놓은 종이
    let stay = false // 뜻만 알려 주면 되는 답. 쪽을 넘기거나 긋지 않고 출처만 남긴다
    let source = ''
    let lacks = '' // 자료에 일부만 있을 때 알릴 말. 모델에게 맡기면 있고 없음이 뒤집힐 때가 있다

    /** 자료에 뜻이 적힌 낱말이면 그 자리의 말로 끝낸다. */
    const paperOk = () => drawable && !(stay && outcome.found === 'yes')
    const here = () => outcome.intent === 'read' || outcome.intent === 'chat'
    const say = (text: string, refs?: Region[]): Step => { said.push(text); return { do: 'say', text, where, ...(refs && { refs }) } }

    /** 종이는 질문한 자리에 편다. 다른 쪽을 짚고 있었으면 먼저 돌아온다. */
    function* unfold(title: string): Generator<Step> {
      if (open !== keyOf(ask.region)) yield { do: 'back' }
      open = keyOf(ask.region)
      paper = { id: randomUUID(), at: 0, texts: [] }
      yield { do: 'sheet', id: paper.id, title: title.slice(0, 60) || outcome.topic || '설명', region: { ...ask.region, box } }
    }

    let rated: ReturnType<typeof rate> = Promise.resolve(undefined)
    let names = new Map<Block, string>()
    for (let round = 0; ; round++) {
      const last = quiet || round >= SEARCHES
      const view = sheet({
        asked, target, around, question: context, word, bare, quiet, seek: !!ask.find, passages: [...passages.values()], contents, before,
        related: quiet ? [] : history.related(question), struggles: quiet ? [] : history.struggles(), last,
      })
      for (const block of view.lines.values()) reads.set(keyOf(block), { noteId: block.noteId, pageId: block.pageId })
      // 낱말을 눌렀으면 그 줄에 뜻이 적혀 있을 수 있다. 그 밖에는 짚은 글 자체가 근거가 되지 않는다.
      const lines = [...(word ? target : []), ...view.lines.values()]
      names = new Map([...view.lines].map(([name, block]) => [block, name]))
      // 줄 전체로 물으면 그 낱말의 뜻이 적힌 줄이 질문과 상관없다고 나온다.
      rated = rate(word ? `"${word}"의 뜻이 뭐야? 또는 이 줄이 무슨 말이야? 줄: ${context}` : context, view, signal)
      const clean = cleaner(view, pages, asked)
      /** 자료에 있고 없음은 정해진 말로 알리므로, 모델이 그것을 말한 문장은 뺀다. */
      const plain = (text: unknown) => (outcome.found === 'no' || lacks
        ? clean(text).replace(/[^.!?]*(자료|교재|교과서|학습지|노트|필기)(에|엔|에는|에서|에서는|에도)\s[^.!?]*(없|않|있|나와|나오|적혀)[^\s.!?]*([.!?]\s*|$)/g, '').trim() : clean(text))

      let more: { search: string[]; open: PageInfo[] } | undefined
      const reply = ctx.gemini.stream({
        use: 'answer', signal, system: SYSTEM + (drawable ? SHEET : '') + (ask.mode === 'hint' ? HINT : ''), input: view.text, maxTokens: 8192,
        model: 'tutor', thinking: hard ? 'low' : 'minimal',
      })
      for await (const line of objects(reply)) {
        if (!planned && (Array.isArray(line.search) || Array.isArray(line.open))) {
          if (last) continue
          const strings = (v: unknown) => (Array.isArray(v) ? v.filter((s): s is string => typeof s === 'string' && !!s.trim()) : [])
          more = { search: strings(line.search).slice(0, 5), open: strings(line.open).flatMap((p) => view.pages.get(p) ?? []).slice(0, 4) }
          break
        }
        if (!planned) {
          planned = true
          outcome.intent = quiet ? 'chat' : typeof line.intent === 'string' ? line.intent : 'answer'
          outcome.topic = typeof line.topic === 'string' ? line.topic.slice(0, 60) : ''
          if (ask.find && outcome.intent === 'chat') outcome.intent = 'answer'
          stay = outcome.intent === 'meaning' && !/왜|까닭|이유/.test(question)
          outcome.found = line.found === 'no' || line.found === 'partial' ? line.found : 'yes'
          if (outcome.found === 'partial') {
            lacks = line.lacks === '까닭' && /왜|까닭|이유|때문/.test(question) ? '자료에는 이 사실만 있어서 까닭은 제가 보탰어요.' : line.lacks === '방법' ? '자료에는 이 사실만 있어서 방법은 제가 보탰어요.' : '자료에는 여기까지만 있어서 나머지는 제가 보탰어요.'
          }
          where = line.where === 'sidebar' ? 'sidebar' : 'bubble'
          // 적힌 글을 묻거나 인사를 건넨 것이면 자료에 있고 없음을 따지지 않는다.
          if (here()) { outcome.found = 'yes'; lacks = '' }
          if (outcome.found === 'no') yield say('내 자료에는 이 내용이 없어요.')
          if (line.intent || line.found) continue
        }
        if (here()) {
          // 눈앞의 글이나 인사에 답하는 것이므로 짚거나 여백에 옮겨 쓰지 않는다.
          const text = clean(line.say)
          if (text && !repeats(text, said) && !(outcome.intent === 'chat' && said.length)) yield say(text)
        } else if (paperOk() && typeof line.note === 'string') {
          if (!paper) yield* unfold(clean(line.note))
        } else if (paperOk() && typeof line.mark === 'string') {
          const mark = line.mark.trim(), at = mark ? paper?.texts.findLastIndex((text) => text.includes(mark)) ?? -1 : -1
          if (paper && at >= 0) yield { do: 'point', sheet: paper.id, at, text: mark, style: (STYLES.includes(line.style as string) ? line.style : 'underline') as MarkStyle }
        } else if (paperOk() && ['write', 'formula', 'draw'].some((key) => key in line)) {
          const piece = pieceOf(line)
          if (!piece || (paper && paper.at >= MAX_PIECES)) continue
          // 제목 없이 쓰기 시작할 때가 있다. 버리지 않고 종이를 먼저 편다.
          if (!paper) yield* unfold('')
          yield { do: 'put', sheet: paper!.id, at: paper!.at++, piece }
          paper!.texts.push(wordsOf(piece))
        } else if (typeof line.show === 'string') {
          if (outcome.found === 'no') continue
          const spots = locate(view.lines.get(line.show.match(/L\d+/)?.[0] ?? ''), typeof line.quote === 'string' ? line.quote : '', lines)
            .filter(({ block }) => (word || !target.includes(block)) && (outcome.intent === 'find' || !same(block)))
          const scores = spots.length ? await within(1200, rated) : undefined
          const score = Math.max(...spots.map(({ block }) => scores?.[names.get(block)!]?.noul ?? 0.5))
          // 글자가 자료에 없거나 질문과 맞지 않는 줄이면 짚지 않고, 그곳을 가리키는 말도 하지 않는다.
          if (!spots.length || score < 0.15) {
            outcome.dropped.push({ quote: `${line.show} ${line.quote}`, ...(spots.length && { score }) })
            continue
          }
          const at = spots[0].block
          const regions = spots.map(({ block, box }): Region => ({ noteId: block.noteId, pageId: block.pageId, box }))
          if (!stay && keyOf(at) !== open) yield { do: 'go', ...regions[0] }
          if (!stay) open = keyOf(at)
          const text = marks || stay || !lacks ? plain(line.say) : lacks
          if (text && !repeats(text, said)) yield say(text, stay ? undefined : regions)
          const wanted = (STYLES.includes(line.style as string) ? line.style : 'underline') as MarkStyle
          // 구절은 학생이 중요한 곳에, 낱말은 용어에 쓰는 방식으로 긋는다.
          const style = (wanted === 'circle' ? styles.term : styles.important)?.style ?? wanted
          if (stay) yield { do: 'say', text: '', where, refs: regions }
          else for (const region of regions) yield { do: 'mark', region, style }
          source ||= at.text
          outcome.confidence = marks ? Math.min(outcome.confidence, score) : score
          marks++
        } else if (typeof line.add === 'string') {
          const text = plain(line.add)
          if (text && adds.length < 3) adds.push({ text, ...(typeof line.latex === 'string' && { latex: line.latex }) })
        } else {
          const text = plain(line.say)
          if (text) yield say(text)
        }
      }
      if (!more) break
      yield { do: 'status', text: '다른 쪽도 찾아보고 있어요' }
      const limit = passages.size + PASSAGES
      take(more.open.flatMap((page) => split(page, library.blocks(page.noteId, page.pageId)).slice(0, 3)), limit)
      take(more.search.length ? search(more.search, { near: noteId, limit: PASSAGES }) : [], limit)
    }

    // 그 자리에서만 답할 때는 모델이 정말 쓴 근거만 출처로 남긴다.
    if (!marks && planned && !here() && !stay && !(word && outcome.dropped.length) && outcome.found !== 'no') {
      // 근거를 짚지 않았거나 모두 걸러진 것. 가장 알맞다고 나온 줄이 뚜렷할 때만 대신 짚는다.
      // 낱말을 눌렀는데 걸러진 것이 있으면 비슷한 옆 줄을 짚기 쉬우므로 그만둔다.
      const scores = await within(1200, rated)
      const [best] = [...names].filter(([block]) => !target.includes(block) && !same(block) && block.role !== 'question')
        .map(([block, name]) => ({ block, score: scores?.[name]?.noul ?? 0 })).sort((a, b) => b.score - a.score)
      if (best?.score >= 0.7) {
        const { noteId, pageId, box } = best.block
        if (keyOf(best.block) !== open) yield { do: 'go', noteId, pageId, box }
        open = keyOf(best.block)
        if (!said.length) yield say('여기에 적혀 있어요.', [{ noteId, pageId, box }])
        yield { do: 'mark', region: { noteId, pageId, box }, style: styles.important?.style ?? 'underline' }
        outcome.confidence = best.score
      } else if (outcome.found === 'yes') outcome.found = 'partial'
    }
    if (word && !marks && !here() && outcome.found === 'yes') outcome.found = 'partial'
    if (stay && outcome.found !== 'no') {
      // 말풍선에서 끝나는 답이므로 여백에 쓰지 않는다. 말이 없었으면 쓰려던 글을 말한다.
      const [first] = adds.splice(0)
      if (!said.length && first) yield say(first.text)
      if (lacks && marks && said.length) yield say('자료에는 일부만 있어서 나머지는 제가 보탰어요.')
    }
    if (lacks && !marks && said.length) yield say('자료에서 확실한 근거는 찾지 못했어요.')
    if (!said.length && outcome.intent === 'read') {
      // 모델이 말을 빼먹어도 읽은 글은 이미 있다.
      const seen = (typed && target.length ? target : own.filter((b) => !target.includes(b))).map((b) => b.text).join(', ').slice(0, 300)
      const code = seen.charCodeAt(seen.length - 1) - 0xac00
      yield say(seen ? `'${seen}'${code >= 0 && code < 11172 && code % 28 === 0 ? '라고' : '이라고'} 적혀 있어요.` : '이 쪽에서 읽은 글이 없어요.')
    }
    if (!said.length && marks) yield say(stay ? source : '여기에 적혀 있어요.')
    if (!said.length && !adds.length && !paper?.at) {
      outcome.found = outcome.dropped.length ? 'no' : 'failed'
      yield say(outcome.dropped.length ? '자료에서 확실한 근거를 찾지 못했어요.' : '답을 만들지 못했어요. 다시 눌러 주세요.')
    }
    if (open !== keyOf(ask.region)) yield { do: 'back' }
    // 까닭을 말하지 않고 여백에만 쓰려 했으면 말로도 답한다.
    if (lacks && adds.length && said.every((text) => text === lacks)) yield say(adds[0].text)

    if (paper) adds.length = 0 // 종이에 썼으면 여백에는 쓰지 않는다
    const taken = [...own.map((b) => b.box), ...library.taken(noteId, pageId)]
    for (const { text, latex } of adds) {
      const space = findSpace(text, box, asked.h, taken)
      if (!space) { yield say(text); continue }
      taken.push(space)
      said.push(text)
      yield { do: 'write', region: { noteId, pageId, box: space }, text, ...(latex && { latex }) }
    }

    outcome.answer = [...said, ...(paper?.texts ?? [])].join(' ')
    outcome.reads = [...reads.values()]
    if (!background.getStore()) keep(ask, outcome)
    return outcome
  }

  function keep(ask: Ask, { found, question, answer, topic, intent }: Outcome) {
    if (found === 'failed') return
    history.add({ id: ask.id, at: Date.now(), noteId: ask.region.noteId, pageId: ask.region.pageId, question: question.slice(0, 1000), answer: answer.slice(0, 4000), topic, intent, found })
  }
  const index = (noteId: string, signal: AbortSignal) =>
    vectors.update(ctx, noteId, passagesOf(noteId).filter((passage) => passage.page.noteId === noteId), signal)
  return { answer, keep, later, index }
}

/** 말에 섞인 줄 번호를 쪽 이름으로 바꾸고, 모델이 지어낸 쪽 번호는 지운다. */
function cleaner({ lines }: Sheet, pages: PageInfo[], asked: PageInfo) {
  const byKey = new Map(pages.map((page) => [keyOf(page), page]))
  const pageOf = (block: Block) => byKey.get(keyOf(block))!
  const real = new Set([...lines.values()].map((block) => pageOf(block).number))
  const label = (page: PageInfo) =>
    page === asked ? '이 쪽' : page.noteId === asked.noteId ? `${page.number}쪽` : `‘${page.title}’ ${page.number}쪽`
  return (text: unknown) => (typeof text === 'string' ? text : '')
    .replace(/(\d+)\s*(쪽|페이지)/g, (all, n) => (real.has(Number(n)) ? all : '그 쪽'))
    .replace(/\{\s*(L\d+)\s*\}/g, (_, name) => { const block = lines.get(name); return block ? label(pageOf(block)) : '' })
    .replace(/\s*[([](L\d+)[)\]]/g, (all, name) => (lines.has(name) ? '' : all))
    .replace(/(\$[^$]*\$)|(?<![\w])(L\d+)(?![\w])/g, (all, math, name) => { const block = !math && lines.get(name); return block ? label(pageOf(block)) : all })
    .trim()
}

const engines = new WeakMap<Ctx, ReturnType<typeof createEngine>>()
function engine(ctx: Ctx) {
  let one = engines.get(ctx)
  if (!one) engines.set(ctx, one = createEngine(ctx))
  return one
}

/**
 * 질문에 답하는 대본을 만드는 대로 내놓는다. 미리 준비하는 쪽도 이 함수를 부른다.
 * 작업 대기열 안에서 부르면 답은 같고, 학생이 물은 기록에만 남기지 않는다.
 */
export const answer = (ctx: Ctx, ask: Ask, signal: AbortSignal) => engine(ctx).answer(ask, signal)

/** 미리 만들어 둔 답을 학생이 열었을 때 부른다. 다음 답이 "전에도 물은 것"을 알게 된다. */
export const remember = (ctx: Ctx, ask: Ask, outcome: Outcome) => engine(ctx).keep(ask, outcome)

export const answerArea: Area = {
  jobs: { 'answer.index': { ai: true, run: ({ noteId }, ctx, signal) => engine(ctx).index(noteId, signal) } },
  on: { read: ({ noteId }, ctx) => engine(ctx).later(noteId) },
}
