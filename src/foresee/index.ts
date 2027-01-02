import type { Dot, Settings } from '../../server/foresee/index.ts'
import type { Ask } from '../../shared/agent.ts'
import { agent } from '../agent.ts'
import type { Note } from '../api.ts'
import { PAGE_W } from '../ink.ts'
import { ask as dialog, esc } from '../ui.ts'
import type { View } from '../view.ts'

/** 편집기가 내주는 것 중 점에 필요한 것 */
type Desk = {
  note: Note
  el: HTMLElement
  view(): View
  top(pageId: string): number
  /** 화면이 움직이거나 다시 그려질 때마다 부른다. 그만 듣는 함수를 준다 */
  watch(fn: () => void): () => void
}

const EVERY_MS = 10_000
const TURN_MS = 400 // 쪽을 빠르게 넘길 때는 묻지 않는다
const PEN_MS = 3000 // 쓰는 손 옆에 새 점이 튀어나오지 않게, 펜을 쉬고 이만큼 지나야 점을 바꾼다
const EDGE = 14

/** 답을 준비해 둔 줄 옆, 종이 오른쪽 가장자리에 작은 점을 찍는다. 누르기 전에는 아무것도 열지 않는다. */
export function showDots(desk: Desk, open: (ask: Ask) => void) {
  const layer = document.createElement('div')
  layer.className = 'foresee'
  desk.el.append(layer)
  let dots: Dot[] = []
  let shown = ''
  let page = ''
  let penAt = -Infinity
  let asked = 0
  let turn = 0, wait = 0
  let closed = false

  /** 화면 가운데에 있는 쪽 */
  function here() {
    const { y, s } = desk.view()
    const middle = (desk.el.clientHeight / 2 - y) / s
    return (desk.note.pages.findLast((p) => desk.top(p.id) <= middle) ?? desk.note.pages[0]).id
  }

  function draw() {
    const key = dots.map((dot) => dot.id).join()
    if (key !== shown) {
      shown = key
      layer.innerHTML = dots.map((dot) => `<button type="button" aria-label="준비된 설명 보기: ${esc(dot.about)}" title="준비된 설명 보기"></button>`).join('')
    }
    move()
  }

  function move() {
    const { x, y, s } = desk.view()
    const { clientWidth: w, clientHeight: h } = desk.el
    for (const [i, el] of [...layer.children].entries()) {
      const { pageId, box } = dots[i]
      const top = y + (desk.top(pageId) + box.y + box.h / 2) * s
      const button = el as HTMLElement
      button.hidden = !(top > 0 && top < h)
      button.style.translate = `${Math.min(w - EDGE, x + PAGE_W * s)}px ${top}px`
    }
  }

  async function look() {
    if (document.hidden || closed) return
    const mine = ++asked
    const next = await agent<Dot[]>('GET', `foresee/look?note=${desk.note.id}&page=${page}`).catch(() => undefined)
    if (next && mine === asked) place(next)
  }

  function place(next: Dot[]) {
    clearTimeout(wait)
    if (closed) return
    const rest = penAt + PEN_MS - performance.now()
    if (rest > 0) {
      wait = window.setTimeout(place, rest, next)
      return
    }
    dots = next.filter((dot) => desk.note.pages.some((p) => p.id === dot.pageId)) // 그사이 쪽을 지웠을 수 있다
    draw()
  }

  function watch() {
    if (dots.length) move()
    const now = here()
    if (now === page) return
    page = now
    clearTimeout(turn)
    turn = window.setTimeout(look, TURN_MS)
  }

  const pen = (e: PointerEvent) => { if (e.pointerType !== 'touch' && e.buttons) penAt = performance.now() }
  const events = ['pointerdown', 'pointermove'] as const
  for (const name of events) desk.el.addEventListener(name, pen, { capture: true, passive: true })
  layer.onclick = (e) => {
    const i = [...layer.children].indexOf(e.target as Element)
    if (i < 0) return
    const [dot] = dots.splice(i, 1)
    asked++ // 이미 떠난 요청이 방금 연 점을 되살리지 않게 한다
    draw()
    open(dot.ask)
  }
  const stop = desk.watch(watch)
  const timer = setInterval(look, EVERY_MS)
  watch()

  return {
    /** 설명을 재생하는 동안 감춘다 */
    hide(busy: boolean) { layer.hidden = busy },
    close() {
      closed = true
      stop()
      clearInterval(timer)
      clearTimeout(turn)
      clearTimeout(wait)
      for (const name of events) desk.el.removeEventListener(name, pen, { capture: true })
      layer.remove()
    },
  }
}

/** 미리 준비하기를 켜고 끄는 창 */
export async function foreseeSettings() {
  const { mode, daily, today } = await agent<Settings & { today: number }>('GET', 'foresee/settings')
  const row = (name: string, label: string, on: boolean) =>
    `<label class="switch"><span>${label}</span><input type="checkbox" role="switch" name="${name}"${on ? ' checked' : ''}></label>`
  const form = await dialog('미리 준비하기', `
    <div>${row('on', '물어볼 만한 것의 답을 미리 준비하기', mode !== 'off')}${row('dots', '준비되면 쪽 옆에 점으로 알리기', mode !== 'quiet')}</div>
    <p class="tip">점은 누르기 전에는 열리지 않아요. 오늘 ${today}개를 준비했고, 하루에 ${daily}개까지 준비해요.</p>`)
  if (!form) return
  await agent('POST', 'foresee/settings', { mode: !form.has('on') ? 'off' : form.has('dots') ? 'dots' : 'quiet' })
}
