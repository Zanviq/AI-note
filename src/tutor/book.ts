import { getNote, noteItems, saveItems } from '../api.ts'
import { PAGE_W, drawEdges, drawPage, fileUrl, pageTops, type Item, type Spot } from '../ink.ts'
import { openPdf, type Pdf } from '../pdf.ts'
import { esc } from '../ui.ts'
import { HEAD, clampView, fitScale, zoomAt, type View } from '../view.ts'
import type { Desk } from './desk.ts'

/** 덮는 데 드는 시간. css/motion.css의 .book.away와 같다. */
export const BOOK_MS = 360
export type Book = Desk & { show(): void; close(): void }

/**
 * 다른 노트를 지금 노트 위에 펼친다. 편집기를 바꾸지 않으므로 쓰던 자리와 실행 취소가 그대로 남고,
 * 덮으면 바로 돌아온다. 읽기만 한다.
 */
export async function openBook(host: HTMLElement, noteId: string): Promise<Book | null> {
  const note = await getNote(noteId)
  if (!note || note.trashedAt !== null) return null
  const items = new Map<string, Item[]>()
  for (const item of await noteItems(noteId)) items.set(item.page, [...(items.get(item.page) ?? []), item])
  for (const list of items.values()) list.sort((a, b) => a.at - b.at)

  const el = document.createElement('div')
  el.className = 'book'
  el.innerHTML = `<canvas role="img" aria-label="${esc(note.title || '제목 없음')}"></canvas>
    <header><strong>${esc(note.title || '제목 없음')}</strong><a href="#note/${note.id}">이 노트 열기</a></header>`
  const canvas = el.querySelector('canvas')!
  const ctx = canvas.getContext('2d')!
  const tops = pageTops(note.pages)
  const watchers = new Set<() => void>()
  let size = { w: 0, h: 0 }, view: View = { x: 0, y: HEAD, s: 1 }, frame = 0, closed = false
  let pdf: Pdf | undefined
  const soon = new Set<number>()

  const clamp = (v: View) => clampView(v, size, tops.at(-1)!)
  function redraw() {
    frame ||= requestAnimationFrame(() => {
      frame = 0
      if (!size.w) return
      const dpr = devicePixelRatio
      pdf?.begin()
      ctx.setTransform(1, 0, 0, 1, 0, 0)
      ctx.fillStyle = getComputedStyle(el).backgroundColor
      ctx.fillRect(0, 0, canvas.width, canvas.height)
      note!.pages.forEach((page, i) => {
        const top = view.y + tops[i] * view.s
        if (top > size.h || top + page.h * view.s < 0) return
        ctx.setTransform(view.s * dpr, 0, 0, view.s * dpr, view.x * dpr, top * dpr)
        drawPage(ctx, page, items.get(page.id) ?? [], note!.paper, page.pdf === undefined ? undefined : pdf?.get(page.pdf, PAGE_W * view.s * dpr))
      })
      drawEdges(ctx, tops, view, size.w, dpr)
      for (const run of watchers) run()
    })
  }
  const move = (next: View) => { view = clamp(next); redraw() }

  if (note.file) {
    openPdf(fileUrl(note.file), redraw).then((opened) => {
      if (closed) return opened.close()
      pdf = opened
      for (const number of soon) pdf.warm(number)
      redraw()
    }).catch(console.error)
  }

  // 펜으로 눌러도 쓰이지 않고 종이가 움직인다.
  const touches = new Map<number, Spot>()
  const spotOf = (e: MouseEvent) => {
    const rect = canvas.getBoundingClientRect()
    return { x: e.clientX - rect.left, y: e.clientY - rect.top }
  }
  canvas.onpointerdown = (e) => { canvas.setPointerCapture(e.pointerId); touches.set(e.pointerId, spotOf(e)) }
  canvas.onpointermove = (e) => {
    const from = touches.get(e.pointerId), to = spotOf(e)
    if (!from) return
    const other = [...touches].find(([id]) => id !== e.pointerId)?.[1]
    const next = other
      ? zoomAt(view, Math.hypot(to.x - other.x, to.y - other.y) / (Math.hypot(from.x - other.x, from.y - other.y) || 1), (from.x + other.x) / 2, (from.y + other.y) / 2, size)
      : { ...view }
    const share = other ? 0.5 : 1
    touches.set(e.pointerId, to)
    move({ s: next.s, x: next.x + (to.x - from.x) * share, y: next.y + (to.y - from.y) * share })
  }
  canvas.onpointerup = canvas.onpointercancel = (e) => { touches.delete(e.pointerId) }
  canvas.addEventListener('touchstart', (e) => e.preventDefault(), { passive: false })
  canvas.addEventListener('wheel', (e) => {
    e.preventDefault()
    const { x, y } = spotOf(e), unit = e.deltaMode === 1 ? 20 : 1
    move(e.ctrlKey ? zoomAt(view, Math.exp(-e.deltaY / 200), x, y, size) : { ...view, x: view.x - e.deltaX * unit, y: view.y - e.deltaY * unit })
  }, { passive: false })

  function measure() {
    const next = { w: host.clientWidth, h: host.clientHeight }
    if (!next.w || (next.w === size.w && next.h === size.h)) return
    const k = size.w ? fitScale(next) / fitScale(size) : 0
    view = k ? { x: view.x * k, y: HEAD + (view.y - HEAD) * k, s: view.s * k } : { x: 0, y: HEAD, s: fitScale(next) }
    size = next
    canvas.width = Math.round(size.w * devicePixelRatio)
    canvas.height = Math.round(size.h * devicePixelRatio)
    move(view)
  }
  const resize = new ResizeObserver(measure)
  measure()

  return {
    note, el, clamp,
    size: () => size,
    view: () => view,
    setView: move,
    top: (pageId) => {
      const index = note.pages.findIndex((p) => p.id === pageId)
      return index < 0 ? undefined : tops[index]
    },
    items: (pageId) => items.get(pageId) ?? [],
    picture: (page) => (page.pdf === undefined ? undefined : pdf?.peek(page.pdf)),
    warm(page) {
      if (page.pdf === undefined) return
      soon.add(page.pdf)
      pdf?.warm(page.pdf)
    },
    busy: () => false,
    watch(run) {
      watchers.add(run)
      return () => watchers.delete(run)
    },
    keep(add) {
      for (const item of add) items.set(item.page, [...(items.get(item.page) ?? []), item])
      saveItems(noteId, add, []).catch(console.error)
      redraw()
    },
    show() {
      if (el.isConnected) return
      host.append(el)
      resize.observe(host)
      redraw()
    },
    close() {
      if (closed) return
      closed = true
      resize.disconnect()
      cancelAnimationFrame(frame)
      pdf?.close()
      const shown = el.isConnected && !matchMedia('(prefers-reduced-motion: reduce)').matches
      if (!shown) return el.remove()
      el.classList.add('away')
      setTimeout(() => el.remove(), BOOK_MS)
    },
  }
}
