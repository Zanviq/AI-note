import { GAP, PAGE_W, type Spot } from './ink.ts'

/** 화면 좌표 = 문서 좌표 × s + (x, y) */
export type View = { x: number; y: number; s: number }
export type Size = { w: number; h: number }

/** 떠 있는 펜 툴바에 첫 쪽 윗부분이 가리지 않게 비우는 높이 */
export const HEAD = 86
const FOOT = 48
const SIDE = 16

export const fitScale = (size: Size) => Math.min((size.w - SIDE * 2) / PAGE_W, 1.2)

/** 종이가 화면 밖으로 사라지지 않게 잡는다. 화면보다 좁으면 가운데에 둔다. end는 pageTops의 마지막 값. */
export function clampView(view: View, size: Size, end: number): View {
  const w = PAGE_W * view.s, h = (end - GAP) * view.s
  return {
    s: view.s,
    x: w + SIDE * 2 <= size.w ? (size.w - w) / 2 : Math.min(SIDE, Math.max(size.w - w - SIDE, view.x)),
    y: Math.min(HEAD, Math.max(Math.min(HEAD, size.h - h - FOOT), view.y)),
  }
}

/** 화면의 (cx, cy) 아래에 있던 지점을 그대로 둔 채 확대한다. */
export function zoomAt(view: View, factor: number, cx: number, cy: number, size: Size): View {
  const fit = fitScale(size)
  const s = Math.min(fit * 6, Math.max(fit * 0.5, view.s * factor))
  const k = s / view.s
  return { s, x: cx - (cx - view.x) * k, y: cy - (cy - view.y) * k }
}

export const toDocument = (view: View, { x, y }: Spot): Spot => ({ x: (x - view.x) / view.s, y: (y - view.y) / view.s })
