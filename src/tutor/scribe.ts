import type { Page, Point, Spot, Stroke } from '../ink.ts'
import { calm, draw, glide } from '../motion.ts'
import type { Clock } from './clock.ts'
import type { Desk } from './desk.ts'
import type { Drawn, Layer } from './layer.ts'

/** 글씨의 획과 획 사이에 드는 시간. 획의 시간과 같은 잣대(ms)다. 낱말을 띄우거나 줄을 바꿀 때는 더 쉰다. */
const hopTime = (a: Spot, b: Spot) => 40 + Math.min(260, Math.hypot(b.x - a.x, b.y - a.y) * 1.6)

type Hooks = {
  clock(): Clock
  layer(): Layer | null
  /** 지금 긋는 중인 획. 없으면 null */
  live(next: Drawn | null): void
  /** 다 그은 획 */
  done(d: Drawn): void
  paint(): void
}

/** 비서의 펜을 쥔 손. 학생의 종이와 AI 필기 종이가 같은 손으로 긋고 쓴다. */
export function createScribe({ clock, layer, live, done, paint }: Hooks) {
  let penTimer = 0
  function hidePen() {
    clearTimeout(penTimer)
    layer()?.pen(null)
  }

  async function movePen(pageId: string, to: Spot, d: Desk) {
    if (calm() || clock().rushing || !layer()) return
    clearTimeout(penTimer)
    const size = d.size(), view = d.view(), now = layer()?.tip
    const from = now?.pageId === pageId ? now.spot : { x: to.x + (Math.min(size.w, 260) / view.s), y: to.y + 190 / view.s }
    const hop = Math.hypot(to.x - from.x, to.y - from.y)
    await clock().tween(now ? Math.min(520, 110 + hop * view.s * 0.8) : 460, (k) => {
      const e = glide(k)
      layer()?.pen({ pageId, up: k < 1, spot: { x: from.x + (to.x - from.x) * e, y: from.y + (to.y - from.y) * e - Math.sin(k * Math.PI) * Math.min(26, hop * 0.15) } })
    })
    await clock().tween(50) // 펜촉을 종이에 댄다
  }

  /** 획을 처음부터 k만큼 그은 모양 */
  function partOf(stroke: Stroke, k: number): Stroke {
    const { points } = stroke, end = points.at(-1)![3] * k
    const n = points.findIndex((p) => p[3] > end)
    if (n <= 0) return n < 0 ? stroke : { ...stroke, points: points.slice(0, 1) }
    const a = points[n - 1], b = points[n], t = (end - a[3]) / (b[3] - a[3] || 1)
    return { ...stroke, points: [...points.slice(0, n), a.map((v, i) => v + (b[i] - v) * t) as Point] }
  }

  async function ink(on: Desk, page: Page, strokes: Stroke[], ms: number, dark: boolean) {
    const base = { noteId: on.note.id, pageId: page.id, dark }
    const total = strokes.reduce((sum, s) => sum + Math.max(20, s.points.at(-1)![3]), 0)
    for (const stroke of strokes) {
      const [x, y] = stroke.points[0]
      await movePen(page.id, { x, y }, on)
      await clock().tween(calm() ? 0 : (ms * Math.max(20, stroke.points.at(-1)![3])) / total, (k) => {
        const item = partOf(stroke, draw(k)), tip = item.points.at(-1)!
        live(k < 1 ? { ...base, item, shown: k } : null)
        if (k === 1) done({ ...base, item: stroke })
        if (!calm() && !clock().rushing) layer()?.pen({ pageId: page.id, up: false, spot: { x: tip[0], y: tip[1] } })
        paint()
      })
    }
    restPen()
  }

  /** 글씨처럼 짧은 획이 많은 것. 획마다 따로 움직이면 몇 배로 늘어지므로 전체를 한 번에 재생하고, 한 프레임에 여러 획을 넘길 수 있다. */
  async function scribble(on: Desk, page: Page, strokes: Stroke[], ms: number, dark: boolean) {
    const base = { noteId: on.note.id, pageId: page.id, dark }
    const spotAt = (p: Point): Spot => ({ x: p[0], y: p[1] })
    // starts[i]는 i번째 획을 긋기 시작하는 때, ends[i]는 다 긋는 때
    const starts: number[] = [], ends: number[] = []
    strokes.forEach((s, i) => {
      starts.push(i ? ends[i - 1] + hopTime(spotAt(strokes[i - 1].points.at(-1)!), spotAt(s.points[0])) : 0)
      ends.push(starts[i] + Math.max(20, s.points.at(-1)![3]))
    })
    await movePen(page.id, spotAt(strokes[0].points[0]), on)
    let n = 0
    await clock().tween(calm() ? 0 : ms, (k) => {
      const now = k * ends.at(-1)!
      while (n < strokes.length && (k === 1 || now >= ends[n])) done({ ...base, item: strokes[n++] })
      live(null)
      if (n < strokes.length) {
        let tip: Spot, up = false
        if (now >= starts[n]) {
          const part = (now - starts[n]) / (ends[n] - starts[n]), item = partOf(strokes[n], part)
          live({ ...base, item, shown: part })
          tip = spotAt(item.points.at(-1)!)
        } else {
          // 다음 획으로 건너가는 중. 펜을 살짝 들어 옮긴다.
          const a = spotAt(strokes[n - 1].points.at(-1)!), b = spotAt(strokes[n].points[0])
          const p = (now - ends[n - 1]) / (starts[n] - ends[n - 1]), e = glide(p), far = Math.hypot(b.x - a.x, b.y - a.y)
          up = far > 80 // 짧게 건널 때까지 기울이면 펜이 떨려 보인다
          tip = { x: a.x + (b.x - a.x) * e, y: a.y + (b.y - a.y) * e - Math.sin(p * Math.PI) * Math.min(10, far * 0.2) }
        }
        if (!calm() && !clock().rushing) layer()?.pen({ pageId: page.id, up, spot: tip })
      }
      paint()
    })
    restPen()
  }

  function restPen() {
    const tip = layer()?.tip
    if (!tip) return
    layer()!.pen({ ...tip, up: true })
    clearTimeout(penTimer)
    penTimer = window.setTimeout(hidePen, 900)
  }

  return { hidePen, movePen, ink, scribble, restPen }
}
