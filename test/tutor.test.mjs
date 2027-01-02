import assert from 'node:assert/strict'
import test from 'node:test'
import { createClock } from '../src/tutor/clock.ts'
import { createFeed } from '../src/tutor/feed.ts'
import { markStrokes } from '../src/tutor/marks.ts'
import { placeBubble, revealView } from '../src/tutor/place.ts'
import { SCAN_W, freeSpot, inkIn, isDark, lineAt, scanOf, snug, whole } from '../src/tutor/scan.ts'
import { lookingTime, readStep, readingTime, writingTime } from '../src/tutor/script.ts'
import { createTaps } from '../src/tutor/taps.ts'

/** 펜의 움직임을 흉내 낸다. 글은 x 0~100에 있다. */
function desk() {
  const log = { saved: [], asked: 0, canceled: 0 }
  const taps = createTaps({
    allow: ({ x }) => x < 110,
    aim: (spot, first, loose) => !loose || (spot.x <= 100 && first.x <= 100),
    commit: (inks) => log.saved.push(...inks), ask: () => { log.asked++ }, retract: (ink) => log.saved.splice(log.saved.indexOf(ink), 1),
    line: ({ x }) => (x < 120 ? (spot) => spot.x <= 100 : null), // 글은 100에서 끝난다
    sweep: (inks) => { for (const ink of inks) log.saved.splice(log.saved.indexOf(ink), 1) }, cancel: () => { log.canceled++ },
  })
  let now = 1000
  return {
    log, taps,
    rest(ms) { now += ms },
    touch(x, y, ink, { hold = 50, travel = 1, mouse = false } = {}) {
      taps.down({ x, y }, now)
      const from = now
      now += hold
      if (!taps.up({ x, y, from, to: now, travel, mouse }, ink)) log.saved.push(ink)
    },
  }
}
const pause = (ms) => new Promise((done) => setTimeout(done, ms))

test('글을 두 번 톡 하면 묻고 점은 남지 않는다', async () => {
  const d = desk()
  d.touch(50, 50, 'a'); d.rest(100); d.touch(53, 51, 'b')
  await pause(420)
  assert.deepEqual(d.log, { saved: [], asked: 1, canceled: 0 })
  d.rest(100); d.touch(53, 51, 'c') // 같은 자리를 세 번 눌러도
  assert.deepEqual(d.log, { saved: [], asked: 1, canceled: 0 })
})

test('마우스는 천천히 더블 클릭해도 묻는다', async () => {
  const d = desk()
  d.touch(50, 50, 'a', { hold: 300, mouse: true }); d.rest(450); d.touch(50, 50, 'b', { hold: 300, mouse: true })
  assert.deepEqual(d.log, { saved: [], asked: 1, canceled: 0 })
  const pen = desk() // 펜을 오래 누른 점은 글씨다
  pen.touch(50, 50, 'a', { hold: 400 }); pen.rest(100); pen.touch(50, 50, 'b', { hold: 400 })
  assert.deepEqual(pen.log, { saved: ['a', 'b'], asked: 0, canceled: 0 })
})

test('첫 점을 남긴 뒤라도 곧 같은 글을 또 누르면 그 점을 지우고 묻는다', async () => {
  const slow = async (rest, x = 50, dx = 0) => {
    const d = desk()
    d.touch(x, 50, 'a')
    await pause(420)
    d.rest(rest); d.touch(x + dx, 50, 'b')
    await pause(420)
    return d.log
  }
  assert.deepEqual(await slow(700), { saved: [], asked: 1, canceled: 0 })
  assert.deepEqual(await slow(1200), { saved: ['a', 'b'], asked: 0, canceled: 0 }) // 너무 늦으면 따로 찍은 점
  assert.deepEqual(await slow(700, 50, 12), { saved: ['a', 'b'], asked: 0, canceled: 0 }) // 떨어진 점은 쌍점
  assert.deepEqual(await slow(700, 105), { saved: ['a', 'b'], asked: 0, canceled: 0 }) // 글 옆
})

test('질문이 열리면 바로 앞서 빗나간 톡톡의 점 두 개도 지우고, 글씨의 점은 남긴다', async () => {
  const after = async (dots, { calm = 2000, then = 1000 } = {}) => {
    const d = desk()
    d.touch(90, 50, 'stroke', { travel: 40 })
    d.rest(calm)
    for (const [i, [x, y]] of dots.entries()) {
      if (i) d.rest(200)
      d.touch(x, y, i)
    }
    await pause(420)
    d.rest(then); d.touch(40, 50, 'c'); d.rest(120); d.touch(40, 50, 'd')
    assert.equal(d.log.asked, 1)
    return d.log.saved.slice(1)
  }
  assert.deepEqual(await after([[60, 50], [90, 50]]), []) // 벌어져서 빗나갔다
  assert.deepEqual(await after([[60, 50], [90, 50]], { calm: 300 }), [0, 1]) // 글씨를 쓰던 중이다
  assert.deepEqual(await after([[60, 50], [90, 50]], { then: 6000 }), [0, 1]) // 오래되었다
  assert.deepEqual(await after([[108, 50]]), [0]) // 줄 끝의 마침표
  assert.deepEqual(await after([[60, 70]]), [0]) // 하나뿐인 점
  assert.deepEqual(await after([[108, 40], [108, 60]]), [0, 1]) // 쌍점
  assert.deepEqual(await after([[108, 50], [120, 50], [132, 50]]), [0, 1, 2]) // 말줄임표
  assert.deepEqual(await after([[40, 50], [70, 50], [95, 50]]), [0, 1, 2]) // 글 위에 찍은 세 점
})

test('점 하나, 빈 곳의 점, 글 옆의 쌍점은 그대로 남는다', async () => {
  const one = desk()
  one.touch(50, 50, 'a')
  assert.equal(one.taps.held, 'a') // 기다리는 동안에도 화면에 보인다
  await pause(420)
  assert.deepEqual(one.log.saved, ['a'])

  const blank = desk()
  blank.touch(300, 50, 'a'); blank.rest(90); blank.touch(300, 50, 'b')
  assert.deepEqual(blank.log, { saved: ['a', 'b'], asked: 0, canceled: 0 })

  const colon = desk()
  colon.touch(105, 50, 'a'); colon.rest(90); colon.touch(105, 62, 'b')
  assert.deepEqual(colon.log, { saved: ['a', 'b'], asked: 0, canceled: 0 })
})

test('획을 긋고 바로 찍는 점은 글씨다', () => {
  const d = desk()
  d.touch(40, 50, 'line', { hold: 300, travel: 60 }); d.rest(120)
  d.touch(60, 50, 'a'); d.rest(90); d.touch(60, 50, 'b')
  assert.deepEqual(d.log, { saved: ['line', 'a', 'b'], asked: 0, canceled: 0 })
})

test('두 번 톡 한 줄 알았는데 옆에 더 찍으면 점 셋을 모두 돌려준다', () => {
  const d = desk()
  for (const [x, ink] of [[50, 'a'], [62, 'b'], [74, 'c']]) { d.touch(x, 50, ink); d.rest(80) }
  assert.deepEqual(d.log, { saved: ['a', 'b', 'c'], asked: 1, canceled: 1 })
})

test('점을 찍고 곧바로 다른 곳에 쓰면 점이 먼저 저장된다', () => {
  const d = desk()
  d.touch(50, 50, 'a'); d.rest(60); d.touch(90, 80, 'line', { hold: 200, travel: 40 })
  assert.deepEqual(d.log.saved, ['a', 'line'])
})

/** 흰 쪽(높이 1000)에 글 대신 빗금을 채운 상자들 */
function paper(boxes, { back = 255, ink = 20 } = {}) {
  const w = SCAN_W, h = 400, rgba = new Uint8Array(w * h * 4).fill(back)
  for (const b of boxes) {
    for (let y = Math.round(b.y * 0.4); y < (b.y + b.h) * 0.4; y++) for (let x = Math.round(b.x * 0.4); x < (b.x + b.w) * 0.4; x++) {
      if ((x + y) % 3) rgba.fill(ink, (y * w + x) * 4, (y * w + x) * 4 + 3)
    }
  }
  return scanOf(rgba, w, h)
}
const near = (a, b, slack = 8) => ['x', 'y', 'w', 'h'].forEach((k) => assert.ok(Math.abs(a[k] - b[k]) <= slack, `${k}: ${a[k]} / ${b[k]}`))

test('누른 줄만 고르고 위아래 줄과 먼 글은 넣지 않는다', () => {
  const lines = [{ x: 100, y: 100, w: 500, h: 30 }, { x: 100, y: 150, w: 300, h: 30 }, { x: 420, y: 150, w: 100, h: 30 }, { x: 800, y: 150, w: 100, h: 30 }]
  const scan = paper(lines)
  near(lineAt(scan, { x: 200, y: 165 }), { x: 100, y: 150, w: 420, h: 30 })
  assert.equal(lineAt(scan, { x: 200, y: 400 }), null)
  near(snug(scan, { x: 60, y: 90, w: 700, h: 48 }), lines[0])
  assert.equal(snug(scan, { x: 60, y: 600, w: 700, h: 48 }), null)
})

test('여백에 쓸 때 있는 글을 덮지 않고, 자리가 없으면 쓰지 않는다', () => {
  const measure = (w, size) => ({ w: Math.min(w, 400), h: size * 1.4 * Math.ceil(400 / w) })
  const line = { x: 100, y: 100, w: 500, h: 40 }
  const scan = paper([line, { x: 100, y: 200, w: 500, h: 700 }])
  const fit = freeSpot(scan, line, line, measure)
  assert.equal(inkIn(scan, fit.box), 0)
  assert.ok(fit.box.y >= 140 && fit.box.y + fit.box.h <= 200, JSON.stringify(fit))
  assert.equal(freeSpot(paper([{ x: 0, y: 0, w: 1000, h: 1000 }]), line, line, measure), null)
})

test('읽은 상자가 글을 반쯤 잘라도 줄 전체를 짚고, 이웃 줄은 넣지 않는다', () => {
  const line = { x: 100, y: 200, w: 400, h: 40 }
  const scan = paper([line, { x: 100, y: 260, w: 400, h: 40 }])
  near(whole(scan, { x: 90, y: 180, w: 420, h: 36 }), line)
  near(whole(scan, { x: 90, y: 215, w: 420, h: 30 }), line)
})

test('검은 바탕을 알아본다', () => {
  const box = { x: 100, y: 100, w: 300, h: 40 }
  assert.ok(isDark(paper([box], { back: 20, ink: 240 }), { x: 50, y: 50, w: 500, h: 200 }))
  assert.ok(!isDark(paper([box]), { x: 50, y: 50, w: 500, h: 200 }))
})

test('표시는 쪽 밖으로 나가지 않고 글을 두른다', () => {
  const page = { id: 'p', h: 1414 }
  for (const style of ['underline', 'circle', 'box', 'highlight', 'arrow', 'star']) {
    for (const box of [{ x: 0, y: 0, w: 1000, h: 40 }, { x: 300, y: 1380, w: 60, h: 34 }, { x: 100, y: 200, w: 700, h: 400 }]) {
      const strokes = markStrokes(style, box, page)
      assert.ok(strokes.length)
      for (const s of strokes) {
        assert.ok(s.points.every(([x, y, p, ms]) => x >= 0 && x <= 1000 && y >= 0 && y <= 1414 && p > 0 && ms >= 0), style)
        assert.equal(s.by, 'tutor')
      }
    }
  }
  const box = { x: 200, y: 300, w: 300, h: 40 }
  const ys = markStrokes('underline', box, page)[0].points.map((p) => p[1])
  assert.ok(Math.min(...ys) >= 336 && Math.max(...ys) < 356)
  const ring = markStrokes('circle', box, page)[0].points
  assert.ok(Math.min(...ring.map((p) => p[0])) < 200 && Math.max(...ring.map((p) => p[0])) > 500)
})

const area = { x: 10, y: 80, w: 980, h: 600 }, size = { w: 300, h: 120 }
const overlaps = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h

test('말풍선은 누른 글을 가리지 않고 화면 안에 있다', () => {
  for (const pen of [true, false]) for (let x = 10; x < 900; x += 90) for (let y = 90; y < 640; y += 50) {
    const target = { x, y, w: 90, h: 30 }
    const spot = { ...placeBubble(area, target, size, () => 0, pen), ...size }
    assert.ok(!overlaps(spot, target), `${x},${y}`)
    assert.ok(spot.x >= area.x && spot.y >= area.y && spot.x + 300 <= 990 && spot.y + 120 <= 680)
  }
  const below = placeBubble(area, { x: 300, y: 300, w: 200, h: 30 }, size, (b) => (b.y > 320 ? 1 : 0), false)
  assert.equal(below.side, 'above') // 아래에 글이 많으면 위로
})

test('이미 잘 보이면 화면을 움직이지 않고, 아니면 보이게 옮긴다', () => {
  const screen = { w: 1032, h: 700 }, view = { x: 16, y: 86, s: 1 }
  assert.equal(revealView(view, screen, area, { x: 100, y: 100, w: 400, h: 40 }), null)
  for (const box of [{ x: 100, y: 3000, w: 400, h: 40 }, { x: 0, y: 50, w: 1000, h: 900 }]) {
    for (const from of [view, { x: -900, y: -500, s: 3 }, { x: 300, y: 86, s: 0.25 }]) {
      const to = revealView(from, screen, area, box)
      const left = to.x + box.x * to.s, top = to.y + box.y * to.s
      assert.ok(left >= 9 && left + box.w * to.s <= 991 && top >= 79 && top + box.h * to.s <= 681, JSON.stringify(to))
    }
  }
})

test('대본에서 쓸 수 없는 줄은 버리고 쪽 밖의 상자는 자른다', () => {
  const region = (box) => ({ noteId: 'n', pageId: 'p', box })
  assert.equal(readStep({ do: 'mark', region: region({ x: 1, y: 1, w: NaN, h: 3 }) }), undefined)
  assert.equal(readStep({ do: 'mark' }), undefined)
  assert.equal(readStep({ do: 'rm' }), undefined)
  assert.equal(readStep(null), undefined)
  assert.equal(readStep({ do: 'say', text: ' ' }), undefined)
  assert.deepEqual(readStep({ do: 'mark', style: '?', region: region({ x: 900, y: -10, w: 300, h: 50 }) }),
    { do: 'mark', style: 'underline', region: region({ x: 900, y: 0, w: 100, h: 40 }) })
  assert.equal(readStep({ do: 'wait', ms: 1e9 }).ms, 4000)
})

test('대본은 오는 대로 내주고, 끝 표시 없이 멈추면 끊긴 것으로 안다', async () => {
  async function* source() { yield { do: 'say', text: '하나', where: 'bubble' }; yield { do: 'boo' }; await pause(20); yield { do: 'back' } }
  const feed = createFeed(source(), { step() {}, end() {} })
  assert.equal((await feed.at(0)).text, '하나')
  assert.equal(feed.done, false)
  assert.equal((await feed.at(1)).do, 'back')
  assert.equal(await feed.at(2), undefined)
  assert.ok(feed.failed)
  async function* good() { yield { do: 'back' }; yield { do: 'done', prepared: true } }
  const ok = createFeed(good(), { step() {}, end() {} })
  assert.equal(await ok.at(1), undefined)
  assert.equal(ok.failed, '')
})

test('자료를 찾지 않고 답했을 때만 찾아보기를 권한다', async () => {
  const offerOf = async (done) => {
    const feed = createFeed((async function* () { yield { do: 'say', text: '안녕!', where: 'bubble' }; yield done })(), { step() {}, end() {} })
    await feed.at(1)
    return [feed.offer, feed.failed]
  }
  assert.deepEqual(await offerOf({ do: 'done', prepared: false, offer: 'find' }), ['find', ''])
  assert.deepEqual(await offerOf({ do: 'done', prepared: false }), [undefined, ''])
  assert.deepEqual(await offerOf({ do: 'done', prepared: false, offer: '<b>' }), [undefined, ''])
})

test('시계는 멈추고, 건너뛰고, 한 번에 끝낸다', async () => {
  const clock = createClock()
  let k = 0, done = false
  clock.tween(80, (v) => { k = v }).then(() => { done = true })
  await pause(20)
  clock.pause()
  const held = k
  await pause(120)
  assert.ok(!done && k - held < 0.3)
  clock.resume()
  await pause(150)
  assert.ok(done && k === 1)
  let skipped = false
  clock.tween(60_000).then(() => { skipped = true })
  clock.skip()
  await pause(0)
  assert.ok(skipped)
  clock.pause()
  const gate = clock.gate()
  clock.rush()
  await gate
  await clock.tween(60_000)
})

test('바로 위 필기를 덮느니 비어 있는 옆에 놓는다', () => {
  const area = { x: 10, y: 82, w: 1160, h: 640 }, line = { x: 60, y: 660, w: 400, h: 40 }
  // 화면 맨 아래의 질문. 바로 윗줄에는 글이 성기게 있다.
  const above = (b) => (b.y < 640 && b.x < 460 ? 0.05 : 0)
  for (const pen of [false, true]) assert.equal(placeBubble(area, line, { w: 300, h: 60 }, above, pen).side, 'right')
})

test('글 바로 옆이 모두 차 있으면 조금 떨어진 빈 곳에 놓는다', () => {
  const area = { x: 10, y: 82, w: 1160, h: 640 }, line = { x: 60, y: 300, w: 1000, h: 40 }, size = { w: 300, h: 100 }
  const full = (b) => (b.y < 420 ? 0.1 : 0) // 질문 위쪽과, 비서가 방금 쓴 바로 아래 글
  const spot = placeBubble(area, line, size, full, true)
  assert.ok(spot.side === 'below' && spot.far > 0 && spot.y >= 420)
})

test('수식 명령은 읽을 글자로 세지 않고, 긴 줄은 더 오래 보여 준다', () => {
  assert.equal(readingTime('$6\\,\\text{N}\\cdot\\text{s}$'), readingTime('6 N s'))
  assert.ok(lookingTime({ w: 620, h: 28 }) > 1200)
  assert.ok(lookingTime({ w: 90, h: 28 }) < 800)
})

test('여백 글은 길어도 5초 남짓에 다 쓴다', () => {
  assert.ok(writingTime('힘') >= 900)
  assert.ok(writingTime('가'.repeat(300)) <= 5200)
})
