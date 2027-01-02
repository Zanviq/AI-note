import { getStroke } from 'perfect-freehand'
import { token } from './tokens.ts'

/** x, y는 쪽 좌표(쪽 폭이 PAGE_W), pressure는 0~1, ms는 획 시작부터의 시간. 나중에 손글씨 인식에 그대로 쓴다. */
export type Point = [x: number, y: number, pressure: number, ms: number]
export type Paper = 'line' | 'grid' | 'dot' | 'blank'
/** pdf는 가져온 PDF의 쪽 번호(1부터) */
export type Page = { id: string; h: number; pdf?: number }

/** by: 학생이 아니라 학습 비서가 그리고 학생이 남기기로 한 것 */
type Base = { id: string; page: string; at: number; by?: 'tutor' }
/** 펜 종류. 없으면 pen은 볼펜, marker는 둥근 형광펜이다. */
export type Kind = 'fountain' | 'brush' | 'felt' | 'pencil' | 'dash' | 'chisel'
export type Stroke = Base & { tool: 'pen' | 'marker'; kind?: Kind; color: string; width: number; opacity?: number; points: Point[] }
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

/** 두 점뿐인 획(직선)은 필압이 이어지도록 사이를 채운다. */
function filled(points: Point[]): Point[] {
  if (points.length !== 2) return points
  const [a, b] = points
  return Array.from({ length: 9 }, (_, i) => a.map((n, k) => n + ((b[k] - n) * i) / 8) as Point)
}

const lengthOf = (points: Point[]) =>
  points.reduce((sum, p, i) => sum + (i ? Math.hypot(p[0] - points[i - 1][0], p[1] - points[i - 1][1]) : 0), 0)

/** 만년필: 비스듬한 펜촉(45도)이라 오른쪽 위로 그으면 가늘고 오른쪽 아래로 그으면 굵다. 필압 자리에 반지름 비율을 담는다. */
function nibbed({ points, width }: Stroke): Point[] {
  const list = filled(points)
  const reach = width * 0.6
  let from = 0
  let wide: number | undefined
  const ratios = list.map(([x, y], i) => {
    // 바로 앞 점은 너무 가까워 방향이 흔들리므로 조금 떨어진 점과 견준다.
    while (from + 1 < i && Math.hypot(x - list[from + 1][0], y - list[from + 1][1]) >= reach) from++
    const dx = x - list[from][0], dy = y - list[from][1], length = Math.hypot(dx, dy)
    if (length < reach) return wide
    const now = Math.abs(dx + dy) / length / Math.SQRT2
    wide = wide === undefined ? now : wide + (now - wide) * 0.35
    return wide
  })
  const first = ratios.find((r) => r !== undefined) ?? 0.6
  return list.map(([x, y, p, ms], i) => [x, y, (0.2 + 0.45 * (ratios[i] ?? first)) * (0.6 + 0.8 * p), ms])
}

/** 점선: 굵기에 맞춘 길이로 끊는다. */
function dashed({ points, width }: Stroke) {
  const dashes: Point[][] = [[points[0]]]
  let on = true
  let left = width * 3
  for (let i = 1; i < points.length; i++) {
    let a = points[i - 1]
    const b = points[i]
    let rest = Math.hypot(b[0] - a[0], b[1] - a[1])
    while (rest > left) {
      a = a.map((n, k) => n + ((b[k] - n) * left) / rest) as Point
      rest -= left
      if (on) dashes.at(-1)!.push(a)
      else dashes.push([a])
      on = !on
      left = width * (on ? 3 : 2.5)
    }
    left -= rest
    if (on) dashes.at(-1)!.push(b)
  }
  return dashes
}

/** 점들을 감싸는 볼록한 다각형. 도는 방향이 늘 같아 여러 개를 겹쳐 칠해도 구멍이 나지 않는다. */
function hull(spots: number[][]) {
  const sorted = [...spots].sort((a, b) => a[0] - b[0] || a[1] - b[1])
  const half = (list: number[][]) => {
    const out: number[][] = []
    for (const p of list) {
      while (out.length > 1) {
        const [a, b] = out.slice(-2)
        if ((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]) > 0) break
        out.pop()
      }
      out.push(p)
    }
    return out.slice(0, -1)
  }
  return [...half(sorted), ...half(sorted.reverse())]
}

/** 네모 형광펜: 세로로 긴 네모 촉이 지나간 자리. 가로로 그으면 양 끝이 반듯하다. */
function swept({ points, width }: Stroke) {
  const h = width / 2, w = width / 8
  let [x, y] = points[0]
  const nibs = points.map((p, i) => {
    const k = i === points.length - 1 ? 1 : 0.65
    x += (p[0] - x) * k
    y += (p[1] - y) * k
    return [[x - w, y - h], [x + w, y - h], [x + w, y + h], [x - w, y + h]]
  })
  return nibs.length === 1 ? [hull(nibs[0])] : nibs.slice(1).map((nib, i) => hull([...nibs[i], ...nib]))
}

/** 획을 칠할 윤곽들. 하나로 합쳐 칠한다. */
export function edgesOf(stroke: Stroke): number[][][] {
  const { kind, points, width } = stroke
  const edge = (list: Point[], thinning: number, more = {}) =>
    getStroke(list, { size: width, thinning, streamline: 0.35, simulatePressure: false, last: true, ...more })
  if (kind === 'chisel') return swept(stroke)
  if (kind === 'dash') return dashed(stroke).map((dash) => edge(dash, 0))
  if (kind === 'felt' || stroke.tool === 'marker') return [edge(points, 0)]
  if (kind === 'fountain') return [edge(nibbed(stroke), 1)]
  if (kind === 'pencil') return [edge(filled(points), 0.3)]
  if (kind === 'brush') {
    const length = lengthOf(points), [a, b] = [points[0], points.at(-1)!]
    // 반듯하게 닫힌 도형은 이음매가 벌어지지 않게 끝을 뾰족하게 하지 않는다.
    const open = length > width && Math.hypot(a[0] - b[0], a[1] - b[1]) > width / 2
    const list = filled(points).map(([x, y, p, ms]): Point => [x, y, 0.08 + 0.72 * p ** 1.2, ms])
    return [edge(list, 1, open ? { end: { taper: Math.min(width * 4, length * 0.35) } } : {})]
  }
  return [edge(points, 0.5)]
}

type Pencil = Pick<Path2D, 'moveTo' | 'lineTo' | 'quadraticCurveTo' | 'closePath'>

/** 윤곽을 path에 옮긴다. 이웃한 점의 가운데를 잇고 점을 조절점으로 쓰면 매끄러운 윤곽이 된다. */
export function trace(stroke: Stroke, path: Pencil) {
  for (const edge of edgesOf(stroke)) {
    if (!edge.length) continue
    if (stroke.kind === 'chisel') {
      edge.forEach(([x, y], i) => (i ? path.lineTo(x, y) : path.moveTo(x, y)))
    } else {
      const middle = (i: number) => {
        const a = edge[i % edge.length], b = edge[(i + 1) % edge.length]
        return [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] as const
      }
      path.moveTo(...middle(0))
      for (let i = 1; i <= edge.length; i++) path.quadraticCurveTo(edge[i % edge.length][0], edge[i % edge.length][1], ...middle(i))
    }
    path.closePath()
  }
}

/** 연필 결 무늬 한 장이 덮는 쪽 좌표 크기 */
export const GRAIN = 96
const GRAIN_PX = 256
const grains = new Map<string, HTMLCanvasElement>()

/** 종이 결에 흑연이 드문드문 묻은 무늬. 이어 붙여도 티가 나지 않게 가장자리를 맞춘다. */
export function grain(color: string) {
  let canvas = grains.get(color)
  if (canvas) return canvas
  canvas = Object.assign(document.createElement('canvas'), { width: GRAIN_PX, height: GRAIN_PX })
  const ctx = canvas.getContext('2d')!
  ctx.fillStyle = color
  ctx.fillRect(0, 0, GRAIN_PX, GRAIN_PX)
  const image = ctx.getImageData(0, 0, GRAIN_PX, GRAIN_PX)
  let seed = 7
  const noise = Float32Array.from({ length: GRAIN_PX ** 2 }, () => (seed = (seed * 48271) % 2147483647) / 2147483647)
  const at = (x: number, y: number) => noise[((y + GRAIN_PX) % GRAIN_PX) * GRAIN_PX + ((x + GRAIN_PX) % GRAIN_PX)]
  for (let y = 0; y < GRAIN_PX; y++) for (let x = 0; x < GRAIN_PX; x++) {
    const rough = (at(x, y) * 2 + at(x + 1, y) + at(x - 1, y) + at(x, y + 1) + at(x, y - 1)) / 6
    image.data[(y * GRAIN_PX + x) * 4 + 3] = 255 * Math.max(0.25, Math.min(1, (rough - 0.2) * 2.6))
  }
  ctx.putImageData(image, 0, 0)
  // 색을 직접 고르는 동안 색마다 쌓이지 않게 한다.
  if (grains.size >= 24) grains.clear()
  grains.set(color, canvas)
  return canvas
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
    path = new Path2D()
    trace(item, path)
    if (cache) paths.set(item, path)
  }
  ctx.save()
  if (item.tool === 'marker') ctx.globalCompositeOperation = 'multiply'
  ctx.globalAlpha = item.opacity ?? 1
  if (item.kind === 'pencil') {
    const pattern = ctx.createPattern(grain(item.color), 'repeat')!
    pattern.setTransform(new DOMMatrix().scale(GRAIN / GRAIN_PX))
    ctx.fillStyle = pattern
  }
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

/** 책상도 종이처럼 희므로 쪽 사이에 얇은 선 하나를 긋는다. 종이가 화면보다 좁으면 쓸 수 있는 곳이 어디까지인지 양옆에도 긋는다. */
export function drawEdges(ctx: CanvasRenderingContext2D, tops: number[], view: Spot & { s: number }, width: number, dpr: number) {
  const px = (n: number) => Math.round(n * dpr), line = Math.max(1, px(1))
  const left = view.x, right = left + PAGE_W * view.s, end = view.y + (tops.at(-1)! - GAP / 2) * view.s
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  ctx.fillStyle = token('--line')
  for (const top of tops.slice(1)) ctx.fillRect(px(left), px(view.y + (top - GAP / 2) * view.s), px(right) - px(left), line)
  if (right - left > width - 2) return
  for (const x of [left, right]) ctx.fillRect(px(x), px(view.y), line, px(end) - px(view.y))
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
