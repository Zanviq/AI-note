import type { Box, Point, Stroke } from '../ink.ts'
import { glyph, random, type Random } from './compose.ts'
import { frame } from './hangul.ts'
import { mathNodes, type Node } from './math.ts'
import type { Dot, Hand, Ink, Inked, Look } from './types.ts'

/** 이보다 작으면 읽기 어렵다(쪽 폭이 1000일 때 글자 높이). */
export const SMALLEST = 20

export type Options = { page: string; hand: Hand; seed?: number; size?: number; color?: string }
export type Written = { ink: Inked[]; box: Box; size: number; /** 상자를 넘쳤는지 */ overflow: boolean; /** 쓰지 못한 글자 */ missing: string[] }

/** 줄을 바꿀 때 나뉘지 않는 덩이. gap은 앞 덩이와의 사이 */
type Chunk = Node & { gap: number; breakable: boolean }

const newStrokeId = (rand: Random) => `h${Array.from({ length: 4 }, () => Math.floor(rand() * 36 ** 4).toString(36).padStart(4, '0')).join('')}`

const hash = (text: string) => [...text].reduce((h, c) => Math.imul(h ^ c.codePointAt(0)!, 16777619), 2166136261)

/** em 좌표의 획을 쪽 좌표의 획으로 바꾼다. 누르는 힘과 시간이 비어 있으면 학생의 버릇대로 채운다. */
export function toStroke(line: Dot[], at: (x: number, y: number) => [number, number], look: Look, options: Options, em: number, rand: Random): Stroke {
  const { hand, page } = options
  const round = (n: number) => Math.round(n * 10) / 10
  const own = line.some(([, , , ms]) => ms > 0)
  let length = 0
  const total = line.reduce((sum, p, i) => sum + (i ? Math.hypot(p[0] - line[i - 1][0], p[1] - line[i - 1][1]) : 0), 0) || 1
  let before = 0, time = 0
  const points = line.map(([x, y, p, ms], i): Point => {
    if (i) {
      const step = Math.hypot(x - line[i - 1][0], y - line[i - 1][1])
      length += step
      // 시작과 끝은 천천히, 가운데는 빠르게 긋는다.
      const ease = 0.65 + 0.7 * Math.sin((Math.PI * length) / total)
      const plain = (step / 100 / (hand.speed * ease)) * 1000
      // 쓰다가 멈춰 생각한 시간까지 따라 하지는 않는다.
      time += own ? Math.min(ms - before, plain * 4 + 8) : plain
    }
    before = ms
    const press = p >= 0 ? p : hand.pressure * (0.86 + 0.26 * Math.sin(Math.PI * Math.min(1, (length / total) * 0.9 + 0.1)))
    return [...at((x * em) / 100, (y * em) / 100).map(round) as [number, number], Math.round(Math.min(1, press) * 1000) / 1000, Math.round(time)]
  })
  return { id: newStrokeId(rand), page, at: 0, ...look, points }
}

function chunks(text: string, latex: string | undefined, hand: Hand, rand: Random, missing: Set<string>): Chunk[][] {
  const letter = (char: string) => glyph(char, hand, rand)
  const lines: Chunk[][] = []
  const addMath = (source: string, row: Chunk[], gap: number) => {
    const rows = mathNodes(source, letter, missing)
    rows.forEach((nodes, r) => {
      if (r) { lines.push(row); row = [] }
      nodes.forEach((node, i) => row.push({ ...node, gap: i ? 15 : r ? 0 : gap, breakable: i > 0 || !r }))
    })
    return row
  }
  for (const paragraph of text.split('\n')) {
    let row: Chunk[] = [], gap = 0
    for (const piece of paragraph.match(/\$[^$]+\$|\s+|[^\s$]+|\$/g) ?? []) {
      if (!piece.trim()) { gap = hand.space; continue }
      if (piece.length > 2 && piece.startsWith('$')) { row = addMath(piece.slice(1, -1), row, row.length ? gap || 12 : 0); gap = 0; continue }
      const word: Node[] = []
      for (const char of piece.normalize('NFC')) {
        const found = letter(char)
        if (!found) { if (!/[\u200b-\u200d\ufe0f]/.test(char)) missing.add(char); continue }
        const { y, h } = frame(found.ink)
        word.push({ ink: found.ink, w: found.w, top: y, bottom: y + h })
      }
      word.forEach((node, i) => row.push({ ...node, gap: i ? hand.gap : row.length ? gap || hand.gap : 0, breakable: !i }))
      gap = 0
    }
    lines.push(row)
  }
  if (latex) {
    if (lines.length === 1 && !lines[0].length) lines.pop()
    lines.push(addMath(latex, [], 0))
  }
  return lines
}

type Row = { list: Chunk[]; top: number; bottom: number }

/** 낱말 단위로 줄을 바꾸고, 한 줄보다 긴 낱말만 글자 단위로 나눈다. */
function wrap(lines: Chunk[][], width: number): Row[] {
  const rows: Row[] = []
  const close = (list: Chunk[]) => rows.push({ list, top: Math.min(0, ...list.map((c) => c.top)), bottom: Math.max(100, ...list.map((c) => c.bottom)) })
  for (const line of lines) {
    let row: Chunk[] = [], x = 0
    for (let i = 0; i < line.length;) {
      let end = i + 1
      while (end < line.length && !line[end].breakable) end++
      const word = line.slice(i, end)
      const w = word.reduce((sum, c, k) => sum + c.w + (k ? c.gap : 0), 0)
      if (row.length && x + word[0].gap + w > width) { close(row); row = []; x = 0 }
      for (const c of word) {
        if (row.length && x + c.gap + c.w > width) { close(row); row = []; x = 0 }
        x += (row.length ? c.gap : 0) + c.w
        row.push(c)
      }
      i = end
    }
    close(row)
  }
  return rows
}

const heightOf = (rows: Row[], leading: number) =>
  rows.reduce((sum, r, i) => sum + (r.bottom - r.top) + (i ? (leading - 1) * 100 : 0), 0)

const widest = (rows: Row[]) => Math.max(0, ...rows.map((r) => r.list.reduce((x, c, i) => x + c.w + (i ? c.gap : 0), 0)))
const leadingOf = (hand: Hand) => Math.max(1.3, Math.min(1.8, hand.leading))

/** 자리를 잡기 전에, 그 폭과 크기로 쓰면 얼마나 차지하는지 재는 함수를 준다. 못 쓰는 글자가 있으면 null. write와 같은 글자로 잰다. */
export function measure({ text, latex }: { text: string; latex?: string }, { hand, seed = hash(text + (latex ?? '')) }: { hand: Hand; seed?: number }) {
  const missing = new Set<string>()
  const lines = chunks(text, latex, hand, random(seed), missing)
  if (missing.size) return null
  return (width: number, size: number) => {
    const em = Math.max(SMALLEST, size) / 100, rows = wrap(lines, width / em)
    return { w: Math.ceil(widest(rows) * em) + 1, h: Math.ceil(heightOf(rows, leadingOf(hand)) * em) + 1 }
  }
}

/** 학생의 글씨로 상자 안에 쓴다. 글 속의 $…$는 수식으로 쓴다. 화면 없이도 돈다. */
export function write({ text, latex }: { text: string; latex?: string }, box: Box, options: Options): Written {
  const { hand } = options
  const seed = options.seed ?? hash(text + (latex ?? ''))
  const rand = random(seed), missing = new Set<string>()
  const lines = chunks(text, latex, hand, rand, missing)
  let size = Math.max(SMALLEST, options.size ?? hand.memo?.size ?? hand.size)
  let rows: Row[], leading = leadingOf(hand)
  for (;;) {
    rows = wrap(lines, (box.w / size) * 100)
    const wide = widest(rows)
    if (size <= SMALLEST || ((heightOf(rows, leading) * size) / 100 <= box.h && (wide * size) / 100 <= box.w + 1)) break
    size = Math.max(SMALLEST, size * 0.94)
  }
  const look: Look = { ...hand.look, tool: 'pen', color: options.color ?? hand.look.color }
  // 작게 쓸 때 굵기가 그대로면 획이 뭉개지고, 너무 가늘면 흐려 보인다.
  look.width = Math.round(Math.min(look.width, size * 0.11) * 10) / 10
  const ink: Inked[] = []
  const em = size / 100
  const drift = (rand() - 0.5) * 0.012
  let y = 0
  for (const row of rows) {
    let x = 0
    row.list.forEach((chunk, i) => {
      x += i ? chunk.gap : 0
      const left = x, bob = (rand() - 0.5) * 2.5
      chunk.ink.forEach((line, k) => {
        const stroke = toStroke(line, (px, py) => [box.x + left * em + px, box.y + (y - row.top + bob) * em + py + (left * em + px) * drift], look, options, size, rand)
        const wait = !ink.length ? 0 : hand.lift * (k ? 1 : !i ? 4 : chunk.gap > hand.gap * 2 ? 2.2 : 1.4)
        ink.push({ stroke, wait: Math.round(wait) })
      })
      x += chunk.w
    })
    y += row.bottom - row.top + (leading - 1) * 100
  }
  const used = ink.length ? frame(ink.map(({ stroke }) => stroke.points)) : { x: box.x, y: box.y, w: 0, h: 0 }
  return { ink, box: used, size, overflow: used.y + used.h > box.y + box.h + size * 0.25 || used.x + used.w > box.x + box.w + size * 0.25, missing: [...missing] }
}

export type { Ink }
