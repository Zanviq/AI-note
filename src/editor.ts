import { newId, noteItems, patchNote, saveItems, upload, type Note } from './api.ts'
import { exportNote } from './export.ts'
import { joinTutor } from './hand/join.ts'
import { teachHand } from './hand/teach.ts'
import { icon } from './icons.ts'
import {
  LINE_HEIGHT, PAGE_H, PAGE_W, bounds, caught, clipTo, drawItem, drawPage, fileUrl, hits, isStroke, onPicture, pageAt, pageTops,
  shifted, union, within, type Box, type Item, type Page, type Picture, type Point, type Shift, type Spot, type Stroke, type TextBox,
} from './ink.ts'
import { foreseeSettings } from './foresee/index.ts'
import { MOVE, between, calm, glide as glideOf, leave } from './motion.ts'
import { openPdf, type Pdf } from './pdf.ts'
import { list, onLeave, recent, remember } from './seen.ts'
import { tidy } from './shape.ts'
import { dropTab, keepTab, openTabs } from './tabs.ts'
import { token } from './tokens.ts'
import { createToolbar } from './toolbar.ts'
import { attachTutor } from './tutor/index.ts'
import { askName, busy, esc, menu } from './ui.ts'
import { HEAD, MAX_ZOOM, MIN_ZOOM, clampView, fitScale, nextZoom, toDocument, zoomAt, type View } from './view.ts'

type Change = { add: Item[]; remove: Item[] }
/** 지금 쓰고 있는 포인터 하나 */
type Action = {
  id: number
  type: string
  kind: 'draw' | 'erase' | 'lasso' | 'text' | 'move' | 'scale' | 'ask' | 'none'
  page: number
  start: Spot
  spot: Spot
  startedAt: number
  /** 처음 닿은 곳에서 가장 멀리 벗어난 거리(화면 px) */
  travel: number
  stroke?: Stroke
  straight?: boolean
  /** 펜을 멈춘 자리. 잠깐 그대로 있으면 반듯한 도형으로 바꾼다. */
  rest?: { spot: Spot; timer: number }
  tidied?: boolean
  erased: Item[]
  loop: Spot[]
}
type Selection = { page: number; items: Item[]; box: Box; shift?: Shift }

/** 펜을 뗀 직후에 닿는 손은 손바닥으로 본다. */
const PALM_MS = 500
const TAP = 8
const HOLD_MS = 500
const THUMB = 0.2

/** 탭을 오갈 때 보던 자리를 기억한다. */
const places = new Map<string, { view: View; fit: number }>()

export async function openEditor(root: HTMLElement, note: Note, fail: (error: unknown, message?: string) => void) {
  const items = new Map<string, Item[]>()
  for (const item of await noteItems(note.id)) items.set(item.page, [...(items.get(item.page) ?? []), item])
  for (const list of items.values()) list.sort((a, b) => a.at - b.at)
  const on = (page: Page) => items.get(page.id) ?? []
  keepTab(note)

  const INK = token('--ink'), DESK = token('--desk')
  root.innerHTML = `
    <div class="editor">
      <header class="bar">
        <a class="icon" href="#${list.place}" aria-label="문서 목록으로">${icon('back')}</a>
        <nav class="tabs" aria-label="열린 문서"></nav>
        <button type="button" class="icon" data-do="undo" aria-label="실행 취소" title="실행 취소">${icon('undo')}</button>
        <button type="button" class="icon" data-do="redo" aria-label="다시 실행" title="다시 실행">${icon('redo')}</button>
        <button type="button" class="icon" data-do="pages" aria-label="쪽 목록" title="쪽 목록">${icon('pages')}</button>
        <button type="button" class="icon" data-do="more" aria-label="더 보기" title="더 보기">${icon('more')}</button>
      </header>
      <div class="desk">
        <div class="paper">
          <canvas></canvas>
          <canvas role="img" aria-label="필기하는 종이"></canvas>
          <div class="selection" hidden>
            <button type="button" data-do="copy">복제</button>
            <button type="button" data-do="delete" class="danger">삭제</button>
          </div>
          <div class="toolbar" role="toolbar" aria-label="필기 도구"></div>
        </div>
        <aside class="panel" aria-label="쪽 목록" hidden>
          <header><h2>쪽</h2><button type="button" class="add" data-do="add-page">${icon('plus')}쪽 추가</button><button type="button" class="icon" data-do="pages" aria-label="닫기">${icon('close')}</button></header>
          <ol></ol>
        </aside>
      </div>
      <footer class="bar foot">
        <button type="button" class="icon" data-do="prev" aria-label="이전 쪽" title="이전 쪽">${icon('up')}</button>
        <button type="button" class="count" data-do="pages" title="쪽 목록"></button>
        <button type="button" class="icon" data-do="next" aria-label="다음 쪽" title="다음 쪽">${icon('down')}</button>
        <span></span>
        <button type="button" class="icon" data-do="zoom-out" aria-label="축소" title="축소">${icon('minus')}</button>
        <button type="button" class="zoom" data-do="zoom" title="배율 고르기"></button>
        <button type="button" class="icon" data-do="zoom-in" aria-label="확대" title="확대">${icon('plus')}</button>
      </footer>
    </div>`

  const $ = <T extends HTMLElement>(selector: string) => root.querySelector<T>(selector)!
  const paper = $('.paper')
  const [base, live] = root.querySelectorAll('canvas')
  const baseCtx = base.getContext('2d')!
  const liveCtx = live.getContext('2d')!
  const selectionBar = $('.selection')
  const count = $('.count')
  const percent = $('.zoom')
  const panel = $('.panel')

  let tops = pageTops(note.pages)
  let size = { w: 0, h: 0 }
  let view: View = { x: 0, y: HEAD, s: 1 }
  let dpr = 1
  let frame = 0
  let fling = 0
  let action: Action | null = null
  let selection: Selection | null = null
  let editing: { box: TextBox; old?: TextBox; area: HTMLTextAreaElement } | null = null
  let lastPen = -Infinity
  let lastDot = { spot: { x: 0, y: 0 }, at: -Infinity }
  let speed = { x: 0, y: 0, at: 0 }
  let pdf: Pdf | undefined
  let closed = false
  const touches = new Map<number, Spot>()
  const watchers = new Set<() => void>()
  let tapStart: { spot: Spot; at: number } | null = null
  const undo: Change[] = []
  const redo: Change[] = []

  const bar = createToolbar($('.toolbar'), {
    change() {
      tutor.taps.flush()
      if (bar.tools.active !== 'lasso') select(null)
      paper.classList.toggle('asking', bar.tools.active === 'ask')
      tutor.hint(bar.tools.active === 'ask' ? '궁금한 글을 한 번 누르거나 둘러 그려 보세요.' : '')
      commitText()
      redraw()
    },
    image: pickPicture,
    clearPage() {
      const gone = on(note.pages[here()])
      if (gone.length) commit({ add: [], remove: gone })
    },
  })
  const { tools } = bar

  if (note.file) {
    openPdf(fileUrl(note.file), () => redraw()).then((opened) => {
      if (closed) return opened.close()
      pdf = opened
      redraw()
      if (!panel.hidden) drawPanel()
    }).catch((error) => fail(error, 'PDF를 불러오지 못했어요. 필기는 그대로 있어요.'))
  }

  // ---- 그리기 ----
  const toPage = (ctx: CanvasRenderingContext2D, page: number) =>
    ctx.setTransform(view.s * dpr, 0, 0, view.s * dpr, view.x * dpr, (view.y + tops[page] * view.s) * dpr)

  /** 화면 가운데에 있는 쪽. 옮겨 가는 중이면 도착할 쪽 */
  const here = () => {
    const at = landing ?? view, y = (size.h / 2 - at.y) / at.s
    return Math.max(0, tops.findLastIndex((top, i) => i < note.pages.length && top <= y))
  }

  /** 옮겨 가는 중이면 도착할 화면 */
  let landing: View | null = null
  function redraw() {
    frame ||= requestAnimationFrame(paint)
  }

  /** 폭이 바뀐 종이를 옮기는 동안만 잠깐 가장자리에 맞추지 않는다. */
  let loose = false
  /** 지금 화면에서 next까지 이어서 옮긴다. */
  function glideTo(next: View, ms: number, free = false) {
    cancelAnimationFrame(fling) // 옮기던 중이면 거기서 이어 간다. 단추를 거듭 눌러도 튀지 않는다
    landing = null
    const from = view
    if (calm()) return void ((view = next), redraw())
    landing = next
    let before = 0, time = 0
    const step = (now: number) => {
      time += before ? Math.min(40, now - before) : 0
      before = now
      const k = Math.min(1, time / ms)
      view = k < 1 ? between(from, next, glideOf(k)) : next
      loose = free && k < 1
      cancelAnimationFrame(frame)
      paint()
      loose = false
      if (k < 1) fling = requestAnimationFrame(step)
      else landing = null
    }
    fling = requestAnimationFrame(step)
  }
  /** 옮기던 것이나 미끄러지던 것을 멈춘다. 옮기던 중이면 도착할 곳에 바로 둔다. */
  function settle() {
    cancelAnimationFrame(fling)
    if (!landing) return
    view = landing
    landing = null
    redraw()
  }

  function paint() {
    frame = 0
    if (!loose) view = clampView(view, size, tops.at(-1)!)
    pdf?.begin()
    baseCtx.setTransform(1, 0, 0, 1, 0, 0)
    baseCtx.fillStyle = DESK
    baseCtx.fillRect(0, 0, base.width, base.height)
    const hidden = new Set<Item | undefined>(selection?.shift ? selection.items : [])
    hidden.add(editing?.old)
    note.pages.forEach((page, i) => {
      const top = view.y + tops[i] * view.s
      if (top > size.h || top + page.h * view.s < 0) return
      toPage(baseCtx, i)
      baseCtx.fillStyle = '#0000001a' // 책상에 놓인 종이의 가장자리와 그림자
      baseCtx.fillRect(-1 / view.s, -1 / view.s, PAGE_W + 2 / view.s, page.h + 2 / view.s)
      baseCtx.fillRect(0, 0, PAGE_W, page.h + 3 / view.s)
      drawPage(baseCtx, page, on(page).filter((item) => !hidden.has(item)), note.paper,
        page.pdf === undefined ? undefined : pdf?.get(page.pdf, PAGE_W * view.s * dpr))
    })
    showPlace()
    for (const b of panel.hidden ? [] : panel.querySelectorAll('.thumb')) b.ariaCurrent = String(b === panel.querySelectorAll('.thumb')[here()])
    drawLive()
    placeText()
    for (const run of watchers) run()
  }

  /** 하단바의 쪽 번호와 배율 */
  function showPlace() {
    const page = here(), zoom = view.s / fitScale(size)
    count.textContent = `${page + 1} / ${note.pages.length}`
    count.ariaLabel = `${note.pages.length}쪽 중 ${page + 1}쪽, 쪽 목록`
    percent.textContent = `${Math.round(zoom * 100)}%`
    percent.ariaLabel = `배율 ${percent.textContent}, 고르기`
    const end = clampView({ ...view, y: -Infinity }, size, tops.at(-1)!).y
    $<HTMLButtonElement>('[data-do=prev]').disabled = view.y > HEAD - 1
    $<HTMLButtonElement>('[data-do=next]').disabled = page === note.pages.length - 1 || view.y < end + 1
    $<HTMLButtonElement>('[data-do=zoom-out]').disabled = zoom < MIN_ZOOM + 0.005
    $<HTMLButtonElement>('[data-do=zoom-in]').disabled = zoom > MAX_ZOOM - 0.005
  }

  function drawOnPage(ctx: CanvasRenderingContext2D, item: Item, page: number, cache: boolean) {
    ctx.save()
    toPage(ctx, page)
    clipTo(ctx, note.pages[page])
    drawItem(ctx, item, cache)
    ctx.restore()
  }

  /** 아직 정해지지 않은 것(쓰는 중인 획, 올가미, 고른 것)은 위쪽 캔버스에만 그린다. */
  function drawLive() {
    const ctx = liveCtx
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.clearRect(0, 0, live.width, live.height)
    if (tutor.taps.held) drawOnPage(ctx, tutor.taps.held, note.pages.findIndex((p) => p.id === tutor.taps.held!.page), false)
    if (action?.stroke) drawOnPage(ctx, action.stroke, action.page, false)
    const thin = 1.5 / view.s
    ctx.strokeStyle = INK
    ctx.lineWidth = thin
    if (action?.kind === 'lasso' || action?.kind === 'ask') {
      toPage(ctx, action.page)
      ctx.setLineDash([thin * 4, thin * 3])
      ctx.beginPath()
      for (const { x, y } of action.loop) ctx.lineTo(x, y)
      ctx.stroke()
    }
    selectionBar.hidden = !selection || !!selection.shift
    if (selection) {
      const { page, shift, items: chosen, box } = selection
      toPage(ctx, page)
      ctx.save()
      if (shift) {
        clipTo(ctx, note.pages[page])
        ctx.translate(shift.x + shift.dx, shift.y + shift.dy)
        ctx.scale(shift.k, shift.k)
        ctx.translate(-shift.x, -shift.y)
        for (const item of chosen) drawItem(ctx, item)
      }
      ctx.setLineDash([thin * 4, thin * 3])
      ctx.strokeRect(box.x, box.y, box.w, box.h)
      ctx.setLineDash([])
      ctx.fillStyle = INK
      ctx.beginPath()
      ctx.arc(box.x + box.w, box.y + box.h, (7 / view.s) / (shift?.k ?? 1), 0, Math.PI * 2)
      ctx.fill()
      ctx.restore()
      const left = view.x + (box.x + box.w / 2) * view.s, top = view.y + (tops[page] + box.y) * view.s
      selectionBar.style.left = `${Math.max(70, Math.min(size.w - 70, left))}px`
      selectionBar.style.top = `${Math.max(HEAD, Math.min(size.h - 60, top - 56))}px`
    }
    ctx.setLineDash([])
  }

  // ---- 바꾸기, 되돌리기 ----
  function apply({ add, remove }: Change) {
    for (const item of remove) items.set(item.page, (items.get(item.page) ?? []).filter((other) => other !== item))
    for (const item of add) items.set(item.page, [...(items.get(item.page) ?? []), item].sort((a, b) => a.at - b.at))
    const only = add.length === 1 && !remove.length ? add[0] : undefined
    // 획 하나를 더할 때 종이 전체를 다시 그리면 글이 많은 쪽에서 펜이 밀린다.
    if (only && only === items.get(only.page)!.at(-1) && !frame) {
      drawOnPage(baseCtx, only, note.pages.findIndex((p) => p.id === only.page), true)
    } else redraw()
    saveItems(note.id, add, remove).catch(fail)
    for (const id of new Set([...add, ...remove].map((item) => item.page))) drawThumb(id)
  }

  function commit(change: Change) {
    apply(change)
    undo.push(change)
    redo.length = 0
    showHistory()
    // 마지막 쪽에 쓰기 시작하면 다음 빈 쪽을 준비한다.
    const last = note.pages.at(-1)!
    if (!note.file && change.add.some((item) => item.page === last.id)) setPages([...note.pages, { id: newId(), h: PAGE_H }])
  }

  function step(from: Change[], to: Change[]) {
    commitText()
    tutor.taps.flush()
    const change = action ? undefined : from.pop()
    if (!change) return
    select(null)
    const back = { add: change.remove, remove: change.add }
    apply(back)
    to.push(back)
    showHistory()
  }

  function showHistory() {
    $<HTMLButtonElement>('[data-do=undo]').disabled = !undo.length
    $<HTMLButtonElement>('[data-do=redo]').disabled = !redo.length
  }

  function select(next: Selection | null) {
    if (!next && !selection) return
    selection = next
    redraw()
  }
  const selectItems = (page: number, chosen: Item[]) =>
    select(chosen.length ? { page, items: chosen, box: union(chosen.map(bounds)) } : null)

  // ---- 글자 ----
  function startText(page: number, at: Spot) {
    const old = on(note.pages[page]).findLast((item): item is TextBox => item.tool === 'text' && within(bounds(item), at, 6))
    const x = Math.min(at.x, PAGE_W - 160)
    const box: TextBox = old ?? {
      id: newId(), page: note.pages[page].id, at: Date.now(), tool: 'text', text: '',
      x: Math.round(x), y: Math.round(at.y - tools.text.size * 0.7), w: PAGE_W - 40 - Math.round(x), ...tools.text,
    }
    const area = document.createElement('textarea')
    area.value = box.text
    area.maxLength = 20_000
    area.ariaLabel = '글자'
    area.style.color = box.color
    area.style.lineHeight = String(LINE_HEIGHT)
    area.oninput = placeText
    area.onblur = commitText
    area.onkeydown = (e) => { if (e.key === 'Escape') area.blur() }
    paper.append(area)
    editing = { box, old, area }
    placeText()
    area.focus({ preventScroll: true })
    redraw()
  }

  function placeText() {
    if (!editing) return
    const { box, area } = editing
    const page = note.pages.findIndex((p) => p.id === box.page)
    area.style.left = `${view.x + box.x * view.s}px`
    area.style.top = `${view.y + (tops[page] + box.y) * view.s}px`
    area.style.width = `${box.w * view.s}px`
    area.style.fontSize = `${box.size * view.s}px`
    area.style.height = '0'
    area.style.height = `${area.scrollHeight}px`
  }

  function commitText() {
    if (!editing) return
    const { box, old, area } = editing
    editing = null
    const text = area.value.trimEnd()
    area.remove()
    redraw()
    if (text === (old?.text ?? '')) return
    commit({ add: text ? [{ ...box, text }] : [], remove: old ? [old] : [] })
  }

  // ---- 사진 ----
  function pickPicture() {
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = 'image/png,image/jpeg,image/webp,image/gif'
    input.onchange = () => {
      const file = input.files?.[0]
      if (file) addPicture(file).catch((error) => fail(error, '사진을 넣지 못했어요. PNG, JPG, WebP, GIF만 넣을 수 있어요.'))
    }
    input.click()
  }
  async function addPicture(file: File) {
    const index = here()
    const page = note.pages[index]
    const bitmap = await createImageBitmap(file)
    const k = Math.min(1, (PAGE_W * 0.6) / bitmap.width, (page.h * 0.6) / bitmap.height)
    const w = Math.round(bitmap.width * k), h = Math.round(bitmap.height * k)
    bitmap.close()
    const name = await upload(file)
    if (closed || !note.pages.includes(page)) return
    const middle = (size.h / 2 - view.y) / view.s - tops[index] - h / 2
    const picture: Picture = {
      id: newId(), page: page.id, at: Date.now(), tool: 'image', file: name, w, h,
      x: (PAGE_W - w) / 2, y: Math.round(Math.max(20, Math.min(page.h - h - 20, middle))),
    }
    commit({ add: [picture], remove: [] })
    bar.use('lasso')
    selectItems(index, [picture])
  }

  // ---- 펜 ----
  const spotOf = (e: MouseEvent): Spot => {
    const rect = live.getBoundingClientRect()
    return { x: e.clientX - rect.left, y: e.clientY - rect.top }
  }
  const onPage = (spot: Spot, page: number): Spot => {
    const { x, y } = toDocument(view, spot)
    return { x, y: y - tops[page] }
  }
  const round = (n: number, digits: number) => Math.round(n * 10 ** digits) / 10 ** digits

  function pointOf(e: PointerEvent, a: Action): Point {
    const { x, y } = onPage(spotOf(e), a.page)
    return [round(x, 1), round(y, 1), e.pointerType === 'pen' ? round(e.pressure, 3) : 0.5, Math.max(0, Math.round(e.timeStamp - a.startedAt))]
  }

  /** 고른 것의 손잡이나 안쪽을 잡았는지 */
  function grab(spot: Spot): 'move' | 'scale' | null {
    if (!selection) return null
    const at = onPage(spot, selection.page)
    const { box } = selection
    if (Math.hypot(at.x - box.x - box.w, at.y - box.y - box.h) * view.s < 22) return 'scale'
    return within(box, at, 10 / view.s) ? 'move' : null
  }

  function erase(a: Action, from: Spot, to: Spot) {
    const radius = tools.eraser / 2
    const steps = Math.ceil(Math.hypot(to.x - from.x, to.y - from.y) / (radius * view.s)) || 1
    for (let i = 1; i <= steps; i++) {
      const at = toDocument(view, { x: from.x + ((to.x - from.x) * i) / steps, y: from.y + ((to.y - from.y) * i) / steps })
      const index = pageAt(at.x, at.y, tops)
      if (index < 0) continue
      const page = note.pages[index]
      const hit = on(page).filter((item) => isStroke(item) && hits(item, at.x, at.y - tops[index], radius))
      if (!hit.length) continue
      a.erased.push(...hit)
      items.set(page.id, on(page).filter((item) => !hit.includes(item)))
      redraw()
    }
  }

  function begin(e: PointerEvent) {
    const spot = spotOf(e)
    tutor.taps.down(spot, e.timeStamp)
    const at = toDocument(view, spot)
    const page = pageAt(at.x, at.y, tops)
    const a: Action = { id: e.pointerId, type: e.pointerType, kind: 'none', page, start: spot, spot, startedAt: e.timeStamp, travel: 0, erased: [], loop: [] }
    action = a
    if (editing) return commitText() // 글자를 쓰다가 바깥을 누르면 마치기만 한다
    const grabbed = grab(spot)
    const used = e.buttons & 32 ? 'eraser' : tools.active // 32: 펜 뒤쪽 지우개
    if (grabbed && used !== 'eraser') {
      a.kind = grabbed
      return
    }
    select(null)
    if (used === 'eraser') {
      a.kind = 'erase'
      return erase(a, spot, spot)
    }
    if (page < 0) return
    if (used === 'text') a.kind = 'text'
    if (used === 'lasso' || used === 'ask') {
      a.kind = used
      a.loop = [onPage(spot, page)]
    }
    if (used !== 'pen') return
    const { tool, kind, color, width, opacity, straight } = tools.pens[tools.index]
    a.kind = 'draw'
    a.straight = straight
    a.stroke = { id: newId(), page: note.pages[page].id, at: Date.now(), tool, kind, color, width, opacity, points: [pointOf(e, a)] }
    live.style.mixBlendMode = tool === 'marker' ? 'multiply' : 'normal'
    drawLive()
  }

  function waitForShape(a: Action) {
    if (!a.stroke || a.straight || a.tidied) return
    if (a.rest && Math.hypot(a.spot.x - a.rest.spot.x, a.spot.y - a.rest.spot.y) < 4) return
    clearTimeout(a.rest?.timer)
    a.rest = { spot: a.spot, timer: window.setTimeout(() => {
      const points = a === action && tidy(a.stroke!.points)
      if (!points) return
      a.stroke!.points = points
      a.tidied = true
      drawLive()
    }, HOLD_MS) }
  }

  function extend(e: PointerEvent, a: Action) {
    if (a.tidied) return
    const merged = e.getCoalescedEvents?.() ?? []
    for (const part of merged.length ? merged : [e]) {
      const spot = spotOf(part)
      if (a.stroke) {
        if (a.straight) a.stroke.points.length = 1
        a.stroke.points.push(pointOf(part, a))
      }
      if (a.kind === 'erase') erase(a, a.spot, spot)
      if (a.kind === 'lasso' || a.kind === 'ask') a.loop.push(onPage(spot, a.page))
      a.spot = spot
      a.travel = Math.max(a.travel, Math.hypot(spot.x - a.start.x, spot.y - a.start.y))
    }
    waitForShape(a)
    if ((a.kind === 'move' || a.kind === 'scale') && selection) {
      const { box, page } = selection
      const from = onPage(a.start, page), to = onPage(a.spot, page)
      const first = !selection.shift
      // 가운데가 종이 밖으로 나가면 다시 잡을 수 없으므로 막는다.
      const keep = (d: number, start: number, length: number, max: number) => Math.min(max - start - length / 2, Math.max(-start - length / 2, d))
      selection.shift = a.kind === 'move'
        ? { x: 0, y: 0, k: 1, dx: keep(to.x - from.x, box.x, box.w, PAGE_W), dy: keep(to.y - from.y, box.y, box.h, note.pages[page].h) }
        : { x: box.x, y: box.y, k: Math.max(0.1, Math.min(10, ((to.x - box.x) + (to.y - box.y)) / (box.w + box.h))), dx: 0, dy: 0 }
      if (first) redraw()
    }
    if (a.kind !== 'erase') drawLive()
  }

  /** 글자·올가미 도구로 한 곳을 톡 눌렀을 때 */
  function tap(page: number, spot: Spot) {
    const at = onPage(spot, page)
    if (tools.active === 'text') return startText(page, at)
    const item = on(note.pages[page]).findLast((i) => within(bounds(i), at, 6))
    selectItems(page, item ? [item] : [])
  }

  /** 두 번 톡 누른 것이면 가져간다. 지우개와 글자 도구에서는 누르는 것마다 하는 일이 따로 있다. */
  function tapped(a: Action, at: number) {
    if (!a.stroke && a.kind !== 'lasso' && a.kind !== 'move') return false
    tutor.pen(a.type)
    const taken = tutor.taps.up({ ...a.start, from: a.startedAt, to: at, travel: a.travel, mouse: a.type === 'mouse' }, a.stroke)
    // 마우스로 빈 곳을 더블 클릭했으면 점만 남으므로 어디를 눌러야 하는지 알린다.
    if (a.type === 'mouse' && a.travel < 4) {
      if (!taken && at - lastDot.at < 600 && Math.hypot(a.start.x - lastDot.spot.x, a.start.y - lastDot.spot.y) < 4) tutor.hint('물어보려면 글이나 손글씨 위를 눌러 주세요.')
      lastDot = { spot: a.start, at }
    }
    return taken
  }

  /** at은 뗀 시각. 없으면 떼지 않고 끝난 것이다. */
  function finish(discard = false, at?: number) {
    const a = action
    action = null
    if (!a) return
    clearTimeout(a.rest?.timer)
    if (at !== undefined && !discard && tapped(a, at)) {
      if (!a.stroke) select(null)
      live.style.mixBlendMode = 'normal'
      return drawLive()
    }
    const moved = Math.hypot(a.spot.x - a.start.x, a.spot.y - a.start.y) > TAP
    if (a.stroke && !discard) commit({ add: [a.stroke], remove: [] })
    if (a.erased.length) commit({ add: [], remove: a.erased })
    if (a.kind === 'text' && !moved && !discard) tap(a.page, a.spot)
    if (a.kind === 'ask' && at !== undefined && !discard) {
      tutor.pen(a.type)
      tutor.askAt(a.travel > TAP ? a.loop : [a.loop[0]], note.pages[a.page].id)
    }
    if (a.kind === 'lasso' && !discard) {
      const loop = union(a.loop.map((p) => ({ ...p, w: 0, h: 0 })))
      if (Math.max(loop.w, loop.h) * view.s < TAP) tap(a.page, a.spot)
      else selectItems(a.page, on(note.pages[a.page]).filter((item) => caught(item, a.loop)))
    }
    if (selection?.shift) {
      const { page, items: old, shift } = selection
      if (discard) {
        delete selection.shift
        redraw()
      } else {
        const moved = old.map((item) => shifted(item, shift))
        commit({ add: moved, remove: old })
        selectItems(page, moved)
      }
    }
    live.style.mixBlendMode = 'normal'
    drawLive()
  }

  // ---- 손가락: 한 손가락 스크롤, 두 손가락 확대 ----
  function moveTouch(e: PointerEvent, from: Spot) {
    const to = spotOf(e)
    const other = [...touches].find(([id]) => id !== e.pointerId)?.[1]
    if (other) {
      const before = Math.hypot(from.x - other.x, from.y - other.y)
      const after = Math.hypot(to.x - other.x, to.y - other.y)
      view = zoomAt(view, after / (before || 1), (from.x + other.x) / 2, (from.y + other.y) / 2, size)
      view.x += (to.x - from.x) / 2
      view.y += (to.y - from.y) / 2
      speed = { x: 0, y: 0, at: e.timeStamp }
    } else {
      view.x += to.x - from.x
      view.y += to.y - from.y
      const ms = Math.max(1, e.timeStamp - speed.at)
      speed = {
        x: speed.x * 0.4 + ((to.x - from.x) / ms) * 0.6,
        y: speed.y * 0.4 + ((to.y - from.y) / ms) * 0.6,
        at: e.timeStamp,
      }
    }
    if (tapStart && Math.hypot(to.x - tapStart.spot.x, to.y - tapStart.spot.y) > TAP) tapStart = null
    view = clampView(view, size, tops.at(-1)!)
    touches.set(e.pointerId, to)
    redraw()
  }

  function glide(last: number) {
    fling = requestAnimationFrame((now) => {
      const ms = Math.min(50, Math.max(0, now - last))
      view.x += speed.x * ms
      view.y += speed.y * ms
      speed.x *= Math.exp(-ms / 325)
      speed.y *= Math.exp(-ms / 325)
      redraw()
      if (Math.hypot(speed.x, speed.y) > 0.02) glide(now)
    })
  }

  live.onpointerdown = (e) => {
    settle()
    if (e.pointerType !== 'touch') {
      if (e.button !== 0 && !(e.buttons & 32)) return
      finish()
      touches.clear() // 먼저 닿아 있던 손은 손바닥이다
      live.setPointerCapture(e.pointerId)
      return begin(e)
    }
    if ((action && action.type !== 'touch') || e.timeStamp - lastPen < PALM_MS) return
    live.setPointerCapture(e.pointerId)
    const spot = spotOf(e)
    if ((tools.finger || tools.active === 'ask' || grab(spot)) && !action && !touches.size) return begin(e)
    if (action) {
      touches.set(action.id, action.spot)
      finish(true)
    }
    tapStart = touches.size ? null : { spot, at: e.timeStamp }
    if (tapStart) tutor.taps.down(spot, e.timeStamp)
    touches.set(e.pointerId, spot)
    speed = { x: 0, y: 0, at: e.timeStamp }
  }
  live.onpointermove = (e) => {
    if (e.pointerType === 'pen') lastPen = e.timeStamp
    if (action?.id === e.pointerId) return extend(e, action)
    const from = touches.get(e.pointerId)
    if (from) moveTouch(e, from)
  }
  live.onpointerup = live.onpointercancel = (e) => {
    if (e.pointerType === 'pen') lastPen = e.timeStamp
    if (action?.id === e.pointerId) return finish(false, e.type === 'pointerup' ? e.timeStamp : undefined)
    if (!touches.delete(e.pointerId) || touches.size) return
    if (tapStart && e.type === 'pointerup' && e.timeStamp - tapStart.at < 300) {
      if (editing) return commitText()
      const { x, y } = toDocument(view, tapStart.spot)
      const page = pageAt(x, y, tops)
      if (tools.active !== 'text') {
        tutor.pen('touch')
        if (tutor.taps.up({ ...tapStart.spot, from: tapStart.at, to: e.timeStamp, travel: 0 })) return select(null)
      }
      if (page >= 0 && (tools.active === 'text' || tools.active === 'lasso')) return tap(page, tapStart.spot)
    }
    if (e.timeStamp - speed.at < 50) glide(performance.now())
  }
  live.oncontextmenu = (e) => e.preventDefault()
  // iPad Safari가 펜을 스크롤이나 글자 선택으로 가져가지 않게 한다.
  live.addEventListener('touchstart', (e) => e.preventDefault(), { passive: false })
  live.addEventListener('wheel', (e) => {
    e.preventDefault()
    settle()
    if (action) return
    const { x, y } = spotOf(e)
    if (e.ctrlKey) view = zoomAt(view, Math.exp(-e.deltaY / 200), x, y, size)
    else {
      const unit = e.deltaMode === 1 ? 20 : 1
      view.x -= e.deltaX * unit
      view.y -= e.deltaY * unit
    }
    view = clampView(view, size, tops.at(-1)!)
    redraw()
  }, { passive: false })

  // ---- 하단바 ----
  /** 화면 가운데를 그대로 둔 채 배율을 바꾼다. 1은 화면 폭에 맞춘 크기다. */
  function zoomTo(zoom: number) {
    if (action) return
    const at = landing ?? view
    glideTo(clampView(zoomAt(at, (zoom * fitScale(size)) / at.s, size.w / 2, size.h / 2, size), size, tops.at(-1)!), 260)
  }

  function zoomMenu(anchor: Element) {
    const now = percent.textContent
    menu(anchor, [
      { label: '한 쪽 전체 보기', run: () => {
        const page = here()
        goTo(page, Math.min(1, (size.h - HEAD - 16) / note.pages[page].h / fitScale(size)))
      } },
      { label: '화면 폭에 맞추기 (100%)', checked: now === '100%', run: () => zoomTo(1) },
      ...[1.5, 2, 3].map((zoom) => ({ label: `${zoom * 100}%`, checked: now === `${zoom * 100}%`, run: () => zoomTo(zoom) })),
    ])
  }

  function turnPage(by: 1 | -1) {
    if (action) return
    let page = here() + by
    const at = landing ?? view
    // 쪽이 짧으면 가운데 쪽의 앞 쪽이 이미 맨 위에 있을 수 있다. 그때는 한 쪽 더 올라간다.
    while (by < 0 && page > 0 && HEAD - tops[page] * at.s < at.y + 1) page--
    goTo(Math.max(0, Math.min(note.pages.length - 1, page)))
  }

  // ---- 쪽 ----
  function setPages(pages: Page[]) {
    note.pages = pages
    tops = pageTops(pages)
    patchNote(note.id, { pages, updatedAt: Date.now() }).catch(fail)
    redraw()
    if (!panel.hidden) drawPanel()
  }

  function goTo(page: number, zoom?: number) {
    const at = landing ?? view, s = zoom ? zoom * fitScale(size) : at.s
    const next = clampView({ s, x: s === at.s ? at.x : 0, y: HEAD - tops[page] * s }, size, tops.at(-1)!)
    // 먼 쪽은 한 화면 앞에서부터만 움직인다. 다 지나가면 훅 지나가는 것만 보이고 기다려야 한다.
    const far = next.y - view.y, most = size.h * 1.3
    if (Math.abs(far) > most * 2 && !calm()) view = { ...view, y: next.y - Math.sign(far) * most }
    glideTo(next, Math.min(460, 260 + Math.abs(next.y - view.y) * 0.16))
  }

  function addPage() {
    const next = here() + 1
    const page = { id: newId(), h: PAGE_H }
    select(null)
    setPages(note.pages.toSpliced(next, 0, page))
    goTo(next)
  }

  function movePage(index: number, by: number) {
    const pages = [...note.pages]
    pages.splice(index + by, 0, ...pages.splice(index, 1))
    commitText()
    select(null)
    setPages(pages)
    goTo(index + by)
  }

  function copyPage(index: number) {
    commitText()
    select(null)
    const page = { ...note.pages[index], id: newId() }
    const copies = on(note.pages[index]).map((item) => ({ ...item, id: newId(), page: page.id }))
    items.set(page.id, copies)
    setPages(note.pages.toSpliced(index + 1, 0, page))
    if (copies.length) saveItems(note.id, copies, []).catch(fail)
    goTo(index + 1)
  }

  function pageMenu(anchor: Element, id: string) {
    const index = note.pages.findIndex((p) => p.id === id)
    menu(anchor, [
      ...(index > 0 ? [{ label: '위로 옮기기', icon: 'send' as const, run: () => movePage(index, -1) }] : []),
      ...(index < note.pages.length - 1 ? [{ label: '아래로 옮기기', icon: 'lower' as const, run: () => movePage(index, 1) }] : []),
      { label: '복제', icon: 'copy', run: () => copyPage(index) },
      ...(note.pages.length > 1 ? [{ label: '삭제', icon: 'trash' as const, danger: true, run: () => deletePage(id) }] : []),
    ])
  }

  function deletePage(id: string) {
    const index = note.pages.findIndex((p) => p.id === id)
    const gone = items.get(id) ?? []
    if (note.pages.length < 2 || !confirm(`${index + 1}쪽을 삭제할까요?${gone.length ? ' 쪽에 쓴 필기도 함께 지워지고' : ''} 되돌릴 수 없어요.`)) return
    commitText()
    select(null)
    setPages(note.pages.filter((p) => p.id !== id))
    items.delete(id)
    if (gone.length) saveItems(note.id, [], gone).catch(fail)
    undo.length = redo.length = 0 // 없어진 쪽을 가리키는 기록이 남지 않게 한다
    showHistory()
  }

  const seen = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue
      seen.unobserve(entry.target)
      paintThumb(entry.target as HTMLCanvasElement).catch(fail)
    }
  }, { root: panel, rootMargin: '200px' })

  async function paintThumb(canvas: HTMLCanvasElement) {
    const page = note.pages.find((p) => p.id === canvas.dataset.page)
    if (!page) return
    const image = page.pdf === undefined ? undefined : await pdf?.thumbnail(page.pdf)
    const ctx = canvas.getContext('2d')!
    ctx.setTransform(THUMB, 0, 0, THUMB, 0, 0)
    drawPage(ctx, page, on(page), note.paper, image)
  }

  function drawThumb(id: string) {
    const canvas = panel.hidden ? null : panel.querySelector<HTMLCanvasElement>(`canvas[data-page="${id}"]`)
    if (canvas) seen.observe(canvas)
  }

  function drawPanel() {
    seen.disconnect()
    $('.panel ol').innerHTML = note.pages.map((p, i) => `
      <li><button type="button" class="thumb" data-go="${i}" aria-label="${i + 1}쪽으로 가기"><canvas width="${PAGE_W * THUMB}" height="${Math.round(p.h * THUMB)}" data-page="${p.id}"></canvas></button>
        <div><span>${i + 1}</span><button type="button" class="icon" data-page-menu="${p.id}" aria-label="${i + 1}쪽 메뉴">${icon('more')}</button></div></li>`).join('')
    for (const canvas of panel.querySelectorAll('canvas')) seen.observe(canvas)
    redraw()
  }

  // ---- 단추 ----
  function drawTabs() {
    $('.tabs').innerHTML = openTabs().map(({ id, title }) => {
      const name = esc(title || '제목 없음')
      const now = id === note.id
      return `<div${now ? ' class="now"' : ''}>${now
        ? `<button type="button" data-do="rename" title="이름 바꾸기">${name}</button>`
        : `<a href="#note/${id}">${name}</a>`}<button type="button" class="x" data-close="${id}" aria-label="${name} 닫기">${icon('close')}</button></div>`
    }).join('')
  }

  async function rename() {
    const title = await askName('이름 바꾸기', note.title)
    if (title === null) return
    note.title = title
    patchNote(note.id, { title }).catch(fail)
    keepTab(note)
    drawTabs()
  }

  root.onclick = (e) => {
    const b = (e.target as HTMLElement).closest('button')
    if (!b || b.closest('.toolbar')) return
    const d = b.dataset
    if (d.go) goTo(Number(d.go))
    if (d.pageMenu) pageMenu(b, d.pageMenu)
    if (d.close) {
      const next = dropTab(d.close)
      if (d.close === note.id) location.hash = next ? `note/${next.id}` : ''
      else drawTabs()
    }
    if (d.do === 'undo') step(undo, redo)
    if (d.do === 'redo') step(redo, undo)
    if (d.do === 'rename') rename().catch(fail)
    if (d.do === 'add-page') addPage()
    if (d.do === 'prev') turnPage(-1)
    if (d.do === 'next') turnPage(1)
    if (d.do === 'zoom-out') zoomTo(nextZoom((landing ?? view).s / fitScale(size), -1))
    if (d.do === 'zoom-in') zoomTo(nextZoom((landing ?? view).s / fitScale(size), 1))
    if (d.do === 'zoom') zoomMenu(b)
    if (d.do === 'more') {
      commitText()
      menu(b, [
        { label: 'PDF로 내보내기', icon: 'export', run: () => { busy('PDF를 만드는 중이에요…', exportNote(note)).catch((error) => fail(error, 'PDF로 내보내지 못했어요. 다시 해 보세요.')) } },
        { label: '이름 바꾸기', icon: 'edit', run: () => { rename().catch(fail) } },
        { label: '내 글씨 알려 주기', icon: 'write', run: teachHand },
        { label: '미리 준비하기 설정', icon: 'ready', run: () => { foreseeSettings().catch((error) => fail(error, '설정을 불러오거나 바꾸지 못했어요. 다시 해 보세요.')) } },
      ])
    }
    if (d.do === 'pages') {
      if (!panel.hidden) leave(panel, { transform: 'translateX(calc(100% + 12px))' }, 340)
      panel.hidden = !panel.hidden
      if (!panel.hidden) drawPanel()
    }
    if (d.do === 'delete') removeSelected()
    if (d.do === 'copy' && selection) {
      const { page, items: old } = selection
      const copies = old.map((item, i) => ({ ...shifted(item, { x: 0, y: 0, k: 1, dx: 24, dy: 24 }), id: newId(), at: Date.now() + i }))
      commit({ add: copies, remove: [] })
      selectItems(page, copies)
    }
  }
  function removeSelected() {
    if (!selection) return
    const gone = selection.items
    select(null)
    commit({ add: [], remove: gone })
  }

  const onKey = (e: KeyboardEvent) => {
    if ((e.target as HTMLElement).closest?.('input, textarea, dialog')) return
    const key = e.key.toLowerCase()
    if (selection && (key === 'delete' || key === 'backspace')) return removeSelected()
    if (!(e.ctrlKey || e.metaKey) || (key !== 'z' && key !== 'y')) return
    e.preventDefault()
    if (key === 'y' || e.shiftKey) step(redo, undo)
    else step(undo, redo)
  }
  addEventListener('keydown', onKey)
  onPicture.add(redraw)
  document.fonts.ready.then(() => { if (!closed) redraw() })

  joinTutor()
  const tutor = attachTutor<Stroke>({
    note, el: paper,
    size: () => size,
    view: () => view,
    clamp: (next) => clampView(next, size, tops.at(-1)!),
    setView(next) {
      settle()
      view = clampView(next, size, tops.at(-1)!)
      redraw()
    },
    top(id) {
      const index = note.pages.findIndex((p) => p.id === id)
      return index < 0 ? undefined : tops[index]
    },
    items: (id) => items.get(id) ?? [],
    picture: (page) => (page.pdf === undefined ? undefined : pdf?.peek(page.pdf)),
    warm: (page) => { if (page.pdf !== undefined) pdf?.warm(page.pdf) },
    busy: () => !!action || !!editing,
    watch(run) {
      watchers.add(run)
      return () => watchers.delete(run)
    },
    keep: (add) => commit({ add, remove: [] }),
  }, (inks) => {
    const kept = inks.filter((ink) => note.pages.some((p) => p.id === ink.page))
    if (kept.length) commit({ add: kept, remove: [] })
    drawLive()
  }, (ink) => {
    // 쓴 적이 없는 것처럼 되돌리기 기록에서도 뺀다.
    const at = undo.findLastIndex((change) => change.add.includes(ink))
    if (at < 0) return
    undo.splice(at, 1)
    apply({ add: [], remove: [ink] })
    showHistory()
  }, (inks) => {
    const gone = inks.filter((ink) => items.get(ink.page)?.includes(ink))
    if (gone.length) commit({ add: [], remove: gone })
  })

  const resize = new ResizeObserver(() => {
    const next = { w: paper.clientWidth, h: paper.clientHeight }
    if (!next.w || !next.h) return
    settle()
    const was = size.w ? { view, fit: fitScale(size) } : places.get(note.id)
    const fit = fitScale(next)
    if (!was) {
      const spot = recent().find((seen) => seen.id === note.id), page = note.pages.findIndex((p) => p.id === spot?.pageId)
      view = { x: 0, y: page < 0 ? HEAD : next.h / 2 - (tops[page] + spot!.y) * fit, s: fit }
    }
    else {
      // 폭이 바뀌면 배율을 맞추되, 보던 줄은 그대로 둔다.
      const k = fit / was.fit
      view = { x: was.view.x * k, y: HEAD + (was.view.y - HEAD) * k, s: was.view.s * k }
    }
    const old = was && { ...was.view }, wide = size.w, beside = size.w && innerWidth === windowW
    windowW = innerWidth
    size = next
    $('.tabs .now')?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    dpr = devicePixelRatio
    for (const canvas of [base, live]) {
      canvas.width = Math.round(size.w * dpr)
      canvas.height = Math.round(size.h * dpr)
    }
    // 넓어질 때는 보던 크기에서 시작해 종이를 키운다. 좁아질 때는 slidePaper가 맡는다.
    if (beside && old && size.w > wide && !calm()) {
      const next = clampView(view, size, tops.at(-1)!)
      view = old
      glideTo(next, 420, true)
      loose = true
    }
    cancelAnimationFrame(frame)
    paint() // 다음 프레임까지 미루면 지워진 종이가 한 번 번쩍인다
    loose = false
    if (beside && old && size.w < wide) slidePaper(old, wide)
  })
  let windowW = innerWidth
  let sliding: Animation[] = []
  /** 옆에 판이 열리거나 닫혀 종이의 폭이 바뀌었다. 보던 크기에서 새 크기로 이어서 옮긴다. */
  function slidePaper(old: View, wide: number) {
    stopSliding()
    if (calm()) return
    const k = old.s / view.s, time = { duration: 420, easing: MOVE }
    const from = `translate(${old.x - view.x * k}px, ${old.y - view.y * k}px) scale(${k})`
    for (const el of paper.querySelectorAll<HTMLElement>(':scope > canvas, :scope > .tutor-layer, :scope > .foresee')) {
      el.style.transformOrigin = '0 0'
      sliding.push(el.animate([{ transform: from }, { transform: 'none' }], time))
    }
    for (const el of paper.querySelectorAll(':scope > .toolbar, :scope > .tour')) {
      if (innerWidth > 760) sliding.push(el.animate([{ transform: `translateX(${(wide - size.w) / 2}px)` }, { transform: 'none' }], time))
    }
    // 비서의 펜은 종이와 함께 옮기되 크기는 그대로 둔다.
    const pen = paper.querySelector('.tutor-pen')
    if (pen) sliding.push(pen.animate([{ transform: `scale(${1 / k})` }, { transform: 'none' }], time))
    paper.style.overflow = 'visible' // 줄어드는 동안 넓던 종이가 잘리지 않게 한다
    sliding[0].onfinish = sliding[0].oncancel = () => { paper.style.overflow = '' }
  }
  /** 쓰기 시작하면 바로 제자리에 둔다. 그러지 않으면 펜과 획이 어긋난다. */
  function stopSliding() { for (const job of sliding.splice(0)) job.cancel() }
  paper.addEventListener('pointerdown', stopSliding, true)
  resize.observe(paper)
  const left = onLeave(() => {
    const page = here(), at = landing ?? view
    if (size.w) remember(note.id, { pageId: note.pages[page].id, y: Math.round((size.h / 2 - at.y) / at.s - tops[page]) })
  })
  showHistory()
  drawTabs()

  return () => {
    finish()
    commitText()
    tutor.close()
    closed = true
    settle()
    left()
    if (size.w) places.set(note.id, { view, fit: fitScale(size) })
    bar.close()
    pdf?.close()
    resize.disconnect()
    seen.disconnect()
    onPicture.delete(redraw)
    removeEventListener('keydown', onKey)
    cancelAnimationFrame(frame)
    cancelAnimationFrame(fling)
  }
}
