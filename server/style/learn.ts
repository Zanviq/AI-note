import type { Block, Habits, MarkStyle } from '../../shared/agent.ts'
import { frame } from '../../src/hand/hangul.ts'
import { BLANK_HAND, type Dot, type Hand, type Ink, type Look, type MarkHabit } from '../../src/hand/types.ts'
import type { Stroke } from '../../src/ink.ts'
import { align, type Pen } from './align.ts'
import { findMarks, sweeping, type Mark } from './marks.ts'

type Sample = { ink: Ink; cost: number }
type Found = { style: MarkStyle; role: Block['role']; short: boolean; look: Look; gap: number; size: number; wave?: [number, number]; ink?: Ink }
/** 한 쪽(또는 알려 준 문장 하나)에서 배운 것. 쪽을 다시 읽으면 통째로 바뀐다. */
export type Lesson = {
  chars: Record<string, Sample[]>
  parts: Record<string, Sample[]>
  places: Record<string, [number, number, number, number][]>
  lines: { size: number; gap?: number; space?: number; pitch?: number; slant?: number; pressure: number; speed: number; lift?: number; look: Look; letters: number; /** 연습 칸에 쓴 줄. 크기와 펜은 노트와 다르므로 배우지 않는다. */ taught?: boolean }[]
  marks: Found[]
  memos: { size: number; color: string; side: 'left' | 'right' | 'above' | 'below' }[]
}

/** 이보다 기본 모양과 멀면 글을 잘못 읽었거나 획을 잘못 나눈 것으로 본다. 다섯 가지 손글씨로 재어 정했다. */
const SURE = 17, SURE_PART = 11
const KEEP_CHARS = 2, KEEP_PARTS = 3

const median = (list: number[]) => {
  const sorted = [...list].sort((a, b) => a - b)
  return sorted.length ? (sorted[(sorted.length - 1) >> 1] + sorted[sorted.length >> 1]) / 2 : undefined
}
const lookOf = ({ tool, kind, color, width, opacity }: Stroke): Look => ({ tool, kind, color, width, opacity })
const round = (n: number, k = 10) => Math.round(n * k) / k

/** 모양이 남을 만큼만 점을 줄인다. */
function slim(ink: Ink, step: number, k = 10): Ink {
  return ink.map((line) => {
    const out: Dot[] = []
    line.forEach((p, i) => {
      const last = out.at(-1), next = line[i + 1]
      const far = last && Math.hypot(p[0] - last[0], p[1] - last[1])
      const turn = last && next ? Math.abs(Math.sin((Math.atan2(next[1] - p[1], next[0] - p[0]) - Math.atan2(p[1] - last[1], p[0] - last[0])) / 2)) : 0
      if (!last || !next || far! >= step || (far! >= step / 3 && turn > 0.35)) out.push([round(p[0], k), round(p[1], k), round(p[2], 100), Math.round(p[3])])
    })
    return out
  })
}

const pause = () => new Promise<void>((done) => setImmediate(done))

/** 글을 아는 줄 하나에서 글씨를 배운다. */
export function learnLine(lesson: Lesson, text: string, strokes: Stroke[], taught?: boolean) {
  const pens: Pen[] = strokes.map(({ id, at, points }) => ({ id, at, points }))
  const found = align(text, pens)
  if (!found || found.cost > SURE) return
  const { em, letters } = found
  const good = letters.filter((l) => l.cost < Math.min(SURE, found.cost * 1.6) && frame(l.ink).h < 170)
  for (const { char, ink, cost, parts } of good) {
    if (parts.every((p) => p.clear)) (lesson.chars[char] ??= []).push({ ink: slim(ink, 4), cost: round(cost) })
    for (const part of parts) {
      if (part.cost > SURE_PART || !part.clear) continue
      ;(lesson.parts[part.key] ??= []).push({ ink: slim(part.ink, 4), cost: round(part.cost) })
      const { box, base } = part
      ;(lesson.places[part.place] ??= []).push([
        round(box.x + box.w / 2 - base.x - base.w / 2), round(box.y + box.h / 2 - base.y - base.h / 2),
        base.w < 14 ? 1 : round(box.w / base.w, 100), base.h < 14 ? 1 : round(box.h / base.h, 100),
      ])
    }
  }
  const points = strokes.flatMap((s) => s.points)
  let length = 0, ms = 0
  for (const s of strokes) {
    s.points.forEach((p, i) => { if (i) length += Math.hypot(p[0] - s.points[i - 1][0], p[1] - s.points[i - 1][1]) })
    ms += s.points.at(-1)![3]
  }
  const lifts = strokes.slice(1).map((s, i) => s.at - strokes[i].at - strokes[i].points.at(-1)![3]).filter((t) => t > 0 && t < 700)
  const stems = good.flatMap((l) => l.parts.filter((p) => p.key.endsWith(':tall') && /^[ㅣㅏㅑ]/.test(p.key)).map((p) => {
    const line = p.ink[0], a = line[0], b = line.at(-1)!
    return b[1] - a[1] > 30 ? (a[0] - b[0]) / (b[1] - a[1]) : 0
  }))
  lesson.lines.push({
    size: round(em), gap: median(found.gaps), space: median(found.spaces), slant: median(stems), letters: good.length,
    pressure: round(points.reduce((sum, p) => sum + p[2], 0) / points.length, 100), speed: ms ? round((length / em / ms) * 1000) : 0, lift: median(lifts), look: lookOf(strokes[strokes.length >> 1]), taught,
  })
}

/** 블록마다 학생이 어떻게 강조했는지. 그 쪽에서 가장 많이 쓴 색이 아닌 색으로 쓴 손글씨는 'color'다. */
export function emphasisOf(blocks: Block[], strokes: Stroke[], marks: Mark[]) {
  const found = new Map<string, Set<NonNullable<Block['emphasis']>[number]>>(blocks.map((b) => [b.id, new Set()]))
  for (const { blockId, style } of marks) if (style !== 'arrow') found.get(blockId)?.add(style)
  const colors = new Map(strokes.filter((s) => s.tool === 'pen').map((s) => [s.id, s.color]))
  const count = (ids: string[]) => most(ids.flatMap((id) => colors.get(id) ?? []))
  const usual = count(blocks.flatMap((b) => b.strokeIds ?? []))[0]?.[1]
  for (const b of blocks) {
    const own = count(b.strokeIds ?? [])[0]?.[1]
    if (own && own !== usual && b.role !== 'figure') found.get(b.id)!.add('color')
  }
  return found
}

export const blankLesson = (): Lesson => ({ chars: {}, parts: {}, places: {}, lines: [], marks: [], memos: [] })

/** 한 쪽에서 글씨와 표시 습관을 배운다. 오래 걸리므로 줄마다 서버가 다른 일을 할 틈을 준다. */
export async function learnPage(blocks: Block[], strokes: Stroke[], signal?: AbortSignal, marks: Mark[] = []): Promise<Lesson> {
  const lesson = blankLesson()
  const mine = strokes.filter((s) => s.points?.length && (s as { by?: string }).by !== 'tutor').sort((a, b) => a.at - b.at)
  const byId = new Map(mine.map((s) => [s.id, s]))
  const ink = blocks.filter((b) => b.source === 'ink' && b.role !== 'figure')
  for (const block of ink) {
    signal?.throwIfAborted()
    if (block.role === 'formula' || block.latex || block.confidence < 0.7) continue
    const own = (block.strokeIds ?? []).flatMap((id) => byId.get(id) ?? []).filter((s) => !sweeping(s, block.box.h))
    if (own.length) learnLine(lesson, block.text, own)
    await pause()
  }
  const byBlock = new Map(blocks.map((b) => [b.id, b]))
  marks.push(...findMarks(mine, blocks))
  for (const mark of marks) {
    const block = byBlock.get(mark.blockId)!, own = mark.strokeIds.map((id) => byId.get(id)!)
    const { target } = mark, h = Math.min(target.h, block.words?.length ? median(block.words.map((w) => w.box.h))! : target.h) || 1
    const box = frame(own.map((s) => s.points))
    const gap = mark.style === 'underline' ? (box.y + box.h / 2 - target.y - target.h) / h
      : mark.style === 'star' ? Math.max(0, box.x > target.x ? box.x - target.x - target.w : target.x - box.x - box.w) / h
      : (box.h - target.h) / 2 / h
    // 표시의 모양은 표시 자신의 상자에 맞춰 0~1로 둔다. 밑줄의 세로는 글 높이가 1이다.
    const flat = mark.style === 'underline' || mark.style === 'highlight'
    const shape = slim(own.map((s) => s.points.map(([x, y, p, ms]): Dot => [(x - box.x) / (box.w || 1), flat ? (y - box.y - box.h / 2) / h : (y - box.y) / (box.h || 1), p, ms])), 0.02, 1000)
    lesson.marks.push({
      style: mark.style, role: block.role, short: !!mark.words || block.text.length < 9, look: lookOf(own[0]), gap: round(gap, 100), size: round(Math.max(box.w, box.h) / h, 100),
      wave: mark.wave && [round(mark.wave[0] / h, 100), round(mark.wave[1] / h, 100)], ink: shape,
    })
  }
  for (const block of ink) {
    const near = block.nearBlockId ? byBlock.get(block.nearBlockId) : undefined
    if (!near && block.role !== 'memo') continue
    const own = byId.get(block.strokeIds?.[0] ?? '')
    if (!own) continue
    const dx = near ? block.box.x + block.box.w / 2 - near.box.x - near.box.w / 2 : 1, dy = near ? block.box.y + block.box.h / 2 - near.box.y - near.box.h / 2 : 0
    const beside = near ? Math.abs(dx) / (near.box.w / 2 || 1) > Math.abs(dy) / (near.box.h * 1.5 || 1) : true
    lesson.memos.push({ size: round(block.words?.length ? median(block.words.map((w) => w.box.h))! : block.box.h), color: own.color, side: beside ? (dx < 0 ? 'left' : 'right') : dy < 0 ? 'above' : 'below' })
  }
  return lesson
}

/** 가장 많이 나온 것 */
function most<T>(list: T[], key: (item: T) => unknown = (item) => item) {
  const count = new Map<unknown, [number, T]>()
  for (const item of list) count.set(key(item), [(count.get(key(item))?.[0] ?? 0) + 1, item])
  return [...count.values()].sort((a, b) => b[0] - a[0])
}

/** 쪽마다 배운 것을 모은다. 앞에 있는 것(최근)을 먼저 쓴다. */
export function gather(lessons: Lesson[]): { hand: Hand; habits: Habits } {
  const hand: Hand = structuredClone(BLANK_HAND)
  const samples = (pick: (l: Lesson) => Record<string, Sample[]>, keep: number) => {
    const all: Record<string, Sample[]> = Object.create(null)
    for (const lesson of lessons) for (const [key, list] of Object.entries(pick(lesson))) if ((all[key] ??= []).length < 12) all[key].push(...list)
    return Object.fromEntries(Object.entries(all).map(([key, list]) => [key, list.sort((a, b) => a.cost - b.cost).slice(0, keep).map((s) => s.ink)]))
  }
  hand.chars = samples((l) => l.chars, KEEP_CHARS)
  hand.parts = samples((l) => l.parts, KEEP_PARTS)
  const places: Lesson['places'] = {}
  for (const lesson of lessons) for (const [key, list] of Object.entries(lesson.places)) (places[key] ??= []).push(...list)
  for (const [key, list] of Object.entries(places)) {
    // 표본이 적으면 기본 배치 쪽으로 당긴다.
    const trust = list.length / (list.length + 2)
    const at = (i: number, base: number) => base + (Math.max(i < 2 ? -18 : 0.6, Math.min(i < 2 ? 18 : 1.5, median(list.map((p) => p[i]))!)) - base) * trust
    hand.places[key] = [round(at(0, 0)), round(at(1, 0)), round(at(2, 1), 100), round(at(3, 1), 100), list.length]
  }
  const lines = lessons.flatMap((l) => l.lines)
  if (lines.length) {
    const middle = (name: 'size' | 'gap' | 'space' | 'slant' | 'pressure' | 'speed' | 'lift', low: number, high: number) => {
      const value = median(lines.flatMap((l) => l[name] || []))
      return value === undefined ? hand[name] : round(Math.max(low, Math.min(high, value)), 100)
    }
    hand.gap = middle('gap', 7, 30)
    hand.space = Math.max(hand.gap + 18, middle('space', 24, 90))
    hand.slant = middle('slant', -0.35, 0.35)
    hand.pressure = middle('pressure', 0.25, 0.8)
    hand.speed = middle('speed', 3, 20)
    hand.lift = middle('lift', 30, 200)
  }
  const real = lines.filter((l) => !l.taught)
  if (real.length) {
    hand.size = round(Math.max(20, Math.min(80, median(real.map((l) => l.size))!)))
    const looks = most(real, (l) => [l.look.color, l.look.kind, l.look.width].join())
    hand.look = { ...looks[0][1].look, tool: 'pen' }
    hand.colors = most(real.filter((l) => l.look.color !== hand.look.color), (l) => l.look.color).map(([, l]) => l.look.color).slice(0, 4)
  }

  const marks = lessons.flatMap((l) => l.marks)
  for (const [count, { style }] of most(marks, (m) => m.style)) {
    const own = marks.filter((m) => m.style === style)
    const look = most(own, (m) => [m.look.color, m.look.kind, m.look.tool].join())[0][1].look
    const waves = own.filter((m) => m.wave)
    const habit: MarkHabit = { count, look, gap: median(own.map((m) => m.gap))!, size: median(own.map((m) => m.size))! }
    if (waves.length * 2 > own.length) habit.wave = [median(waves.map((m) => m.wave![0]))!, median(waves.map((m) => m.wave![1]))!]
    else habit.ink = own.toSorted((a, b) => Math.abs(a.size - habit.size) - Math.abs(b.size - habit.size))[0].ink
    hand.marks[style] = habit
  }
  const memos = lessons.flatMap((l) => l.memos)
  if (memos.length) {
    hand.memo = { size: Math.max(20, median(memos.map((m) => m.size))!), color: most(memos, (m) => m.color)[0][1].color, side: most(memos, (m) => m.side)[0][1].side, count: memos.length }
  }

  const habits: Habits = { marks: {} }
  const usual = (list: Found[]) => {
    const top = most(list, (m) => m.style)[0]
    if (!top) return
    const { look } = hand.marks[top[1].style]!
    return { style: top[1].style, color: look.color, width: look.width }
  }
  const pointing = marks.filter((m) => m.style !== 'arrow')
  habits.marks.important = usual(pointing)
  habits.marks.term = usual(pointing.filter((m) => m.role === 'term' || m.short))
  habits.marks.question = usual(pointing.filter((m) => m.role === 'question'))
  habits.marks.link = usual(marks.filter((m) => m.style === 'arrow'))
  for (const key of Object.keys(habits.marks) as (keyof Habits['marks'])[]) if (!habits.marks[key]) delete habits.marks[key]
  return { hand, habits }
}
