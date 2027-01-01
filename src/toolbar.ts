import { icon, penIcon } from './icons.ts'
import { drawItem, type Point } from './ink.ts'
import { COLORS, popup, swatches } from './ui.ts'

export type Pen = { tool: 'pen' | 'marker'; color: string; width: number; opacity: number; straight: boolean }
export type Tools = {
  active: 'pen' | 'eraser' | 'text' | 'lasso'
  pens: Pen[]
  index: number
  eraser: number
  text: { size: number; color: string }
  finger: boolean
}

const pen = (color: string, width: number): Pen => ({ tool: 'pen', color, width, opacity: 1, straight: false })
const marker = (color: string): Pen => ({ tool: 'marker', color, width: 24, opacity: 0.4, straight: false })
const DEFAULTS: Tools = {
  active: 'pen', index: 0, eraser: 20, text: { size: 28, color: COLORS[0] }, finger: false,
  pens: [pen(COLORS[0], 3.5), pen(COLORS[2], 3.5), pen(COLORS[8], 3.5), pen(COLORS[0], 7), marker(COLORS[4]), marker(COLORS[5]), marker(COLORS[11])],
}
const MAX_PENS = 20

export function createToolbar(host: HTMLElement, on: { change: () => void; image: () => void; clearPage: () => void }) {
  const tools: Tools = { ...DEFAULTS, ...JSON.parse(localStorage.getItem('tools') ?? '{}') }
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
      <button type="button" class="icon" data-do="finger" aria-label="손가락으로도 쓰기" title="손가락으로도 쓰기" aria-pressed="${tools.finger}">${icon('finger')}</button>
      <i></i>
      ${tools.pens.map((p, i) => `
        <button type="button" class="pen" data-pen="${i}" aria-pressed="${tools.active === 'pen' && tools.index === i}"
          aria-label="${p.tool === 'pen' ? '펜' : '형광펜'} ${i + 1}, 두께 ${p.width}" title="${p.tool === 'pen' ? '펜' : '형광펜'} ${p.width}">${penIcon(p.tool, p.color, p.width)}</button>`).join('')}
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
      <div class="segments">
        <label><input type="radio" name="tool" value="pen"${p.tool === 'pen' ? ' checked' : ''}><span>펜</span></label>
        <label><input type="radio" name="tool" value="marker"${p.tool === 'marker' ? ' checked' : ''}><span>형광펜</span></label>
      </div>
      ${p.tool === 'pen' ? slider('width', '두께', p.width, 1, 16, 0.5) : slider('width', '두께', p.width, 6, 60, 1)}
      ${p.tool === 'pen' ? '' : slider('opacity', '진하기', Math.round(p.opacity * 100), 10, 100, 5, '%')}
      <label class="switch"><span>직선 그리기</span><input type="checkbox" role="switch" name="straight"${p.straight ? ' checked' : ''}></label>
      <p class="tip">도형을 그리고 펜을 떼기 전에 잠깐 멈추면 반듯해져요.</p>
      ${colorRow(p.color)}
      ${tools.pens.length > 1 ? `<button type="button" class="delete" data-do="delete">${icon('trash')}이 펜 빼기</button>` : ''}`,
    (name, input) => {
      if (name === 'tool') Object.assign(p, input.value === 'pen' ? pen(p.color, 3.5) : marker(p.color), { straight: p.straight })
      if (name === 'width') p.width = Number(input.value)
      if (name === 'opacity') p.opacity = Number(input.value) / 100
      if (name === 'straight') p.straight = input.checked
      if (name === 'color') p.color = input.value
      return name === 'tool' || input.type === 'radio'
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
      const name = d.tool as 'eraser' | 'text' | 'lasso'
      const again = tools.active === name
      tools.active = name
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
