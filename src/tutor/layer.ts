import { LINE_HEIGHT, PAGE_W, drawItem, type Item, type Spot } from '../ink.ts'
import { toScreen, type Desk } from './desk.ts'

/** 비서가 그린 것 하나. 노트의 획과 따로 두고, 남기기를 눌러야 노트에 들어간다. */
export type Drawn = { noteId: string; pageId: string; item: Item; dark: boolean; tex?: string; shown?: number; /** 글자 상자를 여기까지만 보인다 */ cut?: { row: number; w: number } }

const PEN = `<svg viewBox="0 0 64 64" width="64" height="64" aria-hidden="true"><g stroke="var(--surface)" stroke-width="3" paint-order="stroke"><path d="M3 61 9 42 45 6a7 7 0 0 1 10 0l3 3a7 7 0 0 1 0 10L22 55Z" fill="var(--ink)"/></g><path d="m39 12 13 13 6-6a7 7 0 0 0 0-10l-3-3a7 7 0 0 0-10 0Z" fill="var(--ink-2)"/><path d="M3 61 9 42l13 13Z" fill="var(--surface)" stroke="var(--ink)" stroke-width="2.5" stroke-linejoin="round"/><path d="m3 61 2.4-7.6L10.600 58.600Z" fill="var(--pencil)"/></svg>`

/** 종이 위에 덮는 투명한 판. 누르는 것은 모두 아래로 지나가므로 필기를 막지 않는다. */
export function createLayer(desk: Desk) {
  const el = document.createElement('div')
  el.className = 'tutor-layer'
  el.innerHTML = `<canvas aria-hidden="true"></canvas><div class="tutor-pen gone">${PEN}</div>`
  const canvas = el.querySelector('canvas')!
  const pen = el.querySelector<HTMLElement>('.tutor-pen')!
  const ctx = canvas.getContext('2d')!
  const sums = new Map<Drawn, HTMLElement>()
  const sheets = [...desk.el.children].filter((child) => child instanceof HTMLCanvasElement)
  if (sheets.length) sheets.at(-1)!.after(el)
  else desk.el.append(el)
  let tip: { pageId: string; spot: Spot; up: boolean } | null = null
  let blank = true

  function placePen() {
    pen.classList.toggle('gone', !tip)
    if (!tip) return // 있던 자리에서 흐려진다
    const { x, y } = toScreen(desk, tip.pageId, tip.spot)
    pen.style.translate = `${x - 3}px ${y - 61}px`
    pen.classList.toggle('up', tip.up)
  }

  return {
    el,
    pen(next: typeof tip) {
      tip = next
      placePen()
    },
    get tip() { return tip },
    paint(all: Drawn[]) {
      placePen()
      const mine = all.filter((d) => d.noteId === desk.note.id && desk.top(d.pageId) !== undefined)
      for (const [d, node] of sums) if (!mine.includes(d)) { node.remove(); sums.delete(d) }
      if (!mine.length && blank) return
      const size = desk.size(), view = desk.view(), dpr = devicePixelRatio
      const w = Math.round(size.w * dpr), h = Math.round(size.h * dpr)
      if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h }
      ctx.setTransform(1, 0, 0, 1, 0, 0)
      ctx.clearRect(0, 0, w, h)
      blank = !mine.length
      let dark = false
      for (const d of mine) {
        const top = view.y + desk.top(d.pageId)! * view.s, page = desk.note.pages.find((p) => p.id === d.pageId)!
        const seen = top < size.h && top + page.h * view.s > 0
        if (d.tex && d.item.tool === 'text') {
          let node = sums.get(d)
          if (!node) {
            node = Object.assign(document.createElement('div'), { className: `tutor-sum${d.item.text.includes('$') ? ' flow' : ''}`, innerHTML: d.tex })
            sums.set(d, node)
            el.append(node)
          }
          node.hidden = !seen
          node.style.color = d.item.color
          node.style.fontSize = `${d.item.size * view.s}px`
          node.style.width = d.item.text.includes('$') ? `${d.item.w * view.s}px` : ''
          node.style.translate = `${view.x + d.item.x * view.s}px ${top + d.item.y * view.s}px`
          node.style.clipPath = (d.shown ?? 1) < 1 ? `inset(-20% ${(1 - d.shown!) * 100}% -20% 0)` : ''
          continue
        }
        if (!seen) continue
        dark ||= d.dark
        ctx.save()
        ctx.setTransform(view.s * dpr, 0, 0, view.s * dpr, view.x * dpr, top * dpr)
        ctx.beginPath()
        ctx.rect(0, 0, PAGE_W, page.h)
        ctx.clip()
        if (d.cut && d.item.tool === 'text') {
          const { x, y, size } = d.item, row = size * LINE_HEIGHT
          ctx.beginPath()
          ctx.rect(0, y - row, PAGE_W, row * (d.cut.row + 1))
          ctx.rect(0, y + row * d.cut.row, x + d.cut.w, row)
          ctx.clip()
        }
        drawItem(ctx, d.item, d.shown === undefined)
        ctx.restore()
      }
      // 종이 위에서는 글자를 가리지 않게 겹치고, 검은 슬라이드 위에서는 그대로 얹어야 보인다.
      canvas.style.mixBlendMode = dark ? 'normal' : 'multiply'
    },
    close: () => el.remove(),
  }
}
export type Layer = ReturnType<typeof createLayer>
