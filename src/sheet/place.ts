import type { Box } from '../ink.ts'
import type { Size } from '../view.ts'

const GAP = 12
const over = (a: Box, b: Box, gap = 0) => Math.max(0, Math.min(a.x + a.w, b.x + b.w + gap) - Math.max(a.x, b.x - gap)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h + gap) - Math.max(a.y, b.y - gap))

/**
 * 종이를 펼 자리(화면 좌표). 질문한 줄은 가리지 않고, 비서의 자리인 오른쪽부터 찾는다.
 * 자리가 모자라면 종이를 낮춘다. 낮춰도 안 되면 줄을 가장 덜 가리는 곳에 둔다. cover는 깔리는 필기의 양(0~1), edge는 종이의 오른쪽 끝.
 */
export function placeSheet(area: Box, line: Box, want: Size, cover: (box: Box) => number, edge = area.x + area.w): Box {
  const w = Math.min(want.w, area.w), most = Math.min(want.h, area.h)
  const clampX = (x: number) => Math.max(area.x, Math.min(area.x + area.w - w, x))
  const low = Math.min(most, 240)
  let least: { box: Box; hit: number } | undefined
  for (const k of [1, 0.8, 0.6, 0]) {
    const h = Math.max(low, most * k)
    const clampY = (y: number) => Math.max(area.y, Math.min(area.y + area.h - h, y))
    let best: { box: Box; score: number } | undefined
    for (const [i, x] of [edge - w, area.x + area.w - w, line.x + line.w + GAP, line.x - GAP - w, area.x].entries()) {
      for (const [j, y] of [line.y - 24, line.y + line.h + GAP, line.y - GAP - h].entries()) {
        const box = { x: clampX(x), y: clampY(y), w, h }, hit = over(box, line, GAP - 2)
        if (!least || hit < least.hit) least = { box, hit }
        if (hit) continue
        const away = Math.abs(box.y + Math.min(h, 60) / 2 - line.y - line.h / 2)
        const score = cover(box) * 300 + away * 0.25 + i * 20 + j * 8
        if (!best || score < best.score) best = { box, score }
      }
    }
    if (best) return best.box
  }
  return least!.box
}
