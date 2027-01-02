import { rmSync } from 'node:fs'
import { join } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import type { Sheet } from '../../shared/agent.ts'
import { MAX_PIECES, isFile, readPiece } from '../../shared/sheet.ts'
import type { Area } from '../area.ts'
import { check, isId } from '../http.ts'

const STATES = ['open', 'folded', 'side']
const isPlace = (v: any) => v === null || (Number.isFinite(v?.x) && Number.isFinite(v.y))
const isItem = (v: any) => isId(v?.id) && (
  v.tool === 'pen' || v.tool === 'marker' ? Array.isArray(v.points) : v.tool === 'text' ? typeof v.text === 'string' : v.tool === 'image' && isFile(v.file))

const PICTURES = `SELECT i.value ->> '$.file' AS file FROM sheets s, json_each(s.items) i WHERE i.value ->> '$.tool' = 'image'`
const picturesOf = (db: DatabaseSync, column: 'id' | 'noteId', value: string) =>
  db.prepare(`${PICTURES} AND s.${column} = ?`).all(value).map((row) => row.file).filter(isFile)

/** AI 필기 종이의 저장. 학생의 필기(strokes)와 섞이지 않는다. */
export const sheetArea: Area = {
  tables: `
    CREATE TABLE IF NOT EXISTS sheets (
      id TEXT PRIMARY KEY, noteId TEXT NOT NULL REFERENCES notes(id) ON DELETE CASCADE, pageId TEXT NOT NULL,
      askId TEXT, title TEXT NOT NULL, anchor TEXT NOT NULL, state TEXT NOT NULL, place TEXT,
      pieces TEXT NOT NULL, items TEXT NOT NULL, h REAL NOT NULL, at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS sheets_page ON sheets(noteId, pageId);
  `,
  routes: {
    'GET sheet/list': ({ query }, { db }) => {
      const noteId = query.get('note')
      check(isId(noteId))
      return db.prepare('SELECT * FROM sheets WHERE noteId = ? ORDER BY at').all(noteId).map((row) => ({
        ...row, ...Object.fromEntries(['anchor', 'place', 'pieces', 'items'].map((name) => [name, JSON.parse((row[name] ?? 'null') as string)])),
      }))
    },
    'POST sheet/save': ({ body: s }, { db }) => {
      check(isId(s?.id) && isId(s.noteId) && isId(s.pageId) && (s.askId === null || isId(s.askId)) && typeof s.title === 'string' && s.title.length <= 100)
      check([s.anchor?.x, s.anchor?.y, s.anchor?.w, s.anchor?.h].every(Number.isFinite) && STATES.includes(s.state) && isPlace(s.place))
      check(s.h > 0 && s.h < 100_000 && Number.isSafeInteger(s.at) && Array.isArray(s.items) && s.items.every(isItem) && Array.isArray(s.pieces) && s.pieces.length <= MAX_PIECES)
      const pieces = (s as Sheet).pieces.map(readPiece)
      check(pieces.every(Boolean))
      // 아이디가 같아도 다른 노트의 종이는 덮어쓰지 않는다.
      const { changes } = db.prepare(`INSERT INTO sheets (id, noteId, pageId, askId, title, anchor, state, place, pieces, items, h, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET title = excluded.title, anchor = excluded.anchor, state = excluded.state, place = excluded.place,
          pieces = excluded.pieces, items = excluded.items, h = excluded.h WHERE noteId = excluded.noteId AND pageId = excluded.pageId`)
        .run(s.id, s.noteId, s.pageId, s.askId, s.title, JSON.stringify(s.anchor), s.state, s.place && JSON.stringify(s.place), JSON.stringify(pieces), JSON.stringify(s.items), s.h, s.at)
      check(changes, 409)
      return {}
    },
    'POST sheet/state': ({ body }, { db }) => {
      check(isId(body?.id) && isId(body.noteId) && STATES.includes(body.state) && isPlace(body.place))
      const { changes } = db.prepare('UPDATE sheets SET state = ?, place = ? WHERE id = ? AND noteId = ?').run(body.state, body.place && JSON.stringify(body.place), body.id, body.noteId)
      return changes ? {} : undefined
    },
    'POST sheet/remove': ({ body }, { db, files }) => {
      check(isId(body?.id) && isId(body.noteId))
      const pictures = picturesOf(db, 'id', body.id)
      const { changes } = db.prepare('DELETE FROM sheets WHERE id = ? AND noteId = ?').run(body.id, body.noteId)
      if (changes) for (const name of pictures) rmSync(join(files, name), { force: true })
      return {}
    },
  },
  files: (noteId, { db }) => picturesOf(db, 'noteId', noteId),
}
