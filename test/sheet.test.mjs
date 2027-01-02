import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { createApi } from '../server.ts'
import { compile, pieceOf, readPiece } from '../shared/sheet.ts'
import { readStep } from '../src/tutor/script.ts'

test('그래프의 식은 정해진 것만 읽는다', () => {
  const at = (f, x) => compile(f)?.(x)
  assert.equal(at('-0.5*(x-2)^2+4', 0), 2)
  assert.equal(at('-x^2', 3), -9)
  assert.equal(at('2^3^2', 0), 512)
  assert.equal(at('2^-1', 0), 0.5)
  assert.equal(at('3x^2 - 3', 2), 9)
  assert.equal(at('8/2/2', 0), 2)
  assert.equal(at('2(x+1)sin(0)+abs(-x)', 4), 4)
  assert.ok(Math.abs(at('0.6*exp(-x^2/8)', 2) - 0.6 * Math.exp(-0.5)) < 1e-12)
  for (const bad of ['', 'x+', '(x', 'x)', 'alert(1)', 'constructor(1)', 'y+1', 'sin x', '1..2', 'x;x', 'x x(']) assert.equal(compile(bad), undefined, bad)
})

test('곡선에서 벗어난 점은 곡선 위로 옮기고, 그릴 수 없는 그래프는 버린다', () => {
  const plot = (v) => readPiece({ kind: 'plot', x: [0, 4], ...v })
  const made = plot({ curves: [{ f: '-0.5*(x-2)^2+4', label: '반응 경로' }], points: [{ x: 4, y: 1, label: '생성물' }, { x: 9, y: 0, label: '밖' }] })
  assert.deepEqual(made.points, [{ x: 4, y: 2, label: '생성물' }])
  assert.deepEqual(plot({ curves: [{ f: 'x' }, { f: 'x+3' }], points: [{ x: 1, y: 3.6, label: 'a' }] }).points[0].y, 4)
  assert.equal(plot({ curves: [{ f: 'process.exit()' }] }), undefined)
  assert.equal(plot({ curves: [{ f: 'sqrt(-1-x)' }] }), undefined)
  assert.equal(readPiece({ kind: 'plot', x: [3, 3], curves: [{ f: 'x' }] }), undefined)
})

test('모델이 쓴 줄을 조각으로 바꾸고 틀린 것은 뺀다', () => {
  assert.deepEqual(pieceOf({ draw: 'scene', things: [{ id: '공', shape: 'circle', place: '오른쪽 위', size: '크게' }, { id: '?', shape: 'cat' }],
    arrows: [{ from: '공', toward: '아래', label: '중력' }, { from: '없는 것', toward: '위' }, { from: '공', toward: '가운데' }] }),
  { kind: 'scene', things: [{ id: '공', shape: 'circle', place: 'top-right', size: 'l' }], arrows: [{ from: '공', toward: 'down', label: '중력' }] })
  assert.deepEqual(pieceOf({ draw: 'flow', nodes: ['가', '나'], links: [[0, 1, ' '], [1, 5], [0, 0], null] }), { kind: 'flow', nodes: ['가', '나'], links: [[0, 1]] })
  assert.deepEqual(pieceOf({ draw: 'table', head: [' 구분 ', '전기'], rows: [[' 전세 '], 'x'] }), { kind: 'table', head: ['구분', '전기'], rows: [['전세', '']] })
  assert.deepEqual(pieceOf({ formula: 'a=b', why: '정의' }), { kind: 'formula', latex: 'a=b', why: '정의' })
  assert.deepEqual(pieceOf({ image: 'a heart', caption: '심장' }), { kind: 'image', caption: '심장' })
  for (const bad of [{ draw: 'sketch', shapes: [] }, { write: ' ' }, { draw: 'lanes', who: ['나'], sends: [] }, { say: '말' }, null]) assert.equal(pieceOf(bad), undefined)
})

test('종이 대본은 맞는 줄만 읽는다', () => {
  const region = { noteId: 'n', pageId: 'p', box: { x: 1, y: 2, w: 3, h: 4 } }, piece = { kind: 'text', text: '글' }
  for (const good of [
    { do: 'sheet', id: 's', title: '제목', region }, { do: 'put', sheet: 's', at: 0, piece }, { do: 'fill', sheet: 's', at: 5, file: 'a.png' },
    { do: 'fill', sheet: 's', at: 5, file: null }, { do: 'point', sheet: 's', at: 1, text: '글', style: 'circle' }, { do: 'fold', sheet: 's' },
  ]) assert.deepEqual(readStep(good), good)
  for (const bad of [
    { do: 'sheet', id: 's', title: '제목' }, { do: 'put', sheet: 's', at: 6, piece }, { do: 'put', sheet: 's', at: 0, piece: { kind: 'text' } },
    { do: 'fill', sheet: 's', at: 0, file: '../notes.db' }, { do: 'fill', sheet: 's', at: 0 }, { do: 'fold' },
  ]) assert.equal(readStep(bad), undefined)
})

test('종이를 학생의 필기와 따로 저장하고, 지우면 그림 파일도 지운다', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'ai-note-'))
  const api = createApi(dir, { gemini: {} })
  const server = createServer(api).listen(0)
  t.after(async () => { await new Promise((done) => { server.close(done); server.closeAllConnections() }); await api.close() })
  async function call(method, path, body) {
    const response = await fetch(`http://localhost:${server.address().port}/api/${path}`, { method, body: body && JSON.stringify(body), headers: { 'content-type': 'application/json' } })
    return [response.status, await response.json()]
  }
  const note = { title: '물리', createdAt: 1, updatedAt: 2, folderId: null, star: 0, trashedAt: null, cover: '', paper: 'line', file: null, pages: [{ id: 'a', h: 1414 }] }
  for (const id of ['n1', 'n2']) await call('PUT', `notes/${id}`, note)
  const sheet = (id, file) => ({
    id, noteId: 'n1', pageId: 'a', askId: 'q1', title: '힘', anchor: { x: 1, y: 2, w: 3, h: 4 }, state: 'open', place: null,
    pieces: [{ kind: 'image', caption: '그림' }], h: 300, at: 5,
    items: [{ id: 'i1', page: id, at: 0, by: 'tutor', tool: 'image', x: 0, y: 0, w: 9, h: 9, file }, { id: 'i2', page: id, at: 1, tool: 'pen', color: '#000', width: 3, points: [[1, 2, 0.5, 0]] }],
  })
  for (const name of ['one.png', 'two.png']) writeFileSync(join(dir, 'files', name), 'x')
  const one = sheet('s1', 'one.png')
  assert.equal((await call('POST', 'agent/sheet/save', one))[0], 200)
  await call('POST', 'agent/sheet/save', sheet('s2', 'two.png'))
  assert.deepEqual((await call('GET', 'agent/sheet/list?note=n1'))[1][0], one)
  assert.equal(api.agent.db.prepare('SELECT count(*) AS n FROM strokes').get().n, 0)

  assert.equal((await call('POST', 'agent/sheet/state', { noteId: 'n1', id: 's1', state: 'side', place: { x: 3, y: 4 } }))[0], 200)
  const [kept] = (await call('GET', 'agent/sheet/list?note=n1'))[1]
  assert.deepEqual([kept.state, kept.place, kept.items.length], ['side', { x: 3, y: 4 }, 2])

  // 다른 노트의 종이를 덮거나 지우지 못하고, 잘못된 것은 받지 않는다.
  assert.equal((await call('POST', 'agent/sheet/save', { ...one, noteId: 'n2' }))[0], 409)
  assert.equal((await call('POST', 'agent/sheet/state', { noteId: 'n2', id: 's1', state: 'open', place: null }))[0], 404)
  await call('POST', 'agent/sheet/remove', { noteId: 'n2', id: 's1' })
  assert.ok(existsSync(join(dir, 'files', 'one.png')))
  for (const bad of [{ items: [{ ...one.items[0], file: '../notes.db' }] }, { pieces: [{ kind: 'text' }] }, { anchor: {} }, { state: 'x' }, { id: 's3', noteId: 'none' }, { h: null }]) {
    assert.equal((await call('POST', 'agent/sheet/save', { ...one, ...bad }))[0], 400, JSON.stringify(bad))
  }

  await call('POST', 'agent/sheet/remove', { noteId: 'n1', id: 's1' })
  assert.deepEqual([existsSync(join(dir, 'files', 'one.png')), existsSync(join(dir, 'files', 'two.png'))], [false, true])
  await call('DELETE', 'notes/n1')
  assert.equal(existsSync(join(dir, 'files', 'two.png')), false)
  assert.equal(api.agent.db.prepare('SELECT count(*) AS n FROM sheets').get().n, 0)
})
