import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { saveBlocks } from '../server/blocks.ts'
import { follow, foreseeArea, recall } from '../server/foresee/index.ts'
import { predict } from '../server/foresee/predict.ts'
import { createApi } from '../server.ts'

let serial = 0
const block = (text, y, more = {}) => ({
  id: `b${serial++}`, noteId: 'n1', pageId: 'a', box: { x: 100, y, w: 600, h: 40 },
  source: 'ink', role: 'body', confidence: 0.95, text, ...more,
})
const wait = (ms) => new Promise((done) => setTimeout(done, ms))
async function until(ready) {
  for (let i = 0; i < 300 && !ready(); i++) await wait(10)
  assert.ok(ready())
}
const askOf = (b, more) => ({ id: `q${serial++}`, region: { noteId: b.noteId, pageId: b.pageId, box: b.box }, blockIds: [b.id], ...more })

/** 글은 DB에 바로 넣고, 모델과 답변 엔진의 호출만 가짜로 바꾼다. */
async function start(t, pages, gemini) {
  const calls = []
  const api = createApi(mkdtempSync(join(tmpdir(), 'ai-note-')), {
    gemini: gemini ?? {
      fetch: async (url, init) => {
        const body = JSON.parse(init.body)
        if (url.endsWith('/decisions')) {
          const answers = Object.fromEntries(body.input.split('\n').map((line, i) => [`b${i}`, { noul: /[?]/.test(line) ? 0.95 : 0.05 }]))
          calls.push({ use: 'judge' })
          return Response.json({ answers, usage: { total_input_tokens: 10 } })
        }
        calls.push({ use: 'answer' })
        return new Response('{}', { status: 400 })
      },
      key: 'test',
    },
  })
  t.after(() => api.close())
  const ctx = api.agent
  const ids = Object.keys(pages)
  ctx.db.prepare(`INSERT INTO notes (id, title, createdAt, updatedAt, pages) VALUES ('n1', '생물', 1, 1, ?)`).run(JSON.stringify(ids.map((id) => ({ id, h: 1414 }))))
  const server = createServer(api).listen(0)
  t.after(() => server.close())
  const send = (method, path, body) => fetch(`http://localhost:${server.address().port}/api/agent/${path}`, { method, body: body && JSON.stringify(body), headers: { 'content-type': 'application/json' } })
  const call = async (...args) => {
    const response = await send(...args)
    return [response.status, await response.json()]
  }
  const put = (pageId, blocks) => { for (const source of ['ink', 'pdf']) saveBlocks(ctx.db, 'n1', pageId, source, blocks.filter((b) => b.source === source)) }
  for (const id of ids) put(id, pages[id])
  // 답변 엔진이 5초 뒤에 하는 색인(answer.index)은 기다리지 않는다.
  const idle = () => ctx.db.prepare("SELECT count(*) AS n FROM jobs WHERE failed IS NULL AND kind <> 'answer.index'").get().n === 0
  return {
    ctx, call, send, put, calls,
    judged: () => calls.filter((c) => c.use === 'judge').length,
    settle: async () => { await wait(5); await until(idle) },
    async look(page = 'a') { return (await call('GET', `foresee/look?note=n1&page=${page}`))[1] },
  }
}

/** 답변 엔진 없이 저장된 답을 만든다. prepare가 남기는 것과 같은 모양이다. */
function stored(app, b, { steps = [{ do: 'say', text: '답', where: 'bubble' }], found = 'yes', confidence = 0.9, why = 'question', cited = [], reads = [], tell = 1, ask = askOf(b), box } = {}) {
  const mark = (x) => [x.noteId, x.pageId, x.text.replace(/\s/g, ''), x.box]
  const { n, size } = app.ctx.db.prepare('SELECT count(*) AS n, total(length(text)) AS size FROM blocks').get()
  app.ctx.db.prepare(`INSERT INTO foresee_answers (id, noteId, pageId, why, role, score, tell, about, box, ask, steps, outcome, basis, at)
    VALUES (?, 'n1', ?, ?, ?, 0.9, ?, ?, ?, ?, ?, ?, ?, ?)`).run(`r${serial++}`, b.pageId, why, b.role, tell, b.text, JSON.stringify(box ?? b.box), JSON.stringify(ask),
    JSON.stringify(steps), JSON.stringify({ found, confidence, reads, intent: '', topic: '', question: b.text, answer: '', dropped: [] }),
    JSON.stringify({ question: [mark(b)], cited: cited.map(mark), pages: [], corpus: `${n}/${size}`, at: Date.now(), writes: steps.filter((s) => s.do === 'write').map((s) => s.region) }), Date.now())
}

test('물어볼 만한 것을 고르고, 이미 답한 질문과 지나친 강조는 뺀다', () => {
  const top = (blocks, hints) => predict(blocks, hints)[0]
  assert.equal(top([block('광합성은 왜 낮에만 일어날까?', 100)]).why, 'question')
  assert.ok(top([block('명반응과 암반응 차이', 100)]).tell)
  assert.equal(predict([block('왜 낮에만 일어날까?', 100), block('답: 빛이 필요해서', 150)]).length, 0)
  assert.equal(top([block('무엇이든 열심히 하자', 100)]), undefined)
  assert.equal(top([block('왜??', 100, { confidence: 0.3 })]), undefined)
  assert.equal(top([block('f(x) = 2x + 3 =', 100, { role: 'solution' })]).why, 'stuck')
  assert.equal(top([block('x = 3', 100, { role: 'solution' })]), undefined)
  assert.equal(top([block('x = 3', 100, { role: 'solution' })], { idleMs: 100_000 }).why, 'stuck')
  const body = block('엽록체의 틸라코이드 막에서 일어난다', 300, { source: 'pdf' })
  const memo = top([body, block('이게 뭐지?', 290, { role: 'memo', nearBlockId: body.id })])
  assert.deepEqual([memo.why, memo.ask.blockIds.includes(body.id)], ['memo', true])
  assert.equal(predict(Array.from({ length: 10 }, (_, i) => block(`문장 ${i}`, i * 50, { emphasis: ['highlight'] }))).length, 0)
  const word = { x: 100, y: 100, w: 60, h: 40 }
  const gloss = [block('광계(photosystem)에서 전자가 나온다', 100, { source: 'pdf', words: [{ text: '광계(photosystem)에서', box: word }] })]
  assert.deepEqual(top(gloss, { lookup: () => ({ uses: 1, defined: true }) }).ask.at, { x: 130, y: 120 })
  assert.equal(top([...gloss, block('광계란 빛을 흡수하는 단백질 복합체이다.', 200)]), undefined)
})

test('보는 쪽과 이웃 쪽만 모델에 묻고, 같은 글은 다시 묻지 않는다', async (t) => {
  const pdf = (pageId) => [block('본문', 100, { pageId, source: 'pdf' })]
  const app = await start(t, { a: [block('오늘 배운 것', 100)], b: pdf('b'), c: pdf('c'), d: pdf('d') })
  await app.look('a')
  await app.settle()
  assert.equal(app.judged(), 2)
  await app.look('b')
  await app.settle()
  assert.equal(app.judged(), 3)
  app.ctx.emit('read', { noteId: 'n1', pageId: 'd' })
  await wait(1100)
  await app.settle()
  assert.equal(app.judged(), 3) // 손글씨가 없는 먼 쪽
})

test('준비한 답은 바로 나오고, 점은 열면 사라진다', async (t) => {
  const q = block('왜 낮에만 일어날까?', 100)
  const app = await start(t, { a: [q] })
  stored(app, q)
  assert.deepEqual((await app.look()).map((d) => d.about), [q.text])
  const steps = recall(app.ctx, askOf(q))
  assert.deepEqual(steps, [{ do: 'say', text: '답', where: 'bubble' }])
  assert.deepEqual(await app.look(), [])
  assert.ok(recall(app.ctx, askOf(q, { blockIds: ['again'] }))) // 인식을 다시 해서 아이디가 바뀌었다
  const tapped = (y) => recall(app.ctx, { id: 'tap', region: { noteId: 'n1', pageId: 'a', box: { x: 120, y: y - 12, w: 200, h: 24 } }, at: { x: 150, y }, blockIds: [] })
  assert.ok(tapped(120)) // 화면은 눌린 글의 그림에서 찾은 상자만 보낸다
  assert.equal(tapped(170), undefined)
  assert.equal(recall(app.ctx, askOf(q, { text: '더 쉽게' })), undefined)
  assert.equal(recall(app.ctx, askOf(q, { mode: 'hint' })), undefined)
  const [, stats] = await app.call('GET', 'foresee/stats')
  assert.equal(stats.hit, 1)
})

test('교재의 낱말을 누른 것과 줄 전체를 물은 것을 가린다', async (t) => {
  const line = block('광계(photosystem)에서 전자가 나온다', 100, { source: 'pdf' })
  const word = { x: 100, y: 100, w: 60, h: 40 }
  const app = await start(t, { a: [line] })
  stored(app, line, { why: 'hard' })
  assert.ok(recall(app.ctx, askOf(line)))
  assert.equal(recall(app.ctx, askOf(line, { at: { x: 120, y: 120 } })), undefined)
  stored(app, line, { why: 'term', steps: [{ do: 'say', text: '뜻', where: 'bubble' }], ask: { ...askOf(line), region: { noteId: 'n1', pageId: 'a', box: word }, at: { x: 130, y: 120 } } })
  assert.equal(recall(app.ctx, askOf(line, { at: { x: 120, y: 120 } }))[0].text, '뜻')
  assert.equal(recall(app.ctx, askOf(line, { at: { x: 400, y: 120 } })), undefined)
})

test('글을 더 써도 답은 남고, 질문이나 근거가 바뀌거나 여백이 차면 버린다', async (t) => {
  const q = block('왜 낮에만 일어날까?', 100)
  const source = block('명반응에는 빛이 필요하다', 200, { pageId: 'b', source: 'pdf' })
  const app = await start(t, { a: [q], b: [source] })
  const there = () => !!recall(app.ctx, askOf(q))
  stored(app, q, { cited: [source] })
  app.put('a', [q, block('오늘 배운 것', 400)])
  assert.ok(there())
  app.put('b', [{ ...source, text: '명반응에는 물이 필요하다' }])
  assert.ok(!there())
  stored(app, q, { found: 'no' })
  assert.ok(there())
  app.put('b', [source, block('낮에는 빛이 있다', 300, { pageId: 'b', source: 'pdf' })])
  assert.ok(!there()) // 못 찾은 답은 새 글이 생기면 다시 찾는다
  stored(app, q, { steps: [{ do: 'write', region: { noteId: 'n1', pageId: 'a', box: { x: 100, y: 800, w: 300, h: 100 } }, text: '빛' }] })
  assert.ok(there())
  const stroke = { id: 's1', page: 'a', at: Date.now() + 5, tool: 'pen', width: 3, points: [[150, 850, 0.5, 0], [200, 850, 0.5, 9]] }
  app.ctx.db.prepare(`INSERT INTO strokes VALUES ('s1', 'n1', 'a', ?)`).run(JSON.stringify(stroke))
  assert.ok(!there())
  stored(app, q)
  app.put('a', [{ ...q, text: '왜 밤에만 일어날까?' }])
  assert.ok(!there())
})

test('세 번 보고도 누르지 않은 점은 거두고, 자신 없는 답은 알리지 않는다', async (t) => {
  const q = block('왜 낮에만 일어날까?', 100), low = block('왜 밤에는?', 300)
  const app = await start(t, { a: [q, low], b: [], c: [] })
  stored(app, q)
  stored(app, low, { confidence: 0.2 })
  const seen = []
  for (let i = 0; i < 4; i++) {
    seen.push((await app.look('a')).length)
    await app.look('c')
  }
  assert.deepEqual(seen, [1, 1, 1, 0])
  assert.ok(recall(app.ctx, askOf(q))) // 점만 없어지고 답은 남는다
})

test('설정을 지키고 잘못된 값은 거절한다', async (t) => {
  const app = await start(t, { a: [block('왜 그럴까?', 100)] })
  assert.deepEqual(await app.call('GET', 'foresee/settings'), [200, { mode: 'dots', daily: 60, today: 0 }])
  for (const bad of [{ mode: 'loud' }, { daily: -1 }, { daily: 1.5 }, { daily: '9' }]) assert.equal((await app.call('POST', 'foresee/settings', bad))[0], 400)
  await app.call('POST', 'foresee/settings', { mode: 'off' })
  assert.deepEqual(await app.look(), [])
  await app.settle()
  assert.equal(app.calls.length, 0)
  assert.equal((await app.call('GET', 'foresee/look?note=n1&page=../x'))[0], 400)
})

test('물어볼 것을 고르고 답을 만들어 두었다가, 누르면 바로 준다', async (t) => {
  const q = block('왜 낮에만 일어날까?', 100)
  const app = await start(t, { a: [q, block('엽록체', 200)] }, { fakes: { 'foresee.judge': foreseeArea.fakes['foresee.judge'] } })
  await app.look()
  await app.settle()
  assert.equal(app.ctx.db.prepare('SELECT count(*) AS n FROM foresee_answers').get().n, 1)
  const response = await app.send('POST', 'ask', askOf(q))
  const lines = (await response.text()).trim().split('\n').map((line) => JSON.parse(line))
  assert.deepEqual(lines.at(-1), { do: 'done', prepared: true })
  const [, stats] = await app.call('GET', 'foresee/stats')
  assert.deepEqual([stats.asked, stats.prepared, stats.started, stats.hit], [1, 1, 1, 1])
  // 이미 물은 것과 준비한 것은 다시 만들지 않는다
  await app.look('b')
  await app.look('a')
  await app.settle()
  assert.equal((await app.call('GET', 'foresee/stats'))[1].started, 1)
})

test('하루 한도까지만 준비한다', async (t) => {
  const qs = [1, 2, 3].map((i) => block(`${i}번은 왜 그럴까?`, i * 100))
  const app = await start(t, { a: qs }, { fakes: { 'foresee.judge': foreseeArea.fakes['foresee.judge'] } })
  await app.call('POST', 'foresee/settings', { daily: 2 })
  await app.look()
  await app.settle()
  assert.equal((await app.call('GET', 'foresee/stats'))[1].started, 2)
})

test('만들고 있던 답을 처음부터 이어받는다', async () => {
  const run = { steps: [1], done: false, failed: true, wake: new Set() }
  const got = []
  const reading = (async () => { for await (const step of follow({}, run, {})) got.push(step) })()
  await wait(5)
  assert.deepEqual(got, [1])
  run.steps.push(2)
  for (const wake of run.wake) wake()
  await wait(5)
  assert.deepEqual(got, [1, 2])
  Object.assign(run, { done: true, failed: false })
  for (const wake of run.wake) wake()
  await reading
  assert.equal(run.wake.size, 0)
})
