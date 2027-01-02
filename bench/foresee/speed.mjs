// 준비된 답이 얼마나 빨리 나오는지 진짜 키로 잰다(몇 원쯤 든다): GEMINI_API_KEY=… node bench/foresee/speed.mjs
import { mkdtempSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { saveBlocks } from '../../server/blocks.ts'
import { createApi } from '../../server.ts'
import { PAGES, read } from './pages.mjs'

if (!process.env.GEMINI_API_KEY) throw new Error('GEMINI_API_KEY가 필요하다')
const api = createApi(mkdtempSync(join(tmpdir(), 'ai-note-')), { gemini: { key: process.env.GEMINI_API_KEY } })
const { db, jobs } = api.agent
const pages = PAGES.held.map(read).map(({ blocks, asked }, i) => ({ asked, blocks: blocks.map((b) => ({ ...b, noteId: 'n', pageId: `p${i}` })) }))
db.prepare(`INSERT INTO notes (id, title, createdAt, updatedAt, pages) VALUES ('n', '시험', 1, 1, ?)`).run(JSON.stringify(pages.map((_, i) => ({ id: `p${i}`, h: 1414 }))))
pages.forEach(({ blocks }, i) => { for (const source of ['ink', 'pdf']) saveBlocks(db, 'n', `p${i}`, source, blocks.filter((b) => b.source === source)) })
const server = createServer(api).listen(0)
const base = () => `http://localhost:${server.address().port}/api/agent`
const headers = { 'content-type': 'application/json' }
const settle = async () => {
  do await new Promise((done) => setTimeout(done, 50))
  while (jobs.counts().waiting + jobs.counts().running)
}
async function click(block) {
  const start = performance.now()
  const response = await fetch(`${base()}/ask`, { method: 'POST', headers, body: JSON.stringify({ id: crypto.randomUUID(), region: block, blockIds: [block.id] }) })
  let first, text = ''
  for await (const bytes of response.body) {
    text += Buffer.from(bytes)
    if (/"do":"(say|go|mark|write)"/.test(text)) first ??= performance.now() - start
  }
  return { first: first ?? NaN, prepared: text.includes('"prepared":true') }
}
const middle = (list) => Math.round(list.sort((a, b) => a - b)[list.length >> 1])
const targets = pages.flatMap(({ blocks, asked }) => blocks.filter((b) => asked.has(b.id)))

const cold = []
await fetch(`${base()}/foresee/settings`, { method: 'POST', headers, body: '{"mode":"off"}' })
for (const block of targets) cold.push((await click(block)).first)
db.exec('DELETE FROM answers')
await fetch(`${base()}/foresee/settings`, { method: 'POST', headers, body: '{"mode":"dots"}' })
for (const i of pages.keys()) {
  await fetch(`${base()}/foresee/look?note=n&page=p${i}`)
  await settle()
}
const warm = []
for (const block of targets) warm.push(await click(block))
const ready = warm.filter((r) => r.prepared)
console.log(`그때 만들면 첫 글까지 가운데값 ${middle(cold)}ms (${cold.length}개)`)
console.log(`준비해 두면 ${middle(ready.map((r) => r.first))}ms (${ready.length}/${warm.length}개가 준비됨)`)
console.log(db.prepare('SELECT use, model, count(*) AS n, round(total(usd), 5) AS usd, round(avg(ms)) AS ms FROM ai_calls GROUP BY use, model').all())
server.close()
server.closeAllConnections()
await api.close()
