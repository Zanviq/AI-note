import type { Size, View } from './view.ts'
import { HEAD } from './view.ts'
import { PAGE_W } from './ink.ts'

/** 움직임의 기준. 시간과 모양은 DESIGN.md의 "움직임"에 적어 둔다. */
export const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches
/** 나타나는 것은 빠르게 시작해 천천히 멎는다. css/tokens.css의 --ease와 같다. */
export const EASE = 'cubic-bezier(.2, .8, .2, 1)'
/** 자리를 옮기는 것은 천천히 떠나 천천히 멎는다. --move와 같다. */
export const MOVE = 'cubic-bezier(.5, .05, .15, 1)'

/** 손이 물건을 옮길 때의 속도. 출발과 도착이 모두 부드럽고 가운데도 너무 빠르지 않다. */
export const glide = (k: number) => k ** 3 * (10 - 15 * k + 6 * k * k)
/** 획을 그을 때의 속도. 펜을 대고 뗄 때만 조금 느리다. */
export const draw = (k: number) => 0.35 * k + 0.65 * k * k * (3 - 2 * k)

/** 화면 몇 장만큼 떨어져 있는지. 배율이 바뀌면 그것도 거리로 친다. */
const screens = (a: View, b: View, size: Size) =>
  (Math.hypot(b.x - a.x, b.y - a.y) + Math.abs(Math.log(b.s / a.s)) * 600) / size.h

/** 이동에 드는 시간(ms). 멀수록 길지만 기다리게 하지는 않는다. */
export const flightTime = (a: View, b: View, size: Size) => Math.min(1600, 380 + 400 * Math.sqrt(screens(a, b, size)))

/** 두 화면 사이. 확대가 섞여도 한 점을 향해 곧게 움직이게 한다. */
export function between(a: View, b: View, k: number): View {
  const s = a.s * (b.s / a.s) ** k
  const p = Math.abs(b.s - a.s) > 1e-6 ? (s - a.s) / (b.s - a.s) : k
  return { s, x: a.x + (b.x - a.x) * p, y: a.y + (b.y - a.y) * p }
}

/**
 * 이동 중의 화면(k는 0~1). 한 화면 넘게 가면 책을 조금 멀리 들고 넘기듯 물러났다가 다가간다.
 * 그래야 지나가는 쪽이 보이고 훅 지나가지 않는다. end는 문서의 전체 높이(문서 좌표).
 */
export function flightView(a: View, b: View, k: number, size: Size, end: number): View {
  const view = between(a, b, glide(k))
  const back = Math.min(0.32, Math.max(0, (screens(a, b, size) - 1.2) * 0.09)) * Math.sin(Math.PI * k) ** 2
  if (!back) return view
  // 문서에서의 위치(0~1)를 지키며 줄인다. 그러면 맨 위나 맨 아래에서도 종이 밖으로 나가지 않는다.
  const fit = (at: number, from: number, room: number, length: number, s: number) => {
    const over = length * view.s - room
    const part = over > 1 ? (from - at) / over : 0.5
    return length * s > room ? from - part * (length * s - room) : from + (room - length * s) / 2
  }
  const s = view.s * (1 - back)
  return { s, x: fit(view.x, 16, size.w - 32, PAGE_W, s), y: fit(view.y, HEAD, size.h - HEAD - 24, end, s) }
}

/** 지금 모습을 그 자리에 남겨 사라지게 한다. 원래 것은 바로 지우거나 옮겨도 된다. */
export function leave(el: HTMLElement, to: Keyframe, ms = 200) {
  const host = el.offsetParent
  if (calm() || !host || !el.getClientRects().length) return
  const ghost = el.cloneNode(true) as HTMLElement
  ghost.inert = true
  ghost.ariaHidden = 'true'
  ghost.classList.add('ghost')
  for (const part of ghost.querySelectorAll('.part')) part.classList.add('still') // 글이 다시 나타나지 않게 한다
  const { offsetLeft: left, offsetTop: top, offsetWidth: width, offsetHeight: height } = el
  Object.assign(ghost.style, { position: 'absolute', inset: 'auto', left: `${left}px`, top: `${top}px`, width: `${width}px`, height: `${height}px`, maxWidth: 'none', margin: '0' })
  host.append(ghost)
  ghost.scrollTop = el.scrollTop
  const drawn = ghost.querySelectorAll('canvas'), seen = el.getBoundingClientRect() // 복사한 캔버스는 비어 있다
  el.querySelectorAll('canvas').forEach((canvas, i) => {
    const r = canvas.getBoundingClientRect()
    if (canvas.width && r.bottom > seen.top && r.top < seen.bottom) drawn[i].getContext('2d')!.drawImage(canvas, 0, 0)
  })
  const now = getComputedStyle(el), first = { transform: now.transform, opacity: now.opacity }
  const from = [...el.querySelectorAll('.chat, .said')], into = [...ghost.querySelectorAll('.chat, .said')]
  from.forEach((part, i) => { into[i].scrollTop = part.scrollTop })
  ghost.animate([first, first.transform === 'none' ? to : { ...to, transform: first.transform }], { duration: ms, easing: MOVE, fill: 'forwards' }).finished.catch(() => {}).finally(() => ghost.remove())
}
