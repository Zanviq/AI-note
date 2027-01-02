import type { Block } from '../../shared/agent.ts'
import type { Box } from '../../src/ink.ts'

export const PAGE_W = 1000

/** 견줄 때는 띄어쓰기, 대소문자, 문장 부호를 보지 않는다. at[i]는 i번째 글자가 원문의 몇 번째인지다. */
function squash(text: string) {
  let plain = ''
  const at: number[] = []
  for (let i = 0; i < text.length; i++) {
    for (const c of text[i].normalize('NFKC').toLowerCase()) {
      if (/[\s.,:;!?'"“”‘’`·()[\]{}$*]/.test(c)) continue
      plain += c
      at.push(i)
    }
  }
  return { plain, at }
}

const join = (boxes: Box[]): Box => {
  const x = Math.min(...boxes.map((b) => b.x)), y = Math.min(...boxes.map((b) => b.y))
  return { x, y, w: Math.max(...boxes.map((b) => b.x + b.w)) - x, h: Math.max(...boxes.map((b) => b.y + b.h)) - y }
}

/** 줄의 from~to 글자가 놓인 상자. 단어 상자가 없으면 글자 폭으로 어림한다. */
function part(block: Block, from: number, to: number): Box {
  if (block.words?.length) {
    let cursor = 0
    const hit = block.words.filter((word) => {
      const start = block.text.indexOf(word.text, cursor)
      if (start < 0) return false
      cursor = start + word.text.length
      return start < to && cursor > from
    })
    if (hit.length) return join(hit.map((word) => word.box))
  }
  const width = (text: string) => [...text].reduce((sum, c) => sum + (c > '\u2e7f' ? 1 : 0.55), 0)
  const unit = block.box.w / (width(block.text) || 1)
  return { ...block.box, x: block.box.x + width(block.text.slice(0, from)) * unit, w: width(block.text.slice(from, to)) * unit }
}

/** 두 글자씩 잘라 본 닮은 정도(0~1). 모델이 인식 오류를 고쳐 옮긴 것까지만 받아 준다. */
function alike(a: string, b: string) {
  const pairs = (s: string) => Array.from({ length: s.length - 1 }, (_, i) => s.slice(i, i + 2))
  const left = pairs(a), right = pairs(b)
  const pool = [...right]
  const same = left.filter((p) => { const i = pool.indexOf(p); return i >= 0 && pool.splice(i, 1) }).length
  return (2 * same) / (left.length + right.length || 1)
}

export type Spot = { block: Block; box: Box }

/**
 * 모델이 옮겨 적은 글자가 자료의 어느 줄 어디에 있는지 찾는다. 없으면 빈 배열이고, 그러면 아무것도 긋지 않는다.
 * lines는 모델에게 보여 준 줄 전부를 읽는 순서로 둔 것이다.
 */
export function locate(claimed: Block | undefined, quote: string, lines: Block[]): Spot[] {
  const want = squash(quote).plain
  if (!want) return []
  const inside = (block: Block): Spot | undefined => {
    const { plain, at } = squash(block.text)
    const start = plain.indexOf(want)
    if (start < 0) return
    if (want.length >= plain.length * 0.85) return { block, box: block.box }
    return { block, box: part(block, at[start], at[start + want.length - 1] + 1) }
  }
  if (claimed) {
    const direct = inside(claimed)
    if (direct) return [direct]
    // 여러 줄에 걸친 문장. 모델이 가운데나 끝 줄의 번호를 댈 때도 있어 앞줄에서 시작하는 것도 본다.
    const at = lines.indexOf(claimed)
    for (let from = at; at >= 0 && from >= Math.max(0, at - 2); from--) {
      let joined = ''
      const run: Block[] = []
      for (const block of lines.slice(from, from + 4)) {
        if (block.pageId !== claimed.pageId || block.noteId !== claimed.noteId) break
        joined += squash(block.text).plain
        run.push(block)
        const start = joined.indexOf(want)
        if (start < 0) continue
        if (start < squash(run[0].text).plain.length && run.includes(claimed)) return run.map((b) => ({ block: b, box: b.box }))
        break
      }
    }
    if (want.length >= 4 && alike(want, squash(claimed.text).plain) >= 0.8) return [{ block: claimed, box: claimed.box }]
  }
  // 줄 번호를 잘못 댄 것. 그 글자가 딱 한 줄에만 있을 때만 믿는다
  if (want.length < 4) return []
  const others = lines.flatMap((block) => inside(block) ?? [])
  return others.length === 1 ? others : []
}

const LINE = 40
const LETTER = 26
const PAD = 14

/** 질문 가까이에서 text를 쓸 빈자리를 찾는다. 아래쪽과 넓은 자리를 먼저 본다. 없으면 undefined. */
export function findSpace(text: string, near: Box, pageH: number, taken: Box[]): Box | undefined {
  const rows = text.split('\n').map((row) => [...row].reduce((sum, c) => sum + (c > '\u2e7f' ? LETTER : LETTER * 0.55), 0))
  let best: { box: Box; cost: number } | undefined
  for (const limit of [820, 520, 320]) {
    const w = Math.min(limit, Math.ceil(Math.max(...rows)) + LETTER)
    const h = rows.reduce((sum, row) => sum + Math.max(1, Math.ceil(row / (w - LETTER))), 0) * LINE
    for (let y = 40; y + h <= pageH - 30; y += LINE / 2) {
      const down = y - (near.y + near.h)
      const cost = (down >= 0 ? down : 200 - down * 1.5) + (820 - limit) * 0.3
      if (best && cost >= best.cost) continue
      for (const x of [near.x, PAGE_W - w - 40, 40]) {
        if (x < 20 || x + w > PAGE_W - 20) continue
        const clear = [near, ...taken].every((b) =>
          b.x >= x + w + PAD || b.x + b.w + PAD <= x || b.y >= y + h + PAD || b.y + b.h + PAD <= y)
        if (clear) { best = { box: { x, y, w, h }, cost }; break }
      }
    }
  }
  return best?.box
}
