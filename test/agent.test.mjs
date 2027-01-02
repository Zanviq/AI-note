import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { saveBlocks } from '../server/blocks.ts'
import { AiError } from '../server/gemini.ts'
import { createApi } from '../server.ts'

const newDir = () => mkdtempSync(join(tmpdir(), 'ai-note-'))
const wait = (ms) => new Promise((done) => setTimeout(done, ms))
async function until(ready) {
  for (let i = 0; i < 200 && !ready(); i++) await wait(10)
  assert.ok(ready())
}

/** gemini: 가짜 응답이나 가짜 연결. areas를 주면 진짜 영역 대신 쓴다. */
function start(t, options, dir = newDir()) {
  const api = createApi(dir, options)
  const server = createServer(api).listen(0)
  let closed
  const close = () => (closed ??= new Promise((done) => { server.close(done); server.closeAllConnections() }).then(() => api.close()))
  t.after(close)
  const send = (method, path, body, signal) => fetch(`http://localhost:${server.address().port}/api/${path}`, {
    method, signal, body: body && JSON.stringify(body), headers: { 'content-type': 'application/json' },
  })
  return {
    ...api.agent, close, send,
    async call(...args) {
      const response = await send(...args)
      return [response.status, await response.json()]
    },
    async ask(body) {
      const response = await send('POST', 'agent/ask', body)
      assert.equal(response.status, 200)
      return (await response.text()).trim().split('\n').map((line) => JSON.parse(line))
    },
  }
}

const note = {
  title: '물리', createdAt: 1, updatedAt: 2, folderId: null, star: 0, trashedAt: null,
  cover: '', paper: 'line', file: null, pages: [{ id: 'a', h: 1414 }, { id: 'b', h: 1414 }],
}
const box = { x: 1, y: 2, w: 3, h: 4 }
const block = (id, text, y = 2) => ({ id, noteId: 'n1', pageId: 'a', box: { ...box, y }, source: 'ink', role: 'question', text, confidence: 1 })
const question = { id: 'q1', region: { noteId: 'n1', pageId: 'a', box }, blockIds: ['b1'] }
const stroke = (id, page) => ({ id, page, tool: 'pen', points: [[1, 2, 0.5, 0]] })
/** 정해 둔 답을 차례로 주는 가짜 연결 */
const line = (body) => `data: ${JSON.stringify(body)}\r\n\r\n`
const good = (...texts) => new Response(texts.map((text, i) => line({
  candidates: [{ content: { parts: [{ text }] }, ...(i === texts.length - 1 && { finishReason: 'STOP' }) }],
  usageMetadata: { promptTokenCount: 1000, candidatesTokenCount: 100, thoughtsTokenCount: 100 },
})).join(''))
const bad = (status, body = {}) => new Response(JSON.stringify(body), { status })
function network(...answers) {
  const sent = []
  return Object.assign(async (url, init) => {
    sent.push({ url, ...JSON.parse(init.body) })
    const answer = answers.shift()
    return typeof answer === 'function' ? answer() : answer
  }, { sent })
}

test('공부 물음이 아닌 글이면 자료에서 찾기를 권하고, 찾아 달라고 하면 권하지 않는다', async (t) => {
  const app = start(t, { gemini: { fakes: { answer: () => JSON.stringify({ say: '안녕하세요!' }), 'answer.sense': () => ({ answers: { study: { noul: 0.1 } } }) } } })
  await app.call('PUT', 'notes/n1', note)
  saveBlocks(app.db, 'n1', 'a', 'ink', [{ ...block('b1', '안녕'), role: 'body' }])
  assert.deepEqual((await app.ask(question)).at(-1), { do: 'done', prepared: false, offer: 'find' })
  assert.deepEqual((await app.ask({ ...question, id: 'q2', find: true })).at(-1), { do: 'done', prepared: false })
})

test('질문하면 대본을 한 줄씩 보내고 기록한다', async (t) => {
  const app = start(t, { gemini: { fakes: { answer: ({ input }) => JSON.stringify({ say: input.includes('관성이란?') ? '관성은 그대로 있으려는 성질이에요.' : '?' }) } } })
  await app.call('PUT', 'notes/n1', note)
  saveBlocks(app.db, 'n1', 'a', 'ink', [block('b1', '관성이란?')])
  const lines = await app.ask(question)
  assert.deepEqual(lines, [
    { do: 'status', text: '노트를 살펴보고 있어요' },
    { do: 'say', where: 'bubble', text: '관성은 그대로 있으려는 성질이에요.' },
    { do: 'done', prepared: false },
  ])
  const saved = app.db.prepare('SELECT * FROM answers').all()
  assert.deepEqual([saved.length, saved[0].id, JSON.parse(saved[0].steps).length], [1, 'q1', 1])
  const [, status] = await app.call('GET', 'agent/status')
  assert.deepEqual([status.ready, status.ai, status.calls[0].use], [true, 'fake', 'answer'])

  assert.equal((await app.call('POST', 'agent/ask', { ...question, region: { noteId: 'n1' } }))[0], 400)
  assert.equal((await app.call('POST', 'agent/ask', { ...question, region: { ...question.region, noteId: 'none' } }))[0], 404)
  assert.equal((await app.call('GET', 'agent/toString'))[0], 404)
})

test('키가 없어도 노트는 저장되고, 질문에는 까닭을 알린다', async (t) => {
  const app = start(t, { gemini: {} })
  assert.equal((await app.call('PUT', 'notes/n1', note))[0], 200)
  const last = (await app.ask(question)).at(-1)
  assert.deepEqual([last.do, last.code], ['fail', 'none'])
  assert.equal((await app.call('GET', 'agent/status'))[1].ready, false)
})

test('화면이 끊으면 답 만들기를 멈추고 대기열을 푼다', async (t) => {
  let stopped = false
  const ran = []
  const app = start(t, { gemini: { key: 'k', fetch: (_url, { signal }) => new Promise((_, fail) => {
    signal.addEventListener('abort', () => { stopped = true; fail(signal.reason) })
  }) }, areas: [{ jobs: { work: { run: async () => { ran.push(1) } } } }] })
  await app.call('PUT', 'notes/n1', note)
  saveBlocks(app.db, 'n1', 'a', 'ink', [block('b1', '관성이란?')])
  const leave = new AbortController()
  const response = await app.send('POST', 'agent/ask', question, leave.signal)
  await response.body.getReader().read()
  app.jobs.add('work', 'w')
  await wait(30)
  assert.equal(ran.length, 0) // 사람이 기다리는 동안은 시작하지 않는다
  leave.abort()
  await until(() => stopped && ran.length === 1)
  assert.equal(app.db.prepare('SELECT count(*) AS n FROM answers').get().n, 0)
})

test('읽은 글은 쪽과 출처마다 바꾸고, 쪽을 없애면 함께 없어진다', async (t) => {
  const app = start(t, { gemini: {} })
  await app.call('PUT', 'notes/n1', note)
  saveBlocks(app.db, 'n1', 'a', 'pdf', [block('p1', '본문', 50)])
  saveBlocks(app.db, 'n1', 'a', 'ink', [block('b1', '가')])
  saveBlocks(app.db, 'n1', 'a', 'ink', [block('b2', '나')])
  const read = async () => (await app.call('GET', 'agent/blocks?note=n1&page=a'))[1].map((b) => b.id)
  assert.deepEqual(await read(), ['b2', 'p1'])
  await app.call('PATCH', 'notes/n1', { trashedAt: 5 })
  assert.deepEqual(await read(), [])
  await app.call('PATCH', 'notes/n1', { trashedAt: null, pages: [note.pages[1]] })
  assert.deepEqual(await read(), [])
})

test('획이 바뀐 쪽을 모두 알리고, 알림을 받는 쪽이 실패해도 저장된다', async (t) => {
  const heard = []
  t.mock.method(console, 'error', () => {})
  const app = start(t, { gemini: {}, areas: [
    { on: { items: () => { throw new Error('고장') } } },
    { on: { items: (event) => { heard.push(event) } } },
  ] })
  await app.call('PUT', 'notes/n1', note)
  await app.call('POST', 'notes/n1/items', { add: [stroke('s1', 'a')], remove: [] })
  assert.equal((await app.call('POST', 'notes/n1/items', { add: [stroke('s2', 'b')], remove: ['s1'] }))[0], 200)
  assert.deepEqual(heard.map((e) => e.pageIds), [['a'], ['a', 'b']])
})

test('같은 작업은 합치고, 하는 도중에 또 들어오면 한 번 더 한다', async (t) => {
  const ran = []
  let finish
  const app = start(t, { gemini: {}, areas: [{ jobs: { work: { run: (payload) => new Promise((done) => { ran.push(payload); finish = done }) } } }] })
  app.jobs.add('work', 'a', 1, { delay: 20 })
  app.jobs.add('work', 'a', 2, { delay: 20 })
  await until(() => ran.length)
  app.jobs.add('work', 'a', 3)
  await wait(20)
  assert.deepEqual(ran, [2])
  finish()
  await until(() => ran.length === 2)
  assert.deepEqual(ran, [2, 3])
  finish()
  await until(() => app.jobs.counts().waiting + app.jobs.counts().running === 0)
})

test('작업은 서버를 다시 켜도 남고, 노트를 지우면 사라진다', async (t) => {
  const dir = newDir()
  const first = start(t, { gemini: {} }, dir)
  await first.call('PUT', 'notes/n1', note)
  await first.call('PUT', 'notes/n2', note)
  first.jobs.add('work', 'n1', 1, { noteId: 'n1' })
  first.jobs.add('work', 'n2', 2, { noteId: 'n2' })
  await first.call('DELETE', 'notes/n2')
  await first.close()
  const ran = []
  start(t, { gemini: {}, areas: [{ jobs: { work: { run: async (payload) => { ran.push(payload) } } } }] }, dir)
  await until(() => ran.length)
  await wait(20)
  assert.deepEqual(ran, [1])
})

test('기다리던 작업을 바로 끝내게 할 수 있다', async (t) => {
  let ran = 0
  const app = start(t, { gemini: {}, areas: [{ jobs: { work: { run: async () => { ran++ } }, read: { ai: true, run: async () => { ran++ } } } }] })
  const resume = app.jobs.hold()
  app.jobs.add('work', 'a', {}, { delay: 60_000 })
  app.jobs.add('read', 'a')
  await app.jobs.flush('work', 'a')
  await app.jobs.flush('work', 'none')
  await app.jobs.flush('read', 'a') // 키가 없으면 기다리지 않는다
  assert.equal(ran, 1)
  resume()
})

test('AI가 붐비면 작업을 버리지 않고 쉬었다 한다', async (t) => {
  let tries = 0
  const app = start(t, { gemini: { fakes: {} }, areas: [{ jobs: { read: { ai: true, run: async () => { tries++; throw new AiError('busy') } } } }] })
  app.jobs.add('read', 'a')
  app.jobs.add('read', 'b', {}, { delay: 30 })
  await wait(80)
  assert.equal(tries, 1)
  assert.deepEqual(app.jobs.counts(), { waiting: 2, running: 0, failed: 0 })
  assert.equal(app.db.prepare("SELECT tries FROM jobs WHERE key = 'a'").get().tries, 0)
})

test('하루 한도를 넘으면 뒤에서 하는 AI 작업만 멈춘다', async (t) => {
  const ran = []
  const app = start(t, { gemini: { fakes: {} }, areas: [{ jobs: {
    read: { ai: true, run: async () => { ran.push('read') } }, tidy: { run: async () => { ran.push('tidy') } },
  } }] })
  app.db.prepare(`INSERT INTO ai_calls (at, use, model, background, inTokens, cachedTokens, outTokens, usd, ms) VALUES (?, 'x', 'm', 1, 0, 0, 0, 1.5, 1)`).run(Date.now())
  app.jobs.add('read', 'a')
  app.jobs.add('tidy', 'a')
  await until(() => ran.length)
  await wait(20)
  assert.deepEqual(ran, ['tidy'])
})

test('Gemini의 답을 이어 받고 값과 시간을 남긴다', async (t) => {
  const fetch = network(bad(503), good('안녕', '하세요'))
  const app = start(t, { gemini: { key: 'k', fetch } })
  const pieces = []
  for await (const part of app.gemini.stream({ use: 'x', input: '인사', thinking: 'minimal' })) pieces.push(part.text)
  assert.deepEqual(pieces, ['안녕', '하세요'])
  assert.equal(fetch.sent.length, 2)
  assert.match(fetch.sent[0].url, /gemini-3\.5-flash-lite:streamGenerateContent\?alt=sse$/)
  assert.equal(fetch.sent[0].generationConfig.thinkingConfig.thinkingLevel, 'MINIMAL')
  const row = app.db.prepare('SELECT * FROM ai_calls').get()
  assert.deepEqual([row.inTokens, row.outTokens, row.error], [1000, 200, null])
  assert.ok(Math.abs(row.usd - 0.0008) < 1e-9 && row.firstMs !== null)
})

test('다른 이름으로 오는 사용량도 값으로 남긴다', async (t) => {
  const fetch = network(new Response(JSON.stringify({ usage: { total_input_tokens: 1000 } })))
  const app = start(t, { gemini: { key: 'k', fetch } })
  await app.gemini.raw({ use: 'x', model: 'gemini-decision-2', path: 'decisions', body: {} })
  const row = app.db.prepare('SELECT inTokens, usd FROM ai_calls').get()
  assert.deepEqual([row.inTokens, row.usd], [1000, 0.0001])
})

test('끝나지 않은 답과 틀린 키를 알아본다', async (t) => {
  const cut = () => new Response(line({ candidates: [{ content: { parts: [{ text: '반' }] } }] }))
  const fetch = network(cut, bad(400, { error: { details: [{ reason: 'API_KEY_INVALID' }] } }))
  const app = start(t, { gemini: { key: 'k', fetch } })
  await assert.rejects(app.gemini.text({ use: 'x', input: '1' }), { code: 'network' })
  await assert.rejects(app.gemini.text({ use: 'x', input: '2' }), { code: 'key' })
  await assert.rejects(app.gemini.text({ use: 'x', input: '3' }), { code: 'key' })
  assert.equal(fetch.sent.length, 2) // 틀린 키로는 더 부르지 않는다
  assert.equal(app.gemini.state(), 'key')
})

test('한 모델만 막힌 것은 키 오류로 보지 않는다', async (t) => {
  const refuse = (message) => async () => new Response(JSON.stringify({ error: { code: 403, status: 'PERMISSION_DENIED', message } }), { status: 403 })
  const { gemini } = start(t, { gemini: { key: 'k', fetch: refuse('The caller does not have permission to access the model gemini-x.') } })
  await assert.rejects(gemini.text({ use: 'x', input: '1' }), { code: 'bad' })
  assert.equal(gemini.state(), 'ready')
  const { gemini: leaked } = start(t, { gemini: { key: 'k', fetch: refuse('Your API key was reported as leaked. Please use another API key.') } })
  await assert.rejects(leaked.text({ use: 'x', input: '1' }), { code: 'key' })
  assert.equal(leaked.state(), 'key')
})

test('가짜 응답은 schema에 맞고, 벡터는 비슷한 글끼리 가깝다', async (t) => {
  const { gemini } = start(t, { gemini: { fakes: {} } })
  const schema = { type: 'object', properties: { kind: { enum: ['a', 'b'] }, list: { type: 'array', minItems: 1, items: { type: 'number' } } } }
  assert.deepEqual(await gemini.json({ use: 'x', input: '1', schema }), { kind: 'a', list: [0] })
  const [q] = await gemini.embed(['관성의 법칙'], 'query')
  const [near, far] = await gemini.embed(['관성 법칙', 'photosynthesis'], 'document')
  const dot = (a, b) => a.reduce((sum, n, i) => sum + n * b[i], 0)
  assert.ok(dot(q, near) > dot(q, far))
})
