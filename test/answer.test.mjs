import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { corpus } from '../server/answer/eval/fixture.ts'
import { CASES } from '../server/answer/eval/questions.ts'
import { findSpace, locate } from '../server/answer/ground.ts'
import { answer } from '../server/answer/index.ts'
import { createLibrary } from '../server/answer/library.ts'
import { createSearch } from '../server/answer/search.ts'
import { saveBlocks } from '../server/blocks.ts'
import { background } from '../server/gemini.ts'
import { groupLines } from '../server/recognize/lines.ts'
import { createApi } from '../server.ts'

const { lines, fill } = corpus()

/** replies: 모델이 차례로 낼 답. 줄은 객체로 적고, {L:경로}는 프롬프트에 나온 그 줄의 번호로 바뀐다. */
function start(t, replies, { rate = () => 0.9, skim = () => 0, sense = {} } = {}) {
  const prompts = []
  const api = createApi(mkdtempSync(join(tmpdir(), 'ai-note-')), { gemini: { fakes: {
    answer: ({ input }) => {
      prompts.push(input)
      const reply = replies.shift()
      const text = typeof reply === 'string' ? reply : reply.map((line) => JSON.stringify(line)).join('\n')
      return text.replace(/<<(.+?)>>/g, (_, words) => input.split('\n').find((l) => /^L\d+/.test(l) && l.includes(words))?.match(/^L\d+/)[0] ?? 'L999')
    },
    'answer.skim': ({ input }) => {
      const body = JSON.parse(input)
      const lines = body.input.split('\n').filter((l) => /^#\d+/.test(l))
      return { answers: Object.fromEntries(lines.map((l, i) => [`s${i}`, { noul: skim(l) }])) }
    },
    'answer.sense': () => ({ answers: Object.fromEntries(Object.entries({ study: 1, ...sense }).map(([id, noul]) => [id, { noul }])) }),
    'answer.rate': ({ input }) => {
      const body = JSON.parse(input)
      const text = Object.fromEntries(body.input.split('\n').flatMap((l) => { const m = l.match(/^(L\d+): (.*)/); return m ? [[m[1], m[2]]] : [] }))
      return { answers: Object.fromEntries(Object.keys(body.questions).map((id) => [id, { noul: rate(text[id]) }])) }
    },
  } } })
  t.after(() => api.close())
  fill(api.agent.db)
  let n = 0
  return {
    ctx: api.agent, prompts,
    async ask(at, more = {}) {
      const [noteId, number] = at.split('/')
      const target = at.split('/')[2] ? [lines(at)[0]] : []
      const script = answer(api.agent, {
        id: `q${n++}`, region: { noteId, pageId: `p${number}`, box: target[0]?.box ?? { x: 80, y: 1000, w: 200, h: 30 } },
        blockIds: target.map((b) => b.id), ...more,
      }, AbortSignal.timeout(5000))
      const steps = []
      let step = await script.next()
      for (; !step.done; step = await script.next()) if (step.value.do !== 'status') steps.push(step.value)
      return { steps, outcome: step.value, kinds: steps.map((s) => s.do).join(' ') }
    },
  }
}
const plan = { intent: 'answer', topic: '연쇄법칙', where: 'bubble', found: 'yes' }

test('근거가 있는 쪽으로 가서 그 낱말만 짚고 돌아온다', async (t) => {
  const app = start(t, [[plan, { say: '바깥과 안쪽을 차례로 미분해요.' }, { show: '<<합성함수의 미분>>', quote: '안쪽 미분을 곱한다', style: 'underline', say: '{<<합성함수의 미분>>}에 적혀 있어요.' }]])
  const { steps, outcome, kinds } = await app.ask('calc/7/(3x²-1)^5')
  assert.equal(kinds, 'say go say mark back')
  assert.equal(steps[2].text, '4쪽에 적혀 있어요.')
  const line = lines('calc/4/합성함수')[0]
  const { box } = steps[3].region
  assert.ok(box.x > line.box.x && box.w < line.box.w && box.y === line.box.y)
  assert.equal(outcome.found, 'yes')
  assert.ok(outcome.reads.some((r) => r.noteId === 'calc' && r.pageId === 'p4'))
})

test('자료에 없는 글자나 없는 줄, 질문과 맞지 않는 줄은 짚지 않고 그 말도 하지 않는다', async (t) => {
  const show = (show, quote) => ({ show, quote, style: 'underline', say: `거짓 ${quote}` })
  const app = start(t, [[plan, { say: '답' }, show('<<합성함수의 미분>>', '자료에 없는 문장이다'), show('L999', '역시 없는 문장'), show('<<곱의 미분>>', "f'g + fg'")]], { rate: () => 0.01 })
  const { steps, outcome, kinds } = await app.ask('calc/7/(3x²-1)^5')
  assert.equal(kinds, 'say')
  assert.equal(steps[0].text, '답')
  assert.deepEqual([outcome.found, outcome.dropped.length, outcome.confidence], ['partial', 3, 0])
})

test('지어낸 쪽 번호와 줄 번호는 드러나지 않는다', async (t) => {
  const app = start(t, [[plan, { say: '87쪽과 {L999} 그리고 <<합성함수의 미분>>에 있어요. $L1$은 그대로예요.' }]], { rate: () => 0 })
  const { steps } = await app.ask('calc/7/(3x²-1)^5')
  assert.equal(steps[0].text, '그 쪽과  그리고 4쪽에 있어요. $L1$은 그대로예요.')
})

test('짚지 않고 답하면 뚜렷이 맞는 줄을 대신 짚는다', async (t) => {
  const app = start(t, [[plan, { say: '곱해요.' }]], { rate: (text) => (text.includes('합성함수의 미분') ? 0.95 : 0.1) })
  const { steps, kinds } = await app.ask('calc/7/(3x²-1)^5')
  assert.equal(kinds, 'say go mark back')
  assert.deepEqual(steps[2].region.box, lines('calc/4/합성함수')[0].box)
})

test('모자라면 다른 말로 다시 찾고, 한 번 더 찾은 뒤에는 답한다', async (t) => {
  const app = start(t, [[{ search: ['훈민정음 창제'], open: [] }], [plan, { show: '<<훈민정음>>', quote: '1443 훈민정음 창제', style: 'circle', say: '여기예요.' }]])
  const { kinds } = await app.ask('phys/4', { text: '우리 글자가 생긴 해' })
  assert.equal(kinds, 'go say mark back')
  assert.ok(!app.prompts[0].includes('1443 훈민정음'))
  assert.ok(app.prompts[1].includes('1443 훈민정음'))
})

test('자료에 없으면 먼저 밝히고, 아무 곳도 짚지 않고, 빈자리에 덧붙인다', async (t) => {
  const app = start(t, [[{ ...plan, found: 'no' }, { say: '거중기예요.' }, { show: '<<정조: 규장각>>', quote: '수원 화성 건설', style: 'underline', say: '여기' }, { add: '정약용: 거중기' }]])
  const { steps, kinds, outcome } = await app.ask('hist/5/정약용이')
  assert.equal(kinds, 'say say write')
  assert.match(steps[0].text, /자료에는 이 내용이 없어요/)
  const { box } = steps[2].region
  for (const b of lines('hist/5/')) assert.ok(b.box.y + b.box.h <= box.y || b.box.y >= box.y + box.h || b.box.x >= box.x + box.w || b.box.x + b.box.w <= box.x)
  assert.equal(outcome.found, 'no')
})

test('한 줄에 여럿을 쓰거나 LaTeX 역슬래시를 한 번만 써도 읽는다', async (t) => {
  const app = start(t, ['```json\n' + JSON.stringify(plan) + String.raw`{"say":"$\frac{1}{2} \rightarrow \nu$ 예요 {중괄호}"}{"say":"끝\n줄"}` + '\n```'], { rate: () => 0 })
  const { steps } = await app.ask('calc/7/(3x²-1)^5')
  assert.deepEqual(steps.map((s) => s.text), [String.raw`$\frac{1}{2} \rightarrow \nu$ 예요 {중괄호}`, '끝\n줄'])
})

test('물은 것을 기억하고, 준비하는 중에는 남기지 않고, 노트를 지우면 함께 지운다', async (t) => {
  const reply = () => [plan, { say: '안쪽 미분을 곱해요.' }]
  const app = start(t, [reply(), reply(), reply(), reply()], { rate: () => 0 })
  await background.run(true, () => app.ask('calc/7/(3x²-1)^5'))
  const count = () => app.ctx.db.prepare('SELECT count(*) AS n FROM answer_log').get().n
  assert.equal(count(), 0)
  await app.ask('calc/7/(3x²-1)^5')
  await app.ask('calc/7/(3x²-1)^5')
  await app.ask('calc/7', { text: '(3x²-1)^5 미분' })
  assert.match(app.prompts.at(-1), /\[여러 번 물은 개념\] 연쇄법칙\(2번\)/)
  assert.match(app.prompts.at(-1), /\[전에 물은 것\]/)
  app.ctx.db.prepare("DELETE FROM notes WHERE id = 'calc'").run()
  assert.equal(count(), 0)
})

test('자료가 많으면 벡터가 가까운 쪽을 골라 훑고, 글이 바뀌면 벡터도 맞춘다', async (t) => {
  // 가짜 벡터는 같은 글자가 많을수록 가깝다. 낱말 찾기에는 걸리지 않게 한 글자씩 띄운다.
  const app = start(t, [[plan, { say: '답' }]], { skim: (line) => (line.includes('ㅋ ㅌ ㅍ') ? 0.9 : 0), rate: () => 0 })
  const pages = Array.from({ length: 200 }, (_, i) => ({ id: `p${i}`, h: 1414 }))
  app.ctx.db.prepare("INSERT INTO notes (id, title, createdAt, updatedAt, pages) VALUES ('big', '큰 책', 0, 0, ?)").run(JSON.stringify(pages))
  const line = (i, text) => ({ ...lines('phys/1/제1법칙')[0], id: `big-${i}`, noteId: 'big', pageId: `p${i}`, text, words: undefined })
  pages.forEach((_, i) => saveBlocks(app.ctx.db, 'big', `p${i}`, 'pdf', [line(i, i === 199 ? 'ㅋ ㅌ ㅍ ㅎ ㅋ ㅌ ㅍ' : `관계없는 내용 ${i}`)]))
  const index = async () => {
    app.ctx.emit('read', { noteId: 'big', pageId: 'p0' })
    await app.ctx.jobs.flush('answer.index', 'big')
    return app.ctx.db.prepare("SELECT count(*) AS n FROM answer_vectors WHERE noteId = 'big'").get().n
  }
  assert.equal(await index(), 200)
  await app.ask('phys/4', { text: 'ㅋㅌㅍㅎ' })
  assert.match(app.prompts[0], /L\d+: ㅋ ㅌ ㅍ ㅎ/)
  saveBlocks(app.ctx.db, 'big', 'p0', 'pdf', [])
  assert.equal(await index(), 199)
})

test('없다고 말한 뒤에는 그 말을 되풀이하지 않는다', async (t) => {
  const app = start(t, [[{ ...plan, found: 'no' }, { say: '제공된 자료에는 거중기가 나오지 않아요. 거중기예요.' }]])
  const { steps } = await app.ask('hist/5/정약용이')
  assert.deepEqual(steps.map((s) => s.text), ['내 자료에는 이 내용이 없어요.', '거중기예요.'])
})

test('아직 읽지 못한 글이면 모델을 부르지 않고 알린다', async (t) => {
  const app = start(t, [])
  const { steps, outcome } = await app.ask('phys/4')
  assert.match(steps[0].text, /아직 이 글을 읽지 못했어요/)
  assert.equal(outcome.found, 'failed')
})

test('찾기만으로도 말이 같은 질문은 앞에서 찾고, 바뀐 쪽을 바로 안다', (t) => {
  const app = start(t, [])
  const { search } = createSearch(createLibrary(app.ctx.db))
  const has = (hits, id) => hits.some((hit) => hit.blocks.some((b) => b.id === id))
  const missed = CASES.filter((c) => ['direct', 'noisy'].includes(c.kind) && c.text)
    .filter((c) => !has(search([c.text], { near: c.at.split('/')[0], limit: 3 }), lines(c.gold[0].split('||')[0])[0].id))
  assert.deepEqual(missed.map((c) => c.text), [])

  const extra = { ...lines('phys/1/제1법칙')[0], id: 'new', text: '도플러 효과는 파원이 움직일 때 생긴다' }
  saveBlocks(app.ctx.db, 'phys', 'p1', 'text', [extra])
  assert.ok(has(search(['도플러 효과']), 'new'))
  app.ctx.db.prepare("UPDATE notes SET trashedAt = 1 WHERE id = 'phys'").run()
  assert.ok(!has(search(['도플러 효과']), 'new'))
})

test('옮겨 적은 글자의 자리를 찾는다', () => {
  const page = lines('calc/2/')
  const line = lines('calc/2/사잇값')[0]
  assert.deepEqual(locate(line, line.text, page), [{ block: line, box: line.box }])
  assert.equal(locate(page[0], '그 사이 값을 반드시 지난다', page)[0].block, line) // 줄 번호만 틀린 것
  assert.deepEqual(locate(line, '도함수의 부호', page), [])
  assert.deepEqual(locate(line, ' ', page), [])
  const bare = { ...line, words: undefined }
  const [{ box }] = locate(bare, '닫힌구간 [a,b]에서', page)
  assert.ok(box.x > line.box.x && box.x + box.w < line.box.x + line.box.w)
})

test('여러 줄에 걸친 문장은 뒷줄의 번호를 대도 찾는다', () => {
  const page = ['식물은 양분을 만든다. 이처럼 빛을', '이용하는 과정을 광합성이라고 한다.', '다음 문장'].map((text, i) => ({ ...lines('bio/3/')[0], id: `m${i}`, text, words: undefined }))
  const ids = (claimed, quote) => locate(page[claimed], quote, page).map((s) => s.block.id)
  assert.deepEqual(ids(1, '이처럼 빛을 이용하는 과정을 광합성이라고 한다'), ['m0', 'm1'])
  assert.deepEqual(ids(0, '이처럼 빛을 이용하는 과정을'), ['m0', 'm1'])
  assert.deepEqual(ids(2, '이처럼 빛을 이용하는 과정을'), [])
})

test('빈자리가 없으면 쓰지 않는다', () => {
  const near = { x: 100, y: 300, w: 300, h: 40 }
  const box = findSpace('짧은 글', near, 1414, [])
  assert.ok(box.y >= 340 && box.y < 420)
  assert.equal(findSpace('짧은 글', near, 1414, [{ x: 0, y: 0, w: 1000, h: 1414 }]), undefined)
})

test('방금 써서 아직 읽지 않은 글도 읽고 나서 답한다', async (t) => {
  const app = start(t, [[plan, { say: '답' }]], { rate: () => 0 })
  const { db, emit } = app.ctx
  const sample = JSON.parse(readFileSync(new URL('data/handwriting.json', import.meta.url), 'utf8'))
  const count = sample.lines[0].words.reduce((n, [, , more]) => n + more, 0)
  const strokes = sample.strokes.slice(0, count).map(([at, flat], i) => ({
    id: `s${i}`, page: 'a', at, tool: 'pen', color: '#000000', width: 3,
    points: Array.from({ length: flat.length / 2 }, (_, k) => [flat[k * 2], flat[k * 2 + 1], 0.5, k * 16]),
  }))
  db.prepare("INSERT INTO notes (id, title, createdAt, updatedAt, pages) VALUES ('new', '', 1, 1, ?)").run(JSON.stringify([{ id: 'a', h: 1414 }]))
  for (const s of strokes) db.prepare("INSERT INTO strokes (id, noteId, page, data) VALUES (?, 'new', 'a', ?)").run(s.id, JSON.stringify(s))
  emit('items', { noteId: 'new', pageIds: ['a'] })
  const { outcome } = await app.ask('new/1', { region: { noteId: 'new', pageId: 'a', box: groupLines(strokes).lines[0].box } })
  assert.equal(outcome.question.replaceAll(' ', ''), sample.lines[0].text.replaceAll(' ', ''))
})

test('짚으며 같은 말을 되풀이하지 않고, 낱말을 눌렀으면 그 줄도 짚는다', async (t) => {
  const app = start(t, [[plan, { say: '합성함수의 미분은 안쪽 미분을 곱해요.' }, { show: 'L1', quote: '안쪽 미분을 곱한다', style: 'underline', say: '합성함수의 미분은 안쪽 미분을 곱한다고 해요.' }]])
  const { box } = lines('calc/4/합성함수의')[0].words[0]
  const { steps, kinds } = await app.ask('calc/4/합성함수의', { at: { x: box.x + 5, y: box.y + 5 } })
  assert.equal(kinds, 'say mark')
  assert.equal(steps[1].region.box.y, box.y)
})

test('일부만 있으면 답부터 말하고, 없는 것은 정해진 말로 알린다', async (t) => {
  const app = start(t, [[{ ...plan, found: 'partial', lacks: '까닭' }, { say: '안쪽도 변하기 때문이에요. 까닭만 자료에 있어요.' }, { show: '<<합성함수의 미분>>', quote: '안쪽 미분을 곱한다', style: 'underline', say: '까닭만 나와 있어요.' }]])
  const { steps, kinds } = await app.ask('calc/7', { text: '왜 안쪽도 미분해?' })
  assert.equal(kinds, 'say go say mark back')
  assert.deepEqual([steps[0].text, steps[2].text], ['안쪽도 변하기 때문이에요.', '자료에는 이 사실만 있어서 까닭은 제가 보탰어요.'])
})

test('말없이 짚거나 쓰기만 한 답을 실패로 알리지 않는다', async (t) => {
  const show = { show: '<<합성함수의 미분>>', quote: '안쪽 미분을 곱한다', style: 'underline', say: '' }
  const app = start(t, [[plan, show], [plan, { add: '안쪽 미분을 곱한다' }]], { rate: (text) => (text.includes('합성함수의 미분') ? 0.5 : 0) })
  const shown = await app.ask('calc/7/(3x²-1)^5')
  assert.deepEqual([shown.kinds, shown.steps[2].text, shown.outcome.found], ['go mark say back', '여기에 적혀 있어요.', 'yes'])
  const written = await app.ask('calc/7/(3x²-1)^5')
  assert.equal(written.kinds, 'write')
  assert.notEqual(written.outcome.found, 'failed')
})

test('적힌 글이 무엇인지 물으면 읽어 주기만 하고, 짚거나 여백에 쓰지 않는다', async (t) => {
  const app = start(t, [[{ ...plan, intent: 'read', found: 'no' }, { say: "'안쪽 미분'이라고 적혀 있어요." }, { show: '<<합성함수의 미분>>', quote: '안쪽 미분을 곱한다', say: '' }, { add: '안쪽 미분의 뜻' }]], { rate: () => 0.95 })
  const { steps, kinds, outcome } = await app.ask('calc/7/(3x²-1)^5', { text: '여기 뭐라고 썼어?' })
  assert.equal(kinds, 'say')
  assert.equal(steps[0].text, "'안쪽 미분'이라고 적혀 있어요.")
  assert.equal(outcome.found, 'yes')
  const silent = start(t, [[{ ...plan, intent: 'read' }]])
  assert.equal((await silent.ask('calc/4/합성함수', { text: '읽어 줘' })).steps[0].text, `'${lines('calc/4/합성함수')[0].text}'라고 적혀 있어요.`)
})

test('인사에는 자료에 같은 글자가 있어도 그 자리에서 짧게 답한다', async (t) => {
  const app = start(t, [[{ ...plan, intent: 'chat', found: 'no' }, { say: '안녕하세요!' }, { show: '<<합성함수의 미분>>', quote: '안쪽 미분을 곱한다', style: 'underline', say: '여기' }, { add: '안녕: 인사말' }]])
  const { kinds, steps } = await app.ask('calc/7/(3x²-1)^5')
  assert.equal(kinds, 'say')
  assert.deepEqual([steps[0].text, steps[0].refs], ['안녕하세요!', undefined])
})

test('뜻만 물으면 화면을 옮기거나 긋지 않고 출처만 남긴다', async (t) => {
  const show = { show: '<<합성함수의 미분>>', quote: '안쪽 미분을 곱한다', style: 'underline', say: '' }
  const app = start(t, [[{ ...plan, intent: 'meaning' }, { say: '안쪽 미분을 곱하는 규칙이에요.' }, show], [{ ...plan, intent: 'meaning', found: 'partial' }, show, { add: '미분 규칙' }], [{ ...plan, intent: 'meaning' }, { say: '미분 규칙이에요.' }]],
    { rate: (text) => (text.includes('합성함수의 미분') ? 0.95 : 0.1) })
  const { kinds, steps, outcome } = await app.ask('calc/7/(3x²-1)^5')
  assert.equal(kinds, 'say say')
  assert.deepEqual([steps[1].text, steps[1].refs[0].pageId, outcome.found], ['', 'p4', 'yes'])
  // 말없이 여백에 쓰려 했으면 그 글을 말하고, 쓰지 않은 근거는 대신 찾아 붙이지 않는다.
  assert.deepEqual((await app.ask('calc/7/(3x²-1)^5')).steps.map((s) => s.text), ['', '미분 규칙', '자료에는 일부만 있어서 나머지는 제가 보탰어요.'])
  assert.deepEqual((await app.ask('calc/7/(3x²-1)^5')).steps.map((s) => s.text), ['미분 규칙이에요.'])
})

test('짚은 글과 똑같은 글자만 있는 줄은 근거로 삼지 않는다', async (t) => {
  const app = start(t, [[{ ...plan, intent: 'meaning' }, { say: '인사말이에요.' }], [plan, { say: '답' }, { show: '<<안녕>>', quote: '안녕', style: 'underline', say: '여기' }]])
  const put = (noteId) => {
    app.ctx.db.prepare("INSERT INTO notes (id, title, createdAt, updatedAt, pages) VALUES (?, ?, 0, 0, ?)").run(noteId, noteId, JSON.stringify([{ id: 'p1', h: 1414 }]))
    const block = { ...lines('phys/1/제1법칙')[0], id: `${noteId}-1`, noteId, pageId: 'p1', text: '안녕', role: 'body', words: undefined }
    saveBlocks(app.ctx.db, noteId, 'p1', 'ink', [block])
    return block
  }
  const block = put('hi'); put('other')
  const more = { region: { noteId: 'hi', pageId: 'p1', box: block.box }, blockIds: [block.id] }
  assert.ok((await app.ask('phys/1', more)).steps.every((s) => s.do === 'say' && !s.refs))
  assert.ok(!/^L\d+: 안녕$/m.test(app.prompts[0]))
  assert.ok((await app.ask('phys/1', { ...more, text: '왜 그래?' })).steps.every((s) => s.do === 'say' && !s.refs))
})

test('공부 물음이 아닌 글에는 자료를 건네지 않고 말만 한다. 찾아 달라고 하면 찾는다', async (t) => {
  const show = { show: '<<합성함수의 미분>>', quote: '안쪽 미분을 곱한다', style: 'underline', say: '' }
  const app = start(t, [[plan, { say: '반가워요.' }, show, { add: '인사' }], [{ ...plan, intent: 'chat' }, { say: '곱해요.' }, show], [plan, { say: '곱해요.' }, show]], { sense: { study: 0.1 } })
  const greeted = await app.ask('calc/4/합성함수')
  assert.deepEqual([greeted.kinds, greeted.outcome.quiet, greeted.outcome.intent], ['say', true, 'chat'])
  assert.ok(!app.prompts[0].includes('[목차]') && !/^## /m.test(app.prompts[0]))
  const sought = await app.ask('calc/7/여기서부터', { find: true })
  assert.deepEqual([sought.kinds, sought.outcome.quiet], ['say go mark back', false])
  // 직접 적은 물음은 거르지 않는다.
  assert.equal((await app.ask('calc/7', { text: '합성함수 미분 어디 적었지?' })).kinds, 'say go mark back')
})

test('그려야 할 물음이면 짚은 뒤 돌아와 종이를 펴고, 틀린 조각과 여백 글은 버린다', async (t) => {
  const reply = [plan, { say: '안쪽도 미분해요.' }, { show: '<<합성함수의 미분>>', quote: '안쪽 미분을 곱한다', style: 'underline', say: '' },
    { formula: 'y=u^5', why: '바깥' }, { note: '늦은 제목' }, { draw: 'plot', curves: [{ f: 'alert(1)' }], x: [0, 1] }, { draw: 'flow', nodes: ['바깥', '안쪽'], links: [[0, 1, '곱하기']] },
    { mark: '안쪽', style: 'circle' }, { mark: '없는 글자', style: 'circle' }, { add: '여백' }, ...Array.from({ length: 9 }, (_, i) => ({ write: `줄 ${i}` }))]
  const app = start(t, [reply, reply, [plan, { say: '이어서요.' }]], { sense: { calc: 0.9 } })
  const { kinds, steps, outcome } = await app.ask('calc/7/(3x²-1)^5')
  assert.equal(kinds, 'say go mark back sheet put put point put put put put')
  const [sheet, first, second, point] = steps.slice(4)
  assert.deepEqual([sheet.title, sheet.region.pageId, first.piece.kind, second.at, point.at, point.text], ['연쇄법칙', 'p7', 'formula', 1, 1, '안쪽'])
  assert.ok(steps.filter((s) => s.do === 'put').every((s) => s.sheet === sheet.id))
  assert.match(outcome.answer, /곱하기/)
})

test('말로 끝나는 물음에는 모델이 쓰려 해도 종이를 펴지 않는다', async (t) => {
  const app = start(t, [[{ ...plan, found: 'no' }, { say: '답이에요.' }, { note: '제목' }, { write: '종이 글' }, { add: '여백' }]], { sense: { how: 0.5, short: 0.9 } })
  assert.equal((await app.ask('hist/5/정약용이')).kinds, 'say say write')
})
