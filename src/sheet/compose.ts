import type { Dir8, Piece, Place9 } from '../../shared/agent.ts'
import { compile, samples } from '../../shared/sheet.ts'
import { measure, write, type Hand } from '../hand/index.ts'
import { LINE_HEIGHT, PAGE_W, type Box, type Point, type Spot, type Stroke, type TextBox } from '../ink.ts'

/** 한 번에 이어서 긋는 획들. 펜은 묶음과 묶음 사이에서 숨을 고른다. */
export type Group = { strokes: Stroke[]; /** 펜으로 쓸 줄 모르는 글자(한자 등)가 있는 글은 글꼴로 쓴다 */ typed: TextBox[] }
/** 쓴 글 한 덩이와 그 자리. 나중에 그 말을 다시 짚을 때 쓴다. */
export type Said = { text: string; box: Box; size: number }
export type Composed = { groups: Group[]; said: Said[]; /** 아래 끝 */ bottom: number; /** 그림이 들어올 칸 */ slot?: Box }
export type Pen = { hand: Hand; color: string; /** 식과 곡선처럼 눈에 먼저 들어와야 하는 것 */ strong?: string; page: string }

const LEFT = 50, RIGHT = PAGE_W - LEFT, WIDE = RIGHT - LEFT
const BODY = 42, LABEL = 36, SMALL = 30
/** 선을 긋는 빠르기(쪽 좌표 1만큼에 드는 ms). 글씨의 빠르기와 한 시계에 놓인다. */
const PACE = 3

const clamp = (n: number, low: number, high: number) => Math.max(low, Math.min(high, n))
const touching = (a: Box, b: Box, gap = 0) => a.x < b.x + b.w + gap && b.x < a.x + a.w + gap && a.y < b.y + b.h + gap && b.y < a.y + a.h + gap

/** 조각 하나를 종이의 y부터 아래로 놓는다. 화면이 없어도 돈다. */
export function compose(piece: Piece, pen: Pen, y: number): Composed {
  const groups: Group[] = [], said: Said[] = []
  let count = 0
  const id = () => `${pen.page}-${Math.round(y)}-${count++}`

  // ---- 긋기 ----
  const start = () => { groups.push({ strokes: [], typed: [] }) }
  const now = () => groups.at(-1)!
  let color = pen.color
  const strongly = <T>(run: () => T): T => {
    color = pen.strong ?? pen.color
    try { return run() } finally { color = pen.color }
  }
  function line(spots: Spot[], { width = 4, dash = false } = {}) {
    let ms = 0
    // 점이 드문드문하면 획을 그릴 때 모서리가 뭉개져 상자가 기운다.
    spots = spots.flatMap((p, i) => {
      const from = spots[i - 1], n = from ? Math.ceil(Math.hypot(p.x - from.x, p.y - from.y) / 12) : 1
      return from ? Array.from({ length: n }, (_, k) => ({ x: from.x + ((p.x - from.x) * (k + 1)) / n, y: from.y + ((p.y - from.y) * (k + 1)) / n })) : [p]
    })
    const points = spots.map((p, i): Point => {
      if (i) ms += Math.hypot(p.x - spots[i - 1].x, p.y - spots[i - 1].y) * PACE
      return [Math.round(p.x * 10) / 10, Math.round(p.y * 10) / 10, 0.5, Math.round(ms)]
    })
    now().strokes.push({ id: id(), page: pen.page, at: 0, by: 'tutor', tool: 'pen', color, width, ...(dash && { kind: 'dash' as const }), points })
  }
  /** 자를 대지 않고 그은 곧은 선. 아주 조금 휜다. */
  function straight(a: Spot, b: Spot, options?: Parameters<typeof line>[1]) {
    const far = Math.hypot(b.x - a.x, b.y - a.y), n = Math.max(2, Math.round(far / 30)), bow = Math.min(2.5, far / 90) * (count % 2 ? 1 : -1)
    const nx = far ? -(b.y - a.y) / far : 0, ny = far ? (b.x - a.x) / far : 0
    line(Array.from({ length: n + 1 }, (_, i) => {
      const k = i / n, off = Math.sin(k * Math.PI) * bow
      return { x: a.x + (b.x - a.x) * k + nx * off, y: a.y + (b.y - a.y) * k + ny * off }
    }), options)
  }
  function head(tip: Spot, from: Spot) {
    const a = Math.atan2(tip.y - from.y, tip.x - from.x), long = 24
    line([-1, 0, 1].map((side) => (side ? { x: tip.x - Math.cos(a + side * 0.5) * long, y: tip.y - Math.sin(a + side * 0.5) * long } : tip)))
  }
  function arrow(a: Spot, b: Spot) {
    straight(a, b)
    head(b, a)
  }
  function frame({ x, y, w, h }: Box) {
    const r = 10, corner = (cx: number, cy: number, from: number) => [0, 0.5, 1].map((k) => ({ x: cx + Math.cos(from + (k * Math.PI) / 2) * r, y: cy + Math.sin(from + (k * Math.PI) / 2) * r }))
    line([{ x: x + r + 6, y }, { x: x + w / 2, y: y - 1 }, ...corner(x + w - r, y + r, -Math.PI / 2), ...corner(x + w - r, y + h - r, 0), { x: x + w / 2, y: y + h + 1 }, ...corner(x + r, y + h - r, Math.PI / 2), ...corner(x + r, y + r, Math.PI), { x: x + r + 14, y: y + 1 }])
  }
  function oval(cx: number, cy: number, rx: number, ry: number) {
    line(Array.from({ length: 41 }, (_, i) => {
      const a = -2 - (i / 40) * Math.PI * 2.1
      return { x: cx + Math.cos(a) * rx, y: cy + Math.sin(a) * ry }
    }))
  }

  // ---- 쓰기 ----
  /** 그 폭에 쓰면 차지하는 크기와, 자리를 정한 뒤 쓰는 함수 */
  function words(text: string, max: number, size: number, latex?: string) {
    const what = latex ? { text: '', latex } : { text }
    const sized = measure(what, { hand: pen.hand })
    const { w, h } = sized ? sized(max, size) : typedSize(text, max, size)
    const put = (x: number, y: number) => {
      const box = { x, y, w, h }
      if (!text && !latex) return box
      said.push({ text: latex ?? text, box, size })
      if (sized) {
        const { ink } = write(what, { ...box, w: w + 2, h: h * 1.2 }, { page: pen.page, hand: pen.hand, size, color })
        now().strokes.push(...ink.map(({ stroke }): Stroke => ({ ...stroke, id: id(), by: 'tutor' })))
      } else now().typed.push({ id: id(), page: pen.page, at: 0, by: 'tutor', tool: 'text', text: text || latex!, x, y, w: w + 4, size: size * 0.92, color })
      return box
    }
    return { w, h, put }
  }
  const middle = (made: ReturnType<typeof words>, cx: number, cy: number) => made.put(cx - made.w / 2, cy - made.h / 2)

  /** 이미 놓인 것과 가장 덜 겹치는 자리에 이름을 쓴다. */
  const taken: Box[] = []
  function label(text: string, size: number, spots: (w: number, h: number) => Spot[], max = 320) {
    if (!text) return
    const made = words(text, max, size)
    let best: { box: Box; score: number } | undefined
    spots(made.w, made.h).forEach((spot, i) => {
      const box = { x: clamp(spot.x, 12, PAGE_W - 12 - made.w), y: Math.max(y, spot.y), w: made.w, h: made.h }
      const score = taken.filter((t) => touching(t, box, 4)).length * 10 + i * 0.1 + Math.hypot(box.x - spot.x, box.y - spot.y) * 0.05
      if (!best || score < best.score) best = { box, score }
    })
    made.put(best!.box.x, best!.box.y)
    taken.push(best!.box)
  }
  const block = (a: Spot, b: Spot, pad = 5): Box => ({ x: Math.min(a.x, b.x) - pad, y: Math.min(a.y, b.y) - pad, w: Math.abs(a.x - b.x) + pad * 2, h: Math.abs(a.y - b.y) + pad * 2 })
  /** 지금까지 놓은 것의 아래 끝 */
  const floor = () => Math.max(y, ...groups.flatMap((g) => [...g.strokes.flatMap((s) => s.points.map((p) => p[1])), ...g.typed.map((t) => t.y + typedSize(t.text, t.w, t.size).h)]))
  const end = (slot?: Box): Composed => ({ groups: groups.filter((g) => g.strokes.length || g.typed.length), said, bottom: Math.max(floor(), slot ? slot.y + slot.h : 0), slot })

  if (piece.kind === 'text') {
    start()
    words(piece.text, WIDE, BODY).put(LEFT, y)
    return end()
  }

  if (piece.kind === 'formula') {
    start()
    let size = BODY + 4, made = words('', 9999, size, piece.latex)
    if (made.w > WIDE) {
      size = Math.max(30, (size * WIDE) / made.w)
      made = words('', WIDE, size, piece.latex)
    }
    const box = strongly(() => made.put(LEFT, y))
    if (!piece.why) return end()
    start()
    const why = words(`(${piece.why})`, 420, SMALL)
    if (box.x + box.w + 36 + why.w <= RIGHT) why.put(box.x + box.w + 36, box.y + (box.h - why.h) / 2)
    else why.put(Math.max(LEFT, RIGHT - why.w), box.y + box.h + 14)
    return end()
  }

  if (piece.kind === 'flow') return flow(piece)
  if (piece.kind === 'lanes') return lanes(piece)
  if (piece.kind === 'table') return table(piece)
  if (piece.kind === 'plot') return plot(piece)
  if (piece.kind === 'scene') return scene(piece)

  const slot = { x: 180, y, w: 640, h: 480 }
  start()
  frame(slot)
  start()
  const caption = words(piece.caption, WIDE, LABEL)
  caption.put((PAGE_W - caption.w) / 2, slot.y + slot.h + 20)
  return end(slot)

  /** 위에서 아래로 잇는 상자들. 바로 이웃하지 않은 상자끼리는 옆으로 돌아간다. */
  function flow({ nodes, links }: Extract<Piece, { kind: 'flow' }>): Composed {
    const around = links.filter(([a, b]) => Math.abs(a - b) > 1)
    const room = around.length ? 560 : 680
    const texts = nodes.map((n) => words(n, room - 50, BODY - 2))
    const w = Math.max(240, ...texts.map((t) => t.w + 56)), cx = around.length ? LEFT + 10 + w / 2 : PAGE_W / 2
    let top = y + 4
    const boxes: Box[] = []
    texts.forEach((t, i) => {
      const between = links.filter(([a, b]) => Math.min(a, b) === i - 1 && Math.abs(a - b) === 1)
      const notes = between.map((l) => (l[2] ? words(l[2], 300, SMALL).h : 0))
      if (i) top += between.length ? Math.max(84, ...notes.map((h) => h + 34)) : 40
      boxes.push({ x: cx - w / 2, y: top, w, h: t.h + 36 })
      top += t.h + 36
    })
    boxes.forEach((box, i) => {
      // 이 상자로 들어오는 화살표를 먼저 긋고 상자를 그린다. 읽는 차례와 같다.
      for (const link of links.filter(([a, b]) => Math.abs(a - b) === 1 && Math.max(a, b) === i)) tie(link)
      start()
      frame(box)
      middle(texts[i], box.x + box.w / 2, box.y + box.h / 2)
    })
    around.forEach(([a, b, text], k) => {
      start()
      const x = cx + w / 2 + 50 + k * 46, from = boxes[a], to = boxes[b], shift = (k % 2 ? 1 : -1) * 10
      const ay = from.y + from.h / 2 + shift, by = to.y + to.h / 2 + shift, edge = cx + w / 2 + 6
      straight({ x: edge, y: ay }, { x, y: ay })
      straight({ x, y: ay }, { x, y: by })
      straight({ x, y: by }, { x: edge, y: by })
      head({ x: edge, y: by }, { x, y: by })
      if (text) label(text, SMALL, (tw, th) => [{ x: x + 14, y: (ay + by - th) / 2 }], Math.max(120, RIGHT - x - 10))
    })
    return end()

    function tie([a, b, text]: [number, number, string?]) {
      start()
      const upper = boxes[Math.min(a, b)], lower = boxes[Math.max(a, b)]
      const both = links.some(([p, q]) => p === b && q === a), x = cx + (both ? (a < b ? -40 : 40) : 0)
      const top = { x, y: upper.y + upper.h + 7 }, low = { x, y: lower.y - 7 }
      arrow(a < b ? top : low, a < b ? low : top)
      if (!text) return
      const made = words(text, 300, SMALL), left = both && a < b
      made.put(left ? x - 18 - made.w : x + 18, (top.y + low.y - made.h) / 2)
    }
  }

  /** 세로줄 사이로 오가는 화살표 */
  function lanes({ who, sends }: Extract<Piece, { kind: 'lanes' }>): Composed {
    const gap = who.length > 1 ? Math.min(560, (WIDE - 200) / (who.length - 1)) : 0
    const xs = who.map((_, i) => PAGE_W / 2 + (i - (who.length - 1) / 2) * gap)
    const names = who.map((n) => words(n, Math.min(300, gap - 30), LABEL + 2)), tall = Math.max(...names.map((n) => n.h)) + 30
    names.forEach((n, i) => {
      start()
      frame({ x: xs[i] - n.w / 2 - 22, y: y + 4, w: n.w + 44, h: tall })
      middle(n, xs[i], y + 4 + tall / 2)
    })
    let at = y + 4 + tall + 24
    const rows = sends.map(([a, b, text]) => {
      const made = words(text, Math.abs(xs[a] - xs[b]) - 50, SMALL + 2), top = at
      at += made.h + 44
      return { a, b, made, top, line: top + made.h + 14 }
    })
    start()
    for (const x of xs) straight({ x, y: y + 4 + tall + 8 }, { x, y: at }, { dash: true, width: 2.6 })
    for (const { a, b, made, top, line } of rows) {
      start()
      const d = Math.sign(xs[b] - xs[a])
      arrow({ x: xs[a] + d * 8, y: line }, { x: xs[b] - d * 8, y: line })
      made.put((xs[a] + xs[b] - made.w) / 2, top)
    }
    return end()
  }

  function table({ head, rows }: Extract<Piece, { kind: 'table' }>): Composed {
    const all = [head, ...rows], pad = 18, size = head.length > 4 ? SMALL : LABEL - 2
    // 짧은 칸은 제 폭만 주고, 긴 칸끼리 남은 폭을 나눈다.
    const want = head.map((_, c) => Math.max(...all.map((row) => words(row[c], 9999, size).w)) + pad * 2)
    let widths = want.map((w) => Math.min(w, WIDE / head.length)), left = WIDE - widths.reduce((a, b) => a + b, 0)
    const more = want.map((w, i) => w - widths[i]), need = more.reduce((a, b) => a + b, 0)
    if (need > 0) widths = widths.map((w, i) => w + (more[i] * Math.min(need, left)) / need)
    left = WIDE - widths.reduce((a, b) => a + b, 0)
    widths = widths.map((w) => w + Math.min(50, left / head.length))
    const x0 = (PAGE_W - widths.reduce((a, b) => a + b, 0)) / 2, xs = widths.reduce((list, w) => [...list, list.at(-1)! + w], [x0])
    const cells = all.map((row) => row.map((text, c) => words(text, widths[c] - pad * 2, size)))
    const ys = cells.reduce((list, row) => [...list, list.at(-1)! + Math.max(...row.map((c) => c.h)) + 30], [y + 4])
    start()
    frame({ x: x0, y: ys[0], w: xs.at(-1)! - x0, h: ys.at(-1)! - ys[0] })
    for (const x of xs.slice(1, -1)) straight({ x, y: ys[0] + 3 }, { x, y: ys.at(-1)! - 3 }, { width: 2.6 })
    ys.slice(1, -1).forEach((at, i) => straight({ x: x0 + 3, y: at }, { x: xs.at(-1)! - 3, y: at }, { width: i ? 2.6 : 4.5 }))
    cells.forEach((row, r) => {
      start()
      row.forEach((made, c) => middle(made, (xs[c] + xs[c + 1]) / 2, (ys[r] + ys[r + 1]) / 2))
    })
    return end()
  }

  function plot({ curves, x: [from, to], points = [] }: Extract<Piece, { kind: 'plot' }>): Composed {
    const area = { x: LEFT + 40, y: y + 50, w: WIDE - 90, h: 430 }
    const made = curves.map(({ f, label }) => ({ label, run: compile(f)! }))
    const values = made.flatMap(({ run }) => samples(run, from, to).map(([, v]) => v)).sort((a, b) => a - b)
    // 1/x처럼 끝없이 커지는 곡선은 가운데 대부분이 보이게 자른다.
    const mid = values.slice(Math.floor(values.length * 0.04), Math.ceil(values.length * 0.96)), spread = mid.at(-1)! - mid[0]
    const wild = values.at(-1)! - values[0] > spread * 6
    let low = wild ? mid[0] : values[0], high = wild ? mid.at(-1)! : values.at(-1)!
    for (const p of points) [low, high] = [Math.min(low, p.y), Math.max(high, p.y)]
    const tall = high - low || Math.abs(high) || 1
    // 0이 가까우면 함께 보인다.
    if (low > 0 && low < tall) low = 0
    if (high < 0 && -high < tall) high = 0
    ;[low, high] = [low - (low ? tall * 0.1 : 0), high + tall * 0.1]
    const X = (v: number) => area.x + ((v - from) / (to - from)) * area.w, Y = (v: number) => area.y + area.h - ((v - low) / (high - low)) * area.h
    const zero = low <= 0 && high >= 0 ? Y(0) : area.y + area.h, side = from <= 0 && to >= 0 ? X(0) : area.x
    start()
    arrow({ x: area.x - 24, y: zero }, { x: area.x + area.w + 34, y: zero })
    arrow({ x: side, y: area.y + area.h + 24 }, { x: side, y: area.y - 34 })
    taken.push({ x: area.x - 24, y: zero - 3, w: area.w + 58, h: 6 }, { x: side - 3, y: area.y - 34, w: 6, h: area.h + 58 })
    label('x', SMALL, (_, h) => [{ x: area.x + area.w + 30, y: zero + 12 }, { x: area.x + area.w + 30, y: zero - 12 - h }])
    label('y', SMALL, (w, _h) => [{ x: side + 18, y: area.y - 44 }, { x: side - 18 - w, y: area.y - 44 }])

    for (const { run } of made) {
      // 값이 없거나 그래프 밖으로 나가는 곳에서 끊는다.
      const runs: Spot[][] = [[]]
      let before = 0
      for (let i = 0; i <= 160; i++) {
        const v = run(from + ((to - from) * i) / 160), jump = runs.at(-1)!.length > 0 && Math.abs(v - before) > (high - low) * 0.6
        if (!Number.isFinite(v) || v < low - tall * 0.02 || v > high + tall * 0.02 || jump) {
          if (runs.at(-1)!.length) runs.push([])
          if (!jump) continue
        }
        runs.at(-1)!.push({ x: area.x + (area.w * i) / 160, y: Y(v) })
        before = v
      }
      start()
      for (const spots of runs) {
        if (spots.length < 2) continue
        strongly(() => line(spots, { width: 5.5, dash: made.length > 1 && run === made[1].run }))
        for (let i = 0; i < spots.length - 1; i += 4) taken.push(block(spots[i], spots[Math.min(i + 4, spots.length - 1)], 4))
      }
    }
    // 배운 값이 아니라 어디쯤인지를 알리는 것이라 눈금은 가로축에만 조금 둔다.
    const step = [1, 2, 5].flatMap((n) => [-2, -1, 0, 1, 2, 3].map((e) => n * 10 ** e)).sort((a, b) => a - b).find((s) => (to - from) / s <= 6) ?? (to - from) / 4
    start()
    for (let v = Math.ceil(from / step) * step; v <= to + 1e-9; v += step) {
      if (Math.abs(v) < step / 100) continue
      straight({ x: X(v), y: zero - 7 }, { x: X(v), y: zero + 7 }, { width: 3 })
      const tick = String(Math.round(v * 1000) / 1000)
      // 점에 같은 말을 붙였으면 눈금의 수는 쓰지 않는다.
      if (!points.some((p) => Math.abs(p.x - v) < step / 4 && Math.abs(Y(p.y) - zero) < 60)) label(tick, 24, (w) => [{ x: X(v) - w / 2, y: zero + 14 }, { x: X(v) - w / 2, y: zero - 42 }])
    }
    for (const p of points) {
      start()
      const at = { x: X(p.x), y: Y(p.y) }
      line(Array.from({ length: 20 }, (_, i) => ({ x: at.x + Math.cos(i * 0.9) * (6 - i * 0.28), y: at.y + Math.sin(i * 0.9) * (6 - i * 0.28) })), { width: 6 })
      taken.push({ x: at.x - 8, y: at.y - 8, w: 16, h: 16 })
      label(p.label, SMALL, (w, h) => [
        { x: at.x - w / 2, y: at.y - h - 16 }, { x: at.x - w / 2, y: at.y + 18 }, { x: at.x + 20, y: at.y - h - 8 }, { x: at.x - w - 20, y: at.y - h - 8 },
        { x: at.x + 20, y: at.y + 14 }, { x: at.x - w - 20, y: at.y + 14 }, { x: at.x - w / 2, y: at.y + 66 }, { x: at.x + 20, y: at.y + 66 }, { x: at.x + 50, y: at.y - h - 60 }, { x: at.x - w - 50, y: at.y - h - 60 },
      ])
    }
    for (const { run, label: name } of made) {
      if (!name) continue
      start()
      const inside = [0.86, 0.74, 0.62, 0.95, 0.38, 0.26, 0.14, 0.5].map((k) => from + (to - from) * k).filter((v) => run(v) >= low && run(v) <= high)
      label(name, SMALL, (w, h) => inside.flatMap((v) => [{ x: X(v) + 16, y: Y(run(v)) - h - 10 }, { x: X(v) - w - 16, y: Y(run(v)) - h - 10 }, { x: X(v) + 16, y: Y(run(v)) + 12 }, { x: X(v) - w - 16, y: Y(run(v)) + 12 }]))
    }
    return end()
  }

  function scene({ things, arrows }: Extract<Piece, { kind: 'scene' }>): Composed {
    const cell = (p: Place9): [number, number] => [/left/.test(p) ? 0 : /right/.test(p) ? 2 : 1, /top/.test(p) ? 0 : /bottom/.test(p) ? 2 : 1]
    const half = { s: 42, m: 74, l: 150 }
    const reach = 120
    // 쓰는 줄만 남기고, 줄마다 그 안의 가장 큰 것과 화살표만큼 높이를 준다.
    const used = [0, 1, 2].filter((r) => things.some((t) => cell(t.place)[1] === r))
    const middles = new Map<number, number>()
    let top = y
    for (const r of used) {
      const mine = things.filter((t) => cell(t.place)[1] === r)
      const up = (way: RegExp) => Math.max(0, ...mine.map((t) => half[t.size] + (arrows.some((a) => a.from === t.id && way.test(a.toward)) ? reach + 46 : 46)))
      const above = up(/up/), below = up(/down/)
      middles.set(r, top + above)
      top += above + below + 10
    }
    // 같은 칸에 여럿이면 큰 것이 작은 것을 품는다.
    const order = [...things].sort((a, b) => half[b.size] - half[a.size])
    const shapes = new Map(order.map((t) => {
      const [c, r] = cell(t.place), same = order.filter((o) => o.place === t.place && o.size === t.size), k = same.indexOf(t)
      const x = [220, 500, 780][c] + (k - (same.length - 1) / 2) * half[t.size] * 2.3, h = half[t.size]
      const wide = t.shape === 'ground' ? 330 : t.shape === 'wave' ? h * 1.8 : t.shape === 'box' ? h * 1.25 : h
      return [t.id, { t, x, y: middles.get(r)!, w: Math.min(wide, 440), h: t.shape === 'ground' ? 8 : t.shape === 'wave' ? 24 : h }] as const
    }))
    const list = [...shapes.values()]
    for (const s of list) {
      start()
      if (s.t.shape === 'circle') oval(s.x, s.y, s.w, s.h)
      if (s.t.shape === 'box') frame({ x: s.x - s.w, y: s.y - s.h, w: s.w * 2, h: s.h * 2 })
      if (s.t.shape === 'wave') line(Array.from({ length: 61 }, (_, i) => ({ x: s.x - s.w + (s.w * 2 * i) / 60, y: s.y + Math.sin((i / 60) * Math.PI * 6) * s.h })))
      if (s.t.shape === 'ground') {
        straight({ x: s.x - s.w, y: s.y }, { x: s.x + s.w, y: s.y })
        for (let x = s.x - s.w + 20; x < s.x + s.w; x += 44) straight({ x, y: s.y + 4 }, { x: x - 18, y: s.y + 24 }, { width: 2.6 })
      }
      // 속이 빈 큰 것은 테두리만 피하면 된다.
      const inner = list.some((o) => o !== s && Math.abs(o.x - s.x) + o.w < s.w + 1 && Math.abs(o.y - s.y) + o.h < s.h + 1)
      const [l, t, r, b] = [s.x - s.w, s.y - s.h, s.x + s.w, s.y + s.h]
      if (inner) taken.push(block({ x: l, y: t }, { x: r, y: t }), block({ x: r, y: t }, { x: r, y: b }), block({ x: l, y: b }, { x: r, y: b }), block({ x: l, y: t }, { x: l, y: b }))
      else taken.push({ x: l, y: t, w: s.w * 2, h: s.h * 2 })
    }
    const ways: Record<Dir8, [number, number]> = { up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0], 'up-right': [0.71, -0.71], 'up-left': [-0.71, -0.71], 'down-right': [0.71, 0.71], 'down-left': [-0.71, 0.71] }
    const drawn = arrows.map((a, i) => {
      const s = shapes.get(a.from)!, [dx, dy] = ways[a.toward]
      const twins = arrows.filter((o) => o.from === a.from && o.toward === a.toward), off = (twins.indexOf(arrows[i]) - (twins.length - 1) / 2) * 46
      // 가운데에서 그 방향으로 나가 테두리를 만나는 곳에서 시작한다.
      const k = s.t.shape === 'circle' ? 1 / Math.hypot(dx / s.w, dy / s.h) : Math.min(dx ? s.w / Math.abs(dx) : Infinity, dy ? s.h / Math.abs(dy) : Infinity)
      const from = { x: s.x + dx * (k + 6) - dy * off, y: s.y + dy * (k + 6) + dx * off }
      const tip = { x: clamp(from.x + dx * reach, 30, PAGE_W - 30), y: Math.max(y + 4, from.y + dy * reach) }
      taken.push(block(from, tip, 10))
      return { a, from, tip, dx, dy }
    })
    for (const { a, from, tip, dx, dy } of drawn) {
      start()
      arrow(from, tip)
      label(a.label, SMALL, (w, h) => dy && !dx
        ? [{ x: tip.x + 20, y: tip.y + (dy > 0 ? -h : 0) }, { x: tip.x - 20 - w, y: tip.y + (dy > 0 ? -h : 0) }, { x: tip.x - w / 2, y: tip.y + (dy > 0 ? 12 : -h - 12) }]
        : [{ x: (from.x + tip.x - w) / 2, y: Math.min(from.y, tip.y) - h - 14 }, { x: tip.x + (dx > 0 ? 14 : -14 - w), y: tip.y - h / 2 }, { x: (from.x + tip.x - w) / 2, y: Math.max(from.y, tip.y) + 14 }])
    }
    for (const s of list) {
      start()
      const made = words(s.t.id, 300, LABEL)
      const fits = made.w < s.w * 2 - 24 && made.h < s.h * 2 - 20 && !list.some((o) => o !== s && o.x === s.x && o.y === s.y && o.w < s.w) && /circle|box/.test(s.t.shape)
      if (fits) middle(made, s.x, s.y)
      else label(s.t.id, LABEL, (w, h) => [
        { x: s.x - s.w, y: s.y - s.h - h - 12 }, { x: s.x + s.w + 16, y: s.y - h / 2 }, { x: s.x - s.w - 16 - w, y: s.y - h / 2 }, { x: s.x - w / 2, y: s.y + s.h + (s.t.shape === 'ground' ? 24 : 14) }, { x: s.x + s.w + 16, y: s.y + s.h - h },
      ], 300)
    }
    return end()
  }
}

/** 글꼴로 쓸 때의 크기를 글자 폭으로 어림한다. 넉넉하게 잡아 겹치지 않게 한다. */
function typedSize(text: string, max: number, size: number) {
  const wide = [...text].reduce((w, c) => w + (c.charCodeAt(0) < 0x2000 ? 0.62 : 1.02), 0) * size * 0.92, rows = Math.max(1, Math.ceil(wide / max))
  return { w: Math.min(max, wide), h: rows * size * LINE_HEIGHT }
}

/** 쓴 글에서 그 말이 있는 자리. 못 찾으면 undefined. */
export function findSaid(said: Said[], text: string, hand: Hand): Box | undefined {
  const plain = (s: string) => s.replace(/[\s$]/g, ''), want = plain(text)
  const found = want && said.find((s) => plain(s.text).includes(want))
  if (!found) return
  const { box, size } = found, at = found.text.indexOf(text)
  const width = (s: string) => measure({ text: s }, { hand })?.(99999, size).w ?? 0
  // 두 줄이 넘거나 수식이 섞이면 어느 글자인지 모르므로 덩이 전체를 짚는다.
  if (at < 0 || box.h > size * 1.5 || found.text.includes('$')) return box
  const all = width(found.text) || 1, k = box.w / all
  const left = at ? width(found.text.slice(0, at)) * k : 0
  return { ...box, x: box.x + left, w: Math.min(box.w - left, width(text) * k) }
}
