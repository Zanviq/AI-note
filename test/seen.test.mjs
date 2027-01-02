import assert from 'node:assert/strict'
import { beforeEach, test } from 'node:test'
import { recent, remember } from '../src/seen.ts'

const store = new Map()
globalThis.localStorage = { getItem: (key) => store.get(key) ?? null, setItem: (key, value) => store.set(key, value) }
beforeEach(() => store.clear())

test('마지막에 본 노트가 앞에 오고, 다시 본 노트는 한 번만 남는다', () => {
  remember('a', { pageId: 'a1', y: 10 })
  remember('b', { pageId: 'b1', y: 20 })
  remember('a', { pageId: 'a2', y: 30 })
  assert.deepEqual(recent().map(({ id, pageId, y }) => [id, pageId, y]), [['a', 'a2', 30], ['b', 'b1', 20]])
})

test('오래된 것은 버린다', () => {
  for (let i = 0; i < 100; i++) remember(`n${i}`, { pageId: 'p', y: 0 })
  assert.equal(recent().length, 60)
  assert.equal(recent()[0].id, 'n99')
})

test('저장된 값이 깨졌으면 본 적이 없는 것으로 친다', () => {
  for (const broken of ['{', 'null', '{"a":1}']) {
    store.set('seen', broken)
    assert.deepEqual(recent(), [])
  }
})
