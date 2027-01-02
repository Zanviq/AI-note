import type { DatabaseSync } from 'node:sqlite'
import type { Block, Source } from '../shared/agent.ts'

/** 한 쪽에서 읽은 글을 통째로 바꾼다. 손글씨를 다시 읽어도 PDF에서 읽은 것은 남도록 source마다 따로 바꾼다. */
export function saveBlocks(db: DatabaseSync, noteId: string, pageId: string, source: Source, blocks: Block[]) {
  const put = db.prepare('INSERT INTO blocks (id, noteId, pageId, source, role, text, data, readAt) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
  db.exec('BEGIN')
  try {
    db.prepare('DELETE FROM blocks WHERE noteId = ? AND pageId = ? AND source = ?').run(noteId, pageId, source)
    for (const block of blocks) put.run(block.id, noteId, pageId, source, block.role, block.text, JSON.stringify({ ...block, noteId, pageId, source }), Date.now())
    db.exec('COMMIT')
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
}

/** 휴지통에 있는 노트는 뺀다. 위에서 아래 순서로 준다. */
export const readBlocks = (db: DatabaseSync, { noteId, pageId, ids }: { noteId?: string; pageId?: string; ids?: string[] } = {}) =>
  db.prepare(`SELECT b.data FROM blocks b JOIN notes n ON n.id = b.noteId WHERE n.trashedAt IS NULL
      AND (?1 IS NULL OR b.noteId = ?1) AND (?2 IS NULL OR b.pageId = ?2) AND (?3 IS NULL OR b.id IN (SELECT value FROM json_each(?3)))
      ORDER BY b.noteId, b.pageId, b.data ->> '$.box.y'`)
    .all(noteId ?? null, pageId ?? null, ids ? JSON.stringify(ids) : null).map((row) => JSON.parse(row.data as string) as Block)
