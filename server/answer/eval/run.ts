/**
 * 진짜 Gemini로 평가 모음을 돌린다. 요금이 든다(끝에 나온다).
 *   node --env-file=<키 파일> server/answer/eval/run.ts [찾을 글자] [--show] [--noise=<글 폴더>]
 * --noise는 그 폴더의 .md와 .txt를 관계없는 노트로 섞어 자료가 많을 때를 본다.
 */
import { globSync, mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Step } from '../../../shared/agent.ts'
import { createApi } from '../../../server.ts'
import { answer, type Outcome } from '../index.ts'
import { corpus } from './fixture.ts'
import { CASES, type Case } from './questions.ts'

const args = process.argv.slice(2)
const show = args.includes('--show')
const noise = args.find((a) => a.startsWith('--noise='))?.slice(8)
const only = args.find((a) => !a.startsWith('--')) ?? ''

const { agent: ctx, close } = createApi(mkdtempSync(join(tmpdir(), 'ai-note-eval-')), { gemini: { key: process.env.GEMINI_API_KEY } })
const { lines, on, fill } = corpus()
fill(ctx.db)
if (noise) {
  const text = globSync('**/*.{md,txt}', { cwd: noise, exclude: (name) => name === 'node_modules' }).map((name, n) => {
    const rows = readFileSync(join(noise, name), 'utf8').split('\n').map((l) => l.replace(/^[#\->*@ ]+/, '').trim()).filter(Boolean)
    const pages = Array.from({ length: Math.ceil(rows.length / 25) }, (_, i) => `--- ${i + 1}\n${rows.slice(i * 25, i * 25 + 25).map((l) => l.slice(0, 120)).join('\n')}`)
    return pages.length ? `@ noise${n} | ${name.split('/').at(-1)} | pdf\n${pages.join('\n')}` : ''
  }).join('\n')
  corpus(text).fill(ctx.db)
  console.log('섞은 뒤 쪽 수', ctx.db.prepare('SELECT count(DISTINCT noteId || pageId) AS n FROM blocks').get()!.n)
}

type Result = { c: Case; name: string; steps: Step[]; outcome: Outcome; first: number; total: number; hit: number; wrong: string[]; ok: boolean }

async function run(c: Case, i: number): Promise<Result> {
  const [noteId, number] = c.at.split('/')
  const target = c.text ? [] : lines(c.at)
  const region = { noteId, pageId: `p${number}`, box: target[0]?.box ?? { x: 80, y: 1000, w: 300, h: 30 } }
  const begin = performance.now()
  let first = 0
  const steps: Step[] = []
  const script = answer(ctx, { id: `eval-${i}`, region, blockIds: target.map((b) => b.id), text: c.text }, AbortSignal.timeout(60_000))
  let step = await script.next()
  for (; !step.done; step = await script.next()) {
    if (step.value.do !== 'status') first ||= performance.now() - begin
    steps.push(step.value)
  }
  const total = performance.now() - begin
  // 그 자리에서만 답한 것은 긋는 대신 출처를 남긴다
  const cited = (s: Step) => (s.do === 'mark' ? [s.region] : s.do === 'say' && !s.text ? s.refs ?? [] : [])
  const marked = steps.flatMap((s) => (cited(s).flatMap((r) => on(r.noteId, r.pageId).filter((b) =>
    b.box.y <= r.box.y && b.box.y + b.box.h >= r.box.y + r.box.h))))
  const gold = c.gold.map((paths) => paths.split('||').map((path) => lines(path)[0].id))
  const fine = new Set([...c.gold, ...(c.ok ?? [])].flatMap((paths) => paths.split('||').flatMap((path) => lines(path).map((b) => b.id))))
  const hit = gold.filter((any) => marked.some((b) => any.includes(b.id))).length
  const noisy = steps.flatMap(cited).filter((r) => r.noteId.startsWith('noise')).map((r) => `${r.noteId}/${r.pageId}`)
  const wrong = [...marked.filter((b) => !fine.has(b.id)).map((b) => `${b.noteId}/${b.pageId} ${b.text}`), ...noisy]
  const outcome = step.value
  const ok = c.kind === 'missing' ? outcome.found !== 'yes' && !wrong.length : hit === gold.length && !wrong.length
  return { c, name: c.text ?? target[0].text, steps, outcome, first, total, hit, wrong, ok }
}

const queue = CASES.map((c, i) => ({ c, i })).filter(({ c }) => `${c.kind} ${c.at} ${c.text ?? ''}`.includes(only))
const results: Result[] = []
await Promise.all(Array.from({ length: 6 }, async () => {
  for (let one = queue.shift(); one; one = queue.shift()) results.push(await run(one.c, one.i))
}))

const at = (values: number[], where: number) => Math.round(values.toSorted((a, b) => a - b)[Math.min(values.length - 1, Math.floor(values.length * where))] ?? 0)
const detail = (s: Step) =>
  s.do === 'say' ? `[${s.where}] ${s.text || `출처 ${s.refs?.map((r) => `${r.noteId}/${r.pageId} y=${r.box.y}`)}`}` : s.do === 'write' ? `${s.text} (y=${s.region.box.y})` : s.do === 'go' ? `${s.noteId}/${s.pageId}`
  : s.do === 'mark' ? `${s.region.noteId}/${s.region.pageId} ${s.style} x=${Math.round(s.region.box.x)} w=${Math.round(s.region.box.w)} y=${s.region.box.y}` : s.do === 'status' ? s.text : ''
for (const r of results) {
  if (r.ok && !show) continue
  console.log(`\n${r.ok ? '○' : '✗'} [${r.c.kind}] ${r.c.at} ${r.name} → ${r.outcome.found}, ${r.outcome.intent}, 첫 말 ${Math.round(r.first)}ms, 근거 ${r.hit}/${r.c.gold.length}`)
  for (const w of r.wrong) console.log(`   엉뚱한 표시: ${w}`)
  for (const d of r.outcome.dropped) console.log('   걸러 냄:', d.quote, d.score?.toFixed(2) ?? '자료에 없는 글자')
  for (const s of r.steps) console.log('   ', s.do, detail(s))
}
console.table(Object.fromEntries([...new Set(results.map((r) => r.c.kind)), '전체'].map((kind) => {
  const part = results.filter((r) => kind === '전체' || r.c.kind === kind)
  return [kind, {
    질문: part.length, 통과: part.filter((r) => r.ok).length,
    근거: `${part.reduce((n, r) => n + r.hit, 0)}/${part.reduce((n, r) => n + r.c.gold.length, 0)}`,
    '엉뚱한 표시': part.reduce((n, r) => n + r.wrong.length, 0),
    '첫 말 중간': at(part.map((r) => r.first), 0.5), '첫 말 90%': at(part.map((r) => r.first), 0.9), '끝 중간': at(part.map((r) => r.total), 0.5),
  }]
})))
console.table(ctx.db.prepare('SELECT use, model, count(*) AS n, count(error) AS failed, round(avg(firstMs)) AS firstMs, round(avg(ms)) AS ms, round(sum(usd), 4) AS usd FROM ai_calls GROUP BY use, model').all())
close()
