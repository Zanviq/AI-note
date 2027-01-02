import type { DatabaseSync } from 'node:sqlite'
import { AiError, background, type Gemini } from './gemini.ts'

const AT_ONCE = 3
const TRIES = 4
/** AI가 혼잡하거나 연결이 끊겼을 때 쉬는 시간의 처음과 끝 */
const REST_MS = 15_000, MAX_REST_MS = 10 * 60_000
const CHECK_MS = 60_000

export type JobKind = {
  /** Gemini를 쓰는 작업. 키가 없거나 하루 한도를 넘으면 시작하지 않고 기다린다. */
  ai?: boolean
  run(payload: any, signal: AbortSignal): Promise<void>
}
export type JobOptions = {
  /** 이만큼 조용해진 뒤에 시작한다. 그사이 또 넣으면 다시 기다린다(가장 길게는 이 시간의 다섯 배). */
  delay?: number
  /** 큰 것부터. 기본 0, 지금 보는 쪽은 1, 한가할 때 할 것은 -1 */
  priority?: number
  /** 노트를 지우면 작업도 사라진다 */
  noteId?: string
}
type Row = { id: number; kind: string; key: string; payload: string; priority: number; runAt: number; tries: number; version: number }

export type Jobs = ReturnType<typeof createJobs>

/**
 * 뒤에서 하는 일의 대기열. DB에 남아 서버를 다시 켜도 이어진다. 같은 kind와 key는 하나로 합친다.
 * 하는 도중에 같은 일이 또 들어오면 끝난 뒤 한 번 더 한다. 도중에 꺼지면 처음부터 다시 하므로 여러 번 해도 괜찮게 만든다.
 */
export function createJobs(db: DatabaseSync, gemini: Gemini, backgroundSpent: () => number, limit: number) {
  const kinds: Record<string, JobKind> = {}
  const running = new Map<number, Promise<void>>()
  const stop = new AbortController()
  let timer: NodeJS.Timeout | undefined
  let holds = 0
  let rest = 0
  let restUntil = 0

  const put = db.prepare(`INSERT INTO jobs (kind, key, noteId, payload, priority, addedAt, runAt) VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(kind, key) DO UPDATE SET payload = excluded.payload, priority = max(priority, excluded.priority),
      runAt = CASE WHEN failed IS NULL THEN min(excluded.runAt, addedAt + ?) ELSE excluded.runAt END,
      addedAt = CASE WHEN failed IS NULL THEN addedAt ELSE excluded.addedAt END,
      tries = 0, failed = NULL, version = version + 1`)
  const next = db.prepare(`SELECT * FROM jobs WHERE failed IS NULL AND runAt <= ?
    AND kind IN (SELECT value FROM json_each(?)) AND id NOT IN (SELECT value FROM json_each(?)) ORDER BY priority DESC, runAt LIMIT 1`)
  const soonest = db.prepare(`SELECT min(runAt) AS at FROM jobs WHERE failed IS NULL
    AND kind IN (SELECT value FROM json_each(?)) AND id NOT IN (SELECT value FROM json_each(?))`)
  const find = db.prepare('SELECT * FROM jobs WHERE kind = ? AND key = ? AND failed IS NULL')
  const drop = db.prepare('DELETE FROM jobs WHERE id = ? AND version = ?')
  const again = db.prepare('UPDATE jobs SET addedAt = ?, tries = 0 WHERE id = ?')
  const started = db.prepare('UPDATE jobs SET tries = tries + 1 WHERE id = ?')
  const later = db.prepare('UPDATE jobs SET runAt = ?, tries = tries - ? WHERE id = ?')
  const giveUp = db.prepare('UPDATE jobs SET failed = ? WHERE id = ? AND version = ?')

  const aiOpen = () => ['ready', 'fake'].includes(gemini.state())
  const list = (values: Iterable<unknown>) => JSON.stringify([...values])

  function pump() {
    clearTimeout(timer)
    if (stop.signal.aborted || holds) return
    const now = Date.now()
    const ai = aiOpen() && now >= restUntil && backgroundSpent() < limit
    const open = list(Object.keys(kinds).filter((kind) => ai || !kinds[kind].ai))
    while (running.size < AT_ONCE) {
      const row = next.get(now, open, list(running.keys())) as Row | undefined
      if (!row) break
      start(row, true)
    }
    if (running.size >= AT_ONCE) return // 하나가 끝나면 다시 온다
    const at = (soonest.get(open, list(running.keys()))!.at as number | null) ?? Infinity
    timer = setTimeout(pump, Math.max(0, Math.min(at - now, CHECK_MS, now < restUntil ? restUntil - now : Infinity)))
    timer.unref()
  }

  function start(row: Row, quiet: boolean) {
    started.run(row.id)
    const job = background.run(quiet, async () => {
      try {
        await kinds[row.kind].run(JSON.parse(row.payload), stop.signal)
        rest = 0
        if (stop.signal.aborted) return
        if (!drop.run(row.id, row.version).changes) again.run(Date.now(), row.id)
      } catch (error) {
        if (stop.signal.aborted) return
        const code = error instanceof AiError ? error.code : undefined
        if (code && ['none', 'key', 'busy', 'network'].includes(code)) {
          // 이 작업의 잘못이 아니므로 횟수에 넣지 않고 AI 작업을 모두 쉰다.
          rest = Math.min(MAX_REST_MS, rest * 2 || REST_MS)
          restUntil = Date.now() + Math.max(rest, (error as AiError).retryMs)
          later.run(restUntil, 1, row.id)
        } else {
          console.error(`작업 실패 ${row.kind} ${row.key}:`, error)
          if (row.tries + 1 >= TRIES) giveUp.run(String((error as Error)?.message ?? error).slice(0, 1000), row.id, row.version)
          else later.run(Date.now() + 2000 * 4 ** row.tries, 0, row.id)
        }
      }
    }).finally(() => {
      running.delete(row.id)
      pump()
    })
    running.set(row.id, job)
    return job
  }

  return {
    add(kind: string, key: string, payload: unknown = {}, { delay = 0, priority = 0, noteId }: JobOptions = {}) {
      const now = Date.now()
      put.run(kind, key, noteId ?? null, JSON.stringify(payload), priority, now, now + delay, delay * 5)
      // 부른 쪽이 트랜잭션을 마친 뒤에 시작한다.
      queueMicrotask(pump)
    },
    /** 기다리는 작업이면 지금 바로 하고, 끝날 때까지 기다린다. 없으면 바로 돌아온다. 실패해도 던지지 않는다. */
    async flush(kind: string, key: string) {
      for (let i = 0; i < 2; i++) {
        const row = find.get(kind, key) as Row | undefined
        if (!row || stop.signal.aborted) return
        const now = running.get(row.id)
        if (now) await now
        else return kinds[kind].ai && !aiOpen() ? undefined : start(row, false)
      }
    },
    /** 사람이 답을 기다리는 동안 새 작업을 시작하지 않는다. 돌려준 함수를 부르면 다시 시작한다. */
    hold() {
      holds++
      let held = true
      return () => {
        if (held) holds--
        held = false
        pump()
      }
    },
    /** 종류를 등록하고 시작한다. */
    open(more: Record<string, JobKind>) {
      Object.assign(kinds, more)
      pump()
    },
    async close() {
      stop.abort()
      clearTimeout(timer)
      await Promise.all(running.values())
    },
    counts() {
      const { waiting, failed } = db.prepare('SELECT count(*) - count(failed) AS waiting, count(failed) AS failed FROM jobs').get() as { waiting: number; failed: number }
      return { waiting: waiting - running.size, running: running.size, failed }
    },
  }
}
