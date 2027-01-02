import { fileUrl, PAGE_W, bounds, drawItem, shifted, union, type Item } from '../ink.ts'
import { newId, upload } from '../api.ts'
import { toDocument } from '../view.ts'
import { toScreen, type Desk } from '../tutor/desk.ts'

/** 꺼낸 필기의 크기. 종이 폭의 이만큼이 된다. 노트의 글자와 비슷한 크기로 보인다. */
const SCALE = 0.6

/** 노트에 꺼내 놓을 곳을 학생이 누르게 한다. 놓거나 그만두면 끝난다. 종이 원본은 그대로 둔다. */
export function takeOut(desk: Desk, items: Item[], done: (taken: boolean) => void): () => void {
  const all = union(items.map(bounds))
  const over = document.createElement('div')
  over.className = 'aisheet-drop'
  over.innerHTML = `<canvas aria-hidden="true"></canvas><p role="status">필기를 놓을 곳을 눌러 주세요 <button type="button">취소</button></p>`
  const ghost = over.querySelector('canvas')!, pad = 6
  const k = Math.min(SCALE, (PAGE_W - 40) / all.w)
  let view = desk.view().s, at: { pageId: string; x: number; y: number; k: number } | null = null

  function paint() {
    view = desk.view().s
    const size = at?.k ?? k, px = size * view * devicePixelRatio
    ghost.width = Math.ceil((all.w + pad * 2) * px)
    ghost.height = Math.ceil((all.h + pad * 2) * px)
    ghost.style.width = `${(all.w + pad * 2) * size * view}px`
    const ctx = ghost.getContext('2d')!
    ctx.setTransform(px, 0, 0, px, (pad - all.x) * px, (pad - all.y) * px)
    for (const item of items) drawItem(ctx, item)
  }
  /** 화면의 그 자리에 놓으면 어느 쪽의 어디인지. 쪽 밖으로 나가지 않게 당긴다. */
  function aim(clientX: number, clientY: number) {
    const rect = desk.el.getBoundingClientRect(), doc = toDocument(desk.view(), { x: clientX - rect.x, y: clientY - rect.y })
    const page = desk.note.pages.findLast((p) => desk.top(p.id)! <= doc.y) ?? desk.note.pages[0]
    const size = Math.min(k, (page.h - 40) / all.h), w = all.w * size, h = all.h * size
    const before = at?.k
    at = { pageId: page.id, k: size, x: Math.max(12, Math.min(PAGE_W - 12 - w, doc.x - w / 2)), y: Math.max(12, Math.min(page.h - 12 - h, doc.y - desk.top(page.id)! - Math.min(h / 2, 60))) }
    if (before !== size || view !== desk.view().s) paint()
    move()
  }
  function move() {
    if (!at) return
    if (view !== desk.view().s) paint()
    const { x, y } = toScreen(desk, at.pageId, at), inset = pad * at.k * view
    ghost.style.translate = `${x - inset}px ${y - inset}px`
  }
  function close(taken: boolean) {
    stop()
    removeEventListener('keydown', onKey, true)
    over.remove()
    done(taken)
  }
  const onKey = (e: KeyboardEvent) => {
    if (e.key !== 'Escape') return
    e.stopPropagation()
    close(false)
  }

  async function drop() {
    if (!at) return
    const { pageId, x, y, k: size } = at, shift = { x: all.x, y: all.y, k: size, dx: x - all.x, dy: y - all.y }
    const now = Date.now()
    over.classList.add('busy')
    try {
      const copies = await Promise.all(items.map(async (item, i): Promise<Item> => {
        const copy = { ...shifted(item, shift), id: newId(), page: pageId, at: now + i, by: 'tutor' as const }
        // 종이를 지워도 노트의 그림이 남게 파일도 따로 만든다.
        return copy.tool === 'image' ? { ...copy, file: await upload(await (await fetch(fileUrl(copy.file))).blob()) } : copy
      }))
      if (!over.isConnected) return
      if (desk.top(pageId) !== undefined) desk.keep(copies)
      close(true)
    } catch (error) {
      console.error(error)
      over.classList.remove('busy')
      over.querySelector('p')!.firstChild!.textContent = '붙이지 못했어요. 다시 눌러 주세요 '
    }
  }

  // 끌면 종이가 움직이고, 누르면 놓는다.
  let down: { x: number; y: number; moved: boolean } | null = null
  over.onpointerdown = (e) => {
    if ((e.target as Element).closest('button')) return
    over.setPointerCapture(e.pointerId)
    down = { x: e.clientX, y: e.clientY, moved: false }
    aim(e.clientX, e.clientY)
  }
  over.onpointermove = (e) => {
    if (down && (down.moved || Math.hypot(e.clientX - down.x, e.clientY - down.y) > 8)) {
      const v = desk.view()
      desk.setView({ ...v, x: v.x + e.clientX - down.x, y: v.y + e.clientY - down.y })
      down = { x: e.clientX, y: e.clientY, moved: true }
    }
    if (!(e.target as Element).closest('button')) aim(e.clientX, e.clientY)
  }
  over.onpointerup = () => {
    const tap = down && !down.moved
    down = null
    if (tap) drop()
  }
  over.onpointercancel = () => { down = null }
  over.onwheel = (e) => {
    e.preventDefault()
    const v = desk.view(), unit = e.deltaMode === 1 ? 20 : 1
    desk.setView({ ...v, x: v.x - e.deltaX * unit, y: v.y - e.deltaY * unit })
    aim(e.clientX, e.clientY)
  }
  over.querySelector('button')!.onclick = () => close(false)
  addEventListener('keydown', onKey, true)
  const stop = desk.watch(move)
  desk.el.append(over)
  const rect = desk.el.getBoundingClientRect()
  paint()
  aim(rect.x + rect.width / 2, rect.y + rect.height * 0.4)
  return () => close(false)
}
