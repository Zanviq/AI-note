import { createHash } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type { Ctx } from '../area.ts'
import type { Passage } from './search.ts'

const TABLES = `
  CREATE TABLE IF NOT EXISTS answer_vectors (
    noteId TEXT NOT NULL REFERENCES notes(id) ON DELETE CASCADE, hash TEXT NOT NULL, vector BLOB NOT NULL,
    PRIMARY KEY (noteId, hash)
  );
`

const textOf = ({ page, blocks }: Passage) => `${page.title}\n${blocks.map((b) => b.text).join('\n')}`.slice(0, 4000)

/**
 * 묶음마다 뜻 벡터를 뒤에서 미리 만들어 둔다. 한국어로 물어 영어 교재를 찾는 것처럼 낱말이 겹치지 않을 때 쓴다.
 * 글이 같으면 다시 만들지 않는다.
 */
export function createVectors(db: DatabaseSync) {
  db.exec(TABLES)
  const put = db.prepare('INSERT OR REPLACE INTO answer_vectors (noteId, hash, vector) VALUES (?, ?, ?)')
  const drop = db.prepare('DELETE FROM answer_vectors WHERE noteId = ? AND hash = ?')
  const load = db.prepare('SELECT hash, vector FROM answer_vectors')
  const ofNote = db.prepare('SELECT hash FROM answer_vectors WHERE noteId = ?')
  let memory: Map<string, Float32Array> | undefined
  const hashes = new WeakMap<Passage, string>()

  const vectors = () => memory ??= new Map(load.all().map((row) => {
    const bytes = (row.vector as Uint8Array).slice()
    return [row.hash as string, new Float32Array(bytes.buffer)]
  }))
  function hashOf(passage: Passage) {
    let hash = hashes.get(passage)
    if (!hash) hashes.set(passage, hash = createHash('sha1').update(textOf(passage)).digest('base64url'))
    return hash
  }

  return {
    /** 아직 벡터가 없는 묶음이 든 노트들 */
    missing: (passages: Passage[]) => [...new Set(passages.filter((p) => !vectors().has(hashOf(p))).map((p) => p.page.noteId))],
    /** 노트 하나의 벡터를 지금 글에 맞춘다 */
    async update(ctx: Ctx, noteId: string, passages: Passage[], signal: AbortSignal) {
      const known = new Set(ofNote.all(noteId).map((row) => row.hash as string))
      const wanted = new Map(passages.map((passage) => [hashOf(passage), passage]))
      const fresh = [...wanted].filter(([hash]) => !known.has(hash))
      for (let i = 0; i < fresh.length; i += 100) {
        const some = fresh.slice(i, i + 100)
        const made = await ctx.gemini.embed(some.map(([, passage]) => textOf(passage)), 'document', signal)
        // 그사이 노트를 지웠으면 그만둔다
        if (!db.prepare('SELECT 1 FROM notes WHERE id = ?').get(noteId)) return
        some.forEach(([hash], n) => {
          put.run(noteId, hash, new Uint8Array(made[n].buffer, made[n].byteOffset, made[n].byteLength))
          vectors().set(hash, made[n])
        })
      }
      for (const hash of known) if (!wanted.has(hash)) drop.run(noteId, hash)
    },
    /** 뜻이 가까운 순서 */
    nearest(query: Float32Array, passages: Passage[], limit: number): Passage[] {
      return passages.flatMap((passage) => {
        const vector = vectors().get(hashOf(passage))
        if (!vector) return []
        let score = 0
        for (let i = 0; i < vector.length; i++) score += vector[i] * query[i]
        return [{ passage, score }]
      }).sort((a, b) => b.score - a.score).slice(0, limit).map(({ passage }) => passage)
    },
  }
}
