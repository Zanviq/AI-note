import type { Box, Spot } from '../ink.ts'

/** 쪽을 이 폭으로 줄여 그려서 어디에 글과 그림이 있는지 본다. 필기, PDF, 사진을 가리지 않는다. */
export const SCAN_W = 400
const UNIT = 1000 / SCAN_W
/** 옆 점과 밝기가 이만큼 다르면 글이나 그림의 가장자리다. 바탕색이 무엇이든 상관없다. */
const EDGE = 26

export type Scan = { w: number; h: number; light: Uint8Array; ink: Uint8Array; sum: Uint32Array }

export function scanOf(rgba: ArrayLike<number>, w: number, h: number): Scan {
  const light = new Uint8Array(w * h), ink = new Uint8Array(w * h), sum = new Uint32Array((w + 1) * (h + 1))
  for (let i = 0; i < w * h; i++) light[i] = rgba[i * 4] * 0.3 + rgba[i * 4 + 1] * 0.59 + rgba[i * 4 + 2] * 0.11
  for (let y = 0; y < h; y++) {
    let row = 0
    for (let x = 0; x < w; x++) {
      const i = y * w + x, here = light[i]
      if ((x + 1 < w && Math.abs(here - light[i + 1]) > EDGE) || (y + 1 < h && Math.abs(here - light[i + w]) > EDGE)) ink[i] = 1
      row += ink[i]
      sum[(y + 1) * (w + 1) + x + 1] = sum[y * (w + 1) + x + 1] + row
    }
  }
  return { w, h, light, ink, sum }
}

const clamp = (n: number, max: number) => Math.max(0, Math.min(max, n))
/** 쪽 좌표 상자 안에 글이나 그림이 차지하는 점의 수 */
export function inkIn({ w, h, sum }: Scan, box: Box) {
  const x0 = clamp(Math.floor(box.x / UNIT), w), x1 = clamp(Math.ceil((box.x + box.w) / UNIT), w)
  const y0 = clamp(Math.floor(box.y / UNIT), h), y1 = clamp(Math.ceil((box.y + box.h) / UNIT), h)
  const at = (x: number, y: number) => sum[y * (w + 1) + x]
  return at(x1, y1) - at(x0, y1) - at(x1, y0) + at(x0, y0)
}

/** 상자에서 실제로 글이 있는 부분만 남긴다. 아무것도 없으면 null(그사이 지운 글이다). */
export function snug(scan: Scan, box: Box): Box | null {
  const x0 = clamp(Math.floor(box.x / UNIT), scan.w), x1 = clamp(Math.ceil((box.x + box.w) / UNIT), scan.w)
  const y0 = clamp(Math.floor(box.y / UNIT), scan.h), y1 = clamp(Math.ceil((box.y + box.h) / UNIT), scan.h)
  let [l, t, r, b] = [Infinity, Infinity, -1, -1]
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
    if (!scan.ink[y * scan.w + x]) continue
    l = Math.min(l, x); r = Math.max(r, x); t = Math.min(t, y); b = Math.max(b, y)
  }
  return r < 0 ? null : { x: l * UNIT, y: t * UNIT, w: (r - l + 1) * UNIT, h: (b - t + 1) * UNIT }
}

/** 상자가 글을 반쯤 자르고 있으면 그 줄이 다 들어오게 위아래를 늘린다. 읽은 상자가 조금 어긋나도 글 위로 밑줄이 지나가지 않는다. */
export function whole(scan: Scan, box: Box): Box | null {
  const most = Math.min(26, box.h * 0.7)
  const reach = (from: number, by: number) => {
    for (let d = 0; d <= most; d += UNIT) if (!inkIn(scan, { x: box.x, y: from + by * d, w: box.w, h: UNIT / 2 })) return d
    return 0 // 표의 세로줄처럼 끝없이 이어지면 그대로 둔다
  }
  const up = reach(box.y, -1), down = reach(box.y + box.h, 1)
  return snug(scan, { ...box, y: box.y - up, h: box.h + up + down })
}

/** 어두운 바탕(검은 슬라이드)인지. 그러면 밝은 색으로 그려야 보인다. */
export function isDark(scan: Scan, box: Box) {
  let total = 0, n = 0
  for (let y = clamp(Math.floor(box.y / UNIT), scan.h - 1); y <= clamp(Math.floor((box.y + box.h) / UNIT), scan.h - 1); y++) {
    for (let x = clamp(Math.floor(box.x / UNIT), scan.w - 1); x <= clamp(Math.floor((box.x + box.w) / UNIT), scan.w - 1); x += 2) {
      total += scan.light[y * scan.w + x]
      n++
    }
  }
  return total / n < 110
}

/** 누른 자리에서 가장 가까운 글 한 줄의 상자. 근처에 글이 없으면 null. */
export function lineAt(scan: Scan, at: Spot, reach = 12): Box | null {
  const near = snug(scan, { x: at.x - reach, y: at.y - reach, w: reach * 2, h: reach * 2 })
  if (!near) return null
  // 좌우로 낱말 몇 개를 포함하는 띠에서 위아래의 빈 줄을 찾는다.
  const side = 90, most = 70
  const filled = (y: number) => inkIn(scan, { x: at.x - side, y, w: side * 2, h: UNIT }) > 0
  const middle = Math.max(near.y, Math.min(near.y + near.h, at.y))
  let top = middle, bottom = middle
  // 글자 안의 빈틈(이응, ㅡ 위아래)은 건너뛰되 줄 사이는 넘지 않는다.
  const grow = (from: number, by: number, slack: number) => {
    let edge = from
    for (let y = from, gap = 0; Math.abs(y - middle) < most; y += by) {
      if (filled(y)) { edge = y; gap = 0 } else if ((gap += UNIT) > slack) break
    }
    return edge
  }
  top = grow(middle, -UNIT, 5)
  bottom = grow(middle, UNIT, 5)
  const h = Math.max(UNIT * 2, bottom - top + UNIT)
  const column = (x: number) => inkIn(scan, { x, y: top, w: UNIT, h }) > 0
  const reachX = (by: number) => {
    let edge = near.x + near.w / 2
    for (let x = edge, gap = 0; x >= 0 && x <= 1000; x += by) {
      if (column(x)) { edge = x; gap = 0 } else if ((gap += UNIT) > Math.max(45, h * 1.4)) break
    }
    return edge
  }
  const left = reachX(-UNIT), right = reachX(UNIT)
  return snug(scan, { x: left, y: top, w: right - left + UNIT, h }) ?? near
}

export type Fit = { box: Box; size: number }
const SIZES = [26, 22, 18]
const EDGE_GAP = 24

/**
 * 원하는 자리에서 가장 가까운 빈 곳. 자리가 없으면 글자를 줄여 보고, 그래도 없으면 null.
 * measure는 그 폭과 글자 크기로 썼을 때 실제로 차지하는 크기를 준다.
 */
export function freeSpot(scan: Scan, want: Box, near: Box, measure: (w: number, size: number) => { w: number; h: number }): Fit | null {
  const pageH = scan.h * UNIT, pad = 8
  for (const size of SIZES) {
    let best: (Fit & { score: number }) | null = null
    for (const width of new Set([want.w, 620, 420, 300, 200, 130])) {
      if (width < size * 4 || width > 1000 - EDGE_GAP * 2) continue
      const { w, h } = measure(width, size)
      if (w > width + 1 || h > pageH - EDGE_GAP * 2) continue
      const tries: Spot[] = [{ x: want.x, y: want.y }]
      for (let y = EDGE_GAP; y + h <= pageH - EDGE_GAP; y += 6) for (let x = EDGE_GAP; x + w <= 1000 - EDGE_GAP; x += 20) tries.push({ x, y })
      for (const { x, y } of tries) {
        if (x < EDGE_GAP / 2 || x + w > 1000 - EDGE_GAP / 2 || y + h > pageH - EDGE_GAP / 2) continue
        const wanted = x === want.x && y === want.y
        // 설명하는 글 바로 아래에 왼쪽을 맞추면 가장 좋고, 옆 여백, 위의 차례다. 너무 좁게 여러 줄로 쓰지 않는다.
        const down = y >= near.y + near.h ? y - near.y - near.h : y + h <= near.y ? (near.y - y - h) * 1.3 + 30 : 0
        const aside = x >= near.x + near.w ? x - near.x - near.w + 15 : x + w <= near.x ? near.x - x - w + 15 : Math.abs(x - near.x)
        const score = wanted ? (h / size) * 10 : 40 + Math.hypot(aside * 0.6, down) + (h / size) * 6
        if (best && score >= best.score) continue
        if (inkIn(scan, { x: x - pad, y: y - pad, w: w + pad * 2, h: h + pad * 2 })) continue
        best = { box: { x, y, w, h }, size, score }
      }
    }
    // 너무 먼 빈자리보다 글자를 조금 줄여 가까이 쓰는 편이 낫다.
    if (best && (best.score < 420 || size === SIZES.at(-1))) return { box: best.box, size: best.size }
  }
  return null
}
