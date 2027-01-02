import type { Ask, AskEvent } from '../../shared/agent.ts'
import { agentStatus, ask } from '../agent.ts'
import { newId } from '../api.ts'
import { PAGE_W, bounds, within, type Spot } from '../ink.ts'
import { toDocument } from '../view.ts'
import { scanPage, type Desk } from './desk.ts'
import { lineAt } from './scan.ts'
import { createTaps, type Taps } from './taps.ts'
import { createTutor } from './tutor.ts'

export { toScreen, type Desk } from './desk.ts'
export { useHand, type Hand } from './hand.ts'

let source: (question: Ask, signal: AbortSignal) => AsyncIterable<AskEvent> = ask
/** 대본을 다른 곳에서 가져온다. 시험과 시연에 쓴다. */
export const useSource = (next: typeof source) => {
  source = next
  ready = true
}

const listeners = new Set<(busy: boolean) => void>()
/** 설명을 재생하는 동안 true. 해제 함수를 준다. */
export const onTutor = (run: (busy: boolean) => void) => {
  listeners.add(run)
  return () => listeners.delete(run)
}
const tutor = createTutor((question, signal) => source(question, signal), (busy) => { for (const run of listeners) run(busy) })

/** 지금 연 노트의 글을 묻고 설명을 재생한다. 더블 클릭도 이것을 부른다. */
export const openAsk = (question: Ask, options?: { pen?: boolean }) => tutor.open(question, options)

let desk: Desk | null = null
const arrivals = new Map<(desk: Desk) => (() => void) | void, (() => void) | void>()
/** 편집기가 열릴 때마다 그 종이를 준다. 돌려준 함수는 편집기가 닫힐 때 불린다. */
export function onDesk(run: (desk: Desk) => (() => void) | void) {
  arrivals.set(run, desk ? run(desk) : undefined)
}

/** 물어볼 수 없으면(키가 없거나 서버가 쉬면) 톡톡을 가로채지 않고 점을 남긴다. */
let ready = false
const check = () => agentStatus().then((status) => { ready = source !== ask || status.ready }, () => { ready = source !== ask })

/** 편집기가 한 번 부른다. Ink는 아직 글씨인지 톡톡인지 모르는 점이다. */
export function attachTutor<Ink>(next: Desk, commit: (inks: Ink[]) => void): { taps: Taps<Ink>; pen: (type: string) => void; close: () => void } {
  desk = next
  check()
  let found: Pick<Ask, 'region' | 'at'> | null = null
  let pen = false
  const detach = tutor.attach(next)
  for (const run of arrivals.keys()) arrivals.set(run, run(next))

  /** 작게 보일 때도 손끝이 닿는 넓이는 같다. */
  const reach = () => Math.max(8, Math.min(30, 10 / next.view().s))
  function spotOn(spot: Spot) {
    const { x, y } = toDocument(next.view(), spot)
    const page = x < 0 || x > PAGE_W ? undefined : next.note.pages.find((p) => y >= next.top(p.id)! && y <= next.top(p.id)! + p.h)
    return page && { page, at: { x: Math.round(x), y: Math.round(y - next.top(page.id)!) } }
  }

  const taps = createTaps<Ink>({
    commit,
    cancel: () => tutor.close(),
    allow(spot) {
      const on = ready && spotOn(spot)
      return !!on && (on.page.pdf !== undefined || next.items(on.page.id).some((item) => within(bounds(item), on.at, reach())))
    },
    aim(spot, first, loose) {
      const on = spotOn(spot), before = spotOn(first)
      if (!on || before?.page !== on.page) return false
      const scan = scanPage(next, on.page, { x: 0, y: on.at.y - 90, w: PAGE_W, h: 180 })
      const box = scan && lineAt(scan, on.at, reach())
      if (!box || (loose && !(within(box, on.at, 2) && within(box, before.at, 2)))) return false
      found = { region: { noteId: next.note.id, pageId: on.page.id, box }, at: on.at }
      return true
    },
    ask() {
      if (found) openAsk({ id: newId(), blockIds: [], ...found }, { pen })
    },
  })
  return {
    taps,
    pen: (type) => { pen = type === 'pen' },
    close() {
      taps.flush()
      for (const [run, leave] of arrivals) {
        leave?.()
        arrivals.set(run, undefined)
      }
      detach()
      desk = null
    },
  }
}
