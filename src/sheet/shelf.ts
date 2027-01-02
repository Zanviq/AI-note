import './sheet.css'
import type { Sheet, Step } from '../../shared/agent.ts'
import { listSheets, removeSheet, saveSheet, stateSheet } from '../api.ts'
import { PAGE_W, bounds, type Box } from '../ink.ts'
import { EASE, MOVE, calm } from '../motion.ts'
import { inkIn } from '../tutor/scan.ts'
import type { Clock } from '../tutor/clock.ts'
import { scanPage, toScreen, type Desk } from '../tutor/desk.ts'
import { HEADER, createPaper, type Deed, type Paper } from './paper.ts'
import { placeSheet } from './place.ts'
import { takeOut } from './take.ts'

const WIDTH = 424, TALLEST = 660
/** 설명이 끝나고도 그림이 이만큼 안 오면 칸을 거둔다. */
const PICTURE_MS = 12_000
const UNDO_MS = 6000

type Kept = { paper: Paper; /** 펼쳐 보이는 중. 옆으로 치운 것은 탭만 보일 수 있다 */ shown: boolean; /** 왼쪽 위 모서리의 자리(쪽 좌표) */ at: { x: number; y: number } | null; box: Box | null; away?: Animation }

/** 노트에 딸린 AI 필기 종이를 모두 맡는다. 어디에 펴고 접을지, 저장과 지우기를 정한다. */
export function createShelf() {
  let desk: Desk | null = null
  let kept: Kept[] = []
  /** 지금 설명이 쓰고 있는 종이. 편집기를 닫아도 끝까지 받아 둔다. */
  let writing: Kept | null = null
  let leave = () => {}
  let pictures = 0
  let undoing = () => {}
  /** 좁은 화면에서 종이가 아래에 차지한 높이(px) */
  let low = 0

  const narrow = () => !!desk && desk.size().w < 600
  const store = (sheet: Sheet) => { saveSheet({ ...sheet, state: sheet.state }).catch(console.error) }
  const keepState = (k: Kept) => { if (k !== writing) stateSheet(k.paper.sheet).catch(console.error) }

  function make(sheet: Sheet): Kept {
    const k: Kept = { shown: false, at: sheet.place, box: null, paper: createPaper(sheet, { deed: (name) => act(k, name), grown: () => arrange(k), save: () => store(sheet) }) }
    k.paper.tab.onclick = () => open(k)
    grip(k)
    return k
  }

  // ---- 자리 ----
  /** 도구에 가리지 않는 영역. 도구 막대가 위에 있든 옆에 있든 비켜선다. */
  function area(d: Desk): Box {
    const { w, h } = d.size(), host = d.el.getBoundingClientRect(), bar = d.el.querySelector('.toolbar')?.getBoundingClientRect()
    const beside = !!bar && bar.height > bar.width
    const x = beside && bar.x - host.x < w / 2 ? bar.right - host.x + 10 : 10, y = bar && !beside && bar.y - host.y < h / 2 ? bar.bottom - host.y + 10 : 10
    return { x, y, w: w - x - 10, h: h - y - 12 }
  }
  function lineOf(d: Desk, { pageId, anchor }: Sheet): Box {
    const spot = toScreen(d, pageId, anchor), { s } = d.view()
    return { ...spot, w: anchor.w * s, h: anchor.h * s }
  }

  /** 펼친 종이의 자리와 크기를 정한다. 이미 정한 자리는 질문한 줄을 덮게 됐을 때만 바꾼다. */
  function seat(k: Kept, d: Desk): Box {
    const { paper, paper: { sheet } } = k, zone = area(d), all = d.size()
    const line = lineOf(d, sheet)
    if (narrow()) {
      paper.width(all.w)
      const h = Math.min(Math.round(all.h * (d.el.querySelector(':scope > .bubble:not([hidden])') ? 0.5 : 0.66)), paper.tall) // 말풍선이 있으면 질문한 줄과 함께 보이게 낮춘다
      const low = { x: 0, y: all.h - h, w: all.w, h }
      // 아래에 두면 질문한 줄이 가릴 때만 위에 둔다.
      return sheet.state === 'open' && line.y + line.h > low.y - 8 && line.y - 8 > h ? { ...low, y: 0 } : low
    }
    const w = Math.min(WIDTH, zone.w)
    paper.width(w)
    const h = Math.min(paper.tall, zone.h, TALLEST)
    if (sheet.state === 'side') return { x: all.w - w - 10, y: zone.y, w, h }
    const { s } = d.view(), top = d.top(sheet.pageId)!
    if (k.at) {
      const spot = toScreen(d, sheet.pageId, k.at), box = { x: Math.max(6, Math.min(all.w - w - 6, spot.x)), y: spot.y, w, h }
      const hides = box.x < line.x + line.w && line.x < box.x + w && box.y < line.y + line.h && line.y < box.y + box.h
      const moved = k.box?.w !== w
      if (sheet.place) return { ...box, h: Math.min(h, Math.max(200, all.h - box.y - 8)) }
      if (!hides && !moved && (box.h === k.box?.h || box.y + box.h <= zone.y + zone.h)) return box
    }
    const scan = scanPage(d, d.note.pages.find((p) => p.id === sheet.pageId)!)
    const origin = toScreen(d, sheet.pageId, { x: 0, y: 0 })
    const box = placeSheet(zone, line, { w, h }, (b) => {
      if (!scan) return 0
      const on = { x: (b.x - origin.x) / s, y: (b.y - origin.y) / s, w: b.w / s, h: b.h / s }
      return Math.min(1, (inkIn(scan, on) / ((on.w * on.h) / 6.25)) * 8)
    }, Math.min(zone.x + zone.w, origin.x + PAGE_W * s))
    const view = d.view()
    k.at = { x: (box.x - view.x) / s, y: (box.y - view.y) / s - top }
    return box
  }

  /** 모든 종이와 탭을 지금 화면에 맞춰 놓는다. 종이를 움직일 때마다 부른다. */
  function arrange(moved?: Kept) {
    const d = desk
    if (!d || !d.size().w) return
    const dots = kept.some((k) => !k.shown) ? [...d.el.querySelectorAll<HTMLElement>('.foresee button:not([hidden])')].map((dot) => { const r = dot.getBoundingClientRect(); return r.y + r.height / 2 - d.el.getBoundingClientRect().y }) : []
    const tabs: number[] = []
    low = 0
    let sides = 0
    const all = d.size(), zone = area(d)
    for (const k of kept) {
      const { el, tab, sheet } = k.paper, gone = d.top(sheet.pageId) === undefined // 쪽을 지웠다. 되돌리면 다시 보인다
      tab.hidden = gone || k.shown || !!k.away
      el.hidden = gone || (!k.shown && !k.away)
      if (gone) continue
      if (k.shown) {
        const box = seat(k, d)
        const slides = moved === k && k.box && !calm() && !k.away
        el.classList.toggle('slides', !!slides)
        el.classList.toggle('low', narrow())
        el.style.width = `${box.w}px`
        el.style.height = `${box.h}px`
        el.style.translate = `${Math.round(box.x)}px ${Math.round(box.y)}px`
        k.box = box
        if (narrow() && box.y) low = box.h
        continue
      }
      tab.classList.toggle('side', sheet.state === 'side')
      if (sheet.state === 'side') {
        tab.style.translate = `${all.w - 44}px ${zone.y + sides++ * 136}px`
        continue
      }
      const line = toScreen(d, sheet.pageId, { x: PAGE_W, y: sheet.anchor.y + sheet.anchor.h / 2 })
      const near = (y: number) => dots.some((v) => Math.abs(v - y) < 40) || tabs.some((v) => Math.abs(v - y) < 44)
      let y = line.y
      while (near(y)) y += 8
      tabs.push(y)
      tab.hidden ||= y < -30 || y > all.h + 30
      tab.style.translate = `calc(${Math.min(all.w, Math.max(44, line.x))}px - 100%) ${y - 22}px`
    }
    d.el.style.setProperty('--sheet-low', `${low}px`) // 좁은 화면에서 아래 단추가 종이를 덮지 않게 올린다
  }

  // ---- 펴고 접기 ----
  /** 오른쪽 끝을 경첩 삼아 펴고 접는다. 좁은 화면에서는 아래에서 올라온다. */
  const shut = () => (narrow() ? { transform: 'translateY(100%)', opacity: 1 } : { transform: 'perspective(1200px) rotateY(-82deg)', opacity: 0 })
  const spread = () => ({ transform: narrow() ? 'none' : 'perspective(1200px) rotateY(0)', opacity: 1 })
  function unfold({ paper: { el } }: Kept) {
    if (!calm()) el.animate([shut(), { opacity: 1, offset: 0.4 }, spread()], { duration: narrow() ? 420 : 620, easing: EASE })
  }
  function tuck(k: Kept) {
    const { el, tab } = k.paper
    if (calm()) return
    k.away = el.animate([spread(), { opacity: 1, offset: 0.6 }, shut()], { duration: 360, easing: MOVE })
    const mine = k.away
    tab.hidden = true
    el.hidden = false
    el.inert = true
    mine.finished.catch(() => {}).finally(() => {
      el.inert = false
      if (k.away !== mine) return
      k.away = undefined
      arrange()
      if (tab.hidden) return
      tab.animate([{ transform: 'translateX(100%)' }, { transform: 'none' }], { duration: 400, easing: EASE })
      tab.classList.add('named') // 무엇을 접었는지 잠깐 보여 준다
      setTimeout(() => tab.classList.remove('named'), 2000)
    })
  }

  function open(k: Kept) {
    if (k.shown || !desk) return
    for (const other of kept) if (other !== k && other.shown && (narrow() || (other.paper.sheet.state === 'side') === (k.paper.sheet.state === 'side'))) fold(other)
    const { sheet } = k.paper
    k.away?.cancel()
    k.away = undefined
    if (sheet.state === 'folded') sheet.state = 'open'
    k.shown = true
    if (narrow() && sheet.state === 'open') liftLine(k, desk)
    arrange()
    unfold(k)
    keepState(k)
  }
  function fold(k: Kept) {
    if (!k.shown) return
    k.shown = false
    if (k.paper.sheet.state === 'open') k.paper.sheet.state = 'folded'
    if (k !== writing) k.paper.settle()
    tuck(k)
    arrange()
    keepState(k)
  }
  /** 좁은 화면에서는 종이가 아래 절반을 덮으므로 질문한 줄을 맨 위로 올린다. 그 사이에 말풍선이 놓인다. */
  function liftLine(k: Kept, d: Desk) {
    const line = lineOf(d, k.paper.sheet), v = d.view(), up = line.y - area(d).y - 6
    if (!d.busy() && up > 0) d.setView({ ...v, y: v.y - up })
  }

  function act(k: Kept, name: Deed) {
    const { sheet } = k.paper
    if (name === 'fold') return fold(k)
    if (name === 'dock') {
      for (const other of kept) if (other !== k && other.shown && sheet.state !== 'side' && other.paper.sheet.state === 'side') fold(other)
      sheet.state = sheet.state === 'side' ? 'open' : 'side'
      sheet.place = k.at = null
      if (sheet.state === 'open') show(k)
      arrange(k)
      return keepState(k)
    }
    if (name === 'replay') return void k.paper.replay()
    if (name === 'take') return take(k)
    if (name === 'remove') remove(k)
  }
  /** 질문한 줄이 화면에 없으면 그곳으로 간다. */
  function show(k: Kept) {
    if (!desk) return
    const line = lineOf(desk, k.paper.sheet), { h } = desk.size(), v = desk.view()
    if (line.y < 60 || line.y + line.h > h - 40) desk.setView({ ...v, y: v.y + h * 0.3 - line.y })
  }

  function take(k: Kept) {
    if (!desk) return
    k.paper.settle()
    const was = k.shown
    k.shown = false
    k.paper.el.hidden = true
    arrange()
    k.paper.tab.hidden = true
    const before = undoing
    const stop = takeOut(desk, k.paper.sheet.items, (taken) => {
      undoing = before
      if (taken) { k.shown = was; fold(k) } else { k.shown = was; arrange() }
      if (taken) notice('노트에 붙였어요. 실행 취소로 되돌릴 수 있어요.')
    })
    undoing = () => { before(); stop() }
  }

  let note: HTMLElement | undefined, noteTimer = 0
  function notice(text: string, label?: string, run?: () => void) {
    clearTimeout(noteTimer)
    note?.remove()
    note = Object.assign(document.createElement('p'), { className: 'aisheet-note', role: 'status', textContent: text })
    if (label) note.append(Object.assign(document.createElement('button'), { type: 'button', textContent: label, onclick: () => { note?.remove(); run?.() } }))
    desk?.el.append(note)
    noteTimer = window.setTimeout(() => note?.remove(), UNDO_MS)
  }

  /** 바로 지우지 않고 잠깐 되돌릴 틈을 준다. */
  function remove(k: Kept) {
    undoing()
    k.paper.settle()
    kept = kept.filter((o) => o !== k)
    k.paper.el.remove()
    k.paper.tab.remove()
    const finish = () => {
      clearTimeout(timer)
      undoing = () => {}
      k.paper.close()
      removeSheet(k.paper.sheet).catch(console.error)
    }
    const timer = window.setTimeout(finish, UNDO_MS)
    undoing = finish
    notice('AI 필기를 지웠어요.', '되돌리기', () => {
      clearTimeout(timer)
      undoing = () => {}
      kept.push(k)
      join(k)
      arrange()
    })
  }

  /** 머리를 끌어 옮긴다. 오른쪽 끝까지 끌면 옆으로 치운다. */
  function grip(k: Kept) {
    const { el, sheet } = k.paper, head = el.querySelector('header')!
    head.onpointerdown = (e) => {
      if ((e.target as Element).closest('button') || !desk || narrow()) return
      const d = desk, from = el.getBoundingClientRect(), host = d.el.getBoundingClientRect()
      head.setPointerCapture(e.pointerId)
      el.classList.add('held')
      let moved = false
      head.onpointermove = (m) => {
        if (!moved && Math.hypot(m.clientX - e.clientX, m.clientY - e.clientY) < 5) return
        moved = true
        const v = d.view(), x = from.x - host.x + m.clientX - e.clientX, y = Math.max(4, Math.min(d.size().h - HEADER, from.y - host.y + m.clientY - e.clientY))
        sheet.state = 'open'
        sheet.place = k.at = { x: (x - v.x) / v.s, y: (y - v.y) / v.s - (d.top(sheet.pageId) ?? 0) }
        el.classList.toggle('edge', m.clientX > host.right - 36)
        arrange()
      }
      head.onpointerup = head.onpointercancel = (m) => {
        head.onpointermove = head.onpointerup = head.onpointercancel = null
        el.classList.remove('held')
        if (!moved) return
        if (el.classList.contains('edge') && m.type === 'pointerup') {
          sheet.state = 'side'
          sheet.place = k.at = null
          arrange(k)
        }
        el.classList.remove('edge')
        keepState(k)
      }
    }
  }

  const join = (k: Kept) => { desk?.el.append(k.paper.tab, k.paper.el) }
  const sameStep = (id: string) => (writing?.paper.sheet.id === id ? writing : null)

  return {
    /** 대본의 sheet 단계. 질문한 줄 옆에 종이를 편다. */
    begin({ id, title, region }: Extract<Step, { do: 'sheet' }>, askId: string, clock: Clock) {
      clearTimeout(pictures)
      let k = kept.find((o) => o.paper.sheet.id === id) ?? null
      if (!k) {
        k = make({ id, noteId: region.noteId, pageId: region.pageId, askId, title, anchor: region.box, state: 'open', place: null, pieces: [], items: [], h: 150, at: Date.now() })
        kept.push(k)
        join(k)
      }
      writing = k
      k.paper.el.classList.add('busy')
      k.paper.begin(clock)
      open(k)
    },
    put: ({ sheet, at, piece }: Extract<Step, { do: 'put' }>) => sameStep(sheet)?.paper.put(at, piece),
    fill: ({ sheet, at, file }: Extract<Step, { do: 'fill' }>) => kept.concat(writing ?? []).find((k) => k.paper.sheet.id === sheet)?.paper.fill(at, file),
    fold({ sheet }: Extract<Step, { do: 'fold' }>) {
      const k = sameStep(sheet)
      if (k) fold(k)
    },
    point: ({ sheet, at, text, style }: Extract<Step, { do: 'point' }>) => sameStep(sheet)?.paper.point(at, text, style),
    /** 설명이 끝났거나 중단됐다. 쓴 것이 없으면 종이를 거둔다. */
    finish() {
      const k = writing
      if (!k) return
      writing = null
      k.paper.settle()
      k.paper.el.classList.remove('busy')
      if (k.paper.empty) {
        kept = kept.filter((o) => o !== k)
        return k.paper.close()
      }
      store(k.paper.sheet)
      if (!desk) return k.paper.close()
      arrange(k)
      if (k.paper.waiting.length) pictures = window.setTimeout(() => { for (const at of k.paper.waiting) k.paper.fill(at, null) }, PICTURE_MS)
    },
    get low() { return low },
    get writing() { return !!writing },
    /** 펼친 종이가 차지한 자리(화면 좌표). 말풍선이 피해서 놓인다. */
    boxes: (): Box[] => kept.flatMap((k) => (k.shown && !k.paper.el.hidden && k.box ? [k.box] : [])),
    attach(next: Desk) {
      desk = next
      let open_ = true
      kept = writing && writing.paper.sheet.noteId === next.note.id ? [writing] : []
      kept.forEach(join)
      listSheets(next.note.id).then((list) => {
        if (!open_) return
        for (const sheet of list) {
          if (kept.some((k) => k.paper.sheet.id === sheet.id)) continue
          // 노트를 다시 열 때는 접어 둔다. 학생의 종이부터 보여야 한다.
          const k = make({ ...sheet, state: sheet.state === 'side' ? 'side' : 'folded' })
          kept.push(k)
          join(k)
        }
        arrange()
      }).catch(console.error)
      const stop = next.watch(() => {
        // 쪽을 넘기면 펼쳐 둔 종이를 접는다.
        for (const k of kept) {
          if (!k.shown || k === writing || k.paper.sheet.state !== 'open' || next.top(k.paper.sheet.pageId) === undefined) continue
          const line = lineOf(next, k.paper.sheet), { h } = next.size()
          if (line.y > h * 1.4 || line.y + line.h < -h * 0.4) fold(k)
        }
        arrange()
      })
      // 쓰기 시작하면 접어서 자리를 내준다. 옆으로 치운 것은 보면서 쓸 수 있게 둔다.
      let from: { x: number; y: number } | null = null
      const down = (e: PointerEvent) => { from = e.pointerType === 'touch' ? null : { x: e.clientX, y: e.clientY } }
      const move = (e: PointerEvent) => {
        if (!from || !e.buttons || !next.busy() || Math.hypot(e.clientX - from.x, e.clientY - from.y) < 8) return
        from = null
        for (const k of kept) if (k.shown && k !== writing && k.paper.sheet.state === 'open') fold(k)
      }
      next.el.addEventListener('pointerdown', down, { capture: true, passive: true })
      next.el.addEventListener('pointermove', move, { capture: true, passive: true })
      leave = () => {
        open_ = false
        undoing()
        stop()
        note?.remove()
        clearTimeout(pictures)
        next.el.removeEventListener('pointerdown', down, { capture: true })
        next.el.removeEventListener('pointermove', move, { capture: true })
        for (const k of kept) {
          if (k === writing) {
            k.paper.el.remove()
            k.paper.tab.remove()
            continue
          }
          for (const at of k.paper.waiting) k.paper.fill(at, null)
          k.paper.close()
        }
        kept = []
        desk = null
      }
    },
    detach: () => leave(),
  }
}
export type Shelf = ReturnType<typeof createShelf>
