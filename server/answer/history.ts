import type { DatabaseSync } from 'node:sqlite'
import { terms } from './search.ts'

export type Entry = {
  id: string; at: number; noteId: string; pageId: string
  question: string; answer: string; topic: string; intent: string; found: string
}

const TABLES = `
  CREATE TABLE IF NOT EXISTS answer_log (
    id TEXT PRIMARY KEY, at INTEGER NOT NULL, noteId TEXT NOT NULL REFERENCES notes(id) ON DELETE CASCADE, pageId TEXT NOT NULL,
    question TEXT NOT NULL, answer TEXT NOT NULL, topic TEXT NOT NULL, intent TEXT NOT NULL, found TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS answer_log_note ON answer_log(noteId);
  CREATE INDEX IF NOT EXISTS answer_log_at ON answer_log(at);
`

/** 물은 것과 답한 것. 다음 답에서 "전에도 물은 것"을 알고, 자주 막힌 개념을 센다. */
export function createHistory(db: DatabaseSync) {
  db.exec(TABLES)
  const put = db.prepare('INSERT OR REPLACE INTO answer_log (id, at, noteId, pageId, question, answer, topic, intent, found) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
  const recent = db.prepare('SELECT * FROM answer_log ORDER BY at DESC LIMIT 300')
  const often = db.prepare(`SELECT topic, count(*) AS times FROM answer_log WHERE topic <> '' AND intent IN ('meaning', 'stuck', 'answer')
    GROUP BY topic HAVING times >= 2 ORDER BY times DESC, max(at) DESC LIMIT ?`)
  return {
    add: (e: Entry) => { put.run(e.id, e.at, e.noteId, e.pageId, e.question, e.answer, e.topic, e.intent, e.found) },
    /** 지금 질문과 말이 많이 겹치는 옛 질문 */
    related(question: string, limit = 3): Entry[] {
      const wanted = new Set(terms(question))
      return (recent.all() as Entry[])
        .map((entry) => {
          const own = new Set(terms(`${entry.topic} ${entry.question}`))
          const shared = [...own].filter((term) => wanted.has(term)).length
          return { entry, score: shared / (Math.min(own.size, wanted.size) || 1), shared }
        })
        .filter(({ score, shared }) => score >= 0.5 && shared >= 2)
        .sort((a, b) => b.score - a.score).slice(0, limit).map(({ entry }) => entry)
    },
    /** 두 번 넘게 물은 개념. 많이 물은 순서 */
    struggles: (limit = 5) => often.all(limit) as { topic: string; times: number }[],
  }
}
