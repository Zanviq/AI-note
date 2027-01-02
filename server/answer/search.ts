import type { Block } from '../../shared/agent.ts'
import type { Library, PageInfo } from './library.ts'

/** 이어진 줄 몇 개를 묶은 찾기 단위. 줄 하나는 너무 짧아 뜻이 모자라고, 쪽 전체는 PDF에서 너무 길다. */
export type Passage = { page: PageInfo; blocks: Block[] }
export type Hit = Passage & { score: number }
type Entry = Passage & { terms: Map<string, number>; length: number }

const LINES = 10
const CHARS = 600
const K1 = 1.2
const B = 0.6

// 무엇을 묻는지만 나타내고 찾을 거리는 아닌 말
const ASKING = /(무엇|뭐|뭔|어떻게|어떤|어디|언제|누가|왜|이유|알려\s*줘|설명|정리해|비교해|보여\s*줘|찾아|인가요?|일까|였지|이야|이란|란\?|해\s*줘|주세요|대해서?)/g

/** 한글은 두 글자씩, 영어와 숫자는 낱말로 나눈다. 조사가 붙거나 한 글자를 잘못 읽어도 나머지로 찾힌다. */
export function terms(text: string): string[] {
  const out: string[] = []
  for (const [word] of text.normalize('NFKC').toLowerCase().matchAll(/[가-힣]+|[a-z]+|\d+(?:\.\d+)?/g)) {
    if (!/[가-힣]/.test(word)) {
      // 영어 복수형만 맞춘다
      if (word.length > 1 || /\d/.test(word)) out.push(word.length > 3 ? word.replace(/s$/, '') : word)
    } else if (word.length === 1) out.push(word)
    else for (let i = 0; i < word.length - 1; i++) out.push(word.slice(i, i + 2))
  }
  return out
}
const queryTerms = (text: string) => {
  const kept = terms(text.replace(ASKING, ' '))
  return new Set(kept.length ? kept : terms(text))
}

/** 쪽을 찾기 단위로 나눈다. 제목 줄에서 새로 시작한다. */
export function split(page: PageInfo, blocks: Block[]): Passage[] {
  const out: Passage[] = []
  let size = 0
  for (const block of blocks) {
    const last = out.at(-1)
    if (!last || block.role === 'heading' || last.blocks.length >= LINES || size + block.text.length > CHARS) {
      out.push({ page, blocks: [block] })
      size = 0
    } else last.blocks.push(block)
    size += block.text.length
  }
  return out
}

/** 모든 노트를 메모리에서 찾는다(BM25). 바뀐 쪽만 다시 읽으므로 물을 때마다 불러도 된다. */
export function createSearch(library: Library) {
  // 최근에 고친 노트부터, 쪽 순서대로
  let pages = new Map<string, { version: string; entries: Entry[] }>()
  const seenIn = new Map<string, number>()
  let count = 0
  let total = 0

  function count1(entry: Entry, by: 1 | -1) {
    count += by
    total += by * entry.length
    for (const term of entry.terms.keys()) {
      const n = (seenIn.get(term) ?? 0) + by
      if (n) seenIn.set(term, n)
      else seenIn.delete(term)
    }
  }

  function refresh() {
    const live: typeof pages = new Map()
    for (const page of library.pages()) {
      const key = `${page.noteId}/${page.pageId}`
      const version = `${page.version}/${page.number}/${page.title}`
      const old = pages.get(key)
      if (old?.version === version) { live.set(key, old); continue }
      old?.entries.forEach((entry) => count1(entry, -1))
      let heading = ''
      const entries = split(page, library.blocks(page.noteId, page.pageId)).map((passage): Entry => {
        if (passage.blocks[0].role === 'heading') heading = passage.blocks[0].text
        const found = new Map<string, number>()
        let length = 0
        const add = (text: string, weight: number) => {
          for (const term of terms(text)) { found.set(term, (found.get(term) ?? 0) + weight); length += weight }
        }
        for (const block of passage.blocks) add(block.text, block.role === 'term' || block.role === 'heading' ? 1.5 : 1)
        add(`${page.title} ${passage.blocks[0].role === 'heading' ? '' : heading}`, 0.3)
        return { ...passage, terms: found, length }
      })
      entries.forEach((entry) => count1(entry, 1))
      live.set(key, { version, entries })
    }
    for (const [key, { entries }] of pages) {
      if (live.has(key)) continue
      entries.forEach((entry) => count1(entry, -1))
    }
    pages = live
  }

  /**
   * queries마다 따로 순위를 매겨 합친다. 여러 가지를 묻는 질문에서 한쪽만 걸리는 것을 막는다.
   * near는 질문한 노트다. 같은 노트의 것을 조금 앞세운다.
   */
  function search(queries: string[], { near, limit = 8 }: { near?: string; limit?: number } = {}): Hit[] {
    refresh()
    const average = total / count || 1
    const best = new Map<Entry, number>()
    for (const query of queries) {
      const wanted = [...queryTerms(query)].map((term) => {
        const n = seenIn.get(term) ?? 0
        return { term, idf: Math.log(1 + (count - n + 0.5) / (n + 0.5)) }
      })
      const all = wanted.reduce((sum, { idf }) => sum + idf, 0) || 1
      for (const { entries } of pages.values()) {
        for (const entry of entries) {
          let score = 0
          for (const { term, idf } of wanted) {
            const tf = entry.terms.get(term)
            if (tf) score += idf * (tf * (K1 + 1)) / (tf + K1 * (1 - B + B * entry.length / average))
          }
          if (!score) continue
          if (entry.page.noteId === near) score *= 1.15
          // 물음의 길이와 상관없이 0~2쯤이 되게 맞춰야 여러 물음의 점수를 견줄 수 있다
          best.set(entry, Math.max(best.get(entry) ?? 0, score / all))
        }
      }
    }
    return [...best].sort((a, b) => b[1] - a[1]).slice(0, limit).map(([{ page, blocks }, score]) => ({ page, blocks, score }))
  }
  /** 모든 묶음. near 노트의 것이 먼저다 */
  function all(near: string): Passage[] {
    refresh()
    const entries = [...pages.values()].flatMap((page) => page.entries)
    return [...entries.filter((e) => e.page.noteId === near), ...entries.filter((e) => e.page.noteId !== near)]
  }
  return { search, all }
}
