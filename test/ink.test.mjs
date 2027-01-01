import assert from 'node:assert/strict'
import test from 'node:test'
import { GAP, caught, hits, pageAt, pageTops, shifted } from '../src/ink.ts'
import { HEAD, clampView, zoomAt } from '../src/view.ts'

const stroke = (points, width = 4) => ({ tool: 'pen', width, points: points.map(([x, y]) => [x, y, 0.5, 0]) })

test('지우개는 점 사이의 선도 맞힌다', () => {
  const line = stroke([[0, 0], [100, 0]])
  assert.ok(hits(line, 50, 6, 5))
  assert.ok(!hits(line, 50, 8, 5))
  assert.ok(hits(stroke([[10, 10]]), 12, 10, 1))
})

test('높이가 다른 쪽을 구분하고, 쪽 사이와 종이 밖은 쪽이 아니다', () => {
  const tops = pageTops([{ id: 'a', h: 500 }, { id: 'b', h: 1414 }])
  assert.deepEqual(tops, [0, 500 + GAP, 1914 + GAP * 2])
  assert.equal(pageAt(10, 499, tops), 0)
  assert.equal(pageAt(10, 500 + GAP / 2, tops), -1)
  assert.equal(pageAt(10, 500 + GAP, tops), 1)
  assert.equal(pageAt(10, 9999, tops), -1)
  assert.equal(pageAt(-1, 10, tops), -1)
})

test('올가미는 절반 넘게 들어온 획만 고른다', () => {
  const loop = [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }, { x: 0, y: 100 }]
  assert.ok(caught(stroke([[10, 10], [50, 50], [150, 50]]), loop))
  assert.ok(!caught(stroke([[10, 10], [150, 50], [200, 50]]), loop))
})

test('고른 것을 옮기고 키운다', () => {
  const moved = shifted(stroke([[10, 10], [20, 30]]), { x: 10, y: 10, k: 2, dx: 5, dy: 0 })
  assert.deepEqual(moved.points.map(([x, y]) => [x, y]), [[15, 10], [35, 50]])
  assert.equal(moved.width, 8)
})

test('확대해도 손가락 아래 지점은 그대로다', () => {
  const before = { x: -20, y: -300, s: 1 }
  const after = zoomAt(before, 2, 400, 200, { w: 800, h: 600 })
  assert.equal(after.s, 2)
  assert.equal((400 - after.x) / after.s, (400 - before.x) / before.s)
  assert.equal((200 - after.y) / after.s, (200 - before.y) / before.s)
})

test('종이는 화면 밖으로 사라지지 않는다', () => {
  const size = { w: 1200, h: 800 }, end = 1414 + GAP
  assert.deepEqual(clampView({ x: 999, y: 500, s: 1 }, size, end), { x: 100, y: HEAD, s: 1 })
  assert.ok(clampView({ x: 0, y: -9999, s: 1 }, size, end).y + 1414 > 700)
})
