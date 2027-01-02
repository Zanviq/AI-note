import type { AiCode, Ask, AskEvent, Region, Step } from '../shared/agent.ts'
import { answer } from './answer/index.ts'
import type { Call, Ctx } from './area.ts'
import { recall } from './foresee/index.ts'
import { AiError } from './gemini.ts'
import { check, isId } from './http.ts'

const MESSAGES: Record<AiCode, string> = {
  none: 'AI 키가 아직 없어서 답할 수 없어요.',
  key: 'AI 키가 맞지 않아요. 키를 확인해 주세요.',
  busy: '지금 AI가 붐벼요. 잠시 뒤에 다시 물어봐 주세요.',
  network: 'AI에 연결하지 못했어요. 인터넷 연결을 확인해 주세요.',
  timeout: '답이 너무 오래 걸려서 멈췄어요. 다시 물어봐 주세요.',
  blocked: '이 내용에는 답할 수 없어요.',
  bad: '답을 만들지 못했어요. 다시 물어봐 주세요.',
}

const isRegion = (r: any): r is Region =>
  r && isId(r.noteId) && isId(r.pageId) && r.box && ['x', 'y', 'w', 'h'].every((side) => Number.isFinite(r.box[side]))

function checked(body: any): Ask {
  check(body && isId(body.id) && isRegion(body.region))
  const { id, region, at, blockIds, text, followUpOf, mode, find } = body
  check(Array.isArray(blockIds) && blockIds.length <= 200 && blockIds.every(isId))
  check(at === undefined || (at && Number.isFinite(at.x) && Number.isFinite(at.y)))
  check(text === undefined || (typeof text === 'string' && text.length <= 2000))
  check(followUpOf === undefined || isId(followUpOf))
  check(mode === undefined || mode === 'answer' || mode === 'hint')
  check(find === undefined || find === true)
  return { id, region, at, blockIds, text, followUpOf, mode, find }
}

/** 미리 준비한 답이 있으면 그것을, 없으면 새로 만든 답을 한 줄씩 내보내고 기록한다. */
export function ask({ body, signal }: Call, ctx: Ctx) {
  const question = checked(body)
  check(ctx.db.prepare('SELECT 1 FROM notes WHERE id = ?').get(question.region.noteId), 404)
  return run(ctx, question, signal)
}

async function* run(ctx: Ctx, question: Ask, signal: AbortSignal): AsyncGenerator<AskEvent> {
  const resume = ctx.jobs.hold()
  const start = performance.now()
  let firstMs: number | null = null
  const steps: Step[] = []
  try {
    const ready = question.find ? undefined : recall(ctx, question)
    let offer = false as boolean
    const fresh = async function* () { offer = (yield* answer(ctx, question, signal)).quiet }
    for await (const step of ready ?? fresh()) {
      if (signal.aborted) return
      if (step.do !== 'status') {
        firstMs ??= Math.round(performance.now() - start)
        steps.push(step)
      }
      yield step
    }
    ctx.db.prepare('INSERT OR REPLACE INTO answers (id, noteId, at, ask, steps, prepared, firstMs, ms) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(
      question.id, question.region.noteId, Date.now(), JSON.stringify(question), JSON.stringify(steps), ready ? 1 : 0, firstMs, Math.round(performance.now() - start))
    yield { do: 'done', prepared: !!ready, ...(offer && { offer: 'find' as const }) }
  } catch (error) {
    if (signal.aborted) return
    const code = error instanceof AiError ? error.code : 'bad'
    if (code !== 'none') console.error(error)
    yield { do: 'fail', code, message: MESSAGES[code] }
  } finally {
    resume()
  }
}

/** 이어 물을 때 앞서 주고받은 것을 오래된 것부터 준다. */
export function history(ctx: Ctx, id: string | undefined, most = 6) {
  const list: { ask: Ask; steps: Step[] }[] = []
  while (id && list.length < most) {
    const row = ctx.db.prepare('SELECT ask, steps FROM answers WHERE id = ?').get(id)
    if (!row) break
    const one = { ask: JSON.parse(row.ask as string) as Ask, steps: JSON.parse(row.steps as string) as Step[] }
    list.unshift(one)
    id = one.ask.followUpOf
  }
  return list
}
