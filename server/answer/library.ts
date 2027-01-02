import type { DatabaseSync } from 'node:sqlite'
import type { Block } from '../../shared/agent.ts'
import type { Box, Item, Page } from '../../src/ink.ts'

/** number는 사람이 보는 쪽 번호(1부터), version은 그 쪽을 다시 읽을 때마다 달라진다. */
export type PageInfo = { noteId: string; pageId: string; title: string; number: number; h: number; version: string }
export type Library = ReturnType<typeof createLibrary>

/** 휴지통에 없는 노트의 쪽과 거기서 읽은 글 */
export function createLibrary(db: DatabaseSync) {
  const notes = db.prepare('SELECT id, title, pages FROM notes WHERE trashedAt IS NULL ORDER BY updatedAt DESC')
  const versions = db.prepare('SELECT noteId, pageId, max(readAt) AS at, count(*) AS n FROM blocks GROUP BY noteId, pageId')
  const items = db.prepare('SELECT data FROM strokes WHERE noteId = ? AND page = ?')
  const read = db.prepare("SELECT data FROM blocks WHERE noteId = ? AND pageId = ? ORDER BY data ->> '$.box.y'")
  return {
    /** 최근에 고친 노트부터 */
    pages(): PageInfo[] {
      const version = new Map(versions.all().map((row) => [`${row.noteId}/${row.pageId}`, `${row.at}/${row.n}`]))
      return notes.all().flatMap((note) => (JSON.parse(note.pages as string) as Page[]).map((page, i) => ({
        noteId: note.id as string, pageId: page.id, title: note.title as string, number: i + 1, h: page.h,
        version: version.get(`${note.id}/${page.id}`) ?? '',
      })))
    },
    /** 쪽마다 부르므로 색인을 타는 질의를 따로 쓴다 */
    blocks: (noteId: string, pageId: string) => read.all(noteId, pageId).map((row) => JSON.parse(row.data as string) as Block),
    /** 획, 글자, 사진이 차지한 자리. 여백을 고를 때 피한다 */
    taken: (noteId: string, pageId: string): Box[] => items.all(noteId, pageId).map((row) => {
      const item = JSON.parse(row.data as string) as Item
      if (item.tool === 'image') return item
      // 글자 상자의 높이는 화면이 정하므로 글자 수로 넉넉히 어림한다
      if (item.tool === 'text') return { x: item.x, y: item.y, w: item.w, h: item.size * 1.4 * item.text.split('\n').reduce((n, line) => n + Math.ceil((line.length * item.size) / item.w || 1), 0) }
      const xs = item.points.map((p) => p[0]), ys = item.points.map((p) => p[1])
      const x = xs.reduce((a, b) => Math.min(a, b), Infinity), y = ys.reduce((a, b) => Math.min(a, b), Infinity)
      return { x, y, w: xs.reduce((a, b) => Math.max(a, b), 0) - x, h: ys.reduce((a, b) => Math.max(a, b), 0) - y }
    }),
  }
}
