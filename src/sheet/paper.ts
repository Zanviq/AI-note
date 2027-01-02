import type { MarkStyle, Piece, Sheet } from '../../shared/agent.ts'
import { BLANK_HAND, knows, loadHand, type Hand } from '../hand/index.ts'
import { PAGE_W, bounds, fileUrl, isStroke, onPicture, type Item, type Stroke } from '../ink.ts'
import { calm } from '../motion.ts'
import { createClock, type Clock } from '../tutor/clock.ts'
import type { Desk } from '../tutor/desk.ts'
import { createLayer, type Drawn } from '../tutor/layer.ts'
import { inkTime, markStrokes } from '../tutor/marks.ts'
import { createScribe } from '../tutor/scribe.ts'
import { icon } from '../icons.ts'
import { esc, menu } from '../ui.ts'
import { compose, findSaid, type Composed } from './compose.ts'

/** 비서의 연필색. 학생의 먹과 갈린다(DESIGN.md의 --pencil). 형광펜은 회색 띠로 긋는다. */
const PENCIL = '#62666d', INK = '#121315', BAND = '#c9ccd1'
const TOP = 34, BETWEEN = 46, FOOT = 40
/** 획에 적힌 시간(사람이 쓰는 빠르기)에서 얼마나 빨리 쓰는지. 한 조각은 길어도 이만큼(ms)만 걸린다. */
const QUICK = 0.16, LONGEST = 9000

export const HEADER = 45, FOOTER = 45

const svg = (d: string) => `<svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`
const ICON = {
  again: svg('<path d="M5 12a7 7 0 1 0 2.2-5.1"/><path d="M4.5 4.5V8H8"/>'),
  fold: svg('<path d="M4.5 12h15"/>'),
  tab: svg('<path d="M4 7h16M4 12h11M4 17h7"/>'),
}
export type Deed = 'fold' | 'dock' | 'take' | 'replay' | 'remove'

/** 쓰는 데 걸리는 시간. 획 사이를 건너는 시간도 어림해 넣는다. */
const paceOf = (strokes: Stroke[]) => strokes.reduce((ms, s) => ms + Math.max(20, s.points.at(-1)![3]) + 70, 0) * QUICK

async function myHand(): Promise<Hand> {
  const hand = await Promise.race([loadHand(), new Promise<Hand>((done) => setTimeout(done, 250, BLANK_HAND))])
  const mine = knows(hand) ? hand : BLANK_HAND
  return { ...mine, look: { ...mine.look, kind: undefined, width: 4 } } // 종이가 작게 보이므로 가늘면 흐리다
}

/** AI 필기 종이 한 장. 어디에 놓을지는 shelf.ts가 정하고, 여기서는 쓰고 보여 주기만 한다. */
export function createPaper(sheet: Sheet, { deed, grown, save }: { deed(name: Deed): void; /** 종이가 길어졌다 */ grown(): void; save(): void }) {
  const el = document.createElement('section')
  el.className = 'aisheet'
  el.ariaLabel = `AI 필기: ${sheet.title}`
  el.innerHTML = `<header><i></i><strong>${esc(sheet.title)}</strong>
      <button type="button" class="icon" data-deed="replay" aria-label="다시 보기" title="다시 보기">${ICON.again}</button>
      <button type="button" class="icon" data-more aria-label="더 보기" title="더 보기">${icon('more')}</button>
      <button type="button" class="icon" data-deed="fold" aria-label="접기" title="접기">${ICON.fold}</button></header>
    <div class="aisheet-scroll" tabindex="0" aria-label="AI가 쓴 필기"><div class="aisheet-page"></div></div>
    <footer><button type="button" data-deed="take">노트에 붙이기</button><button type="button" data-deed="fold">접어 두기</button></footer>`
  const scroll = el.querySelector<HTMLElement>('.aisheet-scroll')!, sheetPage = el.querySelector<HTMLElement>('.aisheet-page')!
  const tab = Object.assign(document.createElement('button'), { type: 'button', className: 'aisheet-tab', title: `AI 필기: ${sheet.title}`, ariaLabel: `AI 필기 펴기: ${sheet.title}`, innerHTML: `${ICON.tab}<span>${esc(sheet.title)}</span>` })
  el.onclick = (e) => {
    const name = (e.target as Element).closest<HTMLElement>('[data-deed]')?.dataset.deed
    if (name) deed(name as Deed)
    const more = (e.target as Element).closest('[data-more]')
    if (more) menu(more, [
      { label: sheet.state === 'side' ? '질문한 줄 옆으로' : '화면 옆으로 치우기', run: () => deed('dock') },
      { label: '지우기', danger: true, run: () => deed('remove') },
    ])
  }

  // ---- 펜이 올라가는 종이 ----
  const page = { id: sheet.id, h: sheet.h }
  let s = 0.42
  const desk: Desk = {
    note: { id: sheet.id, title: sheet.title, pages: [page] }, el: sheetPage,
    size: () => ({ w: PAGE_W * s, h: page.h * s }), view: () => ({ x: 0, y: 0, s }), clamp: (v) => v, setView() {},
    top: () => 0, items: () => sheet.items, picture: () => undefined, warm() {}, busy: () => false, watch: () => () => {}, keep() {},
  }
  const layer = createLayer(desk)
  const wrap = (item: Item): Drawn => ({ noteId: sheet.id, pageId: sheet.id, item, dark: false })
  let drawn = sheet.items.map(wrap)
  let live: Drawn | null = null
  let clock: Clock = createClock()
  let turn = 0
  /** 지금 쓰는 조각에서 아직 안 그은 것 */
  let rest: Item[] = []
  let own = true // 학생이 종이를 직접 밀어 보는 중
  const paint = () => layer.paint(live ? [...drawn, live] : drawn)
  const scribe = createScribe({ clock: () => clock, layer: () => layer, live: (next) => { live = next }, done: (d) => add(d.item), paint })
  function add(item: Item) {
    drawn.push(wrap({ ...item, at: drawn.length }))
    rest = rest.filter((r) => r !== item)
  }
  const sync = () => { sheet.items = drawn.map((d) => d.item) }

  function resize(h: number) {
    sheet.h = page.h = Math.max(120, Math.round(h))
    sheetPage.style.height = `${page.h * s}px`
    paint()
    grown()
  }
  for (const name of ['wheel', 'pointerdown']) scroll.addEventListener(name, () => { own = true }, { passive: true })
  /** 쓰는 자리가 보이게 종이를 민다. */
  function follow(items: Item[]) {
    if (own || !items.length) return
    const bottom = Math.max(...items.map((i) => { const b = bounds(i); return b.y + b.h })) * s + 24
    if (bottom > scroll.scrollTop + scroll.clientHeight) scroll.scrollTo({ top: bottom - scroll.clientHeight, behavior: calm() ? 'auto' : 'smooth' })
  }
  async function pen(strokes: Stroke[], ms: number) {
    follow(strokes)
    await scribe.scribble(desk, page, strokes, ms, false)
  }

  // ---- 조각 ----
  const made = new Map<number, Composed>()
  const files = new Map<number, string | null>()
  let bottom = 0, writing = false, current = -1

  async function put(at: number, piece: Piece) {
    const me = turn
    writing = true
    current = at
    own = false
    const hand = await myHand()
    if (me !== turn) return
    const now = compose(piece, { hand, color: PENCIL, strong: INK, page: sheet.id }, bottom ? bottom + BETWEEN : TOP)
    made.set(at, now)
    sheet.pieces.push(piece)
    bottom = now.bottom
    rest = now.groups.flatMap((g) => [...g.strokes, ...g.typed])
    resize(bottom + FOOT)
    const raw = now.groups.reduce((ms, g) => ms + paceOf(g.strokes), 0), k = Math.min(1, LONGEST / (raw || 1))
    for (const group of now.groups) {
      if (group.strokes.length) await pen(group.strokes, Math.max(160, paceOf(group.strokes) * k))
      for (const text of group.typed) {
        await clock.tween(calm() ? 0 : 300)
        add(text)
      }
      paint()
      if (me !== turn) return
    }
    writing = false
    if (files.has(at)) await picture(at)
    for (const [i, file] of files) if (file === null) await picture(i)
    sync()
    save()
  }

  /** 그림이 오면 칸을 바꿔 끼우고, 못 만들었으면 칸을 없애고 아래를 당긴다. */
  async function picture(at: number) {
    const piece = made.get(at), file = files.get(at), slot = piece?.slot
    if (!slot || file === undefined || (writing && (file === null || at === current))) return // 쓰는 중에는 움직이지 않는다
    files.delete(at)
    delete piece.slot
    const frame = new Set(piece.groups[0].strokes.map((stroke) => stroke.id))
    const unframe = () => { drawn = drawn.filter((d) => !frame.has(d.item.id)) }
    if (file) {
      const img = Object.assign(new Image(), { src: fileUrl(file) })
      const ok = await img.decode().then(() => true, () => false)
      if (ok) {
        const k = Math.min(slot.w / img.naturalWidth, slot.h / img.naturalHeight), w = img.naturalWidth * k, h = img.naturalHeight * k
        unframe()
        drawn.push(wrap({ id: `${sheet.id}-${at}-image`, page: sheet.id, at: drawn.length, by: 'tutor', tool: 'image', x: slot.x + (slot.w - w) / 2, y: slot.y + (slot.h - h) / 2, w, h, file }))
        paint()
        if (!writing) { sync(); save() }
        return
      }
      piece.slot = slot
      files.set(at, null)
      return picture(at)
    }
    const up = slot.h + 20
    const lift = (item: Item): Item => (isStroke(item) ? { ...item, points: item.points.map(([x, y, p, ms]) => [x, y - up, p, ms]) } : { ...item, y: item.y - up })
    unframe()
    drawn = drawn.map((d) => (bounds(d.item).y > slot.y ? wrap(lift(d.item)) : d))
    for (const other of made.values()) {
      for (const said of other.said) if (said.box.y > slot.y) said.box = { ...said.box, y: said.box.y - up }
      if (other.slot && other.slot.y > slot.y) other.slot = { ...other.slot, y: other.slot.y - up }
    }
    bottom -= up
    resize(bottom + FOOT)
    sync()
    save()
  }

  /** 쓰던 것을 그 자리에서 마무리한다. 반만 그린 그림을 남기지 않는다. */
  function settle() {
    turn++
    clock.stop()
    live = null
    for (const item of [...rest]) add(item)
    rest = []
    writing = false
    scribe.hidePen()
    sync()
    paint()
  }

  // 종이가 커지거나 아래 단추가 생겨도 방금 쓴 곳이 보이게 한다.
  const sizes = new ResizeObserver(() => { if (writing || !own) follow(drawn.slice(-1).map((d) => d.item)) })
  sizes.observe(scroll)
  const redraw = () => paint()
  onPicture.add(redraw)

  return {
    el, tab, sheet, scroll, settle, put,
    get empty() { return !drawn.length },
    get waiting() { return [...made].filter(([, m]) => m.slot).map(([at]) => at) },
    /** 대본을 처음부터 다시 쓸 준비 */
    begin(next: Clock) {
      settle()
      clock = next
      drawn = []
      made.clear()
      files.clear()
      sheet.pieces = []
      bottom = 0
      scroll.scrollTop = 0
      sync()
      resize(150)
    },
    fill(at: number, file: string | null) {
      files.set(at, file)
      return picture(at)
    },
    async point(at: number, text: string, style: MarkStyle) {
      const box = findSaid(made.get(at)?.said ?? [], text, await myHand())
      if (!box) return
      const strokes = markStrokes(style, box, page).map((stroke, i): Stroke => ({ ...stroke, color: stroke.tool === 'marker' ? BAND : PENCIL, id: `${sheet.id}-p${drawn.length}-${i}` }))
      rest = [...strokes]
      follow(strokes)
      await scribe.ink(desk, page, strokes, inkTime(strokes), false)
      sync()
      save()
    },
    /** AI를 부르지 않고, 저장한 필기를 처음부터 다시 쓴다. */
    async replay() {
      settle()
      const me = turn, all = drawn.map((d) => d.item)
      clock = createClock()
      drawn = []
      rest = all
      own = false
      scroll.scrollTo({ top: 0 })
      paint()
      // 아이디의 앞부분이 같으면 한 조각이다. 조각마다 숨을 고른다.
      const pieceOf = (item: Item) => item.id.slice(0, item.id.lastIndexOf('-'))
      const groups: Item[][] = []
      for (const item of all) {
        const last = groups.at(-1)
        if (last && isStroke(item) && isStroke(last[0]) && pieceOf(item) === pieceOf(last[0])) last.push(item)
        else groups.push([item])
      }
      for (const group of groups) {
        const strokes = group.filter(isStroke), ms = paceOf(strokes)
        if (strokes.length) await pen(strokes, Math.max(200, Math.min(LONGEST, ms)))
        else {
          follow(group)
          await clock.tween(calm() ? 0 : 400)
          add(group[0])
          paint()
        }
        if (me !== turn) return
      }
      settle()
    },
    /** 보이는 폭(px)에 맞춘다. */
    width(w: number) {
      if (s === w / PAGE_W) return
      s = w / PAGE_W
      sheetPage.style.height = `${page.h * s}px`
      paint()
    },
    /** 다 보이려면 드는 높이(px) */
    get tall() { return HEADER + page.h * s + (el.classList.contains('busy') ? 0 : FOOTER) },
    close() {
      turn++
      clock.stop()
      onPicture.delete(redraw)
      sizes.disconnect()
      layer.close()
      el.remove()
      tab.remove()
    },
  }
}
export type Paper = ReturnType<typeof createPaper>
