import type { DatabaseSync } from 'node:sqlite'
import type { AgentStatus } from '../shared/agent.ts'
import { answerArea } from './answer/index.ts'
import type { Area, Call, Ctx, Events } from './area.ts'
import { ask } from './ask.ts'
import { readBlocks } from './blocks.ts'
import { foreseeArea } from './foresee/index.ts'
import { createGemini, type GeminiOptions } from './gemini.ts'
import { check, isId } from './http.ts'
import { createJobs } from './jobs.ts'
import { recognizeArea } from './recognize/index.ts'
import { sheetArea } from './sheet/index.ts'
import { styleArea } from './style/index.ts'

// 더하기만 한다. 사용자의 진짜 노트가 든 DB에 바로 적용된다.
const TABLES = `
  CREATE TABLE IF NOT EXISTS blocks (
    id TEXT PRIMARY KEY, noteId TEXT NOT NULL REFERENCES notes(id) ON DELETE CASCADE, pageId TEXT NOT NULL,
    source TEXT NOT NULL, role TEXT NOT NULL, text TEXT NOT NULL, data TEXT NOT NULL, readAt INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS blocks_page ON blocks(noteId, pageId);
  CREATE TABLE IF NOT EXISTS jobs (
    id INTEGER PRIMARY KEY, kind TEXT NOT NULL, key TEXT NOT NULL, noteId TEXT REFERENCES notes(id) ON DELETE CASCADE,
    payload TEXT NOT NULL, priority INTEGER NOT NULL, addedAt INTEGER NOT NULL, runAt INTEGER NOT NULL,
    tries INTEGER NOT NULL DEFAULT 0, failed TEXT, version INTEGER NOT NULL DEFAULT 0, UNIQUE (kind, key)
  );
  CREATE INDEX IF NOT EXISTS jobs_note ON jobs(noteId);
  CREATE TABLE IF NOT EXISTS answers (
    id TEXT PRIMARY KEY, noteId TEXT NOT NULL REFERENCES notes(id) ON DELETE CASCADE, at INTEGER NOT NULL,
    ask TEXT NOT NULL, steps TEXT NOT NULL, prepared INTEGER NOT NULL, firstMs INTEGER, ms INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS answers_note ON answers(noteId, at);
  CREATE TABLE IF NOT EXISTS ai_calls (
    id INTEGER PRIMARY KEY, at INTEGER NOT NULL, use TEXT NOT NULL, model TEXT NOT NULL, background INTEGER NOT NULL,
    inTokens INTEGER NOT NULL, cachedTokens INTEGER NOT NULL, outTokens INTEGER NOT NULL, usd REAL NOT NULL,
    firstMs INTEGER, ms INTEGER NOT NULL, error TEXT
  );
  CREATE INDEX IF NOT EXISTS ai_calls_at ON ai_calls(at);
`

const DAY = 24 * 60 * 60_000

export type AgentOptions = { gemini?: GeminiOptions; /** 시험할 때 바꿔 끼운다 */ areas?: Area[] }

function fromEnv(areas: Area[]): GeminiOptions {
  if (process.env.GEMINI_FAKE !== '1') return { key: process.env.GEMINI_API_KEY }
  if (!process.env.DATA_DIR) throw new Error('GEMINI_FAKE=1은 진짜 노트에 가짜 내용을 남기지 않게 DATA_DIR을 따로 정해야 켤 수 있다')
  return { fakes: Object.assign({}, ...areas.map((area) => area.fakes)) }
}

export function createAgent(db: DatabaseSync, files: string, { gemini: options, areas = [recognizeArea, answerArea, foreseeArea, styleArea, sheetArea] }: AgentOptions = {}) {
  db.exec(TABLES)
  for (const area of areas) if (area.tables) db.exec(area.tables)

  const limit = Number(process.env.AI_BACKGROUND_USD_PER_DAY || 1)
  const spentSince = db.prepare('SELECT coalesce(sum(usd), 0) AS all_, coalesce(sum(usd * background), 0) AS quiet FROM ai_calls WHERE at >= ?')
  const today = () => spentSince.get(new Date().setHours(0, 0, 0, 0)) as { all_: number; quiet: number }

  const gemini = createGemini(db, options ?? fromEnv(areas))
  const jobs = createJobs(db, gemini, () => today().quiet, limit)
  const ctx: Ctx = {
    db, files, gemini, jobs,
    emit(name, event) {
      for (const area of areas) {
        try {
          (area.on?.[name] as ((event: Events[typeof name], ctx: Ctx) => void) | undefined)?.(event, ctx)
        } catch (error) {
          console.error(`${name} 알림을 처리하지 못했다:`, error)
        }
      }
    },
  }

  const status = (): AgentStatus => {
    const { all_, quiet } = today()
    return {
      ready: ['ready', 'fake'].includes(gemini.state()),
      ai: gemini.state(),
      jobs: jobs.counts(),
      today: { usd: all_, backgroundUsd: quiet, backgroundLimit: limit },
      calls: db.prepare(`SELECT use, model, count(*) AS count, count(error) AS failed, sum(usd) AS usd,
        round(avg(firstMs)) AS firstMs, round(avg(ms)) AS ms FROM ai_calls WHERE at >= ? GROUP BY use, model ORDER BY usd DESC`)
        .all(Date.now() - DAY) as AgentStatus['calls'],
    }
  }

  const own: Area['routes'] = {
    'POST ask': ask,
    'GET status': status,
    'GET blocks': ({ query }) => {
      const noteId = query.get('note'), pageId = query.get('page')
      check(isId(noteId) && (pageId === null || isId(pageId)))
      return readBlocks(db, { noteId, pageId: pageId ?? undefined })
    },
  }
  const routes: NonNullable<Area['routes']> = Object.assign(own, ...areas.map((area) => area.routes))
  jobs.open(Object.fromEntries(areas.flatMap((area) => Object.entries(area.jobs ?? {})).map(([kind, { ai, run }]) =>
    [kind, { ai, run: (payload, signal) => run(payload, ctx, signal) }])))

  return {
    ctx,
    route: (name: string, call: Call) => (Object.hasOwn(routes, name) ? routes[name](call, ctx) : undefined),
    filesOf: (noteId: string) => areas.flatMap((area) => area.files?.(noteId, ctx) ?? []),
    close: () => jobs.close(),
  }
}
