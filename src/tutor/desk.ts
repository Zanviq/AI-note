import { PAGE_W, bounds, drawPage, type Box, type Item, type Page, type Spot } from '../ink.ts'
import { SCAN_W, scanOf, type Scan } from './scan.ts'
import type { Size, View } from '../view.ts'

/** 설명이 올라가는 종이. 편집기, 그리고 잠깐 펼친 다른 노트(book.ts)가 이 모양을 갖춘다. */
export type Desk = {
  note: { id: string; title: string; pages: Page[] }
  /** 종이가 보이는 영역. 여기에 절대 위치로 붙인다. */
  el: HTMLElement
  size(): Size
  view(): View
  /** 종이가 화면 밖으로 나가지 않게 잡는다. */
  clamp(view: View): View
  setView(view: View): void
  /** 쪽의 위쪽 위치(문서 좌표). 없어진 쪽이면 undefined */
  top(pageId: string): number | undefined
  items(pageId: string): Item[]
  /** PDF 쪽의 그림. 아직 그리지 못했으면 undefined */
  picture(page: Page): CanvasImageSource | undefined
  /** 곧 볼 쪽을 미리 그려 둔다. */
  warm(page: Page): void
  /** 학생이 지금 쓰고 있는지 */
  busy(): boolean
  /** 화면을 다시 그릴 때마다 한 번 부른다. 해제 함수를 준다. */
  watch(run: () => void): () => void
  /** 학생의 노트에 남긴다. */
  keep(items: Item[]): void
}

export function toScreen(desk: Desk, pageId: string, { x, y }: Spot): Spot {
  const view = desk.view()
  return { x: view.x + x * view.s, y: view.y + ((desk.top(pageId) ?? 0) + y) * view.s }
}

export const touching = (a: Box, b: Box) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h

const canvas = () => document.createElement('canvas')
let small: HTMLCanvasElement | undefined

/** 쪽을 작게 그려 글이 있는 곳을 찾는다. PDF를 아직 그리지 못했으면 null. only를 주면 그 근처의 필기만 그려 빠르다. */
export function scanPage(desk: Desk, page: Page, only?: Box): Scan | null {
  const image = page.pdf === undefined ? undefined : desk.picture(page)
  if (page.pdf !== undefined && !image) return null
  small ??= canvas()
  small.width = SCAN_W
  small.height = Math.round((page.h * SCAN_W) / PAGE_W)
  const ctx = small.getContext('2d', { willReadFrequently: true })!
  ctx.setTransform(SCAN_W / PAGE_W, 0, 0, SCAN_W / PAGE_W, 0, 0)
  ctx.imageSmoothingQuality = 'high'
  drawPage(ctx, page, desk.items(page.id).filter((item) => !only || touching(bounds(item), only)), 'blank', image)
  return scanOf(ctx.getImageData(0, 0, small.width, small.height).data, small.width, small.height)
}

/** 누른 글을 종이에서 오려 낸 그림 */
export function snapshot(desk: Desk, page: Page, box: Box): string | undefined {
  const image = page.pdf === undefined ? undefined : desk.picture(page)
  if (page.pdf !== undefined && !image) return
  const pad = 10, k = Math.min(2, 640 / (box.w + pad * 2)), sheet = canvas()
  sheet.width = Math.round((box.w + pad * 2) * k)
  sheet.height = Math.round((box.h + pad * 2) * k)
  const ctx = sheet.getContext('2d')!
  ctx.setTransform(k, 0, 0, k, (pad - box.x) * k, (pad - box.y) * k)
  drawPage(ctx, page, desk.items(page.id), 'blank', image)
  return sheet.toDataURL()
}
