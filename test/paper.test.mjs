import assert from 'node:assert/strict'
import { test } from 'node:test'
import { pieceOf } from '../shared/sheet.ts'
import { BLANK_HAND } from '../src/hand/index.ts'
import { bounds } from '../src/ink.ts'
import { compose, findSaid } from '../src/sheet/compose.ts'
import { placeSheet } from '../src/sheet/place.ts'

/** 모델이 실제로 쓴 줄 가운데 종류마다 까다로운 것 */
const LINES = [
  { write: '채권의 이자는 고정되어 있어서, 시장 금리가 오르면 기존 채권은 상대적으로 덜 매력적이다.' },
  { formula: 'x=\\frac{-b\\pm\\sqrt{b^2-4ac}}{2a}', why: '제곱근 구하기' },
  { formula: 'A^{-1}=\\frac{1}{ad-bc}\\begin{pmatrix}d&-b\\\\-c&a\\end{pmatrix}', why: '공식 적용' },
  { draw: 'lanes', who: ['클라이언트', '서버'], sends: [[0, 1, '1. SYN (연결 요청)'], [1, 0, '2. SYN + ACK (수락 및 요청)'], [0, 1, '3. ACK (확인 응답)']] },
  { image: 'a cell', caption: '미토콘드리아의 외막, 내막, 기질 구조' },
]
const all = LINES.map(pieceOf)
const PEN = { hand: BLANK_HAND, color: '#62666d', strong: '#121315', page: 's' }

test('조각은 종이 안에서 위에서 아래로 쌓이고 서로 겹치지 않는다', () => {
  let y = 34
  for (const [i, piece] of all.entries()) {
    assert.ok(piece, `${i}번째 줄을 읽지 못했다`)
    const made = compose(piece, PEN, y)
    for (const item of made.groups.flatMap((g) => [...g.strokes, ...g.typed])) {
      const b = bounds(item)
      assert.ok(b.x >= 0 && b.x + b.w <= 1000, `${i}: 옆으로 나갔다 ${JSON.stringify(b)}`)
      assert.ok(b.y >= y - 12 && b.y + b.h <= made.bottom + 12, `${i}: 위아래로 나갔다 ${JSON.stringify(b)} ${y}~${made.bottom}`)
    }
    y = made.bottom + 46
  }
})

test('획의 아이디는 한 장 안에서 겹치지 않고, 식은 진하게 쓴다', () => {
  const ids = new Set(), made = compose(all[1], PEN, 34)
  for (const { strokes } of [made, compose(all[3], PEN, made.bottom + 46)].flatMap((m) => m.groups)) for (const s of strokes) ids.add(s.id)
  assert.equal(ids.size, [made, compose(all[3], PEN, made.bottom + 46)].flatMap((m) => m.groups.flatMap((g) => g.strokes)).length)
  assert.equal(made.groups[0].strokes[0].color, PEN.strong)
  assert.equal(made.groups.at(-1).strokes[0].color, PEN.color)
})

test('종이에 쓴 낱말의 자리를 찾는다', () => {
  const { said } = compose(all[0], PEN, 34), whole = findSaid(said, '시장 금리가', BLANK_HAND)
  assert.ok(whole && whole.w > 20)
  assert.equal(findSaid(said, '없는 말', BLANK_HAND), undefined)
  const one = compose(pieceOf({ write: '운동량과 충격량' }), PEN, 34).said, box = findSaid(one, '충격량', BLANK_HAND)
  assert.ok(box.x > one[0].box.x + 60 && box.x + box.w <= one[0].box.x + one[0].box.w + 1)
})

test('종이는 질문한 줄을 가리지 않는다', () => {
  for (const [w, h] of [[1366, 640], [820, 1000], [640, 900]]) for (let y = 90; y < h - 60; y += 70) for (const wide of [200, 480, w - 60]) {
    const line = { x: 30, y, w: wide, h: 36 }, area = { x: 10, y: 80, w: w - 20, h: h - 92 }
    const box = placeSheet(area, line, { w: 424, h: 560 }, () => 0, w - 30)
    assert.ok(box.x >= area.x && box.y >= area.y && box.x + box.w <= area.x + area.w && box.y + box.h <= area.y + area.h, '화면 밖')
    const over = box.x < line.x + line.w && line.x < box.x + box.w && box.y < line.y + line.h && line.y < box.y + box.h
    assert.ok(!over, `${w}x${h} ${JSON.stringify(line)} ${JSON.stringify(box)}`)
  }
})
