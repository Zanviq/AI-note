import type { AgentStatus, Ask, AskEvent } from '../shared/agent.ts'

/** 학습 비서의 창구를 부른다. 'recognize/blocks?noteId=…'처럼 /api/agent/ 뒤만 적는다. */
export async function agent<T>(method: 'GET' | 'POST', path: string, body?: unknown, signal?: AbortSignal): Promise<T> {
  const response = await call(method, path, body, signal)
  return response.json() as Promise<T>
}

async function call(method: string, path: string, body?: unknown, signal?: AbortSignal) {
  const response = await fetch(`/api/agent/${path}`, {
    method, signal, body: body === undefined ? undefined : JSON.stringify(body), headers: { 'content-type': 'application/json' },
  })
  if (!response.ok) throw Object.assign(new Error(`${method} agent/${path}: ${response.status}`), { status: response.status })
  return response
}

export const agentStatus = () => agent<AgentStatus>('GET', 'status')

/** 답을 만들어지는 대로 하나씩 준다. 그만 듣고 싶으면 signal로 끊는다. 서버도 만들기를 멈춘다. */
export async function* ask(question: Ask, signal?: AbortSignal): AsyncGenerator<AskEvent> {
  const reader = (await call('POST', 'ask', question, signal)).body!.getReader()
  const decoder = new TextDecoder()
  let rest = ''
  try {
    for (;;) {
      const { done, value } = await reader.read()
      const lines = (rest + (done ? decoder.decode() : decoder.decode(value, { stream: true }))).split('\n')
      rest = lines.pop()!
      for (const line of lines) if (line) yield JSON.parse(line) as AskEvent
      if (done) return
    }
  } finally {
    reader.cancel().catch(() => {})
  }
}
