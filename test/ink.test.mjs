import assert from 'node:assert/strict'
import test from 'node:test'
import { GAP, caught, edgesOf, hits, pageAt, pageTops, shifted } from '../src/ink.ts'
import { HEAD, clampView, nextZoom, zoomAt } from '../src/view.ts'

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

test('배율 단추는 정해진 단계를 차례로 밟고 끝에서 멈춘다', () => {
  assert.equal(nextZoom(1, 1), 1.25)
  assert.equal(nextZoom(1.1, -1), 1)
  assert.equal(nextZoom(1.0000001, -1), 0.75)
  assert.equal(nextZoom(6, 1), 6)
  assert.equal(nextZoom(0.25, -1), 0.25)
})

test('종이는 화면 밖으로 사라지지 않는다', () => {
  const size = { w: 1200, h: 800 }, end = 1414 + GAP
  assert.deepEqual(clampView({ x: 999, y: 500, s: 1 }, size, end), { x: 100, y: HEAD, s: 1 })
  assert.ok(clampView({ x: 0, y: -9999, s: 1 }, size, end).y + 1414 > 700)
})

const inked = (kind, points, width = 10, tool = 'pen') => edgesOf({ ...stroke(points, width), tool, kind })
const run = (dx, dy, n = 30) => Array.from({ length: n + 1 }, (_, i) => [200 + (dx * i) / n, 200 + (dy * i) / n])
/** 획의 가운데쯤에서 잰, 진행 방향에 수직인 폭 */
function thickness(edge, dx, dy, from, to) {
  const length = Math.hypot(dx, dy)
  const across = edge.map(([x, y]) => [((x - 200) * dx + (y - 200) * dy) / length / length, ((y - 200) * dx - (x - 200) * dy) / length])
    .filter(([along]) => along > from && along < to).map(([, side]) => side)
  return Math.max(...across) - Math.min(...across)
}

test('만년필은 오른쪽 아래로 그을 때 굵고 오른쪽 위로 그을 때 가늘다', () => {
  const down = thickness(inked('fountain', run(100, 100))[0], 100, 100, 0.3, 0.7)
  const up = thickness(inked('fountain', run(100, -100))[0], 100, -100, 0.3, 0.7)
  assert.ok(down > up * 2, `${down} / ${up}`)
})

test('붓펜은 끝이 뾰족하고, 직선으로 그어도 그렇다', () => {
  for (const points of [run(200, 0), [[200, 200], [400, 200]]]) {
    const [edge] = inked('brush', points)
    assert.ok(thickness(edge, 200, 0, 0.3, 0.55) > thickness(edge, 200, 0, 0.93, 1) * 1.5)
  }
})

test('점선은 굵기에 맞춰 끊긴다', () => {
  assert.equal(inked('dash', run(200, 0)).length, 4)
  assert.equal(inked('dash', [[200, 200], [400, 200]]).length, 4)
})

test('네모 형광펜은 끝이 반듯하고 도는 방향이 모두 같다', () => {
  const edges = inked('chisel', [...run(100, 0), ...run(-100, 40)], 20, 'marker')
  const area = (edge) => edge.reduce((sum, [x, y], i) => sum + x * edge[(i + 1) % edge.length][1] - edge[(i + 1) % edge.length][0] * y, 0)
  assert.ok(edges.every((edge) => area(edge) > 0))
  const line = inked('chisel', run(100, 0), 20, 'marker').flat()
  assert.deepEqual([Math.min(...line.map((p) => p[1])), Math.max(...line.map((p) => p[1]))], [190, 210])
})

test('톡 찍은 점도 어느 펜이든 보인다', () => {
  for (const kind of [undefined, 'fountain', 'brush', 'felt', 'pencil', 'dash', 'chisel']) {
    const edge = inked(kind, [[200, 200]]).flat()
    assert.ok(Math.max(...edge.map((p) => p[0])) - Math.min(...edge.map((p) => p[0])) >= 2, String(kind))
    assert.ok(edge.flat().every(Number.isFinite))
  }
})
