import type { Ask, AskEvent } from '../../shared/agent.ts'
import { ask } from '../agent.ts'
import { newId, saved } from '../api.ts'
import { PAGE_W, bounds, union, within, type Box, type Spot } from '../ink.ts'
import { toDocument } from '../view.ts'
import { scanPage, type Desk } from './desk.ts'
import { lineAt, snug } from './scan.ts'
import { createTaps, type Taps } from './taps.ts'
import { createTutor } from './tutor.ts'

export { toScreen, type Desk } from './desk.ts'
export { useHand, type Hand } from './hand.ts'

/** 방금 쓰거나 지운 것이 서버에 닿은 뒤에 묻는다. 연결이 끊겨 저장이 밀렸으면 오래 기다리지 않는다. */
async function* askSaved(question: Ask, signal: AbortSignal) {
  await Promise.race([saved(), new Promise((done) => setTimeout(done, 2000))])
  yield* ask(question, signal)
}

let source: (question: Ask, signal: AbortSignal) => AsyncIterable<AskEvent> = askSaved
/** 대본을 다른 곳에서 가져온다. 시험과 시연에 쓴다. */
export const useSource = (next: typeof source) => {
  source = next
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

const HINT_MS = 4000
/** 둘러 그린 것이 이보다 납작하면 밑줄을 그은 것이다. 그 위의 줄을 묻는다. */
const FLAT = 16
/** 이보다 작은 것은 글이 아니라 점이다. */
const SPECK = 14
/** 줄의 위아래로 이만큼 벗어나도 그 줄을 누른 것이다. */
const UNDER = 18
/** 글자 사이를 눌렀을 때 옆 글자를 찾는 거리 */
const GAP = 45

/** 편집기가 한 번 부른다. Ink는 아직 글씨인지 톡톡인지 모르는 점이다. 지금 답할 수 없으면 그 까닭이 말풍선에 나온다. */
export function attachTutor<Ink>(next: Desk, commit: (inks: Ink[]) => void, retract: (ink: Ink) => void, sweep: (inks: Ink[]) => void): { taps: Taps<Ink>; pen: (type: string) => void; hint: (text?: string) => void; askAt: (loop: Spot[], pageId: string) => void; close: () => void } {
  desk = next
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

  const around = (box: Box) => ({ ...box, y: box.y - UNDER, h: box.h + UNDER * 2 })

  const taps = createTaps<Ink>({
    line(spot) {
      const on = spotOn(spot)
      const scan = on && scanPage(next, on.page, { x: 0, y: on.at.y - 90, w: PAGE_W, h: 180 })
      const box = scan && (lineAt(scan, on.at, UNDER) ?? lineAt(scan, on.at, GAP))
      if (!box || Math.max(box.w, box.h) < SPECK) return null
      return (other) => {
        const there = spotOn(other)
        return there?.page === on.page && within(around(box), there.at, 0)
      }
    },
    commit, retract, sweep,
    cancel: () => tutor.close(),
    allow(spot) {
      const on = spotOn(spot)
      return !!on && (on.page.pdf !== undefined || next.items(on.page.id).some((item) => within(bounds(item), on.at, reach())))
    },
    aim(spot, first, loose) {
      const on = spotOn(spot), before = spotOn(first)
      if (!on || before?.page !== on.page) return false
      const scan = scanPage(next, on.page, { x: 0, y: on.at.y - 90, w: PAGE_W, h: 180 })
      const box = scan && (lineAt(scan, on.at, reach()) ?? lineAt(scan, before.at, reach())) // 두 번째가 글을 살짝 벗어나도 첫 번째가 짚은 줄이다
      if (!box || Math.max(box.w, box.h) < SPECK) return false
      // 글 바로 아래를 누르는 일은 흔하지만, 옆에 찍은 두 점은 쌍점이나 말줄임표다.
      const tall = around(box)
      if (loose && !(within(tall, on.at, 2) && within(tall, before.at, 2))) return false
      found = { region: { noteId: next.note.id, pageId: on.page.id, box }, at: on.at }
      return true
    },
    ask() {
      if (found) openAsk({ id: newId(), blockIds: [], ...found }, { pen })
    },
  })
  const note = document.createElement('p')
  note.className = 'hint'
  note.role = 'status'
  let hiding = 0
  /** 누른 것이 왜 안 되는지, 어떻게 하면 되는지 잠깐 알린다. */
  function hint(text = '') {
    clearTimeout(hiding)
    note.textContent = text
    note.remove()
    if (!text) return
    next.el.append(note)
    hiding = window.setTimeout(() => note.remove(), HINT_MS)
  }

  let last = { key: '', at: 0 }
  /** 물어보기 도구로 누르거나(점 하나) 둘러 그린 곳(쪽 좌표)의 글을 묻는다. */
  function askAt(loop: Spot[], pageId: string) {
    const page = next.note.pages.find((p) => p.id === pageId)
    if (!page) return
    const scan = scanPage(next, page)
    if (!scan) return hint('PDF를 아직 펼치는 중이에요. 잠시 뒤에 다시 눌러 주세요.')
    const area = union(loop.map((p) => ({ ...p, w: 0, h: 0 })))
    const middle = { x: area.x + area.w / 2, y: area.y + area.h / 2 }
    let box: Box | null, at: Spot | undefined
    if (loop.length === 1) {
      at = { x: Math.round(middle.x), y: Math.round(middle.y) }
      box = lineAt(scan, at, Math.max(14, reach() * 1.6))
    } else box = area.h > FLAT ? snug(scan, area) : lineAt(scan, { x: middle.x, y: middle.y - 14 }, 20)
    if (!box || Math.max(box.w, box.h) < SPECK) return hint('여기에는 글이 없어요. 궁금한 글이나 손글씨를 눌러 주세요.')
    const key = [pageId, box.x, box.y, box.w].join(), now = performance.now()
    if (key === last.key && now - last.at < 700) return // 습관대로 두 번 눌러도 한 번만 묻는다
    last = { key, at: now }
    hint()
    openAsk({ id: newId(), blockIds: [], region: { noteId: next.note.id, pageId, box }, at }, { pen })
  }

  return {
    taps, hint, askAt,
    pen: (type) => { pen = type === 'pen' },
    close() {
      taps.flush()
      hint()
      for (const [run, leave] of arrivals) {
        leave?.()
        arrivals.set(run, undefined)
      }
      detach()
      desk = null
    },
  }
}
