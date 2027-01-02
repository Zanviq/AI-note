import assert from 'node:assert/strict'
import test from 'node:test'
import { draw, flightTime, flightView, glide } from '../src/motion.ts'
import { clampView, fitScale } from '../src/view.ts'

const size = { w: 1180, h: 716 }, pages = 6, end = pages * 1438 - 24 // 쪽 여섯 장
const at = (page, zoom = 1, y = 0) => {
  const s = zoom * fitScale(size)
  return clampView({ s, x: 16, y: 86 - (page * 1438 + y) * s }, size, end + 24)
}

test('이동은 떠난 곳에서 시작해 정한 곳에서 끝난다', () => {
  for (const [a, b] of [[at(0), at(5)], [at(3), at(0)], [at(1), at(1, 2, 300)], [at(4, 3, 200), at(0)]]) {
    for (const [k, want] of [[0, a], [1, b]]) {
      const view = flightView(a, b, k, size, end)
      for (const key of ['x', 'y', 's']) assert.ok(Math.abs(view[key] - want[key]) < 0.01, `${k} ${key}`)
    }
  }
})

test('멀리 가는 동안 종이가 화면 밖으로 나가지 않고 되돌아가거나 튀지 않는다', () => {
  const a = at(0), b = at(5)
  let middle = -Infinity, last = 0
  for (let i = 0; i <= 120; i++) {
    const view = flightView(a, b, i / 120, size, end), kept = clampView(view, size, end + 24)
    assert.ok(Math.abs(view.y - kept.y) < 0.5 && Math.abs(view.x - kept.x) < 0.5, `${i}`)
    const now = (size.h / 2 - view.y) / view.s
    assert.ok(now >= middle - 0.5)
    if (i > 1) assert.ok(Math.abs((now - middle) - last) < 25, `${i}에서 속도가 튄다`)
    if (i) last = now - middle
    middle = now
  }
  assert.ok(flightView(a, b, 0.5, size, end).s < a.s * 0.8) // 물러나서 본다
  assert.equal(flightView(at(1), at(1, 1, 200), 0.5, size, end).s, at(1).s) // 가까운 곳은 그대로 간다
})

test('멀수록 오래 걸리지만 1.6초를 넘지 않는다', () => {
  const near = flightTime(at(0), at(0, 1, 200), size), far = flightTime(at(0), at(3), size)
  assert.ok(near > 400 && near < far && far <= 1600)
  assert.equal(flightTime(at(0), at(5), { ...size, h: 300 }), 1600)
  for (const ease of [glide, draw]) {
    assert.equal(ease(0), 0)
    assert.ok(Math.abs(ease(1) - 1) < 1e-9)
    for (let i = 1; i <= 50; i++) assert.ok(ease(i / 50) > ease((i - 1) / 50))
  }
})
