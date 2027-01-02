/** AI 필기 종이에 올리는 조각을 확인한다. 모델이 만든 것이므로 그대로 믿지 않는다. 서버와 화면이 함께 쓴다. */
import type { Dir8, Piece, Place9 } from './agent.ts'

/** 종이 한 장에 올리는 조각의 수 */
export const MAX_PIECES = 6

/** 올린 파일의 이름 */
export const isFile = (v: unknown): v is string => typeof v === 'string' && /^[\w-]{1,64}\.(pdf|png|jpg|webp|gif)$/.test(v)

const text = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '')
const list = (v: unknown, max: number): any[] => (Array.isArray(v) ? v.slice(0, max) : [])
const isIndex = (v: unknown, length: number): v is number => Number.isInteger(v) && (v as number) >= 0 && (v as number) < length

/** 모델은 "오른쪽 위"처럼 우리말로, 프로그램은 'top-right'처럼 적는다. 둘 다 [가로, 세로]로 읽는다. */
function way(v: unknown): [number, number] {
  const word = String(v)
  return [/왼|left/.test(word) ? -1 : /오른|right/.test(word) ? 1 : 0, /위|top|up/.test(word) ? -1 : /아래|bottom|down/.test(word) ? 1 : 0]
}
const PLACES: Place9[] = ['top-left', 'top', 'top-right', 'left', 'center', 'right', 'bottom-left', 'bottom', 'bottom-right']
const DIRS: (Dir8 | null)[] = ['up-left', 'up', 'up-right', 'left', null, 'right', 'down-left', 'down', 'down-right']
const pick = <T>(from: T[], v: unknown) => {
  const [x, y] = way(v)
  return from[(y + 1) * 3 + x + 1]
}

/** 모양이 맞는 조각이면 쓸 수 있게 다듬어 주고, 쓸 수 없으면 undefined. */
export function readPiece(v: any): Piece | undefined {
  switch (v?.kind) {
    case 'text': {
      const said = text(v.text, 600)
      return said ? { kind: 'text', text: said } : undefined
    }
    case 'formula': {
      const latex = text(v.latex, 600), why = text(v.why, 60)
      return latex ? { kind: 'formula', latex, ...(why && { why }) } : undefined
    }
    case 'flow': {
      const nodes = list(v.nodes, 8).map((n) => text(n, 60))
      const links = list(v.links, 12).filter((l) => isIndex(l?.[0], nodes.length) && isIndex(l?.[1], nodes.length) && l[0] !== l[1])
        .map((l): [number, number, string?] => (text(l[2], 40) ? [l[0], l[1], text(l[2], 40)] : [l[0], l[1]]))
      return nodes.length > 1 && nodes.every(Boolean) ? { kind: 'flow', nodes, links } : undefined
    }
    case 'lanes': {
      const who = list(v.who, 4).map((n) => text(n, 30))
      const sends = list(v.sends, 10).filter((s) => isIndex(s?.[0], who.length) && isIndex(s?.[1], who.length) && s[0] !== s[1])
        .map((s): [number, number, string] => [s[0], s[1], text(s[2], 60)])
      return who.length > 1 && who.every(Boolean) && sends.length ? { kind: 'lanes', who, sends } : undefined
    }
    case 'plot': return readPlot(v)
    case 'table': {
      const head = list(v.head, 6).map((c) => text(c, 60))
      const rows = list(v.rows, 10).filter(Array.isArray).map((row) => head.map((_, i) => text(row[i], 120)))
      return head.length > 1 && head.some(Boolean) && rows.length ? { kind: 'table', head, rows } : undefined
    }
    case 'scene': {
      const things = list(v.things, 6).filter((t) => text(t?.id, 30) && ['circle', 'box', 'ground', 'wave'].includes(t.shape)).map((t) => ({
        id: text(t.id, 30), shape: t.shape as 'circle', place: pick(PLACES, t.place),
        size: (/작|^s/.test(t.size) ? 's' : /크|큰|^l/.test(t.size) ? 'l' : 'm') as 's' | 'm' | 'l',
      }))
      const arrows = list(v.arrows, 8).flatMap((a) => {
        const from = text(a?.from, 30), toward = pick(DIRS, a?.toward)
        return toward && things.some((t) => t.id === from) ? [{ from, toward, label: text(a.label, 40) }] : []
      })
      return things.length ? { kind: 'scene', things, arrows } : undefined
    }
    case 'image': {
      const caption = text(v.caption, 120)
      return caption ? { kind: 'image', caption } : undefined
    }
  }
}

function readPlot(v: any): Piece | undefined {
  const [from, to] = list(v.x, 2)
  if (!Number.isFinite(from) || !Number.isFinite(to) || from >= to) return
  const curves = list(v.curves, 4).flatMap((c) => {
    const f = text(c?.f, 200), label = text(c?.label, 40), run = compile(f)
    return run && samples(run, from, to).length ? [{ f, run, ...(label && { label }) }] : []
  })
  if (!curves.length) return
  // 점은 곡선 위에 있어야 한다. 모델이 적은 높이가 어긋나면 가장 가까운 곡선 위로 옮긴다.
  const points = list(v.points, 8).flatMap((p) => {
    if (!Number.isFinite(p?.x) || !Number.isFinite(p.y) || p.x < from || p.x > to) return []
    const [y] = curves.map((c) => c.run(p.x)).filter(Number.isFinite).sort((a, b) => Math.abs(a - p.y) - Math.abs(b - p.y))
    return y === undefined ? [] : [{ x: p.x as number, y, label: text(p.label, 40) }]
  })
  return { kind: 'plot', x: [from, to], curves: curves.map(({ run, ...c }) => c), ...(points.length && { points }) }
}

/** 그래프로 이을 점들. 값이 없는 곳(1/x의 0)은 빠진다. */
export const samples = (f: (x: number) => number, from: number, to: number, n = 160) =>
  Array.from({ length: n + 1 }, (_, i) => from + ((to - from) * i) / n).map((x) => [x, f(x)] as const).filter(([, y]) => Number.isFinite(y))

/** 답변 모델이 쓴 한 줄({"draw":"flow",…}, {"write":…}, {"formula":…}, {"image":…,"caption":…})을 조각으로 바꾼다. */
export const pieceOf = (line: any): Piece | undefined =>
  readPiece(line?.draw !== undefined ? { ...line, kind: line.draw }
    : line?.write !== undefined ? { kind: 'text', text: line.write }
      : line?.formula !== undefined ? { kind: 'formula', latex: line.formula, why: line.why }
        : line?.image !== undefined ? { kind: 'image', caption: line.caption } : undefined)

const CALLS: Record<string, (x: number) => number> = {
  abs: Math.abs, sqrt: Math.sqrt, sin: Math.sin, cos: Math.cos, tan: Math.tan, exp: Math.exp, log: Math.log, ln: Math.log,
}
type Run = (x: number) => number

/** x의 식을 읽어 계산하는 함수를 준다. 모르는 것이 하나라도 있으면 undefined. eval을 쓰지 않는다. 3x처럼 곱하기를 빼고 써도 읽는다. */
export function compile(source: string): Run | undefined {
  const words = source.toLowerCase().replaceAll('**', '^').match(/\d+\.?\d*|\.\d+|[a-z]+|\S/g) ?? []
  let at = 0
  const take = (word: string) => words[at] === word && ++at > 0
  const need = (run: Run | undefined): Run => {
    if (!run) throw new SyntaxError(source)
    return run
  }
  function sum(): Run {
    let left = product()
    for (;;) {
      const a = left
      if (take('+')) { const b = product(); left = (x) => a(x) + b(x) }
      else if (take('-')) { const b = product(); left = (x) => a(x) - b(x) }
      else return left
    }
  }
  function product(): Run {
    let left = signed()
    for (;;) {
      const a = left
      if (take('*')) { const b = signed(); left = (x) => a(x) * b(x) }
      else if (take('/')) { const b = signed(); left = (x) => a(x) / b(x) }
      else if (/^[a-z(]/.test(words[at] ?? '')) { const b = power(); left = (x) => a(x) * b(x) }
      else return left
    }
  }
  /** -x^2는 -(x^2)이다. */
  function signed(): Run {
    if (take('-')) { const a = signed(); return (x) => -a(x) }
    return take('+') ? signed() : power()
  }
  function power(): Run {
    const a = atom()
    if (!take('^')) return a
    const b = signed()
    return (x) => a(x) ** b(x)
  }
  function atom(): Run {
    const word = words[at++]
    if (word === '(') {
      const inner = sum()
      return need(take(')') ? inner : undefined)
    }
    if (word === 'x') return (x) => x
    if (word === 'pi' || word === 'e') return () => (word === 'e' ? Math.E : Math.PI)
    if (/^[\d.]/.test(word ?? '') && Number.isFinite(Number(word))) return () => Number(word)
    if (!word || !Object.hasOwn(CALLS, word) || words[at] !== '(') throw new SyntaxError(source)
    const call = CALLS[word], inner = atom()
    return (x) => call(inner(x))
  }
  try {
    const run = sum()
    return at === words.length ? run : undefined
  } catch {
    return undefined
  }
}
