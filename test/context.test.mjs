import assert from 'node:assert/strict'
import test from 'node:test'
import { findFigures, linkMemos } from '../server/recognize/context.ts'

const pen = (id, points) => ({ id, tool: 'pen', at: 0, width: 3, points: points.map(([x, y]) => [x, y, 0.5, 0]) })
const block = (id, x, y, w, h, role = 'body') => ({ id, role, text: id, box: { x, y, w, h } })
const body = [block('first', 100, 100, 600, 30), block('second', 100, 140, 600, 30), block('third', 100, 180, 600, 30)]
const near = (memo, marks = []) => linkMemos([memo], body, marks)[0].nearBlockId

test('여백 메모는 같은 높이의 본문을, 선으로 이었으면 선 끝의 본문을 가리킨다', () => {
  assert.equal(near(block('memo', 740, 142, 120, 26)), 'second')
  assert.equal(near(block('memo', 740, 142, 120, 26), [pen('line', [[735, 155], [690, 120]])]), 'first')
  assert.equal(near(block('memo', 740, 900, 120, 26)), undefined)
})

test('PDF에 쓴 질문은 질문으로 남고, 직접 만든 노트의 글은 메모로 바꾸지 않는다', () => {
  assert.equal(linkMemos([block('a', 740, 140, 90, 30)], body, [])[0].role, 'memo')
  assert.equal(linkMemos([block('a', 740, 140, 90, 30, 'question')], body, [])[0].role, 'question')
  assert.equal(linkMemos([block('a', 740, 140, 90, 30)], [], [])[0].role, 'body')
})

test('그림은 묶고, 밑줄과 글을 감싼 동그라미와 잇는 선은 그림으로 치지 않는다', () => {
  const ring = (id, x, y, r) => pen(id, Array.from({ length: 41 }, (_, i) => [x + r * Math.cos(i / 6.4), y + r * Math.sin(i / 6.4)]))
  const label = { box: { x: 480, y: 485, w: 40, h: 30 }, strokes: [pen('label', [[480, 485], [520, 515]])], em: 30 }
  assert.deepEqual(findFigures([pen('under', [[0, 0], [300, 4]]), pen('link', [[600, 600], [800, 800]]), ring('around', 500, 500, 60)], [label]), [])
  const [cell, ...rest] = findFigures([ring('wall', 500, 500, 100), ring('core', 500, 430, 40), pen('arrow', [[590, 500], [700, 560]])], [label])
  assert.deepEqual([cell.strokes.map((s) => s.id).sort(), rest.length], [['arrow', 'core', 'label', 'wall'], 0])
})
