import { esc } from '../ui.ts'

type Katex = typeof import('katex')['default']
let katex: Katex | undefined
let loading: Promise<void> | undefined
/** 수식이 나올 때만 받는다. */
export const needTex = () => (loading ??= Promise.all([import('katex'), import('katex/dist/katex.min.css')]).then(([m]) => { katex = m.default }).catch((error) => {
  console.error(error)
  loading = undefined
}))

const made = new Map<string, string>()
export function tex(source: string, display = false) {
  const key = `${display}${source}`
  let html = made.get(key)
  if (html) return html
  if (!katex) return `<code>${esc(source)}</code>`
  html = katex.renderToString(`\\displaystyle ${source}`, // 글 속의 분수도 읽을 만한 크기로 그린다
    { throwOnError: false, displayMode: display, output: 'html' })
  if (made.size > 300) made.clear()
  made.set(key, html)
  return html
}

const TOKEN = /\$\$([^$]+)\$\$|\$(?!\s)([^$\n]+?)(?<!\s)\$(?!\d)|\*\*(.+?)\*\*|[^\s$*]+|\S/g
export const hasTex = (text: string) => /\$[^$]+\$/.test(text)

/**
 * 답의 글을 그린다. 굵게, 줄 앞의 "- ", 수식만 알아보고 나머지는 글자 그대로 둔다.
 * 낱말마다 순서(--i)를 매겨 차례로 나타나게 한다. 글 전체가 처음부터 자리를 차지하므로 말풍선이 들썩이지 않는다.
 */
export function rich(text: string, from = 0) {
  let i = from
  const words = (line: string) => {
    let out = '', end = 0
    for (const m of line.matchAll(TOKEN)) {
      const html = m[1] ? tex(m[1].trim(), true) : m[2] ? tex(m[2]) : m[3] ? `<b>${esc(m[3])}</b>` : esc(m[0])
      out += `${m.index > end ? ' ' : ''}<span style="--i:${i++}">${html}</span>`
      end = m.index + m[0].length
    }
    return out
  }
  let html = '', list = false
  for (const line of text.trim().split(/\n+/)) {
    const bullet = /^\s*[-•]\s+/.exec(line)
    if (!!bullet !== list) html += list ? '</ul>' : '<ul>'
    list = !!bullet
    html += bullet ? `<li style="--i:${i}">${words(line.slice(bullet[0].length))}</li>` : `<p>${words(line.trim())}</p>`
  }
  return { html: html + (list ? '</ul>' : ''), next: i }
}
