import type { MarkStyle } from '../../shared/agent.ts'
import { PAGE_W, type Box } from '../ink.ts'
import { random } from './compose.ts'
import type { Dot, Hand, Inked, Look, MarkHabit } from './types.ts'
import { toStroke, type Options } from './write.ts'

const RED = '#d6322d', YELLOW = '#f2b61f'
const PEN: Look = { tool: 'pen', color: RED, width: 3.5 }
const BASE: Record<MarkStyle, MarkHabit> = {
  underline: { count: 0, look: PEN, gap: 0.1, size: 1 },
  circle: { count: 0, look: PEN, gap: 0.22, size: 1 },
  box: { count: 0, look: PEN, gap: 0.16, size: 1 },
  arrow: { count: 0, look: PEN, gap: 0.2, size: 2 },
  star: { count: 0, look: PEN, gap: 0.3, size: 1 },
  highlight: { count: 0, look: { tool: 'marker', color: YELLOW, width: 24, opacity: 0.4 }, gap: 0, size: 1 },
}

const clamp = (n: number, low: number, high: number) => Math.max(low, Math.min(high, n))
const way = (list: number[][], n = 10): Dot[] => list.slice(1).flatMap((b, i) => {
  const a = list[i]
  return Array.from({ length: n + (i === list.length - 2 ? 1 : 0) }, (_, k): Dot => [a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n, -1, 0])
})

/** 글 위에 표시를 그린다. 학생이 그은 적이 있는 표시면 그 모양과 색을 따른다. */
export function mark(style: MarkStyle, box: Box, options: Omit<Options, 'size'>): Inked[] {
  const { hand } = options
  const habit = hand.marks[style] ?? BASE[style]
  const rand = random(options.seed ?? Math.round(box.x * 7 + box.y * 13 + box.w * 31))
  // 여러 줄을 감싼 상자여도 여백은 한 줄 높이만큼만 둔다.
  const h = clamp(box.h, 16, 60)
  const look: Look = { ...habit.look, ...(options.color && { color: options.color }) }
  const shake = (amount: number) => (rand() - 0.5) * h * amount
  let lines: Dot[][] = []
  const spread = (ink: Dot[][], to: Box) => ink.map((line) => line.map(([x, y, p, ms]): Dot => [to.x + x * to.w, to.y + y * to.h, p, ms]))

  if (style === 'underline') {
    const y = box.y + box.h + clamp(habit.gap, 0.02, 0.35) * h, left = box.x - h * 0.06, w = box.w + h * 0.12
    if (habit.wave) {
      const [height, long] = habit.wave, n = Math.max(2, Math.round(w / (long * h))), steps = n * 12
      lines = [Array.from({ length: steps + 1 }, (_, i): Dot => [left + (w * i) / steps, y - (Math.sin((i / 12) * Math.PI * 2) * clamp(height, 0.06, 0.3) * h) / 2, -1, 0])]
    } else if (habit.ink) {
      lines = habit.ink.slice(0, 1).map((line) => line.map(([x, dy, p, ms]): Dot => [left + x * w, y + clamp(dy, -0.18, 0.18) * h, p, ms]))
    } else {
      const bow = shake(0.06), tilt = shake(0.08)
      lines = [Array.from({ length: 25 }, (_, i): Dot => [left + (w * i) / 24, y + Math.sin((Math.PI * i) / 24) * bow + tilt * (i / 24), -1, 0])]
    }
  } else if (style === 'highlight') {
    look.width = clamp(h * 0.82, 12, 50)
    const y = box.y + box.h / 2, tilt = shake(0.05), rows = Math.max(1, Math.round(box.h / 60))
    lines = Array.from({ length: rows }, (_, r) => way([[box.x, rows === 1 ? y : box.y + (box.h * (r + 0.5)) / rows], [box.x + box.w, (rows === 1 ? y : box.y + (box.h * (r + 0.5)) / rows) + tilt]], 20))
  } else if (style === 'circle' || style === 'box') {
    const pad = clamp(habit.gap, 0.08, 0.5) * h, to = { x: box.x - pad * 1.3, y: box.y - pad, w: box.w + pad * 2.6, h: box.h + pad * 2 }
    if (habit.ink) lines = spread(habit.ink, to)
    else if (style === 'circle') {
      const start = -2 + rand() * 0.4, turn = Math.PI * 2 + 0.35
      // 시작과 끝이 살짝 어긋나야 손으로 그린 동그라미로 보인다.
      lines = [Array.from({ length: 49 }, (_, i): Dot => {
        const a = start - (turn * i) / 48, k = 0.97 + (0.07 * i) / 48
        return [to.x + to.w / 2 + Math.cos(a) * (to.w / 2) * k, to.y + to.h / 2 + Math.sin(a) * (to.h / 2) * k, -1, 0]
      })]
    } else {
      const [l, t, r, b] = [to.x, to.y, to.x + to.w, to.y + to.h]
      lines = [way([[l, t], [l + shake(0.05), b], [r, b + shake(0.05)], [r + shake(0.05), t], [l - h * 0.05, t + shake(0.05)]], 14)]
    }
  } else if (style === 'star') {
    const size = clamp(habit.size, 0.7, 1.5) * clamp(h, 20, 44), gap = clamp(habit.gap, 0.1, 0.6) * h
    const room = box.x - gap - size > 6, x = room ? box.x - gap - size : Math.min(PAGE_W - size - 6, box.x + box.w + gap)
    const to = { x, y: Math.max(4, box.y + h / 2 - size / 2), w: size, h: size }
    lines = spread(habit.ink ?? [way([[0.16, 1], [0.5, 0], [0.84, 1], [0, 0.36], [1, 0.34], [0.14, 1.02]], 6)], to)
  } else {
    const long = clamp(habit.size, 1.4, 3) * h, right = box.x + box.w + long + h < PAGE_W, d = right ? 1 : -1
    const tip = [right ? box.x + box.w + h * 0.15 : box.x - h * 0.15, box.y + box.h / 2]
    const tail = [clamp(tip[0] + d * long, 6, PAGE_W - 6), tip[1] - long * 0.42], head = h * 0.34
    lines = [
      Array.from({ length: 17 }, (_, i): Dot => { const t = i / 16; return [tail[0] + (tip[0] - tail[0]) * t, tail[1] + (tip[1] - tail[1]) * (1 - (1 - t) ** 1.7), -1, 0] }),
      way([[tip[0] + d * head, tip[1] - head * 0.95], tip, [tip[0] + d * head * 1.1, tip[1] + head * 0.55]], 6),
    ]
  }
  return lines.map((line, i) => ({ stroke: toStroke(line, (x, y) => [x, y], look, options, 100, rand), wait: i ? Math.round(hand.lift * 1.3) : 0 }))
}
