import type { Block, MarkStyle } from '../../shared/agent.ts'
import { frame } from '../../src/hand/hangul.ts'
import type { Box, Stroke } from '../../src/ink.ts'

/** 학생이 그은 표시 하나. words는 그 줄에서 표시한 낱말의 [처음, 끝 다음] 순번이고, 줄 전체면 없다. */
export type Mark = { style: MarkStyle; strokeIds: string[]; blockId: string; words?: [number, number]; /** 표시한 글의 자리 */ target: Box; wave?: [height: number, length: number] }

type Shape = { stroke: Stroke; box: Box; length: number; spots: number[][] }

const right = (b: Box) => b.x + b.w
const bottom = (b: Box) => b.y + b.h
const overlap = (a0: number, a1: number, b0: number, b1: number) => Math.max(0, Math.min(a1, b1) - Math.max(a0, b0))
const merge = (boxes: Box[]): Box => {
  const x = Math.min(...boxes.map((b) => b.x)), y = Math.min(...boxes.map((b) => b.y))
  return { x, y, w: Math.max(...boxes.map(right)) - x, h: Math.max(...boxes.map(bottom)) - y }
}
const median = (list: number[]) => [...list].sort((a, b) => a - b)[list.length >> 1] ?? 0

/** 떨림을 없애려고 일정한 간격의 점만 남긴다. */
function thin(stroke: Stroke, step: number) {
  const out = [stroke.points[0].slice(0, 2)]
  for (const [x, y] of stroke.points) if (Math.hypot(x - out.at(-1)![0], y - out.at(-1)![1]) >= step) out.push([x, y])
  const end = stroke.points.at(-1)!
  if (out.length > 1) out[out.length - 1] = [end[0], end[1]]
  return out
}
const turns = (spots: number[][]) => spots.slice(2).map((c, i) => {
  const a = spots[i], b = spots[i + 1]
  const d = Math.atan2(c[1] - b[1], c[0] - b[0]) - Math.atan2(b[1] - a[1], b[0] - a[0])
  return Math.atan2(Math.sin(d), Math.cos(d))
})

/** 물결 밑줄이면 [흔들리는 폭, 한 번 흔들리는 길이] */
function waveOf(spots: number[][], box: Box): [number, number] | undefined {
  const [a, b] = [spots[0], spots.at(-1)!]
  const off = spots.map(([x, y]) => y - (a[1] + ((b[1] - a[1]) * (x - a[0])) / (b[0] - a[0] || 1)))
  const size = Math.max(...off) - Math.min(...off)
  let ups = 0, last = off[0], way = 0
  for (const y of off) {
    const now = Math.abs(y - last) < size * 0.35 ? 0 : Math.sign(y - last)
    if (now && now !== way) { ups++; way = now }
    if (now) last = y
    else if (way > 0 ? y > last : y < last) last = y
  }
  return ups >= 4 && size > box.w * 0.008 ? [size, (box.w / ups) * 2] : undefined
}

/** 한 획으로 그린 별(오각별)인지: 비슷한 쪽으로 날카롭게 네 번 넘게 꺾이고 두 바퀴 가까이 돈다. */
function starry({ spots, box, length }: Shape) {
  if (Math.min(box.w, box.h) < Math.max(box.w, box.h) * 0.55 || length < box.w * 3) return false
  const list = turns(spots), sum = list.reduce((a, b) => a + b, 0)
  let sharp = 0
  // 펜이 둥글게 돌아도 꺾인 곳으로 세도록 이웃한 두 점의 꺾임을 더해 본다.
  for (let i = 0; i < list.length; i++) if (Math.abs(list[i] + (list[i + 1] ?? 0)) > 1.6) { sharp++; i++ }
  return sharp >= 4 && Math.abs(sum) > 7 && Math.abs(sum) < 16
}

/** 글자에 겹친 밑줄은 글자로 읽히기도 한다. 글자 몇 개를 지나는 획은 글자가 아니다. */
export function sweeping(stroke: Stroke, unit: number) {
  const box = frame([stroke.points])
  return box.w > unit * 2.6 || stroke.tool === 'marker'
}

/** 글자 획을 뺀 나머지 획이 어떤 표시이고 어느 글을 가리키는지 찾는다. 글을 가리키지 않는 그림은 넘어간다. */
export function findMarks(strokes: Stroke[], blocks: Block[]): Mark[] {
  const letters = new Set(blocks.flatMap((b) => b.strokeIds ?? []))
  // 수식의 넓은 획은 분수의 가로선이나 근호다.
  const sums = new Set(blocks.flatMap((b) => (b.role === 'formula' || b.latex ? b.strokeIds ?? [] : [])))
  const texts = blocks.filter((b) => b.role !== 'figure' && b.box.w > 0 && b.box.h > 0)
  if (!texts.length) return []
  const tall = (b: Block) => (b.words?.length ? median(b.words.map((w) => w.box.h)) : b.box.h)
  const unit = median(texts.map(tall)) || 30
  const shapes = strokes.filter((s) => (!letters.has(s.id) || (!sums.has(s.id) && sweeping(s, unit))) && s.points.length && (s as { by?: string }).by !== 'tutor').map((stroke): Shape => {
    const spots = thin(stroke, unit * 0.16)
    return { stroke, box: frame([stroke.points]), spots, length: spots.slice(1).reduce((sum, p, i) => sum + Math.hypot(p[0] - spots[i][0], p[1] - spots[i][1]), 0) }
  })
  const marks: Mark[] = []
  const used = new Set<Shape>()

  /** 표시한 낱말을 고른다. 거의 다 덮었으면 줄 전체다. */
  const pick = (block: Block, test: (box: Box) => boolean) => {
    const words = block.words ?? [], hit = words.flatMap((w, i) => (test(w.box) ? [i] : []))
    if (!hit.length || hit.length === words.length) return { target: block.box }
    return { target: merge(words.slice(hit[0], hit.at(-1)! + 1).map((w) => w.box)), words: [hit[0], hit.at(-1)! + 1] as [number, number] }
  }
  const add = (style: MarkStyle, from: Shape[], block: Block, rest: Omit<Mark, 'style' | 'strokeIds' | 'blockId'>) => {
    from.forEach((s) => used.add(s))
    marks.push({ style, strokeIds: from.map((s) => s.stroke.id), blockId: block.id, ...rest })
  }

  // 두 번에서 네 번에 나눠 그은 네모. 밑줄로 잘못 보지 않게 먼저 찾는다.
  const pens = shapes.filter((s) => s.stroke.tool === 'pen').sort((a, b) => a.stroke.at - b.stroke.at)
  for (let i = 0; i < pens.length; i++) {
    for (let n = Math.min(4, pens.length - i); n >= 2; n--) {
      const list = pens.slice(i, i + n)
      if (list.slice(1).some((s, k) => s.stroke.at - list[k].stroke.at > 2500) || !framed(list) || !surround(list)) continue
      i += n - 1
      break
    }
  }

  for (const shape of shapes) {
    if (used.has(shape)) continue
    const { box, stroke, spots } = shape
    const flat = box.w > unit * 0.7 && box.h < Math.max(unit * 0.55, box.w * 0.09)
    const covers = (b: Box) => overlap(box.x, right(box), b.x, right(b)) > b.w * 0.5
    if (flat) {
      const y = box.y + box.h / 2
      const near = texts.map((b) => ({ b, h: tall(b), x: overlap(box.x, right(box), b.box.x, right(b.box)) })).filter(({ x }) => x > box.w * 0.5)
      const on = stroke.tool === 'marker' && near.find(({ b, h }) => y > b.box.y + h * 0.15 && y < bottom(b.box) - h * (stroke.width > h * 0.45 ? 0.05 : 0.25))
      if (on) { add('highlight', [shape], on.b, pick(on.b, covers)); continue }
      const under = near.map((n) => ({ ...n, d: y - bottom(n.b.box) })).filter(({ b, d, h }) => d > -h * (b.source === 'ink' ? 0.38 : 0.3) && d < h * 0.75).sort((a, b) => Math.abs(a.d) - Math.abs(b.d))[0]
      if (under) add('underline', [shape], under.b, { ...pick(under.b, covers), wave: waveOf(spots, box) })
      continue
    }
    if (stroke.tool === 'marker') {
      // 한 번에 여러 줄을 지그재그로 칠한 형광펜
      const hit = texts.filter((b) => overlap(box.x, right(box), b.box.x, right(b.box)) > b.box.w * 0.3 && overlap(box.y, bottom(box), b.box.y, bottom(b.box)) > b.box.h * 0.5)
      for (const b of hit) add('highlight', [shape], b, pick(b, covers))
      continue
    }
    if (starry(shape) && Math.max(box.w, box.h) < unit * 4) {
      const beside = nearest(box, texts, unit * 3)
      if (beside) add('star', [shape], beside, { target: beside.box })
      continue
    }
    const [a, b] = [spots[0], spots.at(-1)!]
    if (Math.hypot(a[0] - b[0], a[1] - b[1]) < Math.max(unit * 0.6, Math.hypot(box.w, box.h) * 0.22) && shape.length > (box.w + box.h) * 1.35) surround([shape])
  }

  function surround(list: Shape[]) {
    const box = merge(list.map((s) => s.box))
    const holds = (b: Box) => {
      const x = b.x + b.w / 2, y = b.y + b.h / 2
      return x > box.x && x < right(box) && y > box.y && y < bottom(box)
    }
    const around = texts.map((t) => ({ t, found: t.words?.some((w) => holds(w.box)) ? pick(t, holds) : holds(t.box) && t.box.w < box.w * 1.3 ? { target: t.box } : undefined })).filter((f) => f.found)
    if (!around.length || box.h < unit * 0.7) return false
    // 네모는 점이 상자의 변에 붙어 있고, 동그라미는 타원 위에 있다.
    const spots = list.flatMap((s) => s.spots)
    const edge = spots.reduce((sum, [x, y]) => sum + Math.min(x - box.x, right(box) - x, y - box.y, bottom(box) - y) / Math.min(box.w, box.h), 0) / spots.length
    const oval = spots.reduce((sum, [x, y]) => sum + Math.abs(Math.hypot((x - box.x - box.w / 2) / (box.w / 2), (y - box.y - box.h / 2) / (box.h / 2)) - 1), 0) / spots.length / 2
    if (Math.min(edge, oval) > 0.16) return false
    add(edge < oval ? 'box' : 'circle', list, around[0].t, around[0].found!)
    return true
  }

  // 여러 획으로 그린 것: 별표(＊), 화살표. 이어서 그은 획만 묶는다.
  const rest = pens.filter((s) => !used.has(s))
  for (let i = 0; i < rest.length; i++) {
    if (used.has(rest[i])) continue
    for (let n = Math.min(4, rest.length - i); n >= 1; n--) {
      const list = rest.slice(i, i + n)
      if (list.some((s) => used.has(s)) || list.slice(1).some((s, k) => s.stroke.at - list[k].stroke.at > 2500)) continue
      if (n > 1 && asterisk(list)) {
        const box = merge(list.map((s) => s.box)), beside = nearest(box, texts, unit * 3)
        if (beside) { add('star', list, beside, { target: beside.box }); break }
      }
      const tip = arrowTip(list, unit)
      if (tip) {
        const at = nearest({ x: tip[0], y: tip[1], w: 0, h: 0 }, texts, unit * 2.5)
        if (at) { add('arrow', list, at, { target: at.box }); break }
      }
    }
  }
  return marks
}

const distance = (a: Box, b: Box) => Math.hypot(Math.max(0, a.x - right(b), b.x - right(a)), Math.max(0, a.y - bottom(b), b.y - bottom(a)))
/** 같은 줄에 있는 글을 먼저 고른다. */
function nearest(box: Box, texts: Block[], most: number) {
  const list = texts.map((t) => ({ t, d: distance(box, t.box) + (overlap(box.y, bottom(box), t.box.y, bottom(t.box)) > 0 ? 0 : most * 0.3) })).sort((a, b) => a.d - b.d)
  return list[0]?.d < most ? list[0].t : undefined
}

function asterisk(list: Shape[]) {
  const middles = list.map(({ box }) => [box.x + box.w / 2, box.y + box.h / 2]), all = merge(list.map((s) => s.box))
  const size = Math.max(all.w, all.h)
  return list.length >= 3 && list.every((s) => s.length < size * 1.5 && s.length > size * 0.4)
    && middles.every(([x, y]) => Math.hypot(x - middles[0][0], y - middles[0][1]) < size * 0.25)
}

/** 획들이 네 변을 거의 다 채우는지 */
function framed(list: Shape[]) {
  const box = merge(list.map((s) => s.box)), near = Math.min(box.w, box.h) * 0.2
  const spots = list.flatMap((s) => s.spots)
  const along = (k: 0 | 1, test: (p: number[]) => boolean) => {
    const on = spots.filter(test).map((p) => p[k])
    return on.length ? (Math.max(...on) - Math.min(...on)) / (k ? box.h : box.w) : 0
  }
  return along(0, (p) => p[1] - box.y < near) > 0.75 && along(0, (p) => bottom(box) - p[1] < near) > 0.75
    && along(1, (p) => p[0] - box.x < near) > 0.75 && along(1, (p) => right(box) - p[0] < near) > 0.75
}

/** 곧은 대 끝에 짧은 촉이 붙어 있으면 그 끝. 촉을 이어 그린 것과 떼어 그린 것을 모두 본다. */
function arrowTip(list: Shape[], unit: number): number[] | undefined {
  const shaft = list[0], head = list.slice(1)
  if (shaft.length < unit || list.length > 3) return
  const { spots } = shaft
  const far = spots.reduce((best, p, i) => (Math.hypot(p[0] - spots[0][0], p[1] - spots[0][1]) > Math.hypot(spots[best][0] - spots[0][0], spots[best][1] - spots[0][1]) ? i : best), 0)
  const reach = Math.hypot(spots[far][0] - spots[0][0], spots[far][1] - spots[0][1])
  const body = spots.slice(1, far + 1).reduce((sum, p, i) => sum + Math.hypot(p[0] - spots[i][0], p[1] - spots[i][1]), 0)
  if (reach < body * 0.8) return
  if (head.length) {
    for (const end of [spots.at(-1)!, spots[0]]) {
      if (head.every((s) => s.length < Math.max(unit * 1.6, shaft.length * 0.6) && s.spots.some((p) => Math.hypot(p[0] - end[0], p[1] - end[1]) < unit * 0.45))) return end
    }
    return
  }
  const tail = shaft.length - body
  return tail > reach * 0.1 && tail < reach * 1.2 && turns(spots.slice(Math.max(0, far - 2))).some((t) => Math.abs(t) > 1.2) ? spots[far] : undefined
}
