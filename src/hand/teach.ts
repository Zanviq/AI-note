import { agent } from '../agent.ts'
import { icon } from '../icons.ts'
import { drawItem, type Item, type Point, type Stroke } from '../ink.ts'
import { esc } from '../ui.ts'
import { loadHand, write } from './index.ts'
import './teach.css'

/** 이 문장들을 쓰면 자모가 거의 다 모인다. 첫 문장만 써도 첫소리가 모두 나온다. */
const LINES = ['다람쥐 헌 쳇바퀴에 타고파', '오늘은 무슨 공부를 할까?', '토요일 표를 보고 숲으로', '1234567890 + = x y']
const SAMPLE = '이 글씨로 여백에 설명을 써 줄게요'
const W = 1000, H = 260

/** 짧은 문장을 따라 써서 비서에게 내 글씨를 알려 준다. 노트에 쓴 글씨를 아직 읽지 못했을 때도 바로 쓸 수 있다. */
export function teachHand() {
  const dialog = document.createElement('dialog')
  dialog.className = 'teach'
  dialog.innerHTML = `
    <form method="dialog">
      <header><span></span><h2>내 글씨 알려 주기</h2><button class="icon" aria-label="닫기">${icon('close')}</button></header>
      <p class="guide"><strong></strong><span></span></p>
      <div class="pad"><canvas role="img" aria-label="문장을 따라 쓰는 칸"></canvas></div>
      <p class="note" role="status"></p>
      <div class="row">
        <button type="button" class="danger" data-do="forget">알려 준 글씨 지우기</button>
        <button type="button" data-do="clear">다시 쓰기</button>
        <button type="button" class="main" data-do="next">다음</button>
      </div>
    </form>`
  document.body.append(dialog)
  const $ = <T extends HTMLElement>(s: string) => dialog.querySelector<T>(s)!
  const canvas = $<HTMLCanvasElement>('canvas'), note = $('.note'), next = $<HTMLButtonElement>('[data-do=next]')
  const ctx = canvas.getContext('2d')!
  let step = 0
  let strokes: Stroke[] = []
  let now: { id: number; start: number; stroke: Stroke } | null = null
  let sending = false

  function draw(list: Item[] = now ? [...strokes, now.stroke] : strokes) {
    const scale = (canvas.clientWidth * devicePixelRatio) / W
    canvas.width = Math.round(W * scale)
    canvas.height = Math.round(H * scale)
    ctx.scale(scale, scale)
    ctx.fillStyle = '#0000001f'
    if (step < LINES.length) ctx.fillRect(40, 180, W - 80, 1.5)
    for (const item of list) drawItem(ctx, item, false)
  }
  function show() {
    const done = step >= LINES.length
    $('.guide strong').innerHTML = done ? '다 됐어요' : esc(LINES[step])
    $('.guide span').textContent = done ? '' : `${step + 1} / ${LINES.length}`
    note.textContent = done ? '비서가 이렇게 써요. 노트에 필기할수록 더 닮아 가요.' : '평소처럼 한 줄에 써 주세요. 하나만 쓰고 닫아도 돼요.'
    next.textContent = done ? '닫기' : '다음'
    $('[data-do=clear]').hidden = done
    strokes = []
    draw()
    if (done) sample()
  }
  async function sample() {
    const hand = await loadHand(true)
    draw(write({ text: SAMPLE }, { x: 50, y: 95, w: W - 100, h: 90 }, { page: '', hand, size: 62 }).ink.map((i) => i.stroke))
  }

  const at = (e: PointerEvent, start: number): Point => {
    const r = canvas.getBoundingClientRect(), k = W / r.width
    return [Math.round((e.clientX - r.left) * k * 10) / 10, Math.round((e.clientY - r.top) * k * 10) / 10, e.pointerType === 'pen' ? e.pressure : 0.5, Math.max(0, Math.round(e.timeStamp - start))]
  }
  canvas.onpointerdown = (e) => {
    if (step >= LINES.length || sending || e.button !== 0) return
    // 펜이 닿으면 먼저 닿아 있던 손바닥의 획은 버린다.
    if (now && e.pointerType !== 'pen') return
    canvas.setPointerCapture(e.pointerId)
    now = { id: e.pointerId, start: e.timeStamp, stroke: { id: `t${Date.now().toString(36)}${strokes.length}`, page: 'teach', at: Date.now(), tool: 'pen', color: '#1b1d20', width: 5, points: [at(e, e.timeStamp)] } }
    draw()
  }
  canvas.onpointermove = (e) => {
    if (now?.id !== e.pointerId) return
    const parts = e.getCoalescedEvents?.() ?? []
    for (const part of parts.length ? parts : [e]) now.stroke.points.push(at(part, now.start))
    draw()
  }
  canvas.onpointerup = canvas.onpointercancel = (e) => {
    if (now?.id !== e.pointerId) return
    if (e.type === 'pointerup') strokes.push(now.stroke)
    now = null
    draw()
  }
  canvas.addEventListener('touchstart', (e) => e.preventDefault(), { passive: false })

  async function send() {
    sending = next.disabled = true
    try {
      const { ok } = await agent<{ ok: boolean }>('POST', 'style/teach', { text: LINES[step], strokes })
      if (ok) { step++; show() }
      else note.textContent = '글자를 알아보지 못했어요. 보이는 문장 그대로 한 줄에 다시 써 주세요.'
    } catch {
      note.textContent = '저장하지 못했어요. 잠시 뒤 다시 눌러 주세요.'
    } finally {
      sending = next.disabled = false
    }
  }

  dialog.onclick = (e) => {
    const what = (e.target as HTMLElement).closest<HTMLElement>('[data-do]')?.dataset.do
    if (sending) return
    if (what === 'clear') { strokes = []; draw() }
    if (what === 'next') {
      if (step >= LINES.length) dialog.close()
      else if (strokes.length) send()
      else { step++; show() } // 쓰지 않고 누르면 건너뛴다
    }
    if (what === 'forget' && confirm('여기서 알려 준 글씨를 지울까요? 노트의 필기는 그대로 있어요.')) {
      agent('POST', 'style/forget', {}).then(() => { step = 0; show(); return loadHand(true) }, () => { note.textContent = '지우지 못했어요. 잠시 뒤 다시 눌러 주세요.' })
    }
  }
  const resized = () => { if (step < LINES.length) draw(); else sample() }
  addEventListener('resize', resized)
  dialog.onclose = () => { removeEventListener('resize', resized); loadHand(true); dialog.remove() }
  dialog.showModal()
  show()
}
