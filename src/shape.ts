import type { Point, Spot } from './ink.ts'

/** 이보다 작은 것은 글씨로 본다. */
const MIN = 80
const STEP = 8

const far = (a: Spot, b: Spot) => Math.hypot(a.x - b.x, a.y - b.y)
const mean = (list: number[]) => list.reduce((sum, n) => sum + n, 0) / list.length

function toSegment(p: Spot, a: Spot, b: Spot) {
  const dx = b.x - a.x, dy = b.y - a.y
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy || 1)))
  return far(p, { x: a.x + t * dx, y: a.y + t * dy })
}

/** 꺾이는 곳만 남긴다 (Ramer–Douglas–Peucker). */
function corners(spots: Spot[], slack: number): Spot[] {
  const a = spots[0], b = spots.at(-1)!
  let at = 0, most = slack
  spots.forEach((p, i) => {
    const d = toSegment(p, a, b)
    if (d > most) [at, most] = [i, d]
  })
  return at ? [...corners(spots.slice(0, at + 1), slack).slice(0, -1), ...corners(spots.slice(at), slack)] : [a, b]
}

function polygon(spots: Spot[], middle: Spot, diagonal: number) {
  // 가운데에서 가장 먼 점은 꼭짓점이므로 거기서 시작한다.
  const first = spots.reduce((best, p, i) => (far(p, middle) > far(spots[best], middle) ? i : best), 0)
  const loop = [...spots.slice(first), ...spots.slice(0, first + 1)]
  for (let slack = 0.04; slack <= 0.2; slack += 0.02) {
    const found = corners(loop, slack * diagonal).slice(0, -1)
    if (found.length < 3) return
    if (found.length <= 4) return convex(found) ? found : undefined
  }
}

/** 나비넥타이처럼 꼬인 모양을 걸러 낸다. */
function convex(found: Spot[]) {
  const turns = found.map((a, i) => {
    const b = found[(i + 1) % found.length], c = found[(i + 2) % found.length]
    return Math.sign((b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x))
  })
  return turns.every((turn) => turn === turns[0])
}

/** 네 변이 거의 가로세로면 반듯한 직사각형으로 맞춘다. */
function upright(found: Spot[]) {
  if (found.length !== 4) return found
  const flat = found.every((a, i) => {
    const b = found[(i + 1) % 4], dx = Math.abs(a.x - b.x), dy = Math.abs(a.y - b.y)
    return Math.min(dx, dy) < Math.max(dx, dy) * 0.2
  })
  if (!flat) return found
  const xs = found.map((p) => p.x).sort((a, b) => a - b), ys = found.map((p) => p.y).sort((a, b) => a - b)
  const [l, r, t, b] = [(xs[0] + xs[1]) / 2, (xs[2] + xs[3]) / 2, (ys[0] + ys[1]) / 2, (ys[2] + ys[3]) / 2]
  return [{ x: l, y: t }, { x: r, y: t }, { x: r, y: b }, { x: l, y: b }]
}

/** 손으로 그린 획이 선, 타원, 삼각형, 사각형에 가까우면 반듯한 획으로 바꾼다. 아니면 undefined. */
export function tidy(points: Point[]): Point[] | undefined {
  const spots = points.map(([x, y]) => ({ x, y }))
  const xs = spots.map((p) => p.x), ys = spots.map((p) => p.y)
  const left = Math.min(...xs), top = Math.min(...ys), w = Math.max(...xs) - left, h = Math.max(...ys) - top
  const diagonal = Math.hypot(w, h)
  if (diagonal < MIN) return
  const start = spots[0], end = spots.at(-1)!
  const pressure = Math.round(mean(points.map((p) => p[2])) * 1000) / 1000
  const time = points.at(-1)![3]
  const build = (path: Spot[]): Point[] => path.map(({ x, y }, i) =>
    [Math.round(x * 10) / 10, Math.round(y * 10) / 10, pressure, Math.round((time * i) / (path.length - 1))])

  const length = far(start, end)
  if (length > diagonal * 0.9 && spots.every((p) => toSegment(p, start, end) < length * 0.06)) return build([start, end])
  if (length > diagonal * 0.25) return

  const middle = { x: left + w / 2, y: top + h / 2 }
  let rx = w / 2, ry = h / 2
  const roundError = mean(spots.map((p) => Math.abs(Math.hypot((p.x - middle.x) / (rx || 1), (p.y - middle.y) / (ry || 1)) - 1))) * Math.min(rx, ry)
  const found = polygon(spots, middle, diagonal)
  const sides = (list: Spot[], p: Spot) => Math.min(...list.map((a, i) => toSegment(p, a, list[(i + 1) % list.length])))
  const cornerError = found ? mean(spots.map((p) => sides(found, p))) : Infinity
  if (Math.min(roundError, cornerError) > diagonal * 0.035) return

  if (found && cornerError < roundError) {
    const list = upright(found)
    return build([...list.flatMap((a, i) => {
      const b = list[(i + 1) % list.length], n = Math.ceil(far(a, b) / STEP)
      // 획을 그릴 때 점을 부드럽게 잇느라 모서리가 둥글어지므로 꼭짓점을 겹쳐 둔다.
      return [a, a, a, a, ...Array.from({ length: n }, (_, k) => ({ x: a.x + ((b.x - a.x) * k) / n, y: a.y + ((b.y - a.y) * k) / n }))]
    }), list[0], list[0], list[0], list[0]])
  }
  if (Math.abs(rx - ry) < Math.max(rx, ry) * 0.12) rx = ry = (rx + ry) / 2
  const n = Math.max(24, Math.ceil((Math.PI * (rx + ry)) / STEP))
  return build(Array.from({ length: n + 1 }, (_, i) => {
    const t = (i / n) * Math.PI * 2 - Math.PI / 2
    return { x: middle.x + Math.cos(t) * rx, y: middle.y + Math.sin(t) * ry }
  }))
}
