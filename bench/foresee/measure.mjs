// 예측이 얼마나 맞는지 잰다: node bench/foresee/measure.mjs [--show]
// GEMINI_API_KEY가 있으면 모델을 섞은 결과도 잰다. 쪽마다 한 번 부른다.
import { DatabaseSync } from 'node:sqlite'
import { createAgent } from '../../server/agent.ts'
import { judge } from '../../server/foresee/judge.ts'
import { predict } from '../../server/foresee/predict.ts'
import { PAGES, read } from './pages.mjs'

const show = process.argv.includes('--show')
const key = process.env.GEMINI_API_KEY
const db = new DatabaseSync(':memory:')
db.exec('CREATE TABLE notes (id TEXT PRIMARY KEY)')
const { ctx } = createAgent(db, '', { gemini: { key }, areas: [] })

for (const [set, texts] of Object.entries(PAGES)) {
  const pages = texts.map(read)
  for (const way of key ? ['규칙', '모델'] : ['규칙']) {
    const picks = await Promise.all(pages.map(async ({ blocks }) => predict(blocks, {}, way === '모델' ? await judge(ctx.gemini, blocks) : undefined)))
    for (const what of ['준비', '점']) {
      let right = 0, made = 0, asked = 0
      pages.forEach((page, n) => {
        const ids = new Set(picks[n].filter((g) => what === '준비' || g.tell).map((g) => g.block.id))
        asked += page.asked.size
        made += ids.size
        right += [...ids].filter((id) => page.asked.has(id)).length
        if (show) for (const b of page.blocks) {
          if (ids.has(b.id) !== page.asked.has(b.id)) console.log(`  ${ids.has(b.id) ? '헛짚음' : '놓침  '} ${page.title}: ${b.text}`)
        }
      })
      console.log(`${set} ${way} ${what}: 물어볼 ${asked}개 중 ${right}개 맞힘, 고른 ${made}개 중 ${made - right}개 헛짚음`)
    }
  }
}
const spent = db.prepare('SELECT count(*) AS n, total(inTokens) AS tokens, total(usd) AS usd, avg(ms) AS ms FROM ai_calls').get()
if (key) console.log(`호출 ${spent.n}번, ${spent.tokens}토큰, $${spent.usd.toFixed(5)}, 평균 ${Math.round(spent.ms)}ms`)
