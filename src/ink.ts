import { getStroke } from 'perfect-freehand'

/** x, y는 쪽 좌표(쪽 폭이 PAGE_W), pressure는 0~1, ms는 획 시작부터의 시간. 나중에 손글씨 인식에 그대로 쓴다. */
export type Point = [x: number, y: number, pressure: number, ms: number]
export type Paper = 'line' | 'grid' | 'dot' | 'blank'
/** pdf는 가져온 PDF의 쪽 번호(1부터) */
export type Page = { id: string; h: number; pdf?: number }

type Base = { id: string; page: string; at: number }
export type Stroke = Base & { tool: 'pen' | 'marker'; color: string; width: number; opacity?: number; points: Point[] }
export type TextBox = Base & { tool: 'text'; x: number; y: number; w: number; size: number; color: string; text: string }
export type Picture = Base & { tool: 'image'; x: number; y: number; w: number; h: number; file: string }
export type Item = Stroke | TextBox | Picture
export type Box = { x: number; y: number; w: number; h: number }
export type Spot = { x: number; y: number }

export const PAGE_W = 1000
export const PAGE_H = 1414
export const GAP = 24
export const LINE_HEIGHT = 1.4
export const FONT = "'Wanted Sans Variable', system-ui, sans-serif"
const RULE = 40

export const fileUrl = (name: string) => `/api/files/${name}`

export const isStroke = (item: Item): item is Stroke => item.tool === 'pen' || item.tool === 'marker'

/** 쪽마다 위쪽 위치. 마지막 값은 전체 높이 + GAP. */
export function pageTops(pages: Page[]) {
  const tops = [0]
  for (const page of pages) tops.push(tops.at(-1)! + page.h + GAP)
  return tops
}

/** 문서 좌표가 놓인 쪽의 순서. 쪽 바깥이나 쪽 사이면 -1. */
export const pageAt = (x: number, y: number, tops: number[]) =>
  x < 0 || x > PAGE_W ? -1 : tops.findIndex((top, i) => y >= top && y <= tops[i + 1] - GAP)

function distanceToSegment(px: number, py: number, a: Point, b: Point) {
  const dx = b[0] - a[0], dy = b[1] - a[1]
  const length2 = dx * dx + dy * dy
  const t = length2 ? Math.max(0, Math.min(1, ((px - a[0]) * dx + (py - a[1]) * dy) / length2)) : 0
  return Math.hypot(px - a[0] - t * dx, py - a[1] - t * dy)
}

export function hits(stroke: Stroke, x: number, y: number, radius: number) {
  const reach = radius + stroke.width / 2
  return stroke.points.some((p, i) => distanceToSegment(x, y, stroke.points[i - 1] ?? p, p) <= reach)
}

// ---- 글자 상자 ----
let layouts = new WeakMap<TextBox, { lines: string[]; w: number; h: number }>()
let ruler: CanvasRenderingContext2D | undefined

/** 폭에 맞춰 줄을 나눈다. 영어 낱말은 통째로, 한글은 글자 단위로 넘긴다. */
export function layout(box: TextBox) {
  let result = layouts.get(box)
  if (result) return result
  ruler ??= document.createElement('canvas').getContext('2d')!
  ruler.font = `${box.size}px ${FONT}`
  const width = (s: string) => ruler!.measureText(s).width
  const lines: string[] = []
  for (const paragraph of box.text.split('\n')) {
    let line = ''
    for (const word of paragraph.match(/\s+|[!-~]+|./gu) ?? []) {
      for (const part of width(word) > box.w ? word : [word]) {
        if (line && width(line + part.trimEnd()) > box.w) {
          lines.push(line)
          line = ''
        }
        line += part
      }
    }
    lines.push(line)
  }
  result = { lines, w: Math.max(...lines.map(width), box.size), h: lines.length * box.size * LINE_HEIGHT }
  layouts.set(box, result)
  return result
}

// ---- 고르기, 옮기기 ----
export function bounds(item: Item): Box {
  if (item.tool === 'image') return item
  if (item.tool === 'text') return { ...layout(item), x: item.x, y: item.y }
  const r = item.width / 2
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity]
  for (const [x, y] of item.points) [x0, y0, x1, y1] = [Math.min(x0, x), Math.min(y0, y), Math.max(x1, x), Math.max(y1, y)]
  return { x: x0 - r, y: y0 - r, w: x1 - x0 + r * 2, h: y1 - y0 + r * 2 }
}

export function union(boxes: Box[]): Box {
  const x = Math.min(...boxes.map((b) => b.x)), y = Math.min(...boxes.map((b) => b.y))
  return { x, y, w: Math.max(...boxes.map((b) => b.x + b.w)) - x, h: Math.max(...boxes.map((b) => b.y + b.h)) - y }
}

export const within = (box: Box, { x, y }: Spot, margin = 0) =>
  x >= box.x - margin && x <= box.x + box.w + margin && y >= box.y - margin && y <= box.y + box.h + margin

function inside(loop: Spot[], x: number, y: number) {
  let odd = false
  loop.forEach((a, i) => {
    const b = loop[(i + 1) % loop.length]
    if (a.y > y !== b.y > y && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x) odd = !odd
  })
  return odd
}

/** 올가미 안에 점이 절반 넘게 들어온 획, 가운데가 들어온 글자와 사진을 고른다. */
export function caught(item: Item, loop: Spot[]) {
  if (isStroke(item)) return item.points.filter(([x, y]) => inside(loop, x, y)).length * 2 > item.points.length
  const box = bounds(item)
  return inside(loop, box.x + box.w / 2, box.y + box.h / 2)
}

/** (x, y)를 기준으로 k배 하고 (dx, dy)만큼 옮긴다. */
export type Shift = { x: number; y: number; k: number; dx: number; dy: number }

export function shifted(item: Item, { x, y, k, dx, dy }: Shift): Item {
  const round = (n: number) => Math.round(n * 10) / 10
  const at = (px: number, py: number) => [round(x + (px - x) * k + dx), round(y + (py - y) * k + dy)] as const
  if (isStroke(item)) {
    return { ...item, width: item.width * k, points: item.points.map(([px, py, p, ms]) => [...at(px, py), p, ms]) }
  }
  const [nx, ny] = at(item.x, item.y)
  return item.tool === 'text'
    ? { ...item, x: nx, y: ny, w: item.w * k, size: item.size * k }
    : { ...item, x: nx, y: ny, w: item.w * k, h: item.h * k }
}

// ---- 그리기 ----
const paths = new WeakMap<Stroke, Path2D>()

/** 획의 윤곽 점. 이웃한 점의 가운데를 잇고 점을 조절점으로 쓰면 매끄러운 윤곽이 된다. */
export const edgeOf = (stroke: Stroke) =>
  getStroke(stroke.points, {
    size: stroke.width,
    thinning: stroke.tool === 'pen' ? 0.5 : 0,
    streamline: 0.35,
    simulatePressure: false,
    last: true,
  })

function outline(stroke: Stroke) {
  const edge = edgeOf(stroke)
  const path = new Path2D()
  edge.forEach(([x, y], i) => {
    const [nx, ny] = edge[(i + 1) % edge.length]
    if (i === 0) path.moveTo((x + nx) / 2, (y + ny) / 2)
    else path.quadraticCurveTo(x, y, (x + nx) / 2, (y + ny) / 2)
  })
  path.closePath()
  return path
}

const pictures = new Map<string, HTMLImageElement>()
/** 사진이 늦게 도착하면 부를 함수들 */
export const onPicture = new Set<() => void>()

function picture(file: string) {
  let img = pictures.get(file)
  if (!img) {
    img = new Image()
    img.onload = () => onPicture.forEach((redraw) => redraw())
    img.src = fileUrl(file)
    pictures.set(file, img)
  }
  return img.complete && img.naturalWidth ? img : undefined
}

/** 쪽 좌표로 맞춘 ctx에 하나를 그린다. 쓰는 중인 획은 계속 바뀌므로 cache를 끈다. */
export function drawItem(ctx: CanvasRenderingContext2D, item: Item, cache = true) {
  if (item.tool === 'image') {
    const img = picture(item.file)
    if (img) ctx.drawImage(img, item.x, item.y, item.w, item.h)
    return
  }
  ctx.fillStyle = item.color
  if (item.tool === 'text') {
    const step = item.size * LINE_HEIGHT
    ctx.font = `${item.size}px ${FONT}`
    ctx.textBaseline = 'middle'
    layout(item).lines.forEach((line, i) => ctx.fillText(line, item.x, item.y + (i + 0.5) * step))
    return
  }
  let path = cache ? paths.get(item) : undefined
  if (!path) {
    path = outline(item)
    if (cache) paths.set(item, path)
  }
  ctx.save()
  if (item.tool === 'marker') ctx.globalCompositeOperation = 'multiply'
  ctx.globalAlpha = item.opacity ?? 1
  ctx.fill(path)
  ctx.restore()
}

export function clipTo(ctx: CanvasRenderingContext2D, page: Page) {
  ctx.beginPath()
  ctx.rect(0, 0, PAGE_W, page.h)
  ctx.clip()
}

// 글꼴이 늦게 오면 대체 글꼴로 잰 줄바꿈을 버리고 다시 그린다.
globalThis.document?.fonts.addEventListener('loadingdone', () => {
  layouts = new WeakMap()
  for (const redraw of onPicture) redraw()
})

export function drawPaper(ctx: Pick<CanvasRenderingContext2D, 'fillStyle' | 'fillRect'>, h: number, paper: Paper) {
  ctx.fillStyle = paper === 'dot' ? '#b9bdc6' : '#e0e3ea'
  if (paper === 'line') for (let y = RULE * 3; y < h; y += RULE) ctx.fillRect(0, y, PAGE_W, 1)
  if (paper === 'grid') {
    for (let y = RULE; y < h; y += RULE) ctx.fillRect(0, y, PAGE_W, 1)
    for (let x = RULE; x < PAGE_W; x += RULE) ctx.fillRect(x, 0, 1, h)
  }
  if (paper === 'dot') {
    for (let y = RULE; y < h; y += RULE) for (let x = RULE; x < PAGE_W; x += RULE) ctx.fillRect(x - 1.5, y - 1.5, 3, 3)
  }
}

export function drawPage(ctx: CanvasRenderingContext2D, page: Page, items: Item[], paper: Paper, pdf?: CanvasImageSource) {
  ctx.save()
  clipTo(ctx, page)
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, PAGE_W, page.h)
  if (page.pdf === undefined) drawPaper(ctx, page.h, paper)
  else if (pdf) ctx.drawImage(pdf, 0, 0, PAGE_W, page.h)
  for (const item of items) drawItem(ctx, item)
  ctx.restore()
}
