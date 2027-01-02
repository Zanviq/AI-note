import { icon, type IconName } from './icons.ts'
import { calm } from './motion.ts'

/** 여럿 중 하나를 고르는 단추 묶음 */
export const segments = (key: string, options: Record<string, string>, value: string) =>
  `<div class="segments">${Object.entries(options).map(([k, label]) =>
    `<button type="button" data-${key}="${k}" aria-pressed="${k === value}">${label}</button>`).join('')}</div>`

export const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)

export const COLORS = [
  '#1b1d20', '#6b7480', '#d6322d', '#f0752b', '#f2b61f', '#58b947',
  '#1f9d8a', '#36b3e8', '#2f6fe4', '#6a4ee0', '#b341cf', '#e85a9b',
]

export const swatches = (name: string, value: string, colors = COLORS) =>
  `<div class="swatches">${colors.map((c) =>
    `<label style="--dot:${c}"><input type="radio" name="${name}" value="${c}" aria-label="${c}"${c === value ? ' checked' : ''}><span></span></label>`).join('')}</div>`

/** 창을 닫는다. 이미 닫힌 것이므로 사라지는 동안에는 눌리지 않는다. */
function fadeAway(box: HTMLElement) {
  if (calm()) return box.remove()
  box.inert = true
  box.classList.add('away')
  if (box instanceof HTMLDialogElement) box.show() // 닫힌 뒤에도 사라지는 모습이 보이게 한다. 뒤는 막지 않는다
  box.animate([{}, { opacity: 0, scale: 0.97 }], { duration: 130, easing: 'ease-out', fill: 'forwards' }).finished.catch(() => {}).finally(() => box.remove())
}

/** 기준 단추 아래에 창을 띄운다. 바깥을 누르거나 Esc를 누르면 닫힌다. */
export function popup(anchor: Element, className: string, onClose = () => {}) {
  const box = document.createElement('div')
  box.className = `popup ${className}`
  document.body.append(box)
  const stop = new AbortController()
  const close = () => {
    if (stop.signal.aborted) return
    stop.abort()
    fadeAway(box)
    onClose()
  }
  const outside = (e: Event) => { if (!box.contains(e.target as Node)) close() }
  addEventListener('pointerdown', outside, { capture: true, signal: stop.signal })
  addEventListener('resize', close, { signal: stop.signal })
  addEventListener('hashchange', close, { signal: stop.signal })
  addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return
    close()
    if (anchor instanceof HTMLElement) anchor.focus()
  }, { signal: stop.signal })
  return {
    box, close,
    place() {
      const a = anchor.getBoundingClientRect()
      const left = Math.min(a.left + a.width / 2 - box.offsetWidth / 2, innerWidth - box.offsetWidth - 8)
      const below = a.bottom + 8
      const top = below + box.offsetHeight <= innerHeight - 8 ? below : Math.max(8, a.top - box.offsetHeight - 8)
      box.style.left = `${Math.max(8, left)}px`
      box.style.top = `${top}px`
      box.style.transformOrigin = `${a.left + a.width / 2 - Math.max(8, left)}px ${top === below ? 0 : 100}%`
    },
  }
}

export type Entry = { label: string; run: () => void; danger?: boolean; checked?: boolean; icon?: IconName }

export function menu(anchor: Element, entries: Entry[]) {
  const { box, close, place } = popup(anchor, 'menu')
  for (const entry of entries) {
    const b = document.createElement('button')
    b.type = 'button'
    b.innerHTML = `${entry.icon ? icon(entry.icon) : ''}<span>${esc(entry.label)}</span>${entry.checked ? icon('check') : ''}`
    b.classList.toggle('danger', !!entry.danger)
    if (entry.checked !== undefined) b.ariaPressed = String(entry.checked)
    b.onclick = () => {
      close()
      entry.run()
    }
    box.append(b)
  }
  place()
  box.querySelector('button')?.focus({ preventScroll: true })
}

/** 오래 걸리는 일을 하는 동안 화면을 막고 무엇을 하는지 보여 준다. */
export async function busy<T>(text: string, job: Promise<T>) {
  document.body.dataset.busy = text
  try {
    return await job
  } finally {
    delete document.body.dataset.busy
  }
}

/** 완료를 누르면 입력값을, 취소하면 null을 준다. */
export function ask(title: string, fields: string) {
  const dialog = document.createElement('dialog')
  dialog.innerHTML = `
    <form method="dialog">
      <header><button value="ok" class="done">완료</button><h2>${esc(title)}</h2><button value="" formnovalidate class="icon" aria-label="닫기">${icon('close')}</button></header>
      ${fields}
    </form>`
  document.body.append(dialog)
  dialog.showModal()
  dialog.querySelector<HTMLInputElement>('input[type=text]')?.select()
  return new Promise<FormData | null>((resolve) => {
    dialog.onclose = () => {
      resolve(dialog.returnValue === 'ok' ? new FormData(dialog.querySelector('form')!) : null)
      fadeAway(dialog)
    }
  })
}

export const textField = (name: string, label: string, value: string, placeholder = '') =>
  `<label class="field">${esc(label)}<input type="text" name="${name}" value="${esc(value)}" placeholder="${esc(placeholder)}" maxlength="100" autocomplete="off"></label>`

export async function askName(title: string, value: string) {
  const form = await ask(title, textField('name', '이름', value, '제목 없음'))
  return form && String(form.get('name')).trim()
}
