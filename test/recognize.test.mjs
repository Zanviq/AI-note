import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { degrees, PDFDocument, StandardFonts } from '@cantoo/pdf-lib'
import { readBlocks } from '../server/blocks.ts'
import { AiError } from '../server/gemini.ts'
import { boxOf, groupLines, splitInk } from '../server/recognize/lines.ts'
import { roleOf } from '../server/recognize/role.ts'
import { createApi } from '../server.ts'

// 손글씨 글꼴(Poor Story, OFL-1.1)을 뼈대 선으로 바꿔 만든 노트 한 쪽. 획마다 [시작 시각, x1, y1, x2, y2, …]
const sample = JSON.parse(readFileSync(new URL('data/handwriting.json', import.meta.url), 'utf8'))
const strokes = sample.strokes.map(([at, flat], i) => ({
  id: `s${i}`, page: 'a', at, tool: 'pen', color: '#000000', width: 3,
  points: Array.from({ length: flat.length / 2 }, (_, k) => [flat[k * 2], flat[k * 2 + 1], 0.5, k * 16]),
}))
const pen = (id, points, at = 1e6) => ({ id, page: 'a', at, tool: 'pen', color: '#ff0000', width: 3, points: points.map(([x, y]) => [x, y, 0.5, 0]) })
const note = (file, pages) => ({ title: '', createdAt: 1, updatedAt: 1, folderId: null, star: 0, trashedAt: null, cover: '', paper: 'line', file, pages })
const idsOf = (words) => words.flatMap(([, from, count]) => Array.from({ length: count }, (_, i) => `s${from + i}`))

function start(t, fakes) {
  const dir = mkdtempSync(join(tmpdir(), 'ai-note-'))
  const api = createApi(dir, { gemini: fakes ? { fakes } : {} })
  t.after(() => api.close())
  const { ctx } = { ctx: api.agent }
  const insert = (id, { file, pages }) => ctx.db.prepare(`INSERT INTO notes (id, title, createdAt, updatedAt, file, pages) VALUES (?, '', 1, 1, ?, ?)`).run(id, file, JSON.stringify(pages))
  const save = (items) => {
    for (const item of items) ctx.db.prepare('INSERT OR REPLACE INTO strokes (id, noteId, page, data) VALUES (?, ?, ?, ?)').run(item.id, 'n', 'a', JSON.stringify(item))
    ctx.emit('items', { noteId: 'n', pageIds: ['a'] })
  }
  return { ctx, dir, insert, save, blocks: () => readBlocks(ctx.db, { noteId: 'n' }) }
}

test('획을 줄과 낱말로 묶고, 상자는 그 획을 그대로 감싼다', () => {
  const { lines, marks } = groupLines(strokes)
  assert.equal(lines.length, sample.lines.length)
  assert.equal(marks.length, 0)
  for (const { text, words } of sample.lines) {
    const ids = idsOf(words)
    const line = lines.find((l) => l.strokes.some((s) => s.id === ids[0]))
    assert.deepEqual(line.strokes.map((s) => s.id).sort(), [...ids].sort(), text)
    splitInk(line, text).forEach((word, i) => {
      assert.deepEqual(word, { text: words[i][0], box: boxOf(idsOf([words[i]]).map((id) => strokes[id.slice(1)])) })
    })
  }
})

test('밑줄, 동그라미, 형광펜은 글자에 섞지 않는다', () => {
  const { box } = groupLines(strokes).lines[2]
  const circle = Array.from({ length: 40 }, (_, i) => [box.x + 80 + Math.cos(i / 6.2) * 95, box.y + box.h / 2 + Math.sin(i / 6.2) * 32])
  const added = [
    pen('under', Array.from({ length: 20 }, (_, i) => [box.x + (i * box.w) / 19, box.y + box.h + 5 + (i % 3)])), pen('circle', circle),
    { ...pen('glow', [[box.x, box.y + 20], [box.x + box.w, box.y + 20]]), tool: 'marker' },
  ]
  const { lines, marks } = groupLines([...strokes, ...added])
  assert.deepEqual(marks.map((m) => m.id).sort(), ['circle', 'glow', 'under'])
  assert.equal(lines.length, sample.lines.length)
})

test('아랫줄이 바짝 붙어 있어도 낱말에 그은 밑줄은 글자에 섞지 않는다', () => {
  const letter = (id, x, y, at) => pen(id, [[x, y], [x + 22, y], [x + 4, y + 26]], at)
  const row = (name, y, at) => Array.from({ length: 12 }, (_, i) => letter(`${name}${i}`, 100 + i * 30, y, at + i))
  const { lines, marks } = groupLines([...row('a', 100, 1), pen('under', [[190, 130], [312, 131]], 20), ...row('b', 138, 30)])
  assert.deepEqual([lines.map((l) => l.strokes.length), marks.map((m) => m.id)], [[12, 12], ['under']])
})

test('톡톡 두드린 점은 글자에 섞지 않고, 글에 찍은 점은 남긴다', () => {
  const { box } = groupLines(strokes).lines[2]
  const last = Math.max(...strokes.map((s) => s.at)) + 60_000
  const dot = (id, x, y, at) => pen(id, [[x, y]], at)
  const x = box.x + box.w / 2, y = box.y + box.h + 4
  const taps = [dot('t1', x, y, last), dot('t2', x, y, last + 150), dot('t3', x + 9, y - 12, last + 1400)]
  // 글자에 이어 찍은 쌍점과 마침표
  const real = [pen('l', [[box.x + box.w + 12, box.y], [box.x + box.w + 12, box.y + box.h]], last + 20_000), dot('c1', box.x + box.w + 24, box.y + 8, last + 20_100), dot('c2', box.x + box.w + 24, box.y + box.h - 4, last + 20_250)]
  const ids = groupLines([...strokes, ...taps, ...real]).lines.flatMap((l) => l.strokes.map((s) => s.id))
  assert.deepEqual(ids.filter((id) => /^[tlc]/.test(id)).sort(), ['c1', 'c2', 'l'])
})

test('글 사이에 쓴 긴 화살표와 기호의 점은 글자로 남고, 밑줄은 표시로 남는다', () => {
  const { box } = groupLines(strokes).lines[2]
  const top = 2000, em = box.h, x = 100
  const letter = (id, at, left) => pen(id, [[left, top], [left + em * 0.6, top], [left + em * 0.6, top + em * 0.8], [left, top + em * 0.8]], at)
  const row = [letter('a', 1, x), letter('b', 200, x + em), letter('c', 1000, x + em * 5), letter('d', 1200, x + em * 6)]
  const shaft = pen('shaft', [[x + em * 2, top + em * 0.4], [x + em * 4.6, top + em * 0.42]], 400)
  const head = pen('head', [[x + em * 4.3, top + em * 0.2], [x + em * 4.62, top + em * 0.42], [x + em * 4.3, top + em * 0.65]], 600)
  const ids = ({ lines }) => lines.map((l) => l.strokes.map((s) => s.id)).filter((l) => !/^s\d/.test(l[0]))
  assert.deepEqual(ids(groupLines([...strokes, ...row, shaft, head])), [['a', 'b', 'shaft', 'head', 'c', 'd']])
  const under = pen('under', [[x, top + em * 1.05], [x + em * 2, top + em * 1.05]], 1500)
  assert.deepEqual(groupLines([...strokes, ...row, under]).marks.map((m) => m.id), ['under'])
})

test('분수는 한 줄로 읽는다', () => {
  const digit = (id, x, y, at) => pen(id, [[x, y], [x + 14, y], [x + 4, y + 26]], at)
  const { lines, marks } = groupLines([digit('a', 100, 100, 1), pen('bar', [[90, 134], [130, 134]], 2), digit('b', 101, 142, 3), digit('c', 150, 121, 4), digit('d', 172, 121, 5)])
  assert.deepEqual([lines.length, marks.length], [1, 0])
})

test('키가 없어도 이 컴퓨터에서 읽고, 바뀐 줄만 다시 읽는다', async (t) => {
  const { ctx, insert, save, blocks } = start(t)
  insert('n', note(null, [{ id: 'a', h: 1414 }]))
  save([...strokes, { ...strokes[0], id: 'tutor', by: 'tutor' }])
  await ctx.jobs.flush('recognize.page', 'n/a')
  const first = blocks()
  const right = sample.lines.filter(({ text }) => first.some((b) => b.text.replaceAll(' ', '') === text.replaceAll(' ', '')))
  assert.ok(right.length >= 7, `맞은 줄 ${right.length}: ${first.map((b) => b.text)}`)
  assert.ok(!first.some((b) => b.strokeIds.includes('tutor')))

  const count = () => ctx.db.prepare('SELECT count(*) AS n FROM recognize_lines').get().n
  const before = count(), last = Math.max(...strokes.flatMap((s) => s.points.map((p) => p[1])))
  save([pen('new', [[100, last + 90], [130, last + 90], [115, last + 120]])])
  await ctx.jobs.flush('recognize.page', 'n/a')
  assert.equal(count(), before + 1)
  assert.deepEqual(blocks().filter((b) => b.strokeIds[0] !== 'new'), first)
})

test('Gemini가 다시 읽은 글로 바꾸고, 엉뚱한 줄 번호는 버린다', async (t) => {
  let calls = 0
  const { ctx, insert, save, blocks } = start(t, {
    'recognize.ink': ({ input }) => {
      calls++
      const n = Number(input[1].text.match(/\d+/)[0])
      return [...Array.from({ length: n }, (_, i) => ({ n: i + 1, text: `줄 ${i + 1}?`, role: 'question', sure: 0.9 })), { n: 99, text: '없는 줄', role: 'body', sure: 1 }]
    },
  })
  insert('n', note(null, [{ id: 'a', h: 1414 }]))
  save(strokes)
  await ctx.jobs.flush('recognize.page', 'n/a')
  await ctx.jobs.flush('recognize.ai', 'n/a')
  assert.deepEqual(blocks().map((b) => [b.text, b.role]), sample.lines.map((_, i) => [`줄 ${i + 1}?`, 'question']))
  save([])
  await ctx.jobs.flush('recognize.page', 'n/a')
  await ctx.jobs.flush('recognize.ai', 'n/a')
  assert.equal(calls, 1)
})

test('쓴 그대로의 글과 쓰려던 글을 나눠 두고, 톡톡 두드려도 다시 읽지 않는다', async (t) => {
  let calls = 0
  const { ctx, insert, save, blocks } = start(t, {
    'recognize.ink': ({ input }) => {
      calls++
      return Array.from({ length: Number(input[1].text.match(/\d+/)[0]) }, (_, i) => ({ n: i + 1, text: '너눈 누구야', meant: i ? '너눈누구야' : '너는 누구야', role: 'question', sure: 0.9 }))
    },
  })
  insert('n', note(null, [{ id: 'a', h: 1414 }]))
  save(strokes)
  await ctx.jobs.flush('recognize.page', 'n/a')
  await ctx.jobs.flush('recognize.ai', 'n/a')
  const [first, second] = blocks()
  assert.deepEqual([first.text, first.meant, second.text, second.meant], ['너눈 누구야', '너는 누구야', '너눈 누구야', undefined])
  const { box } = first
  save([0, 150].map((ms, i) => pen(`t${i}`, [[box.x + 30, box.y + 20]], 1e12 + ms)))
  await ctx.jobs.flush('recognize.page', 'n/a')
  await ctx.jobs.flush('recognize.ai', 'n/a')
  assert.equal(calls, 1)
  assert.equal(blocks()[0].text, '너눈 누구야')
})

test('Gemini가 한 줄을 거절해도 나머지 줄은 읽는다', async (t) => {
  let calls = 0
  const { ctx, insert, save, blocks } = start(t, {
    'recognize.ink': ({ input }) => {
      const n = Number(input[1].text.match(/\d+/)[0])
      // 첫 줄이 든 묶음은 언제나 거절한다
      if ([10, 5, 2].includes(n) && calls++ < 3) throw new AiError('blocked')
      if (n === 1 && calls++ === 3) throw new AiError('blocked')
      return Array.from({ length: n }, (_, i) => ({ n: i + 1, text: '읽음', role: 'body', sure: 0.9 }))
    },
  })
  insert('n', note(null, [{ id: 'a', h: 1414 }]))
  save(strokes)
  await ctx.jobs.flush('recognize.page', 'n/a')
  const first = blocks()[0].text
  await ctx.jobs.flush('recognize.ai', 'n/a')
  assert.deepEqual(blocks().map((b) => b.text), [first, ...Array(9).fill('읽음')])
})

test('손글씨 모델을 쓸 수 없으면 빠른 모델로 읽는다', async (t) => {
  for (const code of ['bad', 'busy', 'timeout']) {
    const used = []
    const { ctx, insert, save, blocks } = start(t, {
      'recognize.ink': ({ model, input }) => {
        used.push(model)
        if (model === 'read') throw new AiError(code)
        return Array.from({ length: Number(input[1].text.match(/\d+/)[0]) }, (_, i) => ({ n: i + 1, text: '읽음', role: 'body', sure: 0.9 }))
      },
    })
    insert('n', note(null, [{ id: 'a', h: 1414 }]))
    save(strokes)
    await ctx.jobs.flush('recognize.page', 'n/a')
    await ctx.jobs.flush('recognize.ai', 'n/a')
    assert.deepEqual(used, ['read', 'fast'], code)
    assert.ok(blocks().every((b) => b.text === '읽음'), code)
  }
})

test('PDF의 글자 층을 낱말 자리까지 읽는다. 돌려진 쪽도 맞는다', async (t) => {
  const { ctx, dir, insert, blocks } = start(t)
  const doc = await PDFDocument.create(), font = await doc.embedFont(StandardFonts.Helvetica)
  doc.addPage([500, 700]).drawText('Cells need energy', { x: 50, y: 600, size: 20, font })
  const turned = doc.addPage([700, 500])
  turned.setRotation(degrees(90))
  turned.drawText('sideways', { x: 50, y: 50, size: 20, font, rotate: degrees(90) })
  writeFileSync(join(dir, 'files/d.pdf'), await doc.save())
  insert('n', note('d.pdf', [{ id: 'a', h: 1400, pdf: 1 }, { id: 'b', h: 1400, pdf: 2 }]))
  ctx.emit('note', { noteId: 'n' })
  await ctx.jobs.flush('recognize.pdf', 'n')
  const [line, side] = blocks()
  assert.deepEqual(line.words.map((w) => w.text), ['Cells', 'need', 'energy'])
  const x = (50 + font.widthOfTextAtSize('Cells ', 20)) * 2, { box } = line.words[1]
  assert.ok(Math.abs(box.x - x) < 3 && Math.abs(box.w - font.widthOfTextAtSize('need', 20) * 2) < 3, JSON.stringify(box))
  assert.ok(box.y < 200 && box.y + box.h > 200 - 2, JSON.stringify(box))
  assert.equal(side.text, 'sideways')
  assert.ok(side.box.w > side.box.h * 2 && side.box.x >= 0 && side.box.x + side.box.w <= 1000, JSON.stringify(side.box))
})

test('글의 모양으로 질문과 수식을 가린다', () => {
  assert.deepEqual(['왜 하늘은 파랗지?', '값을 구하여라', 'F = ma', '세포 호흡'].map(roleOf), ['question', 'question', 'formula', 'body'])
})
