import type { Box, Spot } from '../ink.ts'
import { fitScale, type Size, type View } from '../view.ts'

export type Side = 'above' | 'below' | 'left' | 'right' | 'over'
/** far는 글에서 더 떨어뜨린 거리(px). 바로 옆이 글로 차 있으면 조금 떨어진 빈 곳에 놓는다. */
export type Place = Spot & { side: Side; align: number; far: number }
const GAP = 14
const FAR = [0, 30, 60, 90, 120, 160, 200, 250, 300]
/** 이보다 많이 깔리면 글을 가리는 것이다. */
export const CLEAR = 0.004

/** 글(target)의 어느 쪽에 어떻게 맞춰 놓을지가 정해졌을 때의 자리 */
export function placeAt(side: Side, align: number, target: Box, size: Size, far = 0): Spot {
  const x = target.x + (target.w - size.w) * align, y = target.y + (target.h - size.h) * align
  if (side === 'above') return { x, y: target.y - GAP - far - size.h }
  if (side === 'below') return { x, y: target.y + target.h + GAP + far }
  if (side === 'left') return { x: target.x - GAP - far - size.w, y }
  if (side === 'right') return { x: target.x + target.w + GAP + far, y }
  return { x, y }
}

export const into = (area: Box, { x, y }: Spot, size: Size): Spot => ({
  x: Math.max(area.x, Math.min(area.x + area.w - size.w, x)),
  y: Math.max(area.y, Math.min(area.y + area.h - size.h, y)),
})

/**
 * 말풍선 자리. 누른 글은 절대 가리지 않고, 다른 필기는 되도록 덜 가린다.
 * cover는 그 자리에 깔리는 글의 양(0~1). pen이면 손에 가리는 오른쪽 아래를 피한다.
 */
export function placeBubble(area: Box, target: Box, size: Size, cover: (box: Box) => number, pen: boolean): Place {
  let best: (Place & { score: number }) | undefined
  for (const side of ['below', 'above', 'right', 'left'] as const) for (const align of [0, 0.5, 1]) for (const far of FAR) {
    const spot = placeAt(side, align, target, size, far)
    const kept = into(area, spot, size)
    // 글과 나란한 방향으로 밀리는 것은 괜찮지만 글 쪽으로 밀려 덮으면 안 된다.
    const slid = side === 'above' || side === 'below' ? spot.y !== kept.y : spot.x !== kept.x
    if (slid) continue
    const hand = pen && (side === 'right' || (side === 'below' && align > 0)) ? 60 : 0
    const hidden = cover({ ...kept, ...size })
    // 글을 덮느니 손에 조금 가리거나 조금 떨어진 곳이 낫다.
    const score = (hidden > CLEAR ? 220 + hidden * 500 : 0) + hand + Math.hypot(spot.x - kept.x, spot.y - kept.y) * 0.3
      + { below: 0, above: 12, right: 30, left: 45 }[side] + align * 6 + (far ? 20 + far * 0.35 : 0)
    if (!best || score < best.score) best = { ...kept, side, align, far, score }
  }
  if (best) return { x: best.x, y: best.y, side: best.side, align: best.align, far: best.far }
  // 글이 화면만큼 크면(많이 확대했을 때) 덜 가리는 모서리에 얹는다.
  const corners = [0, 1].map((align) => ({ ...into(area, { x: area.x + (area.w - size.w) / 2, y: align ? Infinity : -Infinity }, size), side: 'over' as const, align, far: 0 }))
  return corners.sort((a, b) => cover({ ...a, ...size }) - cover({ ...b, ...size }))[0]
}

/** 글자가 이보다 작게 보이면 다가가고, 상자가 화면을 넘으면 물러난다. */
const READABLE = 15
/** box(문서 좌표)가 잘 보이는 화면. 이미 잘 보이면 null. 보던 배율은 되도록 지킨다. */
export function revealView(view: View, size: Size, area: Box, box: Box): View | null {
  const fit = fitScale(size)
  let s = view.s
  const row = Math.min(box.h, 40)
  if (row * s < READABLE) s = Math.min(READABLE * 1.3 / row, fit * 3)
  s = Math.min(s, (area.w * 0.94) / box.w)
  if (box.h * s > area.h * 0.9) s = Math.max((area.h * 0.9) / box.h, fit * 0.5)
  const left = view.x + box.x * view.s, top = view.y + box.y * view.s, m = 10
  const seen = left >= area.x + m && left + box.w * view.s <= area.x + area.w - m
    && top >= area.y + m && top + box.h * view.s <= area.y + area.h - m
  if (s === view.s && seen) return null
  const w = box.w * s, h = box.h * s
  const keepX = view.x + (view.s - s) * box.x // 배율이 그대로면 가로는 꼭 필요한 만큼만 움직인다
  const minX = area.x + m - box.x * s, maxX = area.x + area.w - m - w - box.x * s
  const x = minX > maxX ? area.x + (area.w - w) / 2 - box.x * s : Math.max(minX, Math.min(maxX, keepX))
  return { s, x, y: area.y + Math.max(m, (area.h - h) * 0.38) - box.y * s }
}

/** 두 화면 사이. 확대가 섞여도 한 점을 향해 곧게 움직이게 한다. */
export function between(a: View, b: View, k: number): View {
  const s = a.s * (b.s / a.s) ** k
  const p = Math.abs(b.s - a.s) > 1e-6 ? (s - a.s) / (b.s - a.s) : k
  return { s, x: a.x + (b.x - a.x) * p, y: a.y + (b.y - a.y) * p }
}
