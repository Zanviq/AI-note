import { GAP, PAGE_W, type Spot } from './ink.ts'

/** 화면 좌표 = 문서 좌표 × s + (x, y) */
export type View = { x: number; y: number; s: number }
export type Size = { w: number; h: number }

/** 떠 있는 펜 툴바에 첫 쪽 윗부분이 가리지 않게 비우는 높이 */
export const HEAD = 86
const FOOT = 24
/** 화면이 이보다 넓으면 글이 너무 커지므로 종이를 더 키우지 않는다. */
const MAX_FIT = 2

/** 종이가 화면의 폭을 가득 채우는 배율 */
export const fitScale = (size: Size) => Math.min(size.w / PAGE_W, MAX_FIT)

/** 배율 단추가 차례로 멈추는 값. 1은 화면 폭에 맞춘 크기다. */
const STEPS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4, 6]
export const MIN_ZOOM = STEPS[0], MAX_ZOOM = STEPS.at(-1)!

/** 지금 배율에서 한 단계 크거나(by = 1) 작은(by = -1) 배율. 화면에 보이는 %가 그대로인 단계는 건너뛴다. */
export const nextZoom = (zoom: number, by: 1 | -1) =>
  by > 0 ? STEPS.find((step) => step > zoom + 0.005) ?? MAX_ZOOM : STEPS.findLast((step) => step < zoom - 0.005) ?? MIN_ZOOM

/** 종이가 화면 밖으로 사라지지 않게 잡는다. 화면보다 좁으면 가운데에 둔다. end는 pageTops의 마지막 값. */
export function clampView(view: View, size: Size, end: number): View {
  const w = PAGE_W * view.s, h = (end - GAP) * view.s
  return {
    s: view.s,
    x: w <= size.w ? (size.w - w) / 2 : Math.min(0, Math.max(size.w - w, view.x)),
    y: Math.min(HEAD, Math.max(Math.min(HEAD, size.h - h - FOOT), view.y)),
  }
}

/** 화면의 (cx, cy) 아래에 있던 지점을 그대로 둔 채 확대한다. */
export function zoomAt(view: View, factor: number, cx: number, cy: number, size: Size): View {
  const fit = fitScale(size)
  const s = Math.min(fit * MAX_ZOOM, Math.max(fit * MIN_ZOOM, view.s * factor))
  const k = s / view.s
  return { s, x: cx - (cx - view.x) * k, y: cy - (cy - view.y) * k }
}

export const toDocument = (view: View, { x, y }: Spot): Spot => ({ x: (x - view.x) / view.s, y: (y - view.y) / view.s })
