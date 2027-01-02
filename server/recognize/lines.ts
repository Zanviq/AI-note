/** 획을 글자와 표시로 가르고, 글자 획을 줄과 낱말로 묶는다. 그림을 보지 않고 좌표만 쓰므로 상자가 획과 정확히 맞는다. */
export type Point = [x: number, y: number, pressure: number, ms: number]
export type Box = { x: number; y: number; w: number; h: number }
export type Ink = { id: string; tool: string; at: number; width: number; color?: string; points: Point[] }
export type Line = { strokes: Ink[]; box: Box; em: number }
export type Sorted = { lines: Line[]; marks: Ink[] }

type Shape = { ink: Ink; x0: number; y0: number; x1: number; y1: number; cx: number; cy: number; w: number; h: number; length: number; closed: boolean }

const median = (values: number[], at = 0.5) => [...values].sort((a, b) => a - b)[Math.min(values.length - 1, Math.floor(values.length * at))] ?? 0

function shape(ink: Ink): Shape {
  let [x0, y0, x1, y1, length] = [Infinity, Infinity, -Infinity, -Infinity, 0]
  ink.points.forEach(([x, y], i) => {
    x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y)
    if (i) length += Math.hypot(x - ink.points[i - 1][0], y - ink.points[i - 1][1])
  })
  const [a, b] = [ink.points[0], ink.points.at(-1)!]
  const w = x1 - x0, h = y1 - y0
  return { ink, x0, y0, x1, y1, w, h, cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, length,
    closed: length > 2 * Math.max(w, h) && Math.hypot(a[0] - b[0], a[1] - b[1]) < 0.35 * Math.max(w, h) }
}

export function boxOf(strokes: Ink[]): Box {
  const shapes = strokes.map(shape), r = Math.max(...strokes.map((s) => s.width || 2)) / 2
  const x = Math.min(...shapes.map((s) => s.x0)) - r, y = Math.min(...shapes.map((s) => s.y0)) - r
  return { x, y, w: Math.max(...shapes.map((s) => s.x1)) + r - x, h: Math.max(...shapes.map((s) => s.y1)) + r - y }
}

/** 글자 하나의 크기. 획은 대개 글자의 절반쯤이므로 큰 획 쪽을 본다. */
function emOf(shapes: Shape[]) {
  const sizes = shapes.map((s) => Math.max(s.w, s.h)).filter((v) => v > 2)
  const middle = median(sizes)
  return Math.min(120, Math.max(14, median(sizes.filter((v) => v < middle * 4), 0.8) * 1.8))
}

const overlap = (a0: number, a1: number, b0: number, b1: number) => Math.min(a1, b1) - Math.max(a0, b0)

/** 글자로 보기에는 너무 크거나 길고, 다른 글자를 감싸거나 따라가는 획 */
function isMark(s: Shape, all: Shape[], em: number) {
  const near = (test: (o: Shape) => boolean) => all.reduce((n, o) => n + Number(o !== s && test(o)), 0)
  const big = Math.max(s.w, s.h)
  if (s.closed && big > em * 1.3) {
    return near((o) => o.cx > s.x0 && o.cx < s.x1 && o.cy > s.y0 && o.cy < s.y1 && Math.max(o.w, o.h) < big * 0.8) >= 2
  }
  if (s.w > em * 1.6 && s.h < Math.max(em * 0.45, s.w * 0.12)) {
    return !(s.w < em * 9 && (isBar(s, all, all, em) || isWrittenBar(s, all, em) || isArrow(s, all, em)))
  }
  return big > em * 3.2
}

/** 글과 글 사이에 쓴 긴 화살표(빛 → 포도당). 한쪽 끝에 화살촉이 걸려 있고 양옆의 같은 높이에 글이 있다. 밑줄과 달리 위에 글이 없다. */
function isArrow(s: Shape, all: Shape[], em: number) {
  const level = all.filter((o) => o !== s && Math.abs(o.cy - s.cy) < em * 0.7)
  const head = level.find((o) => o.w < em && o.h > em * 0.15 && o.h < em * 1.2 && o.y0 < s.cy && o.y1 > s.cy
    && [s.x0, s.x1].some((end) => end > o.x0 - em * 0.25 && end < o.x1 + em * 0.25))
  return !!head && !level.some((o) => o !== head && o.cx > s.x0 + em * 0.3 && o.cx < s.x1 - em * 0.3)
    && level.some((o) => o !== head && o.cx < s.x0 && s.x0 - o.x1 < em * 1.5) && level.some((o) => o !== head && o.cx > s.x1 && o.x0 - s.x1 < em * 1.5)
}

/** 바로 앞 획은 선 위에, 바로 다음 획은 선 아래에 썼고 둘 다 선 안에 들어오면 분자, 가로선, 분모 차례로 쓴 것이다. */
function isWrittenBar(s: Shape, all: Shape[], em: number) {
  let before: Shape | undefined, after: Shape | undefined
  for (const o of all) {
    if (o.ink.at < s.ink.at && (!before || o.ink.at > before.ink.at)) before = o
    if (o.ink.at > s.ink.at && (!after || o.ink.at < after.ink.at)) after = o
  }
  const inside = (o?: Shape) => !!o && o.cx > s.x0 && o.cx < s.x1
  return inside(before) && inside(after) && before!.cy < s.cy && s.cy - before!.y1 < em * 0.9 && after!.cy > s.cy && after!.y0 - s.cy < em * 0.6
}

/** 가로선의 위와 아래에 바짝 붙은 글이 모두 그 선 안에 들어오면 분수다. 낱말에 그은 밑줄은 위의 글이 선 밖으로 이어진다. */
const isFraction = (upper: Shape[], lower: Shape[], em: number) => [...upper, ...lower].some((bar) => isBar(bar, upper, lower, em))

function isBar(bar: Shape, upper: Shape[], lower: Shape[], em: number) {
  if (bar.w < em * 0.6 || bar.h > bar.w * 0.2) return false
  const beside = (part: Shape[], near: (o: Shape) => boolean) => {
    const row = part.filter((o) => o !== bar && near(o) && overlap(o.x0, o.x1, bar.x0 - em, bar.x1 + em) > 0)
    return row.some((o) => overlap(o.x0, o.x1, bar.x0, bar.x1) > 0) && row.every((o) => o.cx > bar.x0 - em * 0.2 && o.cx < bar.x1 + em * 0.2)
  }
  return beside(upper, (o) => o.y1 <= bar.cy + em * 0.1 && bar.cy - o.y1 < em * 0.5) && beside(lower, (o) => o.y0 >= bar.cy - em * 0.1 && o.y0 - bar.cy < em * 0.5)
}

const isDot = (s: Shape) => Math.max(s.w, s.h) <= 4
const endOf = ({ ink }: Shape) => ink.at + (ink.points.at(-1)![3] || 0)
const apart = (a: Shape, b: Shape) => Math.hypot(a.cx - b.cx, a.cy - b.cy)

/**
 * 비서를 부르려고 두드린 자국. 쓰다가 쉬고 같은 자리를 잇달아 누른 점들과, 그 곁을 곧 다시 누른 점이다.
 * 마침표나 쌍점은 글자에 이어 찍거나 자리가 다르다. 노트에는 그대로 두고 읽을 때만 뺀다.
 */
export function findTaps(strokes: Ink[]): Set<string> {
  const all = strokes.filter((s) => s.tool === 'pen' && s.points.length).map(shape).sort((a, b) => a.ink.at - b.ink.at)
  const taps = new Set<Shape>()
  all.forEach((s, i) => {
    const next = all[i + 1], pause = i ? s.ink.at - endOf(all[i - 1]) : Infinity
    if (!isDot(s) || !next || !isDot(next) || apart(s, next) > 6) return
    const gap = next.ink.at - endOf(s)
    // 쉬지 않고 눌렀어도 똑같은 자리를 빠르게 두 번 누른 것은 글씨가 아니다.
    if (gap < 900 && (pause > 500 || taps.has(s)) || gap < 400 && apart(s, next) < 1.5) { taps.add(s); taps.add(next) }
  })
  for (const tap of [...taps]) for (const s of all) {
    if (isDot(s) && apart(s, tap) < 40 && s.ink.at > tap.ink.at && s.ink.at - tap.ink.at < 5000) taps.add(s)
  }
  return new Set([...taps].map((s) => s.ink.id))
}

export function groupLines(strokes: Ink[]): Sorted {
  const taps = findTaps(strokes)
  const found = groupTwice(taps.size ? strokes.filter((s) => !taps.has(s.id)) : strokes)
  // 점만 있는 줄은 글이 아니다. ∴처럼 기호의 점 하나가 떨어져 나온 것이면 그 줄에 돌려준다.
  const lines = found.lines.filter((line) => !line.strokes.every((s) => isDot(shape(s))))
  for (const { strokes: dots } of found.lines.filter((line) => !lines.includes(line))) {
    const near = (line: Line) => dots.every((d) => {
      const { cx, cy } = shape(d), { x, y, w, h } = line.box
      return cx > x - line.em * 0.5 && cx < x + w + line.em * 0.5 && cy > y - line.em * 0.5 && cy < y + h + line.em * 0.3
    })
    // 글자에 이어서 찍은 점만 그 줄의 것이다.
    const line = lines.find((l) => near(l) && dots.every((d) => l.strokes.some((s) => Math.abs(s.at - d.at) < 1500)))
    if (!line) continue
    line.strokes = [...line.strokes, ...dots].sort((a, b) => a.at - b.at)
    line.box = boxOf(line.strokes)
  }
  return { ...found, lines }
}

function groupTwice(strokes: Ink[]): Sorted {
  const first = groupWith(strokes)
  if (!first.lines.length) return first
  // 획의 크기로 어림한 글자 크기를, 묶인 줄의 실제 높이로 고쳐 한 번 더 묶는다.
  const em = first.lines[0].em
  const tall = first.lines.filter((l) => l.strokes.length >= 4).map((l) => Math.min(l.box.h, l.box.w) / 1.1)
  const real = Math.min(em * 1.35, Math.max(em * 0.7, median(tall) || em))
  return Math.abs(real - em) < em * 0.1 ? first : groupWith(strokes, real)
}

function groupWith(strokes: Ink[], size?: number): Sorted {
  const marks = strokes.filter((s) => s.tool === 'marker')
  let shapes = strokes.filter((s) => s.tool === 'pen' && s.points.length).map(shape)
  if (!shapes.length) return { lines: [], marks }
  const em = size ?? emOf(shapes)
  const drawn = new Set(shapes.filter((s) => isMark(s, shapes, em)))
  marks.push(...[...drawn].map((s) => s.ink))
  shapes = shapes.filter((s) => !drawn.has(s)).sort((a, b) => a.ink.at - b.ink.at)

  // 쓴 차례로 가까운 줄에 붙인다. 줄이 기울어도 되게 줄 전체가 아니라 그 근처의 높이와 견준다.
  let rows: Shape[][] = []
  const fit = (row: Shape[], s: Shape) => {
    const close = row.filter((o) => overlap(o.x0, o.x1, s.x0, s.x1) > -em * 2.2)
    if (!close.length) return 0
    const top = Math.min(...close.map((o) => o.y0)), bottom = Math.max(...close.map((o) => o.y1))
    // 줄이 위아래로 자라 옆 줄까지 먹지 않게, 가운데와 높이를 글자 크기 안에 묶는다.
    const mid = bottom - top > em * 1.3 ? median(close.map((o) => o.cy)) : (top + bottom) / 2
    return 1 - Math.abs(s.cy - mid) / (Math.min(em * 1.3, Math.max(bottom - top, em * 0.9)) / 2 + em * 0.12)
  }
  for (const s of shapes) {
    const last = rows.at(-1)
    let best: Shape[] | undefined, score = 0
    for (const row of rows) {
      const value = fit(row, s) + (row === last && fit(row, s) > 0 ? 0.25 : 0)
      if (value > score) [best, score] = [row, value]
    }
    if (best) {
      best.push(s)
      if (best !== last) { rows = rows.filter((r) => r !== best); rows.push(best) }
    } else rows.push([s])
  }

  // 받침이나 모음부터 써서 둘로 갈린 조각, 분수의 위아래를 합친다.
  const edge = (row: Shape[]) => ({
    x0: Math.min(...row.map((s) => s.x0)), x1: Math.max(...row.map((s) => s.x1)),
    y0: Math.min(...row.map((s) => s.y0)), y1: Math.max(...row.map((s) => s.y1)),
  })
  for (let again = true; again;) {
    again = false
    outer: for (const a of rows) for (const b of rows) {
      if (a === b || a.length < b.length) continue
      const B = edge(b)
      const near = a.filter((s) => overlap(s.x0, s.x1, B.x0, B.x1) > -em * 1.6)
      if (!near.length) continue
      const A = edge(near)
      const shared = overlap(A.y0, A.y1, B.y0, B.y1) / Math.max(1, Math.min(A.y1 - A.y0, B.y1 - B.y0))
      const bar = isFraction(a, b, em) || isFraction(b, a, em)
      const crumb = B.y1 - B.y0 < em * 0.45 && overlap(A.y0 - em * 0.15, A.y1 + em * 0.15, B.y0, B.y1) > 0
      const height = Math.max(A.y1, B.y1) - Math.min(A.y0, B.y0)
      if (bar || crumb || (shared > 0.5 && height < em * 1.9)) {
        a.push(...b)
        rows = rows.filter((r) => r !== b)
        again = true
        break outer
      }
    }
  }

  const lines = rows.flatMap((row) => splitColumns(row, em)).map((row) => {
    const ordered = row.sort((a, b) => a.ink.at - b.ink.at).map((s) => s.ink)
    return { strokes: ordered, box: boxOf(ordered), em }
  })
  return { lines: lines.sort((a, b) => a.box.y + a.box.h / 2 - b.box.y - b.box.h / 2), marks }
}

/** 같은 높이라도 멀리 떨어진 글은 다른 줄이다(두 단으로 쓴 노트, 여백 메모). */
function splitColumns(row: Shape[], em: number) {
  const parts: Shape[][] = []
  let right = -Infinity
  for (const s of [...row].sort((a, b) => a.x0 - b.x0)) {
    if (s.x0 - right > em * 2.4) parts.push([])
    parts.at(-1)!.push(s)
    right = Math.max(right, s.x1)
  }
  return parts
}

/** 글자의 대략적인 폭. 한글과 한자가 1이다. */
const charWidth = (c: string) => (/[ㄱ-힝一-鿿]/.test(c) ? 1 : /[A-ZMWmw%@]/.test(c) ? 0.72 : /[il.,:;'!|()1]/.test(c) ? 0.32 : 0.55)
export const textWidth = (text: string) => [...text].reduce((sum, c) => sum + charWidth(c), 0)

/**
 * 읽은 글의 낱말마다 어느 조각인지 찾는다. 낱말의 길이 비율에 맞으면서 되도록 넓은 틈에서 나눈다.
 * 조각이 낱말보다 적으면 undefined.
 */
function matchWords(atoms: { x0: number; x1: number }[], words: string[]): [from: number, to: number][] | undefined {
  const n = atoms.length, m = words.length
  if (n < m) return
  const sizes = words.map(textWidth)
  const gaps = atoms.slice(1).map((a, i) => a.x0 - atoms[i].x1)
  const wide = [...gaps].sort((a, b) => b - a).slice(0, m - 1).reduce((a, b) => a + b, 0)
  const unit = Math.max(1, atoms[n - 1].x1 - atoms[0].x0 - wide) / sizes.reduce((a, b) => a + b, 0)
  // cost[j][i]: 앞의 낱말 j개를 앞의 조각 i개에 맞춘 값
  const cost = Array.from({ length: m + 1 }, () => new Float64Array(n + 1).fill(Infinity))
  const from = Array.from({ length: m + 1 }, () => new Int32Array(n + 1))
  cost[0][0] = 0
  for (let j = 1; j <= m; j++) for (let i = j; i <= n - (m - j); i++) for (let k = j - 1; k < i; k++) {
    if (cost[j - 1][k] === Infinity) continue
    const off = (atoms[i - 1].x1 - atoms[k].x0) / unit - sizes[j - 1]
    const value = cost[j - 1][k] + (off * off) / (sizes[j - 1] + 1) - (k ? (2.5 * gaps[k - 1]) / unit : 0)
    if (value < cost[j][i]) { cost[j][i] = value; from[j][i] = k }
  }
  const ranges: [number, number][] = []
  for (let j = m, i = n; j > 0; j--) { ranges.unshift([from[j][i], i]); i = from[j][i] }
  return ranges
}

/** 나눌 틈이 없을 때(붙여 쓴 글) 길이 비율대로 상자를 나눈다. */
function shareWords({ x, y, w, h }: Box, words: string[]) {
  const sizes = words.map(textWidth)
  const unit = w / (sizes.reduce((a, b) => a + b, 0) + (words.length - 1) * 0.35)
  let at = x
  return words.map((text, i) => {
    const box = { x: at, y, w: sizes[i] * unit, h }
    at += box.w + unit * 0.35
    return { text, box }
  })
}

const wordsOf = (text: string) => text.split(/\s+/).filter(Boolean)

/** 손글씨 줄의 낱말 상자. 그 낱말을 이루는 획을 그대로 감싼다. */
export function splitInk(line: Line, text: string) {
  const words = wordsOf(text)
  if (!words.length) return []
  const atoms: { x0: number; x1: number; strokes: Ink[] }[] = []
  for (const s of line.strokes.map(shape).sort((a, b) => a.x0 - b.x0)) {
    const last = atoms.at(-1)
    if (last && s.x0 <= last.x1 + line.em * 0.02) { last.x1 = Math.max(last.x1, s.x1); last.strokes.push(s.ink) }
    else atoms.push({ x0: s.x0, x1: s.x1, strokes: [s.ink] })
  }
  const ranges = matchWords(atoms, words)
  if (!ranges) return shareWords(line.box, words)
  return ranges.map(([k, i], j) => ({ text: words[j], box: boxOf(atoms.slice(k, i).flatMap((a) => a.strokes)) }))
}

/** 그림 속 글줄의 낱말 상자. atoms는 글줄 상자 안에서 잉크가 이어진 가로 구간(0~1)이다. */
export function splitImage(box: Box, atoms: [number, number][], text: string) {
  const words = wordsOf(text)
  if (!words.length) return []
  const spans = atoms.map(([a, b]) => ({ x0: box.x + a * box.w, x1: box.x + b * box.w }))
  const ranges = matchWords(spans, words)
  if (!ranges) return shareWords(box, words)
  return ranges.map(([k, i], j) => ({ text: words[j], box: { ...box, x: spans[k].x0, w: spans[i - 1].x1 - spans[k].x0 } }))
}
