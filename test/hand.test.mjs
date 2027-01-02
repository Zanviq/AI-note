import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { saveBlocks } from '../server/blocks.ts'
import { align } from '../server/style/align.ts'
import { proof, round, weakOf } from '../server/style/proof.ts'
import { blankLesson, emphasisOf, gather, learnPage } from '../server/style/learn.ts'
import { findMarks } from '../server/style/marks.ts'
import { glyph, random } from '../src/hand/compose.ts'
import { frame, partInk, partsOf, plainInk } from '../src/hand/hangul.ts'
import { BLANK_HAND, mark, measure, write } from '../src/hand/index.ts'
import { createApi } from '../server.ts'

/** 기본 획을 흔들고 가까운 획을 이어 써서 사람이 쓴 줄처럼 만든다. cuts는 글자마다 끝 획의 순번 */
function scribble(text, { x = 60, y = 100, size = 36, seed = 1, lean = 0.12, squash = 0.85 } = {}) {
  const rand = random(seed), k = size / 100, strokes = [], cuts = []
  let at = 1e12 + seed * 1e6
  for (const char of text) {
    if (char === ' ') { x += size * 0.5; continue }
    const ink = plainInk(char), a = rand() * 6, lines = []
    for (const line of ink) {
      const points = line.map(([px, py]) => [x + (px * squash + (50 - py) * lean + Math.sin(py / 20 + a) * 2) * k, y + (py + Math.sin(px / 20 + a) * 2) * k])
      const last = lines.at(-1)?.at(-1)
      if (last && Math.hypot(last[0] - points[0][0], last[1] - points[0][1]) < size * 0.12 && rand() < 0.5) lines.at(-1).push(...points)
      else lines.push(points)
    }
    for (const points of lines) {
      strokes.push({ id: `s${seed}-${strokes.length}`, page: 'a', at, tool: 'pen', color: '#1b1d20', width: 3, points: points.map(([px, py], i) => [px, py, 0.4, i * 6]) })
      at += points.length * 6 + 90
    }
    cuts.push(strokes.length)
    x = Math.max(...lines.flat().map((p) => p[0])) + size * 0.16
  }
  return { strokes, cuts }
}
const blockOf = (id, text, strokes, more = {}) => ({ id, noteId: 'n1', pageId: 'a', source: 'ink', role: 'body', text, confidence: 1, strokeIds: strokes.map((s) => s.id), box: frame(strokes.map((s) => s.points)), ...more })
const numbers = (ink) => ink.every(({ stroke }) => stroke.points.length && stroke.points.flat().every(Number.isFinite))

test('모든 한글을 자모로 나누고 글자 상자 안에 그린다', () => {
  for (let code = 0xac00; code <= 0xd7a3; code++) {
    const { x, y, w, h } = frame(plainInk(String.fromCharCode(code)))
    assert.ok(x > -8 && y > -8 && x + w < 108 && y + h < 108, String.fromCharCode(code))
  }
  assert.deepEqual(partsOf('값').map((p) => p.jamo), ['ㄱ', 'ㅏ', 'ㅂ', 'ㅅ'])
  assert.deepEqual(partsOf('꽈').map((p) => p.jamo), ['ㄱ', 'ㄱ', 'ㅗ', 'ㅏ'])
})

test('이어 쓴 획도 글자에 맞게 나눈다', () => {
  for (const [i, text] of ['수요와 공급이 만나는 점', '꽃잎을 밟지 않기 3번', 'F = ma 힘과 가속도'].entries()) {
    const { strokes, cuts } = scribble(text, { seed: i + 1 })
    const found = align(text, strokes)
    let end = 0
    assert.deepEqual(found.letters.map((l) => (end += l.strokeIds.length)), cuts, text)
    assert.ok(Math.abs(found.em - 36) < 4)
  }
  assert.equal(align('가나다', scribble('가').strokes.slice(0, 1)), undefined)
})

test('쓴 글자는 그대로, 쓰지 않은 글자는 학생의 자모로 쓴다', async () => {
  const text = '수요와 공급이 만나는 점', { strokes } = scribble(text)
  const { hand } = gather([await learnPage([blockOf('b', text, strokes)], strokes)])
  assert.ok(hand.chars['급'] && !hand.chars['금'])
  assert.ok(hand.slant > 0.05 && Math.abs(hand.size - 36) < 4 && Math.abs(hand.pressure - 0.4) < 0.01)
  const written = write({ text: '금요일 나무' }, { x: 100, y: 200, w: 500, h: 80 }, { page: 'a', hand })
  assert.ok(numbers(written.ink) && !written.overflow && !written.missing.length)
  // 비서가 쓴 글씨에서는 배우지 않는다.
  const own = strokes.map((s) => ({ ...s, by: 'tutor' }))
  assert.deepEqual(gather([await learnPage([blockOf('b', text, own)], own)]).hand.chars, {})
})

test('상자에 맞춰 줄을 바꾸고 줄이되, 읽을 수 없게 작아지지는 않는다', () => {
  const text = '한계효용은 하나 더 쓸 때 늘어나는 만족이에요'
  const options = { page: 'a', hand: BLANK_HAND }
  const small = write({ text }, { x: 10, y: 10, w: 200, h: 140 }, options)
  assert.ok(small.size < BLANK_HAND.size && !small.overflow && small.box.x + small.box.w <= 215)
  const tiny = write({ text: text.repeat(5) }, { x: 10, y: 10, w: 100, h: 40 }, options)
  assert.ok(tiny.overflow && tiny.size === 20)
  assert.deepEqual(write({ text }, { x: 10, y: 10, w: 200, h: 140 }, options), small)
  assert.deepEqual(write({ text: '가😀' }, { x: 0, y: 0, w: 200, h: 90 }, options).missing, ['😀'])
  assert.deepEqual(write({ text: '' }, { x: 0, y: 0, w: 200, h: 90 }, options).ink, [])
})

test('수식을 쓰고, 모르거나 덜 끝난 수식에서도 멈추지 않는다', () => {
  const options = { page: 'a', hand: BLANK_HAND }, room = { x: 0, y: 0, w: 900, h: 300 }
  for (const latex of ['\\frac{-b\\pm\\sqrt{b^2-4ac}}{2a}', '\\int_0^1 x^2dx=\\left[\\frac{x^3}{3}\\right]_0^1', '\\begin{cases}1 & x>0\\\\0 & x\\le 0\\end{cases}', '\\sum_{i=1}^{n} \\text{합 계}', 'x_1^2', "f'(x)"]) {
    const { ink, missing } = write({ text: '', latex }, room, options)
    assert.ok(ink.length > 2 && numbers(ink), latex)
    assert.deepEqual(missing, [], latex)
  }
  assert.deepEqual(write({ text: '', latex: 'x\\foo' }, room, options).missing, ['\\foo'])
  for (const broken of ['\\frac{1', '{', '}', '^', '_{', '\\left(', '\\sqrt[', '\\begin{cases}', '\\begin', '\\', 'a^', '&', '\\right)', '\\not', '\\text', '^^^', '$']) {
    assert.ok(numbers(write({ text: '', latex: broken }, room, options).ink), broken)
  }
})

test('표시를 찾고 학생의 모양으로 다시 그린다', async () => {
  const words = [0, 1, 2].map((i) => ({ text: '가나', box: { x: 200 + i * 120, y: 100, w: 100, h: 36 } }))
  const block = { id: 'p', noteId: 'n1', pageId: 'a', source: 'pdf', role: 'body', text: '가나 가나 가나', confidence: 1, words, box: { x: 200, y: 100, w: 340, h: 36 } }
  let id = 0
  const draw = (spots, more = {}) => ({
    id: `m${id}`, page: 'a', at: id++ * 9000, tool: 'pen', color: '#2f6fe4', width: 4, ...more,
    points: spots.slice(1).flatMap((b, i) => Array.from({ length: 12 }, (_, k) => [spots[i][0] + ((b[0] - spots[i][0]) * k) / 11, spots[i][1] + ((b[1] - spots[i][1]) * k) / 11, 0.5, (i * 12 + k) * 8])),
  })
  const ring = Array.from({ length: 30 }, (_, i) => [370 + Math.cos(i / 4.5) * 60, 118 + Math.sin(i / 4.5) * 26])
  const star = [[0.16, 1], [0.5, 0], [0.84, 1], [0, 0.36], [1, 0.34], [0.14, 1]].map(([x, y]) => [150 + x * 36, 100 + y * 36])
  const strokes = [
    draw([[195, 142], [545, 144]]), draw(ring), draw(star),
    draw([[440, 118], [540, 119]], { tool: 'marker', width: 30, color: '#f2b61f' }), draw([[600, 90], [548, 116], [566, 100]]),
    draw([[700, 700], [800, 760]]), draw([[195, 142], [545, 144]], { by: 'tutor' }),
  ]
  const marks = findMarks(strokes, [block])
  assert.deepEqual(marks.map((m) => [m.style, m.words]).sort(), [['arrow', undefined], ['circle', [1, 2]], ['highlight', [2, 3]], ['star', undefined], ['underline', undefined]])
  // 글자로 읽힌 긴 밑줄도 표시로 본다.
  assert.ok(findMarks(strokes, [block, { ...block, id: 'i', source: 'ink', words: undefined, strokeIds: ['m0'], box: { x: 200, y: 600, w: 100, h: 36 } }]).some((m) => m.style === 'underline'))
  const sum = { ...block, id: 'f', source: 'ink', role: 'formula', words: undefined, strokeIds: ['m0'], box: { x: 195, y: 100, w: 350, h: 80 } }
  assert.ok(!findMarks([strokes[0]], [block, sum]).length, '분수의 가로선은 밑줄이 아니다')
  assert.deepEqual([...emphasisOf([block], strokes, marks).get('p')].sort(), ['circle', 'highlight', 'star', 'underline'])
  const { hand, habits } = gather([await learnPage([block], strokes)])
  assert.equal(habits.marks.link.style, 'arrow')
  assert.ok(habits.marks.important)
  for (const style of ['underline', 'circle', 'box', 'highlight', 'arrow', 'star']) {
    for (const h of [hand, BLANK_HAND]) assert.ok(numbers(mark(style, { x: 300, y: 300, w: 200, h: 30 }, { page: 'a', hand: h })), style)
  }
  const [line] = mark('underline', { x: 300, y: 300, w: 200, h: 30 }, { page: 'a', hand })
  assert.equal(line.stroke.color, '#2f6fe4')
  assert.ok(line.stroke.points.every(([, y]) => y > 325 && y < 350))
})

test('쪽을 읽으면 배우고, 알려 준 문장에서는 바로 배운다', async (t) => {
  const api = createApi(mkdtempSync(join(tmpdir(), 'ai-note-')))
  const server = createServer(api).listen(0)
  t.after(async () => { server.close(); server.closeAllConnections(); await api.close() })
  const call = async (method, path, body) => {
    const res = await fetch(`http://localhost:${server.address().port}/api/${path}`, { method, body: body && JSON.stringify(body), headers: { 'content-type': 'application/json' } })
    return [res.status, await res.json()]
  }
  const hand = async () => (await call('GET', 'agent/style/hand'))[1]
  assert.deepEqual(await hand(), JSON.parse(JSON.stringify(BLANK_HAND)))

  const text = '다람쥐 헌 쳇바퀴에 타고파', { strokes } = scribble(text, { size: 90 })
  assert.deepEqual((await call('POST', 'agent/style/teach', { text: '전혀 다른 문장을 아주 길게 적었다면', strokes }))[1].ok, false)
  assert.equal((await call('POST', 'agent/style/teach', { text, strokes: [{ id: 'x' }] }))[0], 400)
  assert.equal((await call('POST', 'agent/style/teach', { text, strokes }))[1].ok, true)
  let now = await hand()
  assert.ok(now.chars['쥐'] && now.size === BLANK_HAND.size)

  await call('PUT', 'notes/n1', { title: '경제', createdAt: 1, updatedAt: 2, folderId: null, star: 0, trashedAt: null, cover: '', paper: 'line', file: null, pages: [{ id: 'a', h: 1414 }] })
  const line = scribble('수요와 공급')
  await call('POST', 'notes/n1/items', { add: line.strokes, remove: [] })
  saveBlocks(api.agent.db, 'n1', 'a', 'ink', [blockOf('b', '수요와 공급', line.strokes)])
  api.agent.emit('read', { noteId: 'n1', pageId: 'a' })
  await api.agent.jobs.flush('style.learn', 'n1/a')
  now = await hand()
  assert.ok(now.chars['급'] && now.chars['쥐'] && Math.abs(now.size - 36) < 5)
  await api.agent.jobs.flush('style.proof', 'hand')
  const { weak } = await hand()
  assert.ok(weak && Object.values(weak).every((level) => level === 1 || level === 2))
  await call('POST', 'agent/style/forget', {})
  assert.ok(!(await hand()).chars['쥐'] && (await hand()).chars['급'])
  await call('PATCH', 'notes/n1', { trashedAt: 5 })
  assert.deepEqual((await hand()).chars, {})
})

test('미리 잰 크기 그대로 쓰면 넘치지 않는다', async () => {
  const text = '나무가 자란다', { strokes } = scribble(text)
  const { hand } = gather([await learnPage([blockOf('b', text, strokes)], strokes)])
  for (const h of [hand, { ...hand, gap: 24, space: 70 }]) for (const what of [{ text: '분모가 0이면 안 되니까 x는 2가 아니에요' }, { text: '', latex: '\\frac{a-c}{b+d}' }]) {
    const size = measure(what, { hand: h })
    for (const em of [26, 22, 18]) for (const w of [620, 300, 130]) {
      const room = size(w, em), done = write(what, { x: 50, y: 50, ...room }, { page: 'a', hand: h, size: em })
      assert.ok(room.w <= w + 2 && !done.overflow && done.size === Math.max(20, em), `${w} ${em}`)
    }
  }
})

test('다른 글자로 읽히는 표본은 버리고, 그래도 다르게 읽히는 글자는 기본 획으로 쓴다', async () => {
  const sample = (char) => ({ ink: partInk(partsOf(char)[0]), cost: 1 })
  // ㅁ 자리에 둥근 ㅇ을 넣는다.
  const lesson = { ...blankLesson(), parts: { 'ㅁ:side': [sample('아')], 'ㄴ:side': [sample('나')] } }
  await proof(lesson)
  assert.deepEqual(Object.keys(lesson.parts), ['ㄴ:side'])
  const hand = { ...BLANK_HAND, parts: { 'ㅁ:side': [sample('아').ink] } }
  const weak = await weakOf(hand)
  assert.equal(weak['마'], 2)
  const same = (a, b) => assert.deepEqual(glyph('마', a, random(3)), glyph('마', b, random(3)))
  same({ ...hand, weak }, BLANK_HAND)
})

test('동그라미로 닫히지 않은 ㅇ은 쓰지 않는다', () => {
  const arc = (from, to, back) => {
    const line = Array.from({ length: 20 }, (_, i) => from + ((to - from) * i) / 19).map((a) => [50 + 30 * Math.cos(a), 50 + 40 * Math.sin(a), 0.5, 0])
    return back ? line.reverse() : line
  }
  assert.ok(round([arc(0, 6.1)]))
  // 위에서 두 번에 나눠 그린 동그라미
  assert.ok(round([arc(-1.57, 1.57), arc(1.57, 4.71, true)]))
  assert.ok(!round([arc(0.9, 5.3)]))
})
