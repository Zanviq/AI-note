import type { DatabaseSync } from 'node:sqlite'
import type { Habits } from '../../shared/agent.ts'
import { createHash } from 'node:crypto'
import type { Hand } from '../../src/hand/types.ts'
import type { Stroke } from '../../src/ink.ts'
import type { Area, Ctx } from '../area.ts'
import { readBlocks } from '../blocks.ts'
import { check } from '../http.ts'
import type { Mark } from './marks.ts'
import { proof, weakOf } from './proof.ts'
import { blankLesson, emphasisOf, gather, learnLine, learnPage, type Lesson } from './learn.ts'

/** 최근에 읽은 쪽부터 이만큼만 본다. 글씨는 바뀌므로 오래된 것은 덜 중요하다. */
const PAGES = 300

const memory = new WeakMap<DatabaseSync, { hand: Hand; habits: Habits }>()

/** 배운 것을 모은다. 새로 배우거나 노트가 지워지면 다시 모은다. */
function style({ db }: Ctx) {
  let known = memory.get(db)
  if (!known) {
    const taught = db.prepare('SELECT data FROM style_taught ORDER BY at DESC').all()
    const pages = db.prepare(`SELECT p.data FROM style_pages p JOIN notes n ON n.id = p.noteId WHERE n.trashedAt IS NULL ORDER BY p.at DESC LIMIT ?`).all(PAGES)
    memory.set(db, (known = gather([...taught, ...pages].map((row) => JSON.parse(row.data as string) as Lesson))))
    const weak = db.prepare('SELECT data FROM style_weak').get()
    if (weak) known.hand.weak = JSON.parse(weak.data as string)
  }
  return known
}

/** 그 학생이 평소 강조하는 방식 */
export const habits = (ctx: Ctx): Habits => style(ctx).habits

/** 학생의 글씨. 화면의 src/hand가 이것으로 쓴다. */
export const hand = (ctx: Ctx): Hand => style(ctx).hand

/** 몇 초 걸리는 일이라 필기가 잠잠해진 뒤에 한 번만 한다. */
const proofLater = (ctx: Ctx) => ctx.jobs.add('style.proof', 'hand', {}, { delay: 15_000, priority: -1 })

const isStroke = (s: any): s is Stroke =>
  s && typeof s.id === 'string' && Number.isFinite(s.at) && Number.isFinite(s.width) && typeof s.color === 'string' && (s.tool === 'pen' || s.tool === 'marker')
  && Array.isArray(s.points) && s.points.length > 0 && s.points.length < 5000 && s.points.every((p: any) => Array.isArray(p) && p.length === 4 && p.every(Number.isFinite))

export const styleArea: Area = {
  tables: `
    CREATE TABLE IF NOT EXISTS style_pages (
      noteId TEXT NOT NULL REFERENCES notes(id) ON DELETE CASCADE, pageId TEXT NOT NULL, at INTEGER NOT NULL, data TEXT NOT NULL,
      PRIMARY KEY (noteId, pageId)
    );
    CREATE TABLE IF NOT EXISTS style_taught (text TEXT PRIMARY KEY, at INTEGER NOT NULL, data TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS style_weak (id INTEGER PRIMARY KEY CHECK (id = 1), ofHand TEXT NOT NULL, data TEXT NOT NULL);
  `,
  jobs: {
    'style.learn': {
      async run({ noteId, pageId }, ctx, signal) {
        const blocks = readBlocks(ctx.db, { noteId, pageId })
        const strokes = ctx.db.prepare(`SELECT data FROM strokes WHERE noteId = ? AND page = ? AND data ->> '$.tool' IN ('pen', 'marker')`)
          .all(noteId, pageId).map((row) => JSON.parse(row.data as string)).filter(isStroke)
        const marks: Mark[] = []
        const lesson = await learnPage(blocks, strokes, signal, marks)
        await proof(lesson)
        // 답을 만들 때 학생이 중요하게 본 곳을 알 수 있게 읽은 글에도 적는다. 표시를 지웠으면 함께 지운다.
        const put = ctx.db.prepare(`UPDATE blocks SET data = CASE WHEN $list IS NULL THEN json_remove(data, '$.emphasis') ELSE json_set(data, '$.emphasis', json($list)) END WHERE id = $id`)
        const found = emphasisOf(blocks, strokes, marks)
        for (const block of blocks) {
          const list = JSON.stringify([...found.get(block.id)!].sort())
          if (list !== JSON.stringify(block.emphasis ?? [])) put.run({ $list: list === '[]' ? null : list, $id: block.id })
        }
        // 배우는 사이에 노트가 지워졌으면 넣지 않는다.
        ctx.db.prepare(`INSERT INTO style_pages (noteId, pageId, at, data) SELECT id, ?, ?, ? FROM notes WHERE id = ?
          ON CONFLICT (noteId, pageId) DO UPDATE SET at = excluded.at, data = excluded.data`).run(pageId, Date.now(), JSON.stringify(lesson), noteId)
        memory.delete(ctx.db)
        if (Object.keys(lesson.parts).length) proofLater(ctx)
      },
    },
    /** 지금까지 배운 글씨로 자주 쓰는 글자를 다 써 보고, 다르게 읽히는 글자를 적어 둔다. */
    'style.proof': {
      async run(_payload, ctx, signal) {
        const now = hand(ctx), { chars, parts, places } = now
        const of = createHash('sha1').update(JSON.stringify([chars, parts, places])).digest('hex')
        if (ctx.db.prepare('SELECT 1 FROM style_weak WHERE ofHand = ?').get(of)) return
        const weak = Object.keys(parts).length ? await weakOf(now, signal) : {}
        ctx.db.prepare('INSERT OR REPLACE INTO style_weak (id, ofHand, data) VALUES (1, ?, ?)').run(of, JSON.stringify(weak))
        memory.delete(ctx.db)
      },
    },
  },
  routes: {
    'GET style/hand': (_call, ctx) => hand(ctx),
    'GET style/habits': (_call, ctx) => habits(ctx),
    /** 보여 준 문장을 따라 쓴 획에서 바로 배운다. 글을 이미 알므로 AI가 필요 없다. */
    'POST style/teach': async ({ body }, ctx) => {
      check(typeof body?.text === 'string' && body.text.trim() && body.text.length <= 60 && Array.isArray(body.strokes) && body.strokes.length <= 400 && body.strokes.every(isStroke))
      const lesson = blankLesson(), text = body.text.normalize('NFC').trim()
      learnLine(lesson, text, body.strokes.toSorted((a: Stroke, b: Stroke) => a.at - b.at), true)
      const learned = Object.keys(lesson.chars).length, asked = new Set(text.replace(/\s/g, '')).size
      if (learned * 2 >= asked) {
        await proof(lesson)
        ctx.db.prepare('INSERT OR REPLACE INTO style_taught (text, at, data) VALUES (?, ?, ?)').run(text, Date.now(), JSON.stringify(lesson))
        memory.delete(ctx.db)
        proofLater(ctx)
      }
      return { ok: learned * 2 >= asked, learned, asked }
    },
    /** 알려 준 글씨만 지운다. 노트에서 배운 것은 그대로다. */
    'POST style/forget': (_call, ctx) => {
      ctx.db.exec('DELETE FROM style_taught')
      memory.delete(ctx.db)
      return {}
    },
  },
  on: {
    read: ({ noteId, pageId }, ctx) => ctx.jobs.add('style.learn', `${noteId}/${pageId}`, { noteId, pageId }, { delay: 3000, noteId }),
    note: (_event, ctx) => { memory.delete(ctx.db) },
  },
}
