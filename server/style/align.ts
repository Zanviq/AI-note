import type { Box, Point } from '../../src/ink.ts'
import { partKey } from '../../src/hand/compose.ts'
import { frame, partInk, partsOf, plainInk, type Part } from '../../src/hand/hangul.ts'
import type { Dot, Ink } from '../../src/hand/types.ts'

/*
 * 한 줄의 글과 획이 있을 때 어느 획이 어느 글자인지 찾는다.
 * 쓴 순서대로 획을 글자 수만큼 나누는 모든 방법 가운데, 글자마다 기본 모양과 가장 닮는 나눔을 고른다(동적 계획법).
 * 글자 안에서도 같은 방법으로 획을 자모에 나눈다.
 */

export type Pen = { id: string; at: number; points: Point[] }
/** cost는 기본 모양과의 거리(글자 높이가 100). 낮을수록 확실하다. */
export type Letter = { char: string; ink: Ink; cost: number; parts: { key: string; place: string; ink: Ink; box: Box; cost: number; base: Box; /** 다른 자모로 읽히지 않는지 */ clear: boolean }[]; box: Box; strokeIds: string[] }
export type Aligned = { letters: Letter[]; /** 글자 높이(쪽 좌표) */ em: number; /** 글자마다 앞 글자와의 사이(em=100), 낱말이 바뀌면 space */ gaps: number[]; spaces: number[]; cost: number }

/** 모양 비교용 점: 자리와 방향(거꾸로 그어도 같게 두 배 각) */
type Cloud = { xy: Float64Array; box: Box }

const STEP = 11
function cloud(lines: number[][][]): Cloud {
  const out: number[] = []
  for (const line of lines) {
    let left = 0
    if (line.length === 1) out.push(line[0][0], line[0][1], 0, 0)
    for (let i = 1; i < line.length; i++) {
      const [ax, ay] = line[i - 1], dx = line[i][0] - ax, dy = line[i][1] - ay, length = Math.hypot(dx, dy)
      if (!length) continue
      const a = 2 * Math.atan2(dy, dx), c = Math.cos(a), s = Math.sin(a)
      for (; left <= length; left += STEP) out.push(ax + (dx * left) / length, ay + (dy * left) / length, c, s)
      left -= length
    }
  }
  return { xy: Float64Array.from(out), box: frame(lines) }
}

const TURN = 9
/** 두 모양의 거리. 서로 가장 가까운 점까지의 평균이고, 방향이 다르면 더 멀게 본다. */
function apart(a: Cloud, b: Cloud, map: (x: number, y: number, out: Float64Array, i: number) => void) {
  const p = new Float64Array(a.xy.length), q = b.xy
  for (let i = 0; i < p.length; i += 4) {
    map(a.xy[i], a.xy[i + 1], p, i)
    p[i + 2] = a.xy[i + 2]
    p[i + 3] = a.xy[i + 3]
  }
  const back = new Float64Array(q.length / 4).fill(Infinity)
  let sum = 0
  for (let i = 0; i < p.length; i += 4) {
    let best = Infinity
    for (let k = 0; k < q.length; k += 4) {
      const dx = p[i] - q[k], dy = p[i + 1] - q[k + 1]
      const d = dx * dx + dy * dy + TURN * TURN * (1 - p[i + 2] * q[k + 2] - p[i + 3] * q[k + 3])
      if (d < best) best = d
      if (d < back[k / 4]) back[k / 4] = d
    }
    sum += Math.sqrt(best)
  }
  const there = sum / (p.length / 4 || 1)
  const here = back.reduce((s, d) => s + Math.sqrt(d), 0) / (back.length || 1)
  return (there + here) / 2
}

/** 상자끼리 맞춘다. 가늘고 긴 글자(이, ㅡ)는 억지로 늘이지 않는다. */
function onto(from: Box, to: Box) {
  const k = Math.max(from.w, from.h) ? Math.max(to.w, to.h) / Math.max(from.w, from.h) : 1
  const scale = (a: number, b: number) => (a < 1e-6 ? k : Math.min(k * 1.7, Math.max(k / 1.7, b / a)))
  const kx = scale(from.w, to.w), ky = scale(from.h, to.h)
  const cx = from.x + from.w / 2, cy = from.y + from.h / 2, tx = to.x + to.w / 2, ty = to.y + to.h / 2
  return (x: number, y: number, out: Float64Array, i: number) => { out[i] = tx + (x - cx) * kx; out[i + 1] = ty + (y - cy) * ky }
}

const shapes = new Map<string, { cloud: Cloud; count: number }>()
function shapeOf(char: string) {
  let shape = shapes.get(char)
  if (!shape) {
    const ink = plainInk(char)
    if (!ink) return
    shapes.set(char, (shape = { cloud: cloud(ink), count: ink.length }))
  }
  return shape
}

const median = (list: number[]) => {
  const sorted = [...list].sort((a, b) => a - b)
  return sorted.length ? (sorted[(sorted.length - 1) >> 1] + sorted[sorted.length >> 1]) / 2 : 0
}
const join = (a: Box, b: Box): Box => {
  const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y)
  return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y }
}

const MOST = 16

/** 획을 순서대로 글자에 나눈다. 글자마다 [첫 획, 끝 획 다음, 거리]를 준다. */
function split(chars: string[], lines: Point[][], em: number): { cuts: [number, number, number][]; cost: number } | undefined {
  const n = chars.length, m = lines.length
  const all = chars.map(shapeOf)
  if (m < n || all.some((s) => !s)) return
  const shape = all as NonNullable<(typeof all)[number]>[]
  const boxes = lines.map((line) => frame([line]))
  const k = 100 / em
  const scaled = lines.map((line) => line.map(([x, y]) => [x * k, y * k]))
  const groups = new Map<number, Cloud>()
  const group = (a: number, b: number) => {
    let g = groups.get(a * 1000 + b)
    if (!g) groups.set(a * 1000 + b, (g = cloud(scaled.slice(a, b))))
    return g
  }
  // 글자가 있을 만한 자리에서 너무 먼 나눔은 보지 않는다.
  const widths = shape.map((s) => s.cloud.box.w + 14)
  const total = widths.reduce((a, b) => a + b, 0)
  const whole = boxes.reduce(join)
  let seen = 0
  const middles = widths.map((w) => { seen += w; return whole.x + (whole.w * (seen - w / 2)) / total })
  const reach = Math.max(whole.w * 0.22, em * 2)

  const best = Array.from({ length: n + 1 }, () => new Float64Array(m + 1).fill(Infinity))
  const from = Array.from({ length: n + 1 }, () => new Int32Array(m + 1))
  best[0][0] = 0
  for (let i = 1; i <= n; i++) {
    const { cloud: want, count } = shape[i - 1]
    for (let a = i - 1; a < m; a++) {
      if (best[i - 1][a] === Infinity) continue
      let box = boxes[a]
      for (let b = a + 1; b <= Math.min(m - (n - i), a + Math.min(MOST, count + 3)); b++) {
        if (b > a + 1) box = join(box, boxes[b - 1])
        const w = box.w * k, h = box.h * k
        if (w > want.box.w * 2.2 + 30) break
        if (Math.abs(box.x + box.w / 2 - middles[i - 1]) > reach) continue
        let cost = 0
        const size = (got: number, hope: number) => Math.abs(Math.log((got + 12) / (hope + 12)))
        cost += 7 * size(w, want.box.w) + 7 * size(h, want.box.h)
        // 획을 이어 쓰는 일은 흔하지만 기본보다 많이 나눠 쓰는 일은 드물다.
        cost += b - a > count ? 3 * (b - a - count) : 0.5 * (count - b + a)
        // 이 글자의 너비 안에 이웃한 글자의 획이 들어오면 잘못 나눈 것이다.
        for (const o of [a - 1, a - 2, b, b + 1]) {
          const other = boxes[o]
          if (!other) continue
          const x = other.x + other.w / 2
          if (x > box.x + box.w * 0.12 && x < box.x + box.w * 0.88) cost += 5
          else if (o < a ? x > box.x + box.w : x < box.x) cost += 8
        }
        // 모양은 재는 값이 비싸므로 나머지만으로 이미 졌으면 재지 않는다.
        if (best[i - 1][a] + cost >= best[i][b]) continue
        const sum = best[i - 1][a] + cost + apart(group(a, b), want, onto(group(a, b).box, want.box))
        if (sum < best[i][b]) { best[i][b] = sum; from[i][b] = a }
      }
    }
  }
  if (best[n][m] === Infinity) return
  const cuts: [number, number, number][] = []
  for (let i = n, b = m; i > 0; i--) {
    const a = from[i][b]
    cuts.unshift([a, b, best[i][b] - best[i - 1][a]])
    b = a
  }
  return { cuts, cost: best[n][m] / n }
}

const RIVALS = [[...'ㄱㄴㄷㄹㅁㅂㅅㅇㅈㅊㅋㅌㅍㅎ'], [...'ㅏㅑㅓㅕㅣㅐㅒㅔㅖ'], [...'ㅗㅛㅜㅠㅡ']]
/** 특히 헷갈리는 짝은 분명한 것만 쓴다. 나머지는 학생의 버릇으로 보고 조금 닮아도 둔다. */
const CLOSE: Record<string, number> = { ㅁㅇ: 1.5, ㅛㅗ: 0.5, ㅠㅜ: 0.5, ㅑㅏ: 0.5, ㅕㅓ: 0.5 }
/** 다른 자모로 읽힐 모양인지. 둥글게 쓴 ㅁ으로 '명'을 쓰면 '영'이 되므로 그런 표본은 쓰지 않는다. */
function mistaken(mine: Cloud, part: Part, own: number) {
  return RIVALS.find((list) => list.includes(part.jamo))!.some((jamo) => {
    if (jamo === part.jamo) return false
    const other = cloud(partInk({ ...part, jamo }))
    return apart(mine, other, onto(mine.box, other.box)) < own + (CLOSE[part.jamo + jamo] ?? -2.5)
  })
}

/** 한 글자의 획을 자모에 나눈다. 두 자모를 한 획에 이어 썼으면 나누지 않는다. */
function splitParts(char: string, ink: Ink): Letter['parts'] {
  const parts = partsOf(char)
  if (!parts || ink.length < parts.length) return []
  const map = onto(frame(ink), shapeOf(char)!.cloud.box)
  const at = new Float64Array(2)
  const fitted = ink.map((line) => line.map(([x, y]) => { map(x, y, at, 0); return [at[0], at[1]] }))
  const wants = parts.map((part) => ({ cloud: cloud(partInk(part)), count: partInk(part).length }))
  const n = parts.length, m = ink.length
  const best = Array.from({ length: n + 1 }, () => new Float64Array(m + 1).fill(Infinity))
  const from = Array.from({ length: n + 1 }, () => new Int32Array(m + 1))
  const same = (x: number, y: number, out: Float64Array, i: number) => { out[i] = x; out[i + 1] = y }
  best[0][0] = 0
  for (let i = 1; i <= n; i++) {
    for (let a = i - 1; a < m; a++) {
      if (best[i - 1][a] === Infinity) continue
      for (let b = a + 1; b <= m - (n - i); b++) {
        const { cloud: want, count } = wants[i - 1]
        const cost = apart(cloud(fitted.slice(a, b)), want, same) + Math.max(0, b - a - count) * 3
        if (best[i - 1][a] + cost < best[i][b]) { best[i][b] = best[i - 1][a] + cost; from[i][b] = a }
      }
    }
  }
  if (best[n][m] === Infinity) return []
  const out: Letter['parts'] = []
  for (let i = n, b = m; i > 0; i--) {
    const a = from[i][b], part = parts[i - 1], own = ink.slice(a, b)
    // 자리까지 맞춘 모양 거리로 다시 잰다. 자리는 학생마다 다르므로 벌하지 않는다.
    const mine = cloud(own)
    // 획이 더 많거나 길면 옆 자모가 섞였거나 이어 쓴 것이다. 구름의 점은 일정한 간격이라 점의 수가 길이다.
    const want = wants[i - 1], ratio = (c: Cloud) => c.xy.length / 4 / ((c.box.w + c.box.h) / STEP + 1)
    const extra = Math.max(0, b - a - want.count) * 4 + Math.max(0, ratio(mine) / ratio(want.cloud) - 1.3) * 16
    const near = apart(mine, want.cloud, onto(mine.box, want.cloud.box)), cost = near + extra
    out.unshift({ key: partKey(part), place: part.place, ink: own, box: frame(own), base: part.box, cost, clear: !mistaken(mine, part, near) })
    b = a
  }
  return out
}

/** 줄의 글자에 획을 나눈다. 글에 기본 모양이 없는 글자가 있거나 획이 모자라면 undefined */
export function align(text: string, pens: Pen[]): Aligned | undefined {
  const source = text.normalize('NFC').trim()
  const chars = [...source].filter((c) => c.trim())
  if (!chars.length || pens.length < chars.length || pens.length > 400) return
  const byTime = [...pens].sort((a, b) => a.at - b.at)
  const boxOf = new Map(pens.map((pen) => [pen, frame([pen.points])]))
  const run = (order: Pen[]) => {
    // 글자 높이를 모르므로 줄 높이로 시작해 나눈 결과로 한 번 고친다.
    const tall = pens.map((p) => boxOf.get(p)!).reduce(join)
    const wide = chars.reduce((sum, c) => sum + (shapeOf(c)?.cloud.box.w ?? 0) + 14, 0)
    let em = Math.min(tall.h, (tall.w / wide) * 130) || 1
    let found = split(chars, order.map((p) => p.points), em)
    if (!found) return
    em = sizeOf(chars, order, found.cuts) || em
    found = split(chars, order.map((p) => p.points), em) ?? found
    return { ...found, order, em: sizeOf(chars, order, found.cuts) || em }
  }
  let found = run(byTime)
  // 빠뜨린 획을 나중에 채워 쓴 줄은 왼쪽부터의 순서가 더 잘 맞는다.
  if (!found || found.cost > 12) {
    const middle = (p: Pen) => boxOf.get(p)!.x + boxOf.get(p)!.w / 2
    const other = run([...byTime].sort((a, b) => middle(a) - middle(b)))
    if (other && (!found || other.cost < found.cost - 1)) found = other
  }
  if (!found) return
  const { order, em, cuts } = found
  const k = 100 / em

  // 줄이 기울었을 수 있으므로 글자마다 줄 윗선의 높이를 직선으로 맞춘다.
  const tops = cuts.map(([a, b], i) => {
    const box = order.slice(a, b).map((p) => boxOf.get(p)!).reduce(join), want = shapeOf(chars[i])!.cloud.box
    return { box, x: box.x + box.w / 2, y: box.y + box.h / 2 - ((want.y + want.h / 2) * em) / 100 }
  })
  const slope = tops.length > 5 ? median(tops.flatMap((a, i) => tops.slice(i + 3).map((b) => (b.y - a.y) / (b.x - a.x || 1)))) : 0
  const base = median(tops.map((t) => t.y - slope * t.x))

  const letters = cuts.map(([a, b, cost], i): Letter => {
    const { box } = tops[i], own = order.slice(a, b)
    const ink = own.map((pen) => pen.points.map(([x, y, p, ms]): Dot => [(x - box.x) * k, (y - slope * x - base) * k, p, ms]))
    return { char: chars[i], ink, cost, parts: splitParts(chars[i], ink), box, strokeIds: own.map((p) => p.id) }
  })
  const gaps: number[] = [], spaces: number[] = []
  let at = -1, apartWords = false
  for (const c of source) {
    if (!c.trim()) { apartWords = true; continue }
    at++
    if (at) (apartWords ? spaces : gaps).push((tops[at].box.x - tops[at - 1].box.x - tops[at - 1].box.w) * k)
    apartWords = false
  }
  return { letters, em, gaps, spaces, cost: found.cost }
}

const sizeOf = (chars: string[], order: Pen[], cuts: [number, number, number][]) =>
  median(cuts.flatMap(([a, b], i) => {
    const want = shapeOf(chars[i])!.cloud.box, got = frame(order.slice(a, b).map((p) => p.points))
    return want.h > 40 ? [(got.h / want.h) * 100] : []
  }))
