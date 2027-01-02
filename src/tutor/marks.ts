import { PAGE_W, type Box, type Point, type Stroke } from '../ink.ts'
import { token } from '../tokens.ts'
import type { MarkStyle } from '../../shared/agent.ts'

/** 비서가 종이에 쓰고 긋는 연필색. 학생의 먹과 구분된다. 어두운 바탕에서는 밝은 쪽을 쓴다. */
export const pencil = (dark = false) => token(dark ? '--pencil-light' : '--pencil')
/** 글 위에 까는 회색 띠. 획은 색과 진하기를 따로 저장하므로 --band(#rrggbbaa)를 둘로 나눈다. */
function band(dark: boolean) {
  const value = token('--band')
  return dark ? { color: pencil(true), opacity: 0.25 } : { color: value.slice(0, 7), opacity: parseInt(value.slice(7) || 'ff', 16) / 255 }
}
/** 이보다 높으면 여러 줄로 보고, 밑줄 대신 왼쪽에 세로줄을 긋는다. */
const TALL = 90

/** 같은 표시는 다시 그려도 같은 모양이 되게 상자에서 씨앗을 얻는다. */
function randomOf(box: Box) {
  let seed = (Math.abs(Math.round(box.x * 31 + box.y * 17 + box.w * 7 + box.h * 3)) % 2147483646) + 1
  return () => (seed = (seed * 48271) % 2147483647) / 2147483647 - 0.5
}

type Spots = [number, number][]
const line = (a: [number, number], b: [number, number], n: number): Spots =>
  Array.from({ length: n + 1 }, (_, i) => [a[0] + ((b[0] - a[0]) * i) / n, a[1] + ((b[1] - a[1]) * i) / n])

function shape(style: MarkStyle, { x, y, w, h }: Box, rand: () => number, pageH: number): Spots[] {
  const tilt = rand() * 5
  const r = x + w, b = y + h
  if (style === 'underline') {
    if (h > TALL) {
      const at = Math.max(8, x - 14)
      return [line([at + rand() * 4, y - 2], [at + rand() * 4, b + 2], 16).map(([px, py], i) => [px + Math.sin(i / 3) * 1.2, py])]
    }
    const n = Math.max(6, Math.round(w / 24)), low = Math.min(pageH - 6, b + 5)
    return [line([x - 3, low - tilt / 2], [r + 4, low + tilt / 2], n).map(([px, py], i) => [px, py + Math.sin((i / n) * Math.PI * 1.6) * 1.8 + rand() * 0.8])]
  }
  if (style === 'highlight') {
    const rows = Math.max(1, Math.round(h / 46)), each = h / rows
    return Array.from({ length: rows }, (_, i) => line([x - 4, y + each * (i + 0.5) - tilt / 3], [r + 4, y + each * (i + 0.5) + tilt / 3], Math.max(4, Math.round(w / 40))))
  }
  if (style === 'box') {
    const g = 7, j = () => rand() * 4
    const [l, t, R, B] = [Math.max(4, x - g), Math.max(4, y - g), Math.min(PAGE_W - 4, r + g), Math.min(pageH - 4, b + g)]
    return [[...line([l + j(), t + j()], [l + j(), B], 8), ...line([l, B + j()], [R, B + j()], 12), ...line([R + j(), B], [R + j(), t], 8), ...line([R, t + j()], [l - 4, t + j()], 12)]]
  }
  if (style === 'circle') {
    // 긴 줄은 타원으로 두르면 위아래 줄을 덮으므로 모서리가 둥근 네모에 가깝게 한다.
    const sharp = 2 + Math.min(3.5, Math.max(0, w / h - 2) * 0.4)
    const rx = w / 2 + 12, ry = h / 2 + 9, cx = x + w / 2, cy = y + h / 2
    const spin = -2.2 + rand() * 0.4, n = Math.max(40, Math.min(110, Math.round((rx + ry) / 5)))
    return [Array.from({ length: n + 1 }, (_, i) => {
      // 사람이 그린 동그라미처럼 시작점을 조금 지나쳐 끝난다.
      const k = i / n, a = spin + k * Math.PI * 2.16, grow = 1 + (k - 0.5) * 0.05
      const c = Math.cos(a), s = Math.sin(a), f = (v: number) => Math.sign(v) * Math.abs(v) ** (2 / sharp)
      return [cx + f(c) * rx * grow, cy + f(s) * ry * grow]
    })]
  }
  if (style === 'arrow') {
    // 빈 쪽이 넓은 옆에서 글을 향해 긋는다.
    const fromLeft = x > PAGE_W - r, tip = fromLeft ? x - 8 : r + 8, dir = fromLeft ? -1 : 1
    const length = Math.max(26, Math.min(90, (fromLeft ? x : PAGE_W - r) - 16)), cy = y + h / 2
    const body = line([tip + dir * length, cy - 20], [tip, cy], 12).map(([px, py], i): [number, number] => [px, py + Math.sin((i / 12) * Math.PI) * -5])
    return [body, [[tip + dir * 15, cy - 14], [tip, cy], [tip + dir * 18, cy + 9]]]
  }
  const R = Math.max(13, Math.min(22, h / 2)), cx = Math.max(R + 4, x - R - 12), cy = y + Math.min(h / 2, 30)
  const star = Array.from({ length: 6 }, (_, i): [number, number] => {
    const a = -Math.PI / 2 + (i * 4 * Math.PI) / 5
    return [cx + Math.cos(a) * R + rand() * 2, cy + Math.sin(a) * R + rand() * 2]
  })
  return [star.slice(1).flatMap((p, i) => line(star[i], p, 5))]
}

/** 글 상자에 표시를 긋는 획들. 그리는 순서대로 준다. */
export function markStrokes(style: MarkStyle, box: Box, page: { id: string; h: number }, dark = false): Stroke[] {
  const rand = randomOf(box)
  const marker = style === 'highlight'
  const rows = Math.max(1, Math.round(box.h / 46))
  return shape(style, box, rand, page.h).map((spots, i, all) => {
    let ms = 0
    const points = spots.map(([x, y], k): Point => {
      if (k) ms += Math.hypot(x - spots[k - 1][0], y - spots[k - 1][1]) * 0.9
      const ends = Math.min(1, 0.55 + Math.min(k, spots.length - 1 - k) * 0.12)
      return [Math.round(Math.max(2, Math.min(PAGE_W - 2, x)) * 10) / 10, Math.round(Math.max(2, Math.min(page.h - 2, y)) * 10) / 10, marker ? 0.5 : 0.55 * ends, Math.round(ms)]
    })
    return {
      id: '', page: page.id, at: i - all.length, tool: marker ? 'marker' : 'pen', by: 'tutor', points,
      ...(marker ? { kind: 'chisel', ...band(dark), width: Math.min(60, (box.h / rows) * 0.95 + 6) }
        : { color: pencil(dark), width: 4.5, opacity: 1 }),
    }
  })
}

/** 획을 긋는 데 걸릴 시간. 멀어도 답답하지 않고 짧아도 눈에 보이게 한다. */
export const inkTime = (strokes: Stroke[]) => {
  const length = strokes.reduce((sum, s) => sum + s.points.reduce((d, p, i) => d + (i ? Math.hypot(p[0] - s.points[i - 1][0], p[1] - s.points[i - 1][1]) : 0), 0), 0)
  return Math.max(380, Math.min(1400, 280 + length * 0.9))
}
