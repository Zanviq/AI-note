import assert from 'node:assert/strict'
import { existsSync, mkdtempSync } from 'node:fs'
import { createServer, get } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import { createApi } from '../server.ts'

const newDir = () => mkdtempSync(join(tmpdir(), 'ai-note-'))

function start(t, dir) {
  const server = createServer(createApi(dir)).listen(0)
  t.after(() => server.close())
  return async (method, path, body) => {
    const res = await fetch(`http://localhost:${server.address().port}/api/${path}`, {
      method, body: body && JSON.stringify(body), headers: { 'content-type': 'application/json' },
    })
    return [res.status, await res.json()]
  }
}

const note = {
  title: '경제', createdAt: 1, updatedAt: 2, folderId: null, star: 0, trashedAt: null,
  cover: '', paper: 'line', file: null, pages: [{ id: 'a', h: 1414 }, { id: 'b', h: 1414 }],
}
const stroke = (id, page) => ({ id, page, tool: 'pen', points: [[1, 2, 0.5, 0]] })

test('노트와 획을 저장하고, 잘못된 요청은 통째로 거절한다', async (t) => {
  const call = start(t, newDir())
  assert.deepEqual(await call('PUT', 'notes/n1', note), [200, {}])
  await call('POST', 'notes/n1/items', { add: [stroke('s1', 'a'), stroke('s2', 'b')], remove: [] })
  assert.deepEqual(await call('GET', 'notes/n1/items?page=b'), [200, [stroke('s2', 'b')]])
  await call('POST', 'notes/n1/items', { add: [stroke('s2', 'a')], remove: ['s1', 's2'] })
  assert.deepEqual(await call('GET', 'notes/n1/items'), [200, [stroke('s2', 'a')]])
  await call('PATCH', 'notes/n1', { title: '경영', star: 1 })
  const saved = (await call('GET', 'notes/n1'))[1]
  assert.deepEqual([saved.title, saved.star, saved.pages], ['경영', 1, note.pages])

  assert.equal((await call('POST', 'notes/n1/items', { add: [stroke('s3', 'a'), { id: 's4' }], remove: ['s2'] }))[0], 400)
  assert.equal((await call('POST', 'notes/none/items', { add: [stroke('s3', 'a')], remove: [] }))[0], 404)
  assert.equal((await call('PATCH', 'notes/n1', { file: '../notes.db' }))[0], 400)
  assert.equal((await call('PATCH', 'notes/n1', { nope: 1 }))[0], 400)
  assert.deepEqual(await call('GET', 'notes/n1/items'), [200, [stroke('s2', 'a')]])
})

test('타자로 쓴 글자로 노트를 찾는다', async (t) => {
  const call = start(t, newDir())
  await call('PUT', 'notes/n1', note)
  await call('PUT', 'notes/n2', note)
  await call('POST', 'notes/n1/items', { add: [{ id: 't1', page: 'a', tool: 'text', text: '100% Photosynthesis 광합성' }, { id: 't2', page: 'b', tool: 'text', text: '광합성' }], remove: [] })
  await call('POST', 'notes/n2/items', { add: [stroke('s1', 'a')], remove: [] })
  const search = (q) => call('GET', `search?q=${encodeURIComponent(q)}`)
  assert.deepEqual(await search('합성'), [200, ['n1']])
  assert.deepEqual(await search('PHOTO'), [200, ['n1']])
  assert.deepEqual(await search('pen'), [200, []])
  assert.deepEqual(await search('1%P'), [200, []])
  assert.equal((await search(''))[0], 400)
})

test('모르는 도메인으로 온 요청은 거절한다', async (t) => {
  const server = createServer(createApi(newDir())).listen(0)
  t.after(() => server.close())
  const status = (host) => new Promise((resolve, reject) =>
    get({ port: server.address().port, path: '/api/notes', headers: { host } }, (res) => resolve(res.resume().statusCode)).on('error', reject))
  process.env.ALLOWED_HOSTS = 'note.example.com'
  t.after(() => { delete process.env.ALLOWED_HOSTS })
  for (const host of ['localhost:3000', '192.168.0.42:3000', '[::1]:3000', 'note.example.com']) assert.equal(await status(host), 200, host)
  for (const host of ['evil.example', '192.168.0.42.evil.example:3000', 'localhost.evil.example']) assert.equal(await status(host), 403, host)
})

test('폴더를 지워도 노트는 남는다', async (t) => {
  const call = start(t, newDir())
  await call('PUT', 'folders/f1', { name: '1학기', color: '#2f7df0', createdAt: 1 })
  await call('PUT', 'notes/n1', { ...note, folderId: 'f1' })
  await call('DELETE', 'folders/f1')
  assert.equal((await call('GET', 'notes/n1'))[1].folderId, null)
})

test('노트를 영구 삭제하면 파일도 지운다', async (t) => {
  const dir = newDir()
  const call = start(t, dir)
  await call('PUT', 'files/doc.pdf', { any: 'bytes' })
  await call('PUT', 'files/pic.png', { any: 'bytes' })
  await call('PUT', 'notes/n1', { ...note, file: 'doc.pdf' })
  await call('POST', 'notes/n1/items', { add: [{ id: 'i1', page: 'a', tool: 'image', file: 'pic.png' }], remove: [] })
  assert.ok(existsSync(join(dir, 'files/pic.png')))
  await call('DELETE', 'notes/n1')
  assert.equal((await call('GET', 'notes/n1'))[0], 404)
  assert.ok(!existsSync(join(dir, 'files/doc.pdf')) && !existsSync(join(dir, 'files/pic.png')))
})

test('첫 버전 DB의 필기를 그대로 옮긴다', async (t) => {
  const dir = newDir()
  const old = new DatabaseSync(join(dir, 'notes.db'))
  old.exec(`
    CREATE TABLE notes (id TEXT PRIMARY KEY, title TEXT NOT NULL, createdAt INTEGER NOT NULL, updatedAt INTEGER NOT NULL);
    CREATE TABLE strokes (id TEXT PRIMARY KEY, noteId TEXT NOT NULL REFERENCES notes(id) ON DELETE CASCADE, page INTEGER NOT NULL, data TEXT NOT NULL);
    CREATE INDEX strokes_page ON strokes(noteId, page);
    INSERT INTO notes VALUES ('n1', '옛 노트', 1, 2), ('n2', '빈 노트', 1, 2);
    INSERT INTO strokes VALUES ('s1', 'n1', 1, '{"id":"s1","page":1,"tool":"pen","points":[[1,2,0.5,0]]}');
  `)
  old.close()
  start(t, dir) // 한 번 더 열어도 다시 옮기지 않는다
  const call = start(t, dir)
  assert.deepEqual((await call('GET', 'notes/n1'))[1].pages.map((p) => p.id), ['p0', 'p1', 'p2'])
  assert.equal((await call('GET', 'notes/n2'))[1].pages.length, 1)
  assert.deepEqual((await call('GET', 'notes/n1/items?page=p1'))[1], [stroke('s1', 'p1')])
})
