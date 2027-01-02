import { readFileSync } from 'node:fs'
import type { DatabaseSync } from 'node:sqlite'
import type { Block } from '../../../shared/agent.ts'
import { saveBlocks } from '../../blocks.ts'
import { PAGE_W } from '../ground.ts'

const ROLES: Record<string, Block['role']> = { '#': 'heading', t: 'term', f: 'formula', m: 'memo', q: 'question', s: 'solution' }
const SIZE = 22

/** corpus.txt를 인식 결과와 같은 모양으로 만든다. 상자는 글자 폭을 어림해 놓는다. */
export function corpus(text = readFileSync(new URL('corpus.txt', import.meta.url), 'utf8')) {
  const pages: { noteId: string; pageId: string; title: string; number: number; blocks: Block[] }[] = []
  let note = { id: '', title: '', source: 'ink' as Block['source'] }
  for (const raw of text.split(/\r?\n/)) {
    if (!raw.trim()) continue
    if (raw.startsWith('@ ')) {
      const [id, title, source] = raw.slice(2).split(' | ')
      note = { id, title, source: source as Block['source'] }
    } else if (raw.startsWith('--- ')) {
      const number = Number(raw.slice(4))
      pages.push({ noteId: note.id, pageId: `p${number}`, title: note.title, number, blocks: [] })
    } else {
      const page = pages.at(-1)!
      const [, mark, body, emphasis] = raw.match(/^(?:([#tfmqs]) )?(.*?)(?: !(\w+))?$/)!
      const y = 90 + page.blocks.length * 80
      let x = 80
      const words = body.split(' ').map((word) => {
        const w = [...word].reduce((sum, c) => sum + (c > '\u2fff' ? SIZE : SIZE * 0.55), 0)
        const box = { x, y, w, h: 30 }
        x += w + SIZE * 0.4
        return { text: word, box }
      })
      page.blocks.push({
        id: `${note.id}-${page.number}-${page.blocks.length}`, noteId: note.id, pageId: page.pageId, source: note.source,
        role: ROLES[mark] ?? 'body', text: body, confidence: 0.9, words, box: { x: 80, y, w: Math.min(x, PAGE_W) - 80, h: 30 },
        ...(emphasis && { emphasis: [emphasis as 'circle'] }),
      })
    }
  }
  const on = (noteId: string, pageId: string) => pages.find((p) => p.noteId === noteId && p.pageId === pageId)?.blocks ?? []
  return {
    on,
    /** 'calc/4/합성함수' → 그 글자가 든 줄들. 글자를 비우면 그 쪽 전체 */
    lines(path: string): Block[] {
      const [noteId, number, ...rest] = path.split('/')
      return on(noteId, `p${number}`).filter((b) => b.text.includes(rest.join('/')))
    },
    /** 진짜 노트처럼 DB에 넣는다 */
    fill(db: DatabaseSync) {
      for (const noteId of new Set(pages.map((p) => p.noteId))) {
        const own = pages.filter((p) => p.noteId === noteId)
        db.prepare('INSERT INTO notes (id, title, createdAt, updatedAt, pages) VALUES (?, ?, 1, 1, ?)').run(noteId, own[0].title, JSON.stringify(own.map((p) => ({ id: p.pageId, h: 1414 }))))
        for (const page of own) if (page.blocks.length) saveBlocks(db, noteId, page.pageId, page.blocks[0].source, page.blocks)
      }
    },
  }
}
