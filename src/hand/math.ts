import { fit, frame } from './hangul.ts'
import type { Dot, Ink } from './types.ts'

/** 수식의 한 덩이. 좌표는 글자와 같다(높이 100, 가로줄 가운데가 AXIS). */
export type Node = { ink: Ink; w: number; top: number; bottom: number; /** 줄을 바꿔도 되는 기호로 시작하는지 */ relation?: boolean }
type Kind = 'plain' | 'op' | 'big' | 'open'
type Atom = Node & { kind: Kind; limits?: boolean }
export type Write = (char: string) => { ink: Ink; w: number } | undefined

const AXIS = 55
const GREEK = 'alpha α beta β gamma γ delta δ epsilon ε varepsilon ε zeta ζ eta η theta θ vartheta θ iota ι kappa κ lambda λ mu μ nu ν xi ξ pi π rho ρ varrho ρ sigma σ varsigma σ tau τ upsilon υ phi φ varphi φ chi χ psi ψ omega ω Gamma Γ Delta Δ Theta Θ Lambda Λ Xi Ξ Pi ∏ Sigma ∑ Phi Φ Psi Ψ Omega Ω hbar ℏ ell ℓ partial ∂ nabla ∇ infty ∞ prime ′ degree ° circ ° emptyset ∅ varnothing ∅ forall ∀ exists ∃ neg ¬ lnot ¬ angle ∠ star * ast * bullet • ldots … dots … cdots … therefore ∴ because ∵ checkmark ✓ triangle △ square □ backslash \\ vert | Vert ∥ lvert | rvert | mid | langle < rangle > lbrace { rbrace } bigstar ★'
const OPS = 'times × div ÷ cdot · pm ± mp ∓ leq ≤ le ≤ geq ≥ ge ≥ neq ≠ ne ≠ approx ≈ simeq ≈ cong ≈ equiv ≡ sim ∼ propto ∝ to → rightarrow → longrightarrow → leftarrow ← gets ← leftrightarrow ↔ Rightarrow ⇒ implies ⇒ Leftrightarrow ⇔ iff ⇔ uparrow ↑ downarrow ↓ in ∈ notin ∉ subset ⊂ supset ⊃ subseteq ⊆ cup ∪ cap ∩ land ∧ wedge ∧ lor ∨ vee ∨ perp ⊥ parallel ∥ ll < gg > lt < gt >'
const pairs = (list: string) => {
  const words = list.split(' ')
  return new Map(words.flatMap((name, i) => (i % 2 ? [] : [[name, words[i + 1]] as const])))
}
const SYMBOL = pairs(GREEK), OPERATOR = pairs(OPS)
const BIG = new Map([['sum', '∑'], ['prod', '∏'], ['int', '∫'], ['oint', '∮'], ['iint', '∫∫'], ['bigcup', '∪'], ['bigcap', '∩']])
const NAMES = new Set('sin cos tan cot sec csc sinh cosh tanh arcsin arccos arctan log ln exp det dim ker gcd deg Pr min max sup inf lim arg mod'.split(' '))
const LIMITS = new Set(['lim', 'min', 'max', 'sup', 'inf'])
const TEXT = new Set(['text', 'mathrm', 'textbf', 'mathbf', 'mathit', 'mathsf', 'mathbb', 'mathcal', 'operatorname', 'boldsymbol', 'textit', 'bm'])
const SPACE: Record<string, number> = { ',': 8, ':': 12, ';': 16, '!': 0, ' ': 24, quad: 60, qquad: 110 }
const SKIP = new Set(['displaystyle', 'textstyle', 'limits', 'nolimits', 'mathstrut', 'big', 'Big', 'bigg', 'Bigg', 'bigl', 'bigr', 'Bigl', 'Bigr', 'nonumber', 'hline'])
const RELATION = /^[=<>≤≥≠≈≡∼∝→←↔⇒⇔∈∉⊂⊃⊆⊥∥]$/

const moved = (ink: Ink, dx: number, dy: number, k = 1): Ink => ink.map((line) => line.map(([x, y, p, ms]): Dot => [x * k + dx, y * k + dy, p, ms]))
const line = (x0: number, y0: number, x1: number, y1: number): Dot[] =>
  Array.from({ length: 9 }, (_, i) => [x0 + ((x1 - x0) * i) / 8, y0 + ((y1 - y0) * i) / 8 + Math.sin(i * 0.9) * 0.8, -1, 0])
const shift = <T extends Node>(node: T, dx: number, dy: number, k = 1): T =>
  ({ ...node, ink: moved(node.ink, dx, dy, k), w: node.w * k, top: node.top * k + dy, bottom: node.bottom * k + dy })
const empty = (w = 0): Atom => ({ ink: [], w, top: 40, bottom: 92, kind: 'plain' })

/** LaTeX을 글자와 같은 획으로 바꾼다. 줄을 바꿀 수 있는 자리에서 나눈 덩이들을 줄마다 준다. */
export function mathNodes(latex: string, write: Write, missing: Set<string>): Node[][] {
  const tokens = latex.replace(/\$|\\displaystyle/g, '').match(/\\[a-zA-Z]+\*?|\\[^a-zA-Z]|\s+|[\s\S]/gu)?.filter((t) => t.trim()) ?? []
  let at = 0

  const sign = (char: string, kind: Kind = 'plain'): Atom => {
    const found = write(char)
    if (!found) missing.add(char)
    if (!found || !found.ink.length) return empty(20)
    const { y, h } = frame(found.ink)
    return { ink: found.ink, w: found.w, top: y, bottom: y + h, kind }
  }
  const word = (text: string) => row([...text].map((c) => (c === ' ' ? empty(24) : sign(c))), 10)

  function row(list: Atom[], gap = 10): Atom {
    const ink: Ink = []
    let x = 0, top = Infinity, bottom = -Infinity
    list.forEach((atom, i) => {
      const before = list[i - 1]
      // 앞에 아무것도 없거나 기호가 있으면 부호다. 바짝 붙인다.
      const binary = atom.kind === 'op' && before && before.kind !== 'op' && before.kind !== 'open'
      if (before) x += binary || (before.kind === 'op' && before.w && i > 1) ? 15 : gap
      ink.push(...moved(atom.ink, x, 0))
      x += atom.w
      top = Math.min(top, atom.top)
      bottom = Math.max(bottom, atom.bottom)
    })
    return list.length ? { ink, w: x, top, bottom, kind: 'plain' } : empty()
  }

  function fraction(up: Atom, down: Atom, bar = true): Atom {
    const k = 0.82, a = shift(up, 0, 0, k), b = shift(down, 0, 0, k), w = Math.max(a.w, b.w) + 14
    const top = shift(a, (w - a.w) / 2, AXIS - 10 - a.bottom), low = shift(b, (w - b.w) / 2, AXIS + 11 - b.top)
    return { ink: [...top.ink, ...(bar ? [line(0, AXIS, w, AXIS)] : []), ...low.ink], w, top: top.top, bottom: low.bottom, kind: 'plain' }
  }

  function root(body: Atom, index?: Atom): Atom {
    const top = body.top - 13, low = Math.max(body.bottom, top + 50), h = low - top, x = index ? Math.max(0, index.w * 0.5 - 8) : 0
    const hook: Dot[] = [[x, low - h * 0.38, -1, 0], [x + 7, low - h * 0.44, -1, 0], ...line(x + 8, low - h * 0.42, x + 16, low), ...line(x + 16, low, x + 27, top), ...line(x + 27, top, x + 36 + body.w, top)]
    const small = index ? shift(index, 0, low - h * 0.5 - index.bottom * 0.5, 0.5) : undefined
    return { ink: [...(small?.ink ?? []), hook, ...moved(body.ink, x + 31, 0)], w: x + 38 + body.w, top: Math.min(top, small?.top ?? top), bottom: low, kind: 'plain' }
  }

  /** 괄호를 내용의 높이만큼 늘인다. */
  function fence(name: string, body: Atom): Atom {
    if (!name || name === '.') return empty()
    const mark = sign(name, 'plain')
    const top = Math.min(body.top - 5, mark.top), bottom = Math.max(body.bottom + 5, mark.bottom)
    return { ...mark, ink: fit(mark.ink, frame(mark.ink), { x: 0, y: top, w: mark.w, h: bottom - top }), top, bottom }
  }

  function over(body: Atom, name: string): Atom {
    const y = body.top - 15, w = body.w, mid = w / 2
    const marks: Record<string, Ink> = {
      vec: [line(0, y, Math.max(w, 24), y), [[Math.max(w, 24) - 8, y - 7, -1, 0], [Math.max(w, 24), y, -1, 0], [Math.max(w, 24) - 8, y + 7, -1, 0]]],
      hat: [[...line(mid - 10, y + 3, mid, y - 7), ...line(mid, y - 7, mid + 10, y + 3)]],
      dot: [[[mid, y, -1, 0], [mid + 1, y + 3, -1, 0]]], ddot: [[[mid - 6, y, -1, 0], [mid - 5, y + 3, -1, 0]], [[mid + 6, y, -1, 0], [mid + 7, y + 3, -1, 0]]],
      tilde: [[[mid - 12, y + 2, -1, 0], [mid - 6, y - 5, -1, 0], [mid, y - 1, -1, 0], [mid + 6, y + 2, -1, 0], [mid + 12, y - 5, -1, 0]]],
      underline: [line(0, body.bottom + 9, w, body.bottom + 9)],
    }
    const mark = marks[name.replace('overrightarrow', 'vec').replace('wide', '')] ?? [line(0, y, Math.max(w, 18), y)]
    return { ...body, ink: [...body.ink, ...mark], top: name === 'underline' ? body.top : y - 7, bottom: name === 'underline' ? body.bottom + 9 : body.bottom }
  }

  function grid(name: string): Atom {
    const rows: Atom[][] = [[]]
    if (name === 'array' && tokens[at] === '{') group()
    let cell: Atom[] = []
    const close = () => { rows.at(-1)!.push(row(cell)); cell = [] }
    while (at < tokens.length && tokens[at] !== '\\end') {
      if (tokens[at] === '&') { at++; close() }
      else if (tokens[at] === '\\\\') { at++; close(); rows.push([]) }
      else cell = sequence(cell)
    }
    at++
    rawGroup()
    if (cell.length || rows.at(-1)!.length) close()
    const used = rows.filter((r) => r.length)
    const widths = used.reduce<number[]>((all, r) => r.map((c, i) => Math.max(c.w, all[i] ?? 0)).concat(all.slice(r.length)), [])
    const aligned = /align|split|gather/.test(name)
    const ink: Ink = []
    let y = 0
    for (const r of used) {
      const top = Math.min(...r.map((c) => c.top)), bottom = Math.max(...r.map((c) => c.bottom))
      let x = 0
      r.forEach((c, i) => {
        const room = widths[i] - c.w
        ink.push(...moved(c.ink, x + (name === 'cases' ? 0 : aligned ? (i % 2 ? 0 : room) : room / 2), y - top))
        x += widths[i] + (aligned ? 10 : 30)
      })
      y += bottom - top + 24
    }
    y -= 24
    const body: Atom = { ink: moved(ink, 0, AXIS - y / 2), w: widths.reduce((a, b) => a + b, 0) + (widths.length - 1) * (aligned ? 10 : 30), top: AXIS - y / 2, bottom: AXIS + y / 2, kind: 'plain' }
    const [l, r] = ({ cases: '{.', pmatrix: '()', bmatrix: '[]', vmatrix: '||', Bmatrix: '{}' } as Record<string, string>)[name] ?? '..'
    return row([fence(l, body), body, fence(r, body)], 5)
  }

  function rawGroup() {
    if (tokens[at] !== '{') return tokens[at++] ?? ''
    let text = '', depth = 0
    do {
      const t = tokens[at++]
      if (t === '{' && depth++ === 0) continue
      if (t === '}' && --depth === 0) break
      text += t
    } while (at < tokens.length)
    return text
  }
  /** \text{} 안은 띄어쓰기가 뜻이 있으므로 원문에서 다시 읽는다. */
  const spaced = [...latex.matchAll(/\\(?:text\w*|mathrm|operatorname)\s*\{([^{}]*)\}/g)].map((m) => m[1])
  function textGroup() {
    const raw = rawGroup(), i = spaced.findIndex((s) => s.replace(/\s/g, '') === raw)
    return i < 0 ? raw : spaced.splice(i, 1)[0]
  }

  function group(): Atom {
    if (tokens[at] !== '{') return atom() ?? empty()
    at++
    let list: Atom[] = []
    while (at < tokens.length && tokens[at] !== '}') list = sequence(list)
    at++
    return row(list)
  }

  function atom(): Atom | undefined {
    const token = tokens[at++]
    if (token === undefined) return
    if (token === '{') { at--; return group() }
    if (token[0] !== '\\') return /[+\-−=<>≤≥≠≈×÷±→⇒]/.test(token) ? sign(token, 'op') : '([{'.includes(token) ? sign(token, 'open') : token === '}' ? undefined : sign(token)
    const name = token.slice(1).replace('*', '')
    if (Object.hasOwn(SPACE, name)) return empty(SPACE[name])
    if (name === '{' || name === '}' || '%$#&_'.includes(name)) return sign(name, name === '{' ? 'open' : 'plain')
    if (name === '|') return sign('∥')
    if (SYMBOL.has(name)) return sign(SYMBOL.get(name)!)
    if (OPERATOR.has(name)) return sign(OPERATOR.get(name)!, 'op')
    if (BIG.has(name)) {
      const marks = row([...BIG.get(name)!].map((c) => sign(c)), -4), k = 1.45
      return { ...shift(marks, 0, AXIS - ((marks.top + marks.bottom) / 2) * k, k), kind: 'big', limits: !name.includes('int') }
    }
    if (NAMES.has(name)) return { ...word(name), kind: LIMITS.has(name) ? 'big' : 'plain', limits: LIMITS.has(name) }
    if (TEXT.has(name)) return word(textGroup())
    if (/^[dtc]?frac$/.test(name)) return fraction(group(), group())
    if (/^[dt]?binom$/.test(name)) {
      const body = fraction(group(), group(), false)
      return row([fence('(', body), body, fence(')', body)], 4)
    }
    if (name === 'sqrt') {
      if (tokens[at] !== '[') return root(group())
      at++
      const index: Atom[] = []
      while (at < tokens.length && tokens[at] !== ']') index.push(atom() ?? empty())
      at++
      return root(group(), row(index))
    }
    if (/^(bar|overline|vec|overrightarrow|hat|widehat|tilde|widetilde|dot|ddot|underline)$/.test(name)) return over(group(), name)
    if (/^x(long)?(right|left)arrow$/.test(name)) {
      const label = shift(group(), 0, 0, 0.6), w = Math.max(70, label.w + 30), tip = name.includes('right') ? w : 0, back = tip ? -12 : 12
      const head: Dot[] = [[tip + back, AXIS - 10, -1, 0], [tip, AXIS, -1, 0], [tip + back, AXIS + 10, -1, 0]]
      const over = shift(label, (w - label.w) / 2, AXIS - 16 - label.bottom)
      return { ink: [line(0, AXIS, w, AXIS), head, ...over.ink], w, top: Math.min(AXIS - 12, over.top), bottom: AXIS + 12, kind: 'op' }
    }
    if (name === 'left') {
      const open = delimiter()
      let list: Atom[] = []
      while (at < tokens.length && tokens[at] !== '\\right') list = sequence(list)
      at++
      const body = row(list), close = delimiter()
      return row([fence(open, body), body, fence(close, body)], 5)
    }
    if (name === 'begin') return grid(rawGroup().replace('*', ''))
    if (name === 'not') return sign('≠', (at++, 'op'))
    if (name === 'boxed') {
      const body = group(), [l, t, r, b] = [0, body.top - 10, body.w + 20, body.bottom + 10]
      return { ink: [...moved(body.ink, 10, 0), [...line(l, t, l, b), ...line(l, b, r, b), ...line(r, b, r, t), ...line(r, t, l, t)]], w: r, top: t, bottom: b, kind: 'plain' }
    }
    if (SKIP.has(name) || name === '\\') return empty()
    missing.add(token)
    return word(name)
  }

  function delimiter() {
    const t = tokens[at++] ?? '.'
    return t[0] === '\\' ? SYMBOL.get(t.slice(1)) ?? (t === '\\|' ? '∥' : t.slice(1)) : t
  }

  /** 첨자가 붙은 한 덩이를 읽어 목록에 더한다. */
  function sequence(list: Atom[]): Atom[] {
    let base = tokens[at] === '^' || tokens[at] === '_' ? empty() : atom()
    if (!base) return list
    let up: Atom | undefined, down: Atom | undefined
    while (["^", '_', "'"].includes(tokens[at])) {
      const t = tokens[at++]
      if (t === "'") up = up ? row([up, sign('′')], 2) : sign('′')
      else if (t === '^') up = up ? row([up, group()], 2) : group()
      else down = group()
    }
    if (!up && !down) return [...list, base]
    const k = 0.6
    const a = up && shift(up, 0, 0, k), b = down && shift(down, 0, 0, k)
    if (base.limits) {
      const w = Math.max(base.w, a?.w ?? 0, b?.w ?? 0)
      const middle = shift(base, (w - base.w) / 2, 0)
      const high = a && shift(a, (w - a.w) / 2, base.top - 10 - a.bottom), low = b && shift(b, (w - b.w) / 2, base.bottom + 10 - b.top)
      return [...list, { ink: [...middle.ink, ...(low?.ink ?? []), ...(high?.ink ?? [])], w, top: high?.top ?? base.top, bottom: low?.bottom ?? base.bottom, kind: 'plain' }]
    }
    const tall = base.bottom - base.top > 100
    const high = a && shift(a, base.w + 5, (tall ? base.top + 22 : Math.min(base.top + 20, 44)) - a.bottom)
    const low = b && shift(b, base.w + (tall ? 0 : 4), Math.max(base.bottom - (tall ? 16 : 20), high ? high.bottom + 6 : 0) - b.top)
    return [...list, {
      ink: [...base.ink, ...(low?.ink ?? []), ...(high?.ink ?? [])], w: Math.max(high ? base.w + 5 + high.w : 0, low ? base.w + 4 + low.w : 0),
      top: Math.min(base.top, high?.top ?? Infinity), bottom: Math.max(base.bottom, low?.bottom ?? -Infinity), kind: 'plain',
    }]
  }

  const rows: Node[][] = []
  let list: Atom[] = [], signs: string[] = []
  const close = () => {
    const pieces: Atom[][] = [[]]
    list.forEach((a, i) => {
      if (i && pieces.at(-1)!.length && RELATION.test(signs[i]) && a.kind === 'op') pieces.push([])
      pieces.at(-1)!.push(a)
    })
    // 덩이 앞의 등호는 이항 기호이므로 뒤쪽 여백을 직접 넣는다.
    rows.push(pieces.filter((p) => p.length).map((p, i) => (i ? { ...row([p[0], empty(1), ...p.slice(1)]), relation: true } : row(p))))
    list = []
    signs = []
  }
  while (at < tokens.length) {
    const token = tokens[at]
    if (token === '\\\\') { at++; close(); continue }
    if (token === '&') { at++; continue }
    const before = list.length, from = at
    list = sequence(list)
    for (let i = before; i < list.length; i++) signs.push(OPERATOR.get(token.slice(1)) ?? token)
    if (at === from) at++
  }
  if (list.length) close()
  return rows.filter((r) => r.length)
}
