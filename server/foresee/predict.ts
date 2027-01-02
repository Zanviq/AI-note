import type { Ask, Block } from '../../shared/agent.ts'

/** 왜 물어볼 것 같은지. 종류마다 실제로 쓰였는지 따로 세어 점수를 고친다. */
export type Why = 'question' | 'memo' | 'stuck' | 'marked' | 'term' | 'hard'
/** tell은 점을 찍어 알려도 될 만큼 확실하다는 뜻. 나머지는 준비만 한다 */
export type Guess = { why: Why; score: number; tell: boolean; block: Block; ask: Ask; term?: string }
export type Hints = {
  /** 이 낱말을 다른 쪽에서 얼마나 썼고, 뜻을 적어 둔 곳이 있는지 */
  lookup?: (term: string) => { uses: number; defined: boolean }
  /** 이 쪽을 보면서 펜을 멈추고 있는 시간 */
  idleMs?: number
  /** 이 학생에게 이 종류의 예측이 얼마나 맞았는지. 1이 보통 */
  weights?: Partial<Record<Why, number>>
}

const MIN_CONFIDENCE = 0.5
const STUCK_MS = 90_000
const MAX_TERMS = 2
/** 준비할 점수와 알릴 점수. 규칙만 쓸 때와 모델의 확률을 섞을 때의 눈금이 다르다. bench/foresee에서 정했다. */
const RULES = { prepare: 0.3, tell: 0.6 }
const MODEL = { prepare: 0.45, tell: 0.7 }

const ASKING = /[?？]|(인가|는가|은가|던가|일까|을까|할까|될까|나요|까요|가요|는지|은지|인지|건지|더라)\s*[.…~]*$|(왜|뭐|뭔|무슨|어떻게|어디|누구)[^.]*(지|냐|야|임)\s*[.…~]*$/
const WONDER = /^(왜|어떻게|무엇|뭐|뭔|언제|어디|누가|얼마)(?![가-힣]*(든|라도))|(차이|차이점|뜻|의미|이유)\s*[.…~]*$/
const CONFUSED = /모르겠|헷갈|이해\s*(가\s*)?(안|못|x)|다시\s*보기|질문하기|물어보/i
const ANSWERED = /^(답|정답|풀이|A|a|ans)\s*[.:)]|^(→|⇒|=>|->|∴)|때문/
const EXERCISE = /(하시오|하여라|구하라|고르면|고른 것은|서술하라|설명하라)\s*[.。]?/
const UNFINISHED = /[=≈≒→⇒+\-−×·÷/(]\s*$/
const DEFINES = /(이?란|은|는)\s.+(이다|한다|말한다|뜻한다|것)\.?$|^.{1,24}\s*[:=]\s*\S/
// 낱말(english) 꼴. 교재가 새 용어를 처음 소개할 때 가장 흔한 모양이다.
const GLOSS = /([가-힣A-Za-z][가-힣A-Za-z·-]{1,15})\s*[(（]([A-Za-z][A-Za-z\s-]{2,40})[)）]/g

export const defines = (term: string, text: string) =>
  text.trimStart().startsWith(term) && DEFINES.test(text.trim().slice(term.length).replace(/^\s*[(（][^)）]*[)）]/, ''))

/** 바로 아래에 답을 이미 적어 두었는지 */
function answered(block: Block, all: Block[]) {
  const rest = block.text.split(/[?？]/).slice(1).join('').trim()
  if (rest.length >= 6) return true
  const { x, y, w, h } = block.box
  return all.some((b) => b !== block && b.source !== 'pdf' && b.box.y >= y + h * 0.5 && b.box.y <= y + h * 2.2
    && b.box.x < x + w && b.box.x + b.box.w > x && ANSWERED.test(b.text.trim()))
}

const askOf = (b: Block, box = b.box): Ask => ({ id: crypto.randomUUID(), region: { noteId: b.noteId, pageId: b.pageId, box }, blockIds: [b.id] })

/**
 * 한 쪽의 글을 보고 물어볼 만한 것을 점수(0~1)와 함께 고른다.
 * chance는 줄마다 모델이 매긴 확률이다. 없으면(키가 없거나 실패) 규칙만으로 고른다.
 */
export function predict(blocks: Block[], hints: Hints = {}, chance?: Map<string, number>): Guess[] {
  const rules = byRule(blocks, hints)
  const pass = (g: Omit<Guess, 'tell'>, score: number, line: typeof RULES): Guess[] => score >= line.prepare ? [{ ...g, score, tell: score >= line.tell }] : []
  if (!chance) return rules.flatMap((g) => pass(g, g.score, RULES))
  const named = new Map(rules.filter((g) => g.why !== 'term').map((g) => [g.block.id, g]))
  return [
    ...blocks.filter((b) => b.confidence >= MIN_CONFIDENCE).flatMap((b) => {
      const g = named.get(b.id) ?? { why: 'hard' as const, score: 0, block: b, ask: askOf(b) }
      return pass(g, 0.8 * (chance.get(b.id) ?? 0) * (hints.weights?.[g.why] ?? 1) + 0.2 * g.score, MODEL)
    }),
    // 줄 속의 낱말은 줄 단위로 묻는 모델이 답하지 못하므로 규칙을 그대로 쓴다.
    ...rules.filter((g) => g.why === 'term' && g.block.role !== 'term').flatMap((g) => pass(g, g.score, RULES)),
  ].sort((a, b) => b.score - a.score)
}

function byRule(blocks: Block[], hints: Hints): Omit<Guess, 'tell'>[] {
  const clear = blocks.filter((b) => b.text.trim() && b.confidence >= MIN_CONFIDENCE)
  const byId = new Map(clear.map((b) => [b.id, b]))
  const mine = clear.filter((b) => b.source !== 'pdf')
  const soft = clear.filter((b) => b.emphasis?.some((e) => e === 'underline' || e === 'highlight' || e === 'color'))
  const busyMarker = soft.length > Math.max(3, clear.length * 0.3) // 거의 다 칠해 두면 강조가 아니다
  const best = new Map<string, Omit<Guess, 'tell'>>()
  const add = (why: Why, score: number, block: Block, ask = askOf(block), key = block.id) => {
    score = Math.min(1, score * (hints.weights?.[why] ?? 1))
    if (score > (best.get(key)?.score ?? 0)) best.set(key, { why, score, block, ask })
  }

  for (const b of clear) {
    const text = b.text.trim()
    const strong = b.emphasis?.some((e) => e === 'star' || e === 'circle' || e === 'box' || e === 'arrow')
    const asking = b.role === 'question' || ASKING.test(text)
    if (b.source === 'pdf') {
      if (asking || EXERCISE.test(text)) add('question', strong ? 0.75 : 0.35, b)
    } else if (asking || CONFUSED.test(text) || (text.length <= 40 && WONDER.test(text))) {
      const about = b.nearBlockId ? byId.get(b.nearBlockId) : undefined
      const score = (asking ? 0.9 : 0.8) * (answered(b, clear) ? 0.3 : 1)
      add(about ? 'memo' : 'question', score, b, about && { ...askOf(b), blockIds: [b.id, about.id] })
    }
    if (strong) add('marked', 0.5, b)
    else if (soft.includes(b) && !busyMarker) add('marked', 0.3, b)
  }

  const last = mine.filter((b) => b.role === 'solution' || b.role === 'formula').sort((a, b) => a.box.y - b.box.y).at(-1)
  if (last) {
    const resting = (hints.idleMs ?? 0) >= STUCK_MS
    const cut = UNFINISHED.test(last.text)
    if (cut || resting) add('stuck', cut && resting ? 0.75 : cut ? 0.4 : 0.35, last)
  }

  const terms: Omit<Guess, 'tell'>[] = []
  const told = new Set<string>()
  for (const b of clear) {
    const found = b.role === 'term' ? [b.text.trim()] : [...b.text.matchAll(GLOSS)].map((m) => m[1])
    for (const term of found) {
      const [before, after] = b.text.split(/[(（][^)）]*[)）]/, 2)
      // '교착 상태(deadlock)는 …이다'처럼 그 자리에서 뜻을 밝히면 물을 것이 없다.
      if (b.role !== 'term' && before.trim().split(/\s+/).length <= 2 && DEFINES.test(after ?? '')) continue
      if (told.has(term) || term.length > 24 || clear.some((other) => defines(term, other.text))) continue
      told.add(term)
      const { uses, defined } = hints.lookup?.(term) ?? { uses: 0, defined: false }
      if (uses > 5 && !defined) continue // 늘 쓰는 말이면 이미 안다
      // 낱말은 누른 자리로 가리킨다. 어디 있는지 모르면 준비해도 쓸 수 없다.
      const box = b.role === 'term' ? b.box : b.words?.find((w) => w.text.includes(term.split(/\s/)[0]))?.box
      if (!box) continue
      const score = Math.min(1, (defined ? 0.5 : 0.4) * (hints.weights?.term ?? 1))
      terms.push({ why: 'term', score, block: b, term, ask: { ...askOf(b, box), at: { x: box.x + box.w / 2, y: box.y + box.h / 2 } } })
    }
  }
  return [...best.values(), ...terms.sort((a, b) => b.score - a.score).slice(0, MAX_TERMS)].sort((a, b) => b.score - a.score)
}
