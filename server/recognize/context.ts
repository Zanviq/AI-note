import type { Block } from '../../shared/agent.ts'
import { boxOf, type Box, type Ink, type Line } from './lines.ts'

/** 두 상자 사이의 거리. 겹치면 0 */
const between = (a: Box, b: Box) => Math.hypot(
  Math.max(0, a.x - b.x - b.w, b.x - a.x - a.w), Math.max(0, a.y - b.y - b.h, b.y - a.y - a.h))

const lengthOf = ({ points }: Ink) => points.reduce((sum, [x, y], i) => (i ? sum + Math.hypot(x - points[i - 1][0], y - points[i - 1][1]) : 0), 0)
const point = (ink: Ink, at: number): Box => { const [x, y] = ink.points.at(at)!; return { x, y, w: 0, h: 0 } }

/**
 * PDF에 쓴 메모가 가리키는 본문을 찾는다. 선이나 화살표로 이었으면 그 끝의 글, 아니면 가장 가까운 글이다.
 * 여백 메모는 대개 같은 높이의 본문에 대한 것이므로 위아래로 떨어진 것을 더 멀게 친다.
 */
export function linkMemos(ink: Block[], pdf: Block[], marks: Ink[]): Block[] {
  if (!pdf.length) return ink
  return ink.map((memo) => {
    let near: Block | undefined
    for (const mark of marks) {
      const [from, to] = [point(mark, 0), point(mark, -1)]
      const far = between(from, memo.box) < 35 ? to : between(to, memo.box) < 35 ? from : undefined
      if (!far || between(far, memo.box) < 35) continue
      near = closest(pdf, (b) => between(far, b.box), 30)
      if (near) break
    }
    near ??= closest(pdf, ({ box }) => {
      const dy = Math.max(0, box.y - memo.box.y - memo.box.h, memo.box.y - box.y - box.h)
      const middle = Math.abs(box.y + box.h / 2 - memo.box.y - memo.box.h / 2)
      return between(box, memo.box) + dy * 2 + middle * 0.1
    }, 400)
    return { ...memo, nearBlockId: near?.id, role: ['body', 'term', 'heading'].includes(memo.role) ? 'memo' : memo.role }
  })
}

function closest(blocks: Block[], distance: (b: Block) => number, limit: number) {
  let best: Block | undefined
  for (const block of blocks) {
    const d = distance(block)
    if (d < limit) [best, limit] = [block, d]
  }
  return best
}

/** 글자도 강조도 아닌 큰 획들을 그림으로 묶는다. 그림 안의 글자 획(이름표)도 함께 담는다. */
export function findFigures(marks: Ink[], lines: Line[]): { strokes: Ink[]; box: Box }[] {
  let groups = marks.filter((m) => m.tool === 'pen').map((m) => ({ marks: [m], box: boxOf([m]) }))
  for (let again = true; again;) {
    again = false
    outer: for (const a of groups) for (const b of groups) {
      if (a === b || between(a.box, b.box) > 25) continue
      a.marks.push(...b.marks)
      a.box = boxOf(a.marks)
      groups = groups.filter((g) => g !== b)
      again = true
      break outer
    }
  }
  return groups.filter(({ marks: some, box }) => {
    if (Math.min(box.w, box.h) < 70) return false // 밑줄이나 가로 화살표
    if (some.length >= 3) return true
    const straight = some.reduce((sum, m) => sum + lengthOf(m), 0) < Math.hypot(box.w, box.h) * 1.35
    return !straight && !lines.some((l) => between(l.box, box) === 0) // 글을 감싼 동그라미나 잇는 선
  }).map(({ marks: some, box }) => {
    const inside = lines.filter(({ box: b }) => b.x + b.w / 2 > box.x - 20 && b.x + b.w / 2 < box.x + box.w + 20 && b.y + b.h / 2 > box.y - 20 && b.y + b.h / 2 < box.y + box.h + 20)
    const strokes = [...some, ...inside.flatMap((l) => l.strokes)]
    return { strokes, box: boxOf(strokes) }
  })
}
