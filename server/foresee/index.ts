import type { Ask, Block, Region, Step } from '../../shared/agent.ts'
import { bounds, within, type Box, type Item } from '../../src/ink.ts'
import { answer, remember, type Outcome } from '../answer/index.ts'
import type { Area, Ctx } from '../area.ts'
import { readBlocks } from '../blocks.ts'
import { AiError } from '../gemini.ts'
import { check, isId } from '../http.ts'
import { judge } from './judge.ts'
import { defines, predict, type Guess, type Why } from './predict.ts'

/** off: 준비하지 않는다, quiet: 준비만 한다, dots: 준비되면 여백에 점을 찍는다. daily는 하루에 준비할 답의 수 */
export type Settings = { mode: 'off' | 'quiet' | 'dots'; daily: number }
/** 쪽 여백의 작은 점 하나 */
export type Dot = { id: string; pageId: string; box: Box; about: string; ask: Ask }

const DEFAULTS: Settings = { mode: 'dots', daily: 60 }
const SURE = 0.6 // 답의 자신감이 이보다 낮으면 점을 찍지 않는다
const WORTH = 0.25 // 점수에 쪽의 가까움을 곱한 값이 이보다 낮으면 그 쪽을 볼 때까지 미룬다
const FAR_SHARE = 1 / 3 // 멀리 있는 쪽에 쓸 수 있는 하루 몫. 큰 PDF를 넣자마자 한도를 다 쓰지 않게 한다
const PER_PAGE = 4, DOTS_PER_PAGE = 2
const IGNORED_VISITS = 3 // 세 번 보고도 누르지 않은 점은 거둔다
const DAY = 86_400_000
const KEEP_MS = 14 * DAY, LEARN_MS = 60 * DAY
const STUCK_MS = 90_000
const AWAY_MS = 60_000 // 화면이 이만큼 소식이 없었으면 새로 본 것으로 친다

const TABLES = `
  CREATE TABLE IF NOT EXISTS foresee_answers (
    id TEXT PRIMARY KEY, noteId TEXT NOT NULL REFERENCES notes(id) ON DELETE CASCADE, pageId TEXT NOT NULL,
    why TEXT NOT NULL, role TEXT NOT NULL, score REAL NOT NULL, tell INTEGER NOT NULL, about TEXT NOT NULL,
    box TEXT NOT NULL, ask TEXT NOT NULL, steps TEXT NOT NULL, outcome TEXT NOT NULL, basis TEXT NOT NULL,
    visits INTEGER NOT NULL DEFAULT 0, at INTEGER NOT NULL, usedAt INTEGER
  );
  CREATE INDEX IF NOT EXISTS foresee_page ON foresee_answers(noteId, pageId);
  CREATE TABLE IF NOT EXISTS foresee_log (at INTEGER NOT NULL, event TEXT NOT NULL, why TEXT);
  CREATE INDEX IF NOT EXISTS foresee_log_at ON foresee_log(event, at);
  CREATE TABLE IF NOT EXISTS foresee_settings (id INTEGER PRIMARY KEY CHECK (id = 1), mode TEXT NOT NULL, daily INTEGER NOT NULL);
`

type Mark = [noteId: string, pageId: string, text: string, box: Box]
/** 답을 만들 때 본 것. 이것이 바뀌면 답을 버린다 */
type Basis = { question: Mark[]; cited: Mark[]; writes: Region[]; pages: [noteId: string, pageId: string, texts: string[]][]; corpus: string; at: number }
type Row = {
  id: string; noteId: string; pageId: string; why: Why; role: Block['role']; score: number; tell: number; about: string; box: string
  ask: string; steps: string; outcome: string; basis: string; visits: number; at: number; usedAt: number | null
}
/** 지금 만들고 있는 답. 학생이 그사이 누르면 이어받는다 */
export type Run = { guess: Guess; text: string; steps: Step[]; outcome?: Outcome; done: boolean; failed: boolean; used: boolean; wake: Set<() => void> }
type State = {
  seen?: { noteId: string; pageId: string; since: number; at: number; rested: boolean }
  wroteAt: number
  runs: Set<Run>
  /** 쪽마다 모델이 마지막으로 매긴 확률과 그때의 글 */
  chances: Map<string, { text: string; list?: Map<string, number> }>
}

const states = new WeakMap<Ctx['db'], State>()
function stateOf({ db }: Ctx) {
  let state = states.get(db)
  if (!state) states.set(db, state = { wroteAt: 0, runs: new Set(), chances: new Map() })
  return state
}

const squash = (s: string) => s.replace(/\s+/g, '')
const overlap = (a: Box, b: Box) =>
  Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y))
const alike = (a: Box, b: Box) => {
  const both = overlap(a, b)
  return both > 0 && both / (a.w * a.h + b.w * b.h - both) >= 0.5
}
const near = (a: Box, b: Box) => Math.abs(a.x - b.x) < 12 && Math.abs(a.y - b.y) < 12
const samePage = (a: { noteId: string; pageId: string }, b: { noteId: string; pageId: string }) => a.noteId === b.noteId && a.pageId === b.pageId

export const settings = ({ db }: Ctx) => (db.prepare('SELECT mode, daily FROM foresee_settings').get() ?? DEFAULTS) as Settings
const log = ({ db }: Ctx, event: string, why: Why) => { db.prepare('INSERT INTO foresee_log (at, event, why) VALUES (?, ?, ?)').run(Date.now(), event, why) }
const preparedToday = ({ db }: Ctx) =>
  (db.prepare(`SELECT count(*) AS n FROM foresee_log WHERE event = 'run' AND at >= ?`).get(new Date().setHours(0, 0, 0, 0)) as { n: number }).n
const rowsOf = ({ db }: Ctx, noteId: string, pageId?: string) =>
  db.prepare('SELECT * FROM foresee_answers WHERE noteId = ? AND pageId = coalesce(?, pageId)').all(noteId, pageId ?? null) as unknown as Row[]
const drop = ({ db }: Ctx, id: string) => { db.prepare('DELETE FROM foresee_answers WHERE id = ?').run(id) }
/** 휴지통에 있거나 지운 노트면 빈 목록 */
function pagesOf({ db }: Ctx, noteId: string): string[] {
  const row = db.prepare('SELECT pages FROM notes WHERE id = ? AND trashedAt IS NULL').get(noteId)
  return row ? JSON.parse(row.pages as string).map((page: { id: string }) => page.id) : []
}

// ---- 낡은 답 가려내기 ----
/** 읽은 글 전체의 지문. 못 찾은 답은 어디든 글이 늘면 다시 찾아볼 만하다 */
const corpusOf = ({ db }: Ctx) => {
  const { n, size } = db.prepare('SELECT count(*) AS n, total(length(text)) AS size FROM blocks').get() as { n: number; size: number }
  return `${n}/${size}`
}

function basisOf(ctx: Ctx, guess: Guess, page: Block[], corpus: string, at: number, steps: Step[], outcome: Outcome): Basis {
  const on = (r: { noteId: string; pageId: string }) => samePage(r, guess.block) ? page : readBlocks(ctx.db, r)
  const mark = (b: Block): Mark => [b.noteId, b.pageId, squash(b.text), b.box]
  const regions = steps.flatMap((s) => s.do === 'mark' ? [s.region] : s.do === 'say' ? s.refs ?? []
    : s.do === 'go' && s.box ? [{ noteId: s.noteId, pageId: s.pageId, box: s.box }] : [])
  return {
    question: page.filter((b) => guess.ask.blockIds.includes(b.id)).map(mark),
    cited: regions.flatMap((r) => on(r).filter((b) => overlap(b.box, r.box) > 0).map(mark)),
    writes: steps.flatMap((s) => s.do === 'write' ? [s.region] : []),
    pages: outcome.reads.map((r) => [r.noteId, r.pageId, on(r).map((b) => squash(b.text))]),
    corpus, at,
  }
}

/** 글을 더 쓴 것만으로는 버리지 않는다. 묻거나 짚은 글이 달라졌을 때, 쓸 여백이 찼을 때, 못 찾은 답인데 새 글이 생겼을 때 버린다. */
function fresh(ctx: Ctx, row: Row) {
  if (Date.now() - row.at > KEEP_MS) return false
  const basis = JSON.parse(row.basis) as Basis
  const cache = new Map<string, Block[]>()
  const on = (noteId: string, pageId: string) => {
    const key = `${noteId}/${pageId}`
    if (!cache.has(key)) cache.set(key, readBlocks(ctx.db, { noteId, pageId }))
    return cache.get(key)!
  }
  if (!basis.question.length) return false
  if (![...basis.question, ...basis.cited].every(([noteId, pageId, text, box]) => on(noteId, pageId).some((b) => squash(b.text) === text && near(b.box, box)))) return false
  if ((JSON.parse(row.outcome) as Outcome).found !== 'yes' && basis.corpus !== corpusOf(ctx)) return false
  for (const [noteId, pageId, texts] of basis.pages) {
    const left = new Set(on(noteId, pageId).map((b) => squash(b.text)))
    if (texts.filter((text) => !left.has(text)).length > texts.length * 0.2) return false
  }
  return basis.writes.every((region) => !ctx.db.prepare('SELECT data FROM strokes WHERE noteId = ? AND page = ?').all(region.noteId, region.pageId)
    .map((item) => JSON.parse(item.data as string) as Item)
    .some((item) => item.at > basis.at && overlap(item.tool === 'text' ? { ...item, h: item.size * 1.4 * item.text.split('\n').length } : bounds(item), region.box) > 0))
}

function sweep(ctx: Ctx, noteId: string) {
  for (const row of rowsOf(ctx, noteId)) {
    if (fresh(ctx, row)) continue
    drop(ctx, row.id)
    if (row.usedAt === null) log(ctx, 'stale', row.why)
  }
}

/** 준비한 것이 학생이 누른 것과 같은 질문인지. 인식을 다시 하면 블록 아이디가 바뀌므로 자리로도 견준다. */
function matches(mine: { ask: Ask; why: Why; role: Block['role'] }, ask: Ask) {
  if (ask.followUpOf || ask.text || (ask.mode ?? 'answer') !== 'answer' || !samePage(mine.ask.region, ask.region)) return false
  const { box } = mine.ask.region
  if (mine.why === 'term') return !!ask.at && overlap(box, { x: ask.at.x - 4, y: ask.at.y - 4, w: 8, h: 8 }) > 0
  // 답변 엔진은 질문과 풀이, 낱말 하나짜리 줄이 아니면 눌린 낱말을 묻는 것으로 본다. 줄 전체를 설명한 답으로 대신하지 않는다.
  if (ask.at && !['question', 'solution', 'term'].includes(mine.role) && (mine.why === 'hard' || mine.why === 'marked')) return false
  if (ask.blockIds.length) return ask.blockIds.includes(mine.ask.blockIds[0]) || alike(box, ask.region.box)
  // 화면은 눌린 글의 그림에서 줄을 찾으므로 상자가 조금 다르다. 누른 자리가 이 줄 안이면 같은 줄이다.
  return alike(box, ask.region.box) || (!!ask.at && ask.region.box.h < box.h * 2 && within({ ...box, y: box.y - 6, h: box.h + 12 }, ask.at))
}
const rowMatches = (row: Row, ask: Ask) => matches({ ask: JSON.parse(row.ask), why: row.why, role: row.role }, ask)

// ---- 고르기 ----
/** 종류마다 준비한 것이 실제로 쓰인 비율로 점수를 고친다. 기록이 적을 때는 1에 가깝다. */
function weights({ db }: Ctx) {
  const list = db.prepare(`SELECT why, sum(event = 'hit') AS used, sum(event = 'ignored') AS missed FROM foresee_log
    WHERE event IN ('hit', 'ignored') AND at > ? GROUP BY why`).all(Date.now() - LEARN_MS) as { why: Why; used: number; missed: number }[]
  return Object.fromEntries(list.map(({ why, used, missed }) => [why, Math.max(0.5, Math.min(1.4, (2 * (used + 4)) / (used + missed + 8)))])) as Partial<Record<Why, number>>
}

/** 지금 보는 쪽이 먼저, 그다음이 같은 노트의 이웃 쪽이다. */
function closeness(ctx: Ctx, r: { noteId: string; pageId: string }) {
  const { seen } = stateOf(ctx)
  if (!seen || seen.noteId !== r.noteId) return 0.3
  if (seen.pageId === r.pageId) return 1
  const pages = pagesOf(ctx, r.noteId)
  return Math.abs(pages.indexOf(r.pageId) - pages.indexOf(seen.pageId)) <= 1 ? 0.7 : 0.4
}

const planSoon = (ctx: Ctx, noteId: string, pageId: string, delay = 0) =>
  ctx.jobs.add('foresee.plan', `${noteId}/${pageId}`, { noteId, pageId }, { delay, noteId, priority: closeness(ctx, { noteId, pageId }) === 1 ? 1 : -1 })

/** 한 쪽에서 물어볼 만한 것을 골라 답을 만들 작업으로 넣는다. */
async function plan({ noteId, pageId }: { noteId: string; pageId: string }, ctx: Ctx, signal: AbortSignal) {
  const { mode, daily } = settings(ctx)
  const blocks = readBlocks(ctx.db, { noteId, pageId })
  if (mode === 'off' || !blocks.length) return
  sweep(ctx, noteId)
  const state = stateOf(ctx)
  const key = `${noteId}/${pageId}`
  const close = closeness(ctx, { noteId, pageId })
  let chance: Map<string, number> | undefined
  // 손글씨가 없는 먼 쪽은 볼 때까지 모델에 묻지 않는다.
  if (close >= 0.7 || blocks.some((b) => b.source !== 'pdf')) {
    const text = blocks.map((b) => `${b.id} ${b.text} ${b.emphasis ?? ''}`).join('\n')
    let known = state.chances.get(key)
    if (known?.text !== text) {
      try {
        known = { text, list: await judge(ctx.gemini, blocks, signal) }
      } catch (error) {
        // 붐비거나 끊긴 것은 대기열이 다시 한다. 그 밖에는 규칙만으로 고른다.
        if (!(error instanceof AiError) || error.code !== 'bad') throw error
        known = { text }
      }
      if (state.chances.size >= 1000) state.chances.clear()
      state.chances.set(key, known)
    }
    chance = known.list
  }

  const { seen, wroteAt } = state
  const guesses = predict(blocks, {
    weights: weights(ctx),
    idleMs: seen && samePage(seen, { noteId, pageId }) ? Date.now() - Math.max(wroteAt, seen.since) : 0,
    lookup(term) {
      const others = ctx.db.prepare(`SELECT b.text FROM blocks b JOIN notes n ON n.id = b.noteId
        WHERE n.trashedAt IS NULL AND NOT (b.noteId = ? AND b.pageId = ?) AND instr(b.text, ?)`).all(noteId, pageId, term)
      return { uses: others.length, defined: others.some((b) => defines(term, b.text as string)) }
    },
  }, chance).slice(0, PER_PAGE)

  const have = rowsOf(ctx, noteId, pageId)
  const asked = ctx.db.prepare('SELECT ask FROM answers WHERE noteId = ? ORDER BY at DESC LIMIT 200').all(noteId).map((row) => JSON.parse(row.ask as string) as Ask)
  const waiting = ctx.db.prepare(`SELECT 1 FROM jobs WHERE kind = 'foresee.answer' AND key = ?`)
  const room = (close >= 0.7 ? daily : daily * FAR_SHARE) - preparedToday(ctx)
  let added = 0
  for (const guess of guesses) {
    const name = [noteId, pageId, squash(guess.block.text), guess.term ?? ''].join('|')
    const mine = { ask: guess.ask, why: guess.why, role: guess.block.role }
    if (added >= room || guess.score * close < WORTH || waiting.get(name)) continue // 네 번 실패한 것도 작업에 남아 있어 다시 넣지 않는다
    if (have.some((row) => row.why === guess.why && rowMatches(row, guess.ask)) || asked.some((ask) => ask.blockIds.includes(guess.block.id) && matches(mine, ask))) continue
    ctx.jobs.add('foresee.answer', name, guess, { noteId, priority: close === 1 ? guess.score : guess.score - 1 })
    added++
  }
}

// ---- 준비하기 ----
async function prepare(guess: Guess, ctx: Ctx, signal: AbortSignal) {
  const { noteId, pageId } = guess.block
  const { mode, daily } = settings(ctx)
  const page = readBlocks(ctx.db, { noteId, pageId })
  // 기다리는 사이 글을 고쳤거나 지웠으면 그 글로 새로 고른 작업이 따로 있다.
  const block = page.find((b) => squash(b.text) === squash(guess.block.text) && near(b.box, guess.block.box))
  if (mode === 'off' || preparedToday(ctx) >= daily || !block || !pagesOf(ctx, noteId).includes(pageId)) return
  guess = { ...guess, block, ask: { ...guess.ask, blockIds: guess.ask.blockIds.map((id) => id === guess.block.id ? block.id : id) } }

  const { runs } = stateOf(ctx)
  const run: Run = { guess, text: squash(block.text), steps: [], done: false, failed: true, used: false, wake: new Set() }
  const corpus = corpusOf(ctx), at = Date.now()
  runs.add(run)
  log(ctx, 'run', guess.why)
  try {
    const script = answer(ctx, guess.ask, signal)
    let outcome: Outcome
    for (;;) {
      const { value, done } = await script.next()
      if (done) {
        outcome = run.outcome = value
        break
      }
      run.steps.push(value)
      for (const wake of run.wake) wake()
    }
    const steps = run.steps.filter((step) => step.do !== 'status')
    run.failed = false
    if (!steps.length || outcome.found === 'failed') return
    if (!pagesOf(ctx, noteId).includes(pageId)) return
    for (const row of rowsOf(ctx, noteId, pageId)) if (row.why === guess.why && rowMatches(row, guess.ask)) drop(ctx, row.id)
    ctx.db.prepare(`INSERT INTO foresee_answers (id, noteId, pageId, why, role, score, tell, about, box, ask, steps, outcome, basis, at, usedAt)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(guess.ask.id, noteId, pageId, guess.why, block.role, guess.score, Number(guess.tell),
      (guess.term ?? block.text).slice(0, 60), JSON.stringify(block.box), JSON.stringify(guess.ask), JSON.stringify(steps), JSON.stringify(outcome),
      JSON.stringify(basisOf(ctx, guess, page, corpus, at, steps, outcome)), at, run.used ? Date.now() : null)
    log(ctx, 'ready', guess.why)
  } finally {
    run.done = true
    runs.delete(run)
    for (const wake of run.wake) wake()
  }
}

// ---- 학생이 물었을 때 ----
/** 만들고 있던 답을 처음부터 이어 보낸다. 아무것도 못 보내고 실패하면 새로 만든다. */
export async function* follow(ctx: Ctx, run: Run, ask: Ask): AsyncGenerator<Step> {
  let sent = 0
  for (;;) {
    if (sent < run.steps.length) yield run.steps[sent++]
    else if (run.done) break
    else await new Promise<void>((resolve) => {
      const wake = () => {
        run.wake.delete(wake)
        resolve()
      }
      run.wake.add(wake)
    })
  }
  if (!run.failed) {
    if (run.outcome) remember(ctx, ask, run.outcome)
    return
  }
  if (run.steps.some((step) => step.do !== 'status')) throw new AiError('bad', '이어받던 답이 끊겼다')
  yield* answer(ctx, ask, new AbortController().signal)
}

/** 미리 준비해 둔 답이나 지금 만들고 있는 답. 없거나 그사이 필기가 바뀌어 낡았으면 undefined */
export function recall(ctx: Ctx, ask: Ask): Step[] | AsyncIterable<Step> | undefined {
  try {
    return find(ctx, ask)
  } catch (error) {
    console.error('준비한 답을 찾지 못했다:', error) // 여기서 막히더라도 새로 만든 답은 나가야 한다
  }
}

function find(ctx: Ctx, ask: Ask): Step[] | AsyncIterable<Step> | undefined {
  const { noteId, pageId } = ask.region
  const row = rowsOf(ctx, noteId, pageId).filter((r) => rowMatches(r, ask)).sort((a, b) => Number(b.why === 'term') - Number(a.why === 'term'))[0]
  if (row && fresh(ctx, row)) {
    // 처음 열 때만 맞힌 것으로 센다. 다시 연 것까지 세면 적중률이 부푼다.
    if (row.usedAt === null) log(ctx, 'hit', row.why)
    ctx.db.prepare('UPDATE foresee_answers SET usedAt = ? WHERE id = ?').run(Date.now(), row.id)
    remember(ctx, ask, JSON.parse(row.outcome) as Outcome)
    return JSON.parse(row.steps) as Step[]
  }
  if (row) drop(ctx, row.id)
  for (const run of stateOf(ctx).runs) {
    const { guess } = run
    if (!matches({ ask: guess.ask, why: guess.why, role: guess.block.role }, ask)) continue
    if (!readBlocks(ctx.db, { noteId, pageId }).some((b) => squash(b.text) === run.text && near(b.box, guess.block.box))) continue
    if (!run.used) log(ctx, 'hit', guess.why)
    run.used = true
    return follow(ctx, run, ask)
  }
}

// ---- 화면 ----
/** 학생이 이 쪽을 보고 있다. 쪽을 옮길 때와 머무는 동안 가끔 부른다. 그 노트의 점들을 준다. */
function look(ctx: Ctx, noteId: string, pageId: string): Dot[] {
  const { mode } = settings(ctx)
  const pages = pagesOf(ctx, noteId), index = pages.indexOf(pageId)
  if (mode === 'off' || index < 0) return []
  const state = stateOf(ctx), now = Date.now()
  const moved = !state.seen || !samePage(state.seen, { noteId, pageId }) || now - state.seen.at > AWAY_MS
  if (moved) {
    state.seen = { noteId, pageId, since: now, at: now, rested: false }
    for (const id of pages.slice(Math.max(0, index - 1), index + 2)) planSoon(ctx, noteId, id)
  }
  const seen = state.seen!
  seen.at = now
  if (now - Math.max(state.wroteAt, seen.since) < STUCK_MS) seen.rested = false
  else if (!seen.rested) {
    seen.rested = true
    planSoon(ctx, noteId, pageId)
  }
  if (mode !== 'dots') return []

  const shown: Record<string, number> = {}
  return rowsOf(ctx, noteId).sort((a, b) => b.score - a.score).flatMap((row) => {
    const { found, confidence } = JSON.parse(row.outcome) as Outcome
    if (row.usedAt !== null || !row.tell || row.visits >= IGNORED_VISITS || found === 'no' || confidence < SURE) return []
    if ((shown[row.pageId] ?? 0) >= DOTS_PER_PAGE || !fresh(ctx, row)) return []
    shown[row.pageId] = (shown[row.pageId] ?? 0) + 1
    if (moved && row.pageId === pageId) {
      ctx.db.prepare('UPDATE foresee_answers SET visits = visits + 1 WHERE id = ?').run(row.id)
      if (row.visits + 1 === IGNORED_VISITS) log(ctx, 'ignored', row.why)
    }
    return [{ id: row.id, pageId: row.pageId, box: JSON.parse(row.box), about: row.about, ask: JSON.parse(row.ask) }]
  })
}

/** 얼마나 맞혔고 얼마나 빨라졌는지. 시간은 첫 글이 나오기까지의 가운데값이다. */
function stats(ctx: Ctx, days: number) {
  const since = Date.now() - days * DAY
  const count = Object.fromEntries(ctx.db.prepare('SELECT event, count(*) AS n FROM foresee_log WHERE at >= ? GROUP BY event').all(since).map((row) => [row.event, row.n])) as Record<string, number>
  const asks = ctx.db.prepare(`SELECT prepared, firstMs FROM answers WHERE at >= ? AND ask ->> '$.followUpOf' IS NULL ORDER BY firstMs`).all(since) as { prepared: number; firstMs: number | null }[]
  const middle = (prepared: number) => {
    const list = asks.filter((a) => a.prepared === prepared && a.firstMs !== null)
    return list.length ? list[list.length >> 1].firstMs : null
  }
  const { run = 0, ready = 0, hit = 0, ignored = 0, stale = 0 } = count
  return {
    asked: asks.length, prepared: asks.filter((a) => a.prepared).length,
    started: run, ready, hit, ignored, stale, today: preparedToday(ctx),
    firstMs: { prepared: middle(1), made: middle(0) },
  }
}

export const foreseeArea: Area = {
  tables: TABLES,
  jobs: { 'foresee.plan': { ai: true, run: plan }, 'foresee.answer': { ai: true, run: prepare } },
  on: {
    read: ({ noteId, pageId }, ctx) => { if (settings(ctx).mode !== 'off') planSoon(ctx, noteId, pageId, 1000) },
    items({ noteId, pageIds }, ctx) {
      const state = stateOf(ctx)
      if (state.seen?.noteId === noteId && pageIds.includes(state.seen.pageId)) state.wroteAt = Date.now()
    },
  },
  routes: {
    'GET foresee/look'({ query }, ctx) {
      const noteId = query.get('note'), pageId = query.get('page')
      check(isId(noteId) && isId(pageId))
      return look(ctx, noteId, pageId)
    },
    'GET foresee/settings': (_, ctx) => ({ ...settings(ctx), today: preparedToday(ctx) }),
    'POST foresee/settings'({ body }, ctx) {
      const { mode, daily } = { ...settings(ctx), ...body }
      check(['off', 'quiet', 'dots'].includes(mode) && Number.isSafeInteger(daily) && daily >= 0 && daily <= 1000)
      ctx.db.prepare('INSERT OR REPLACE INTO foresee_settings (id, mode, daily) VALUES (1, ?, ?)').run(mode, daily)
      if (mode === 'off') ctx.db.prepare(`DELETE FROM jobs WHERE kind IN ('foresee.plan', 'foresee.answer')`).run()
      else stateOf(ctx).seen = undefined // 다음에 볼 때 새로 고른다
      return { mode, daily }
    },
    'GET foresee/stats': ({ query }, ctx) => stats(ctx, Number(query.get('days')) || 30),
  },
  // 진짜처럼 줄마다 확률을 준다. 물음표가 있으면 높다.
  fakes: {
    'foresee.judge'({ input }) {
      const { input: lines } = JSON.parse(input as string) as { input: string }
      return { answers: Object.fromEntries(lines.split('\n').map((line, i) => [`b${i}`, { noul: line.includes('?') ? 0.95 : 0.05 }])) }
    },
  },
}
