import { icon } from './icons.ts'
import { drawItem, type Kind, type Point } from './ink.ts'
import { COLORS, popup, swatches } from './ui.ts'

export type Pen = { tool: 'pen' | 'marker'; kind?: Kind; color: string; width: number; opacity: number; straight: boolean }
export type Tools = {
  active: 'pen' | 'eraser' | 'text' | 'lasso' | 'ask'
  pens: Pen[]
  index: number
  eraser: number
  text: { size: number; color: string }
  finger: boolean
}

/** 펜 종류마다 이름, 처음 두께, 두께 범위 [최소, 최대, 간격], 처음 진하기. 저장된 값과 이어지므로 ball과 round는 kind 없이 쓴다. */
type Sort = { name: string; tool: Pen['tool']; width: number; range: [number, number, number]; opacity: number }
const SORTS = {
  ball: { name: '볼펜', tool: 'pen', width: 3.5, range: [1, 16, 0.5], opacity: 1 },
  fountain: { name: '만년필', tool: 'pen', width: 5, range: [2, 20, 0.5], opacity: 1 },
  brush: { name: '붓펜', tool: 'pen', width: 9, range: [4, 40, 1], opacity: 1 },
  felt: { name: '사인펜', tool: 'pen', width: 6, range: [1, 24, 0.5], opacity: 1 },
  pencil: { name: '연필', tool: 'pen', width: 4, range: [2, 24, 0.5], opacity: 0.85 },
  dash: { name: '점선', tool: 'pen', width: 3.5, range: [1, 12, 0.5], opacity: 1 },
  round: { name: '형광펜', tool: 'marker', width: 24, range: [6, 60, 1], opacity: 0.4 },
  chisel: { name: '네모 형광펜', tool: 'marker', width: 28, range: [6, 60, 1], opacity: 0.4 },
} satisfies Record<string, Sort>
type SortName = keyof typeof SORTS
const sortOf = (p: Pen): SortName => p.kind ?? (p.tool === 'pen' ? 'ball' : 'round')

function pen(name: SortName, color: string, width = SORTS[name].width): Pen {
  const { tool, opacity } = SORTS[name]
  return { tool, kind: name === 'ball' || name === 'round' ? undefined : name, color, width, opacity, straight: false }
}
const DEFAULTS: Tools = {
  active: 'pen', index: 0, eraser: 20, text: { size: 28, color: COLORS[0] }, finger: false,
  pens: [
    pen('ball', COLORS[0]), pen('ball', COLORS[2]), pen('ball', COLORS[8]), pen('fountain', COLORS[0]), pen('brush', COLORS[0]), pen('pencil', COLORS[0]),
    pen('round', COLORS[4]), pen('round', COLORS[5]), pen('chisel', COLORS[11]),
  ],
}
const MAX_PENS = 20

const icons = new Map<string, string>()

/** 펜 단추: 그 펜으로 그은 획을 그대로 보여 준다. */
function penIcon(p: Pen) {
  const key = [sortOf(p), p.color, p.width].join()
  let src = icons.get(key)
  if (!src) {
    const canvas = Object.assign(document.createElement('canvas'), { width: 108, height: 108 })
    const ctx = canvas.getContext('2d')!
    ctx.scale(3, 3)
    // 세 굽이 곡선. 작은 칸에 들어가도록 두께는 줄여서 보여 준다.
    const curve = (t: number): Point => [6.5 + 23 * t, 18 - Math.sin(t * Math.PI * 2.6 - 0.5) * (9.5 - 1.5 * t), 0.35 + 0.4 * Math.sin(t * Math.PI), 0]
    const marker = p.tool === 'marker'
    const thick = p.kind === 'brush' ? 3.5 + p.width * 0.22 : p.kind === 'dash' ? 1.2 + p.width * 0.3 : 1.4 + p.width * 0.5
    drawItem(ctx, {
      id: '', page: '', at: 0, tool: p.tool, kind: p.kind, color: p.color, opacity: marker ? 0.55 : 1,
      width: marker ? Math.min(16, 8 + p.width / 6) : Math.min(7.5, thick),
      points: marker ? [[10, 23, 0.5, 0], [26, 13, 0.5, 0]] : Array.from({ length: 41 }, (_, i) => curve(i / 40)),
    }, false)
    src = canvas.toDataURL()
    if (icons.size >= 200) icons.clear()
    icons.set(key, src)
  }
  return `<img src="${src}" width="36" height="36" alt="" draggable="false">`
}

export function createToolbar(host: HTMLElement, on: { change: () => void; image: () => void; clearPage: () => void }) {
  const tools: Tools = { ...DEFAULTS, ...JSON.parse(localStorage.getItem('tools') ?? '{}') }
  if (tools.active === 'ask') tools.active = 'pen' // 노트를 열면 바로 쓸 수 있어야 한다
  let close = () => {}

  function update() {
    localStorage.setItem('tools', JSON.stringify(tools))
    render()
    on.change()
  }

  function render() {
    const scroll = host.scrollLeft
    const tool = (name: 'eraser' | 'text' | 'lasso', label: string) =>
      `<button type="button" class="icon" data-tool="${name}" aria-label="${label}" title="${label}" aria-pressed="${tools.active === name}">${icon(name)}</button>`
    host.innerHTML = `
      <button type="button" class="icon ask-tool" data-tool="ask" title="글을 누르거나 둘러서 물어보기" aria-pressed="${tools.active === 'ask'}">${icon('ask')}물어보기</button>
      <button type="button" class="icon" data-do="finger" aria-label="손가락으로도 쓰기" title="손가락으로도 쓰기" aria-pressed="${tools.finger}">${icon('finger')}</button>
      <i></i>
      ${tools.pens.map((p, i) => `
        <button type="button" class="pen" data-pen="${i}" aria-pressed="${tools.active === 'pen' && tools.index === i}"
          aria-label="${i + 1}번 펜, ${SORTS[sortOf(p)].name}, 두께 ${p.width}" title="${SORTS[sortOf(p)].name} ${p.width}">${penIcon(p)}</button>`).join('')}
      <button type="button" class="icon" data-do="add" aria-label="펜 추가" title="펜 추가"${tools.pens.length >= MAX_PENS ? ' disabled' : ''}>${icon('plus')}</button>
      <i></i>
      ${tool('eraser', '지우개')}
      ${tool('text', '글자')}
      <button type="button" class="icon" data-do="image" aria-label="사진 넣기" title="사진 넣기">${icon('image')}</button>
      ${tool('lasso', '올가미')}`
    host.scrollLeft = scroll
  }

  const slider = (name: string, label: string, value: number, min: number, max: number, step: number, unit = '') =>
    `<label class="slide"><span>${label}<output>${value}${unit}</output></span><input type="range" name="${name}" min="${min}" max="${max}" step="${step}" value="${value}" data-unit="${unit}" style="--v:${(value - min) / (max - min)}"></label>`
  const colorRow = (value: string) =>
    `<div class="color"><span>색</span><label class="custom">직접 고르기<input type="color" name="color" value="${value}"></label></div>${swatches('color', value)}`

  /** 도구 설정 창. set은 입력칸 이름과 값을 받고, true를 주면 창을 다시 그린다. */
  function settings(selector: string, html: () => string, set: (name: string, input: HTMLInputElement) => boolean | void, click?: (name: string) => void, after = () => {}) {
    // 값을 바꿀 때마다 툴바가 새로 그려지므로, 창은 누른 단추가 아니라 툴바 기준으로 자리를 잡는다.
    const spot = host.querySelector(selector)!.getBoundingClientRect()
    const anchor = { getBoundingClientRect: () => spot } as Element
    const box = popup(anchor, 'settings')
    close = box.close
    const draw = () => {
      box.box.innerHTML = html()
      box.place()
      after()
    }
    box.box.oninput = (e) => {
      const input = e.target as HTMLInputElement
      const output = input.closest('label')?.querySelector('output')
      if (output) output.textContent = input.value + (input.dataset.unit ?? '')
      if (input.type === 'range') input.style.setProperty('--v', String((+input.value - +input.min) / (+input.max - +input.min)))
      if (set(input.name, input)) draw()
      else after()
      update()
    }
    box.box.onclick = (e) => {
      const name = (e.target as HTMLElement).closest('button')?.dataset.do
      if (!name) return
      box.close()
      click?.(name)
    }
    draw()
  }

  /** 설정 창 맨 위에 지금 설정으로 그은 획을 보여 준다. */
  function drawSample(p: Pen) {
    const ctx = document.querySelector<HTMLCanvasElement>('.sample')!.getContext('2d')!
    const wave = Array.from({ length: 61 }, (_, i): Point => [34 + i * 3.4, 36 - Math.sin(i / 9.5) * 13, 0.5 + Math.sin(i / 7) * 0.25, i * 8])
    ctx.setTransform(2, 0, 0, 2, 0, 0)
    ctx.clearRect(0, 0, 272, 72)
    drawItem(ctx, { ...p, id: '', page: '', at: 0, points: p.straight ? [wave[0], [238, 36, 0.5, 500]] : wave }, false)
  }

  function penSettings(index: number) {
    const p = tools.pens[index]
    settings(`[data-pen="${index}"]`, () => `
      <canvas class="sample" width="544" height="144" role="img" aria-label="지금 설정으로 그은 획"></canvas>
      <div class="sorts" role="radiogroup" aria-label="펜 종류">${Object.entries(SORTS).map(([name, { name: label }]) => `
        <label><input type="radio" name="sort" value="${name}"${name === sortOf(p) ? ' checked' : ''}><span>${penIcon(pen(name as SortName, p.color))}${label}</span></label>`).join('')}
      </div>
      <div class="slides">${slider('width', '두께', p.width, ...SORTS[sortOf(p)].range)}
      ${SORTS[sortOf(p)].opacity === 1 ? '' : slider('opacity', '진하기', Math.round(p.opacity * 100), 10, 100, 5, '%')}</div>
      <label class="switch"><span>직선 그리기</span><input type="checkbox" role="switch" name="straight"${p.straight ? ' checked' : ''}></label>
      <p class="tip">도형을 그리고 펜을 떼기 전에 잠깐 멈추면 반듯해져요.</p>
      ${colorRow(p.color)}
      ${tools.pens.length > 1 ? `<button type="button" class="delete" data-do="delete">${icon('trash')}이 펜 빼기</button>` : ''}`,
    (name, input) => {
      if (name === 'sort') Object.assign(p, pen(input.value as SortName, p.color), { straight: p.straight })
      if (name === 'width') p.width = Number(input.value)
      if (name === 'opacity') p.opacity = Number(input.value) / 100
      if (name === 'straight') p.straight = input.checked
      if (name === 'color') p.color = input.value
      return input.type === 'radio'
    }, () => {
      tools.pens.splice(index, 1)
      tools.index = Math.min(index, tools.pens.length - 1)
      update()
    }, () => drawSample(p))
  }

  const open = {
    eraser: () => settings('[data-tool=eraser]', () => `
      ${slider('width', '지우개 두께', tools.eraser, 6, 80, 2)}
      <button type="button" class="delete" data-do="clear">${icon('trash')}이 쪽 모두 지우기</button>`,
    (_, input) => { tools.eraser = Number(input.value) }, () => on.clearPage()),
    text: () => settings('[data-tool=text]', () => `${slider('size', '글자 크기', tools.text.size, 14, 80, 2)}${colorRow(tools.text.color)}`,
      (name, input) => {
        if (name === 'size') tools.text.size = Number(input.value)
        else tools.text.color = input.value
        return input.type === 'radio'
      }),
    lasso: () => {},
    ask: () => {},
  }

  host.onclick = (e) => {
    const d = (e.target as HTMLElement).closest('button')?.dataset
    if (!d) return
    if (d.pen) {
      const index = Number(d.pen)
      const again = tools.active === 'pen' && tools.index === index
      tools.active = 'pen'
      tools.index = index
      update()
      if (again) penSettings(index) // 고른 펜을 한 번 더 누르면 설정
    } else if (d.tool) {
      const name = d.tool as keyof typeof open
      const again = tools.active === name
      tools.active = name === 'ask' && again ? 'pen' : name // 물어보기는 한 번 더 누르면 쓰던 펜으로 돌아간다
      update()
      if (again) open[name]()
    } else if (d.do === 'finger') {
      tools.finger = !tools.finger
      update()
    } else if (d.do === 'add') {
      tools.pens.push({ ...(tools.pens[tools.index] ?? DEFAULTS.pens[0]) })
      tools.active = 'pen'
      tools.index = tools.pens.length - 1
      update()
      penSettings(tools.index)
    } else if (d.do === 'image') on.image()
  }

  render()
  return {
    tools,
    use(active: Tools['active']) {
      tools.active = active
      update()
    },
    close: () => close(),
  }
}
