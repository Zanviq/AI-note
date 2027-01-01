import assert from 'node:assert/strict'
import test from 'node:test'
import { tidy } from '../src/shape.ts'

// 손떨림을 흉내 낸다 (정해진 값이라 늘 같은 결과)
const shaky = (spots) => spots.map(([x, y], i) => [x + Math.sin(i * 1.7) * 3, y + Math.cos(i * 2.3) * 3, 0.5, i * 8])
const along = (...corners) => corners.slice(1).flatMap(([x, y], i) => {
  const [x0, y0] = corners[i]
  return Array.from({ length: 20 }, (_, k) => [x0 + ((x - x0) * k) / 20, y0 + ((y - y0) * k) / 20])
})
const around = (rx, ry, turn = 2 * Math.PI) => Array.from({ length: 60 }, (_, i) => [300 + rx * Math.cos((turn * i) / 59), 300 + ry * Math.sin((turn * i) / 59)])
const boxOf = (points) => {
  const xs = points.map((p) => p[0]), ys = points.map((p) => p[1])
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]
}
const near = (a, b, slack = 8) => a.forEach((n, i) => assert.ok(Math.abs(n - b[i]) < slack, `${a} / ${b}`))

test('선은 두 점으로 편다', () => {
  const line = tidy(shaky(along([100, 100], [400, 180])))
  assert.equal(line.length, 2)
})

test('원과 타원을 알아본다', () => {
  const circle = tidy(shaky(around(100, 104)))
  const radii = circle.map(([x, y]) => Math.hypot(x - 300, y - 300))
  assert.ok(Math.max(...radii) - Math.min(...radii) < 8)
  near(boxOf(tidy(shaky(around(200, 70)))), [100, 230, 500, 370])
  const wide = tidy(shaky(around(200, 70)))
  assert.ok(!wide.some(([x, y]) => x < 130 && y < 250), '타원은 모서리가 없다')
})

test('사각형은 어디서 시작해도 반듯해진다', () => {
  for (const path of [[[100, 100], [400, 108], [396, 300], [104, 296], [100, 100]], [[250, 100], [400, 104], [400, 300], [100, 300], [100, 100], [250, 102]]]) {
    const box = tidy(shaky(along(...path)))
    near(boxOf(box), [100, 102, 399, 299])
    const [l, t, r, b] = boxOf(box)
    assert.ok(box.every(([x, y]) => x === l || x === r || y === t || y === b))
  }
})

test('삼각형을 알아본다', () => {
  const three = tidy(shaky(along([250, 100], [400, 350], [100, 350], [250, 100])))
  near(boxOf(three), [100, 100, 400, 350], 10)
  assert.ok(!three.some(([x, y]) => x < 150 && y < 200))
})

test('글씨와 낙서는 그대로 둔다', () => {
  assert.equal(tidy(shaky(around(20, 20))), undefined)
  assert.equal(tidy(shaky(around(150, 150, Math.PI * 1.2))), undefined)
  assert.equal(tidy(shaky(along([100, 100], [300, 100], [100, 200], [300, 200], [120, 110]))), undefined)
})
