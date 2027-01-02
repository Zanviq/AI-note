import type { Ask, AskEvent, MarkStyle, Region, Step } from '../../shared/agent.ts'
import { getNote, newId, saveItems } from '../api.ts'
import { icon } from '../icons.ts'
import { FONT, LINE_HEIGHT, PAGE_W, bounds, layout, type Box, type Item, type Page, type Point, type Spot, type Stroke, type TextBox } from '../ink.ts'
import { esc } from '../ui.ts'
import { fitScale, type View } from '../view.ts'
import { EASE, MOVE, calm, draw, flightTime, flightView, glide, leave } from '../motion.ts'
import { BOOK_MS, openBook, type Book } from './book.ts'
import { createClock, type Clock } from './clock.ts'
import { scanPage, snapshot, toScreen, touching, type Desk } from './desk.ts'
import { createFeed, type Feed } from './feed.ts'
import { handMark, handMeasure, handWrite } from './hand.ts'
import { createLayer, type Drawn, type Layer } from './layer.ts'
import { TUTOR_INK, TUTOR_LIGHT, inkTime, markStrokes } from './marks.ts'
import { CLEAR, into, placeAt, placeBubble, revealView, type Place } from './place.ts'
import { hasTex, needTex, rich, tex } from './rich.ts'
import { freeSpot, inkIn, isDark, whole, type Scan } from './scan.ts'
import { lookingTime, readingTime, writingTime } from './script.ts'

/** 말풍선에 담는 글의 한도. 넘으면 사이드바로 옮긴다. */
const BUBBLE_MAX = 220
/** 답이 이만큼 안 오면 무엇을 하는 중인지 말한다. */
const SLOW_MS = 6000
/** 글씨의 획과 획 사이에 드는 시간. 획의 시간과 같은 잣대(ms)다. 낱말을 띄우거나 줄을 바꿀 때는 더 쉰다. */
const hopTime = (a: Spot, b: Spot) => 40 + Math.min(260, Math.hypot(b.x - a.x, b.y - a.y) * 1.6)
/** 화면이 멎은 뒤 펜이 움직이기 전에, 어디인지 알아볼 틈 */
const ARRIVE_MS = 160
/** 질문한 곳으로 돌아와 다음 일을 하기 전에 쉬는 틈 */
const HOME_MS = 450
/** 이만큼(화면 높이의 비율) 넘게 옮기면 말풍선을 거뒀다가 도착해서 다시 보인다. */
const LONG = 0.4

type Part = { text: string; stop: number }
type Source = { region: Region; style?: MarkStyle; name: string }
/** 쪽과 배율로 기억한 화면. 그사이 창 크기가 바뀌어도 같은 곳으로 돌아간다. */
type Home = { pageId: string; x: number; y: number; zoom: number }
type Talk = {
  ask: Ask; question: string; where: 'bubble' | 'sidebar'; feed: Feed; cancel: AbortController
  parts: Part[]; drawn: Drawn[]; sources: Source[]; home: Home; earlier: Talk[]; pen: boolean
  state: 'playing' | 'done' | 'failed'; message: string; status: string; toured: boolean; kept: boolean
  /** 학생이 중단했는지 */
  halted: boolean
  /** 누른 글을 그대로 오려 낸 그림. 대화에서 학생의 말풍선이 된다. */
  clip?: string
}
type Ways = (ask: Ask, signal: AbortSignal) => AsyncIterable<AskEvent>

const narrow = () => matchMedia('(max-width: 760px)').matches
const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms))
const frames = () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))

/** 설명 하나를 재생하는 화면. 앱에 하나만 있고, 편집기가 열릴 때마다 그 종이에 붙는다. */
export function createTutor(source: Ways, changed: (busy: boolean) => void) {
  let desk: Desk | null = null
  let unwatch = () => {}
  let talk: Talk | null = null
  let clock: Clock = createClock()
  let turn = 0
  /** 지금 보여 주는 종이와 그 위의 판 */
  let stage: Desk | null = null
  let layer: Layer | null = null
  let book: Book | null = null
  const books = new Map<string, Promise<Book | null>>()

  let away = false, flying = false, hushed = false, grabbed = false, flight = 0
  /** 답을 기다리는 동안 학생이 쓰거나 화면을 옮겼다. 그러면 묻지 않고 화면을 가져가지 않는다. */
  let handsOn = false
  let seen: { view: View; w: number; h: number } | null = null
  let stop = 0
  let focus: Region | null = null
  /** 지금 하는 말이 가리키는 곳들. 말풍선은 아직 긋지 않은 줄까지 모두 피해서 놓는다. */
  let spots: Region[] = []
  let live: Drawn | null = null
  let readUntil = 0, saidAt = 0, lookUntil = 0, markedHere = false
  let slow = false, slowTimer = 0, penTimer = 0

  // ---- 화면 조각 ----
  const bubble = Object.assign(document.createElement('section'), { className: 'bubble', ariaLabel: '답' })
  const side = Object.assign(document.createElement('aside'), { className: 'panel tutor', ariaLabel: '답' })
  const tour = Object.assign(document.createElement('div'), { className: 'tour' })
  bubble.innerHTML = '<div class="grip"></div><div class="said" aria-live="polite"></div><div class="after"></div>'
  side.innerHTML = `<header><i class="orb"></i><h2>학습 비서</h2></header>
    <div class="chat"><div class="earlier"></div><div class="asked"></div><div class="said" aria-live="polite"></div><div class="after"></div></div>
    <form class="composer"><input type="text" aria-label="이어서 물을 말" placeholder="이어서 물어보세요" maxlength="500" autocomplete="off"><button></button></form>`
  const chat = side.querySelector<HTMLElement>('.chat')!, composer = side.querySelector('form')!
  /** 비서가 화면을 움직이는 동안 창 둘레에 켜지는 빛 */
  const aura = Object.assign(document.createElement('div'), { className: 'aura', innerHTML: '<i></i><i></i><i></i>' })
  aura.setAttribute('aria-hidden', 'true')
  const closeButton = () => Object.assign(document.createElement('button'), { type: 'button', className: 'icon', ariaLabel: '답 닫기', innerHTML: icon('close'), onclick: close })
  bubble.querySelector('.grip')!.append(closeButton())
  side.querySelector('header')!.append(closeButton())
  composer.oninput = () => drawComposer()
  composer.onsubmit = (e) => {
    e.preventDefault()
    const input = composer.querySelector('input')!, text = input.value.trim()
    if (!text) return halt()
    input.value = ''
    askMore(text)
  }
  let place: Place | null = null
  let placedSize = ''
  let dragged: Spot | null = null
  let cover: { key: string; scan: Scan | null } | null = null

  const pageOf = (d: Desk, id: string) => d.note.pages.find((p) => p.id === id)
  const nameOf = (r: Region) => {
    const on = r.noteId === desk?.note.id ? desk : book?.note.id === r.noteId ? book : null
    const at = on ? on.note.pages.findIndex((p) => p.id === r.pageId) : -1
    const page = at < 0 ? '' : `${at + 1}쪽`
    return on === desk || !on ? page || '다른 노트' : `${on.note.title || '제목 없음'} ${page}`
  }

  // ---- 종이 ----
  function mount(next: Desk) {
    if (stage === next) return
    for (const part of bubble.querySelectorAll('.part')) part.classList.add('still') // 옮겨 붙이면 나타나는 효과가 처음부터 다시 돈다
    layer?.close()
    stage = next
    layer = createLayer(next)
    seen = null
    next.el.append(bubble, tour)
    look()
  }

  /** 다른 노트를 펼친 동안에는 그 밑에 있는 노트의 단추를 쉬게 한다. */
  function shade(on: boolean) {
    const editor = desk?.el.closest('.editor')
    for (const el of editor?.querySelectorAll<HTMLElement>('.foot, .bar > [data-do]') ?? []) el.inert = on
  }

  function closeBook() {
    if (!book) return
    const old = book
    book = null
    books.delete(old.note.id)
    shade(false)
    if (desk) mount(desk)
    old.close()
  }

  const fetchBook = (noteId: string) => {
    let job = books.get(noteId)
    if (!job) {
      job = openBook(desk!.el, noteId).catch((error) => { console.error(error); return null })
      books.set(noteId, job)
    }
    return job
  }

  /** 다음에 볼 쪽을 미리 준비해 둔다. */
  function prepare(step: Step) {
    if (step.do === 'status' && talk) {
      talk.status = step.text
      look()
    }
    if (!desk) return
    const at = step.do === 'go' ? step : step.do === 'mark' || step.do === 'write' ? step.region : null
    if ((step.do === 'say' && hasTex(step.text)) || (step.do === 'write' && (step.latex || hasTex(step.text)))) needTex().then(look)
    if (!at) return
    const warm = (d: Desk | null) => {
      const page = d && pageOf(d, at.pageId)
      if (page) d.warm(page)
    }
    if (at.noteId === desk.note.id) warm(desk)
    else fetchBook(at.noteId).then(warm)
  }

  const homeOf = (d: Desk): Home => {
    const view = d.view(), size = d.size()
    const y = (size.h / 2 - view.y) / view.s
    const page = d.note.pages.findLast((p) => d.top(p.id)! <= y) ?? d.note.pages[0]
    return { pageId: page.id, x: (size.w / 2 - view.x) / view.s, y: y - d.top(page.id)!, zoom: view.s / fitScale(size) }
  }
  function homeView(d: Desk, home: Home): View {
    const top = d.top(home.pageId), size = d.size()
    if (top === undefined) return d.view()
    const s = home.zoom * fitScale(size)
    return { s, x: size.w / 2 - home.x * s, y: size.h / 2 - (top + home.y) * s }
  }

  /** 도구와 단추에 가리지 않는 영역(화면 좌표) */
  function areaOf(d: Desk): Box {
    const { w, h } = d.size()
    const sheet = narrow() && side.isConnected ? side.offsetHeight : 0
    return { x: 10, y: 82, w: w - 20, h: Math.max(120, h - 82 - (away ? 76 : 12) - sheet) }
  }
  /** 짚을 글이 들어올 영역. 아래에 말풍선이 놓일 자리를 남긴다. */
  function roomIn(d: Desk): Box {
    const area = areaOf(d)
    return talk?.where === 'bubble' ? { ...area, h: Math.max(100, area.h - 130) } : area
  }
  function onScreen(d: Desk, { pageId, box }: Region): Box {
    const { x, y } = toScreen(d, pageId, box), { s } = d.view()
    return { x, y, w: box.w * s, h: box.h * s }
  }

  // ---- 움직이기 ----
  /** 화면을 옮긴다. 도중에 학생이 잡으면 그 자리에서 놓고 false를 준다. */
  function fly(d: Desk, target: View): Promise<boolean> {
    const from = d.view(), to = d.clamp(target), me = turn, mine = ++flight
    const far = Math.hypot(to.x - from.x, to.y - from.y) + Math.abs(Math.log(to.s / from.s)) * 600
    grabbed = false
    if (far < 1) return Promise.resolve(true)
    const set = (view: View) => {
      d.setView(view)
      seen = { view: d.view(), ...d.size() }
    }
    if (calm()) {
      set(to)
      return Promise.resolve(true)
    }
    flying = true
    glow()
    const size = d.size(), last = d.note.pages.at(-1)!, end = d.top(last.id)! + last.h
    const ms = flightTime(from, to, size)
    hidePen() // 종이를 넘기는 동안 펜은 손에 들려 있다
    if (far > size.h * LONG) hush(true)
    const land = () => {
      flying = false
      glow()
      hush(false)
    }
    return new Promise((done) => {
      let before = 0, time = 0
      const step = (now: number) => {
        time += before ? Math.min(40, now - before) : 0 // 잠깐 버벅여도 건너뛰지 않는다
        before = now
        if (mine !== flight) return done(false) // 더 나중에 시작한 이동이 화면을 가져갔다
        if (grabbed || me !== turn || d.busy()) {
          land()
          return done(false)
        }
        const k = Math.min(1, time / ms)
        set(k < 1 ? flightView(from, to, k, size, end) : to)
        if (k < 1) return requestAnimationFrame(step)
        land()
        done(true)
      }
      requestAnimationFrame(step)
    })
  }

  /** 멀리 가는 동안 말풍선을 거둔다. 도착하면 그곳의 글 옆에 다시 나타난다. */
  function hush(on: boolean) {
    if (hushed === on) return
    if (on) fadeBubble()
    hushed = on
    if (!on) place = null
    look()
  }

  /** 학생이 종이를 만졌다. 펜과 화면은 언제나 학생이 먼저다. */
  function touched() {
    grabbed = true
    if (talk?.state !== 'playing') return
    if (away || flying) pause()
    else handsOn = true
  }

  function pause() {
    if (talk?.state !== 'playing' || clock.paused || clock.rushing) return
    clock.pause()
    look()
  }

  async function resume() {
    if (!clock.paused || !stage) return
    handsOn = false
    const me = turn
    // 그사이 학생이 옮긴 화면을 짚던 곳으로 되돌린 뒤 이어 간다.
    if (away && focus && focus.noteId === stage.note.id) {
      const box = docBox(stage, focus)
      const target = box && revealView(stage.view(), stage.size(), roomIn(stage), box)
      if (target && !(await fly(stage, target))) return
    }
    if (me !== turn) return
    clock.resume()
    look()
  }

  /** 기다리지 않고 답만 본다. 남은 대본은 도착하는 대로 글로만 이어 붙인다. */
  async function rush() {
    if (talk?.state !== 'playing') return
    grabbed = true
    handsOn = false
    clock.rush()
    live = null
    hidePen()
    await goHome()
  }

  /** 설명을 그만두고 질문한 곳으로 돌아간다. 받던 답은 뒤에서 마저 받아 두어 다시 볼 수 있다. */
  function halt() {
    if (talk?.state !== 'playing') return
    turn++
    clock.stop()
    clock = createClock()
    clearTimeout(slowTimer)
    handsOn = false
    live = null
    hidePen()
    talk.state = 'done'
    talk.halted = true
    changed(false)
    goHome()
  }

  /** 비서가 화면을 쥐고 있을 때만 빛난다. 멈추거나 돌아오면 사라진다. */
  function glow() {
    const on = flying || (talk?.state === 'playing' && away && !clock.paused)
    const editor = desk?.el.closest('.editor')
    if (on && editor && aura.parentElement !== editor) {
      editor.append(aura) // 사이드바가 빛 위에 놓이게 같은 층에 둔다
      aura.offsetWidth // 처음에도 서서히 켜지게 한다
    }
    aura.classList.toggle('on', on)
  }

  async function goHome() {
    if (!desk || !talk) return
    const wasAway = away
    away = false
    stop = 0
    focus = null
    spots = []
    place = null
    hidePen()
    fadeBubble()
    const me = turn, shut = !!book && !calm()
    hushed = shut
    closeBook()
    look()
    if (shut) await sleep(BOOK_MS * 0.7) // 펼친 노트가 거의 덮인 뒤에 움직인다
    if (!desk || !talk) return
    hushed = false
    if (wasAway && (me === turn || !away)) await fly(desk, homeView(desk, talk.home))
    look()
  }

  const docBox = (d: Desk, { pageId, box }: Region): Box | undefined => {
    const top = d.top(pageId)
    return top === undefined ? undefined : { ...box, y: top + box.y }
  }

  /** 그곳이 보이게 간다. 갈 수 없는 곳(지운 노트나 쪽)이면 null. */
  async function visit(region: Region, me: number): Promise<{ on: Desk; page: Page } | null> {
    if (!desk) return null
    const other = region.noteId !== desk.note.id
    if (clock.rushing) {
      const page = other ? undefined : pageOf(desk, region.pageId)
      return page ? { on: desk, page } : null
    }
    const on = other ? await Promise.race([fetchBook(region.noteId), sleep(7000).then(() => null)]) : desk
    const page = on && pageOf(on, region.pageId)
    if (me !== turn || !on || !page || !desk) return null
    const target = () => revealView(on.view(), on.size(), roomIn(on), docBox(on, region)!)
    if (stage !== on || target()) {
      if (!away) {
        if (handsOn || desk.busy()) {
          pause()
          await clock.gate()
          if (me !== turn) return null
          handsOn = false
          if (clock.rushing) return visit(region, me)
        }
        talk!.home = homeOf(desk)
        talk!.toured = true
        away = true
      }
      if (other) {
        if (book !== on) closeBook()
        book = on as Book
        // 펼쳐지면서 바로 그 쪽이 보이게, 먼저 자리를 맞추고 나타낸다.
        const first = target()
        if (first) on.setView(first)
        book.show()
        shade(true)
      } else closeBook()
      place = null
      focus = region
      const opened = other && stage !== on
      mount(on)
      look()
      if (opened) await clock.tween(calm() ? 0 : BOOK_MS) // 다 펼쳐진 뒤에 짚는다
      if (me !== turn) return null
      for (let to = target(); to; to = target()) {
        if (await fly(on, to)) break
        if (me !== turn) return null
        pause()
        await clock.gate()
        if (me !== turn) return null
        if (clock.rushing) return visit(region, me)
      }
      await clock.tween(calm() ? 0 : ARRIVE_MS)
      if (me !== turn) return null
    }
    // PDF 쪽이 그려지기 전에 밑줄부터 그으면 빈 종이에 긋는 것처럼 보인다.
    for (let waited = 0; page.pdf !== undefined && !on.picture(page) && waited < 2500 && !clock.rushing && me === turn; waited += 50) await sleep(50)
    return me === turn ? { on, page } : null
  }

  // ---- 긋기, 쓰기 ----
  const paint = () => { if (talk) layer?.paint(live ? [...talk.drawn, live] : talk.drawn) }
  function hidePen() {
    clearTimeout(penTimer)
    layer?.pen(null)
  }

  async function movePen(pageId: string, to: Spot, d: Desk) {
    if (calm() || clock.rushing || !layer) return
    clearTimeout(penTimer)
    const size = d.size(), view = d.view(), now = layer.tip
    const from = now?.pageId === pageId ? now.spot : { x: to.x + (Math.min(size.w, 260) / view.s), y: to.y + 190 / view.s }
    const hop = Math.hypot(to.x - from.x, to.y - from.y)
    await clock.tween(now ? Math.min(520, 110 + hop * view.s * 0.8) : 460, (k) => {
      const e = glide(k)
      layer?.pen({ pageId, up: k < 1, spot: { x: from.x + (to.x - from.x) * e, y: from.y + (to.y - from.y) * e - Math.sin(k * Math.PI) * Math.min(26, hop * 0.15) } })
    })
    await clock.tween(50) // 펜촉을 종이에 댄다
  }

  /** 획을 처음부터 k만큼 그은 모양 */
  function partOf(stroke: Stroke, k: number): Stroke {
    const { points } = stroke, end = points.at(-1)![3] * k
    const n = points.findIndex((p) => p[3] > end)
    if (n <= 0) return n < 0 ? stroke : { ...stroke, points: points.slice(0, 1) }
    const a = points[n - 1], b = points[n], t = (end - a[3]) / (b[3] - a[3] || 1)
    return { ...stroke, points: [...points.slice(0, n), a.map((v, i) => v + (b[i] - v) * t) as Point] }
  }

  async function ink(on: Desk, page: Page, strokes: Stroke[], ms: number, dark: boolean) {
    const base = { noteId: on.note.id, pageId: page.id, dark }
    const total = strokes.reduce((sum, s) => sum + Math.max(20, s.points.at(-1)![3]), 0)
    for (const stroke of strokes) {
      const [x, y] = stroke.points[0]
      await movePen(page.id, { x, y }, on)
      await clock.tween(calm() ? 0 : (ms * Math.max(20, stroke.points.at(-1)![3])) / total, (k) => {
        const item = partOf(stroke, draw(k)), tip = item.points.at(-1)!
        live = k < 1 ? { ...base, item, shown: k } : null
        if (k === 1) talk?.drawn.push({ ...base, item: stroke })
        if (!calm() && !clock.rushing) layer?.pen({ pageId: page.id, up: false, spot: { x: tip[0], y: tip[1] } })
        paint()
      })
    }
    restPen()
  }

  /** 글씨처럼 짧은 획이 많은 것. 획마다 따로 움직이면 몇 배로 늘어지므로 전체를 한 번에 재생하고, 한 프레임에 여러 획을 넘길 수 있다. */
  async function scribble(on: Desk, page: Page, strokes: Stroke[], ms: number, dark: boolean) {
    const base = { noteId: on.note.id, pageId: page.id, dark }
    const spotAt = (p: Point): Spot => ({ x: p[0], y: p[1] })
    // starts[i]는 i번째 획을 긋기 시작하는 때, ends[i]는 다 긋는 때
    const starts: number[] = [], ends: number[] = []
    strokes.forEach((s, i) => {
      starts.push(i ? ends[i - 1] + hopTime(spotAt(strokes[i - 1].points.at(-1)!), spotAt(s.points[0])) : 0)
      ends.push(starts[i] + Math.max(20, s.points.at(-1)![3]))
    })
    await movePen(page.id, spotAt(strokes[0].points[0]), on)
    let n = 0
    await clock.tween(calm() ? 0 : ms, (k) => {
      const now = k * ends.at(-1)!
      while (n < strokes.length && (k === 1 || now >= ends[n])) talk?.drawn.push({ ...base, item: strokes[n++] })
      live = null
      if (n < strokes.length) {
        let tip: Spot, up = false
        if (now >= starts[n]) {
          const part = (now - starts[n]) / (ends[n] - starts[n]), item = partOf(strokes[n], part)
          live = { ...base, item, shown: part }
          tip = spotAt(item.points.at(-1)!)
        } else {
          // 다음 획으로 건너가는 중. 펜을 살짝 들어 옮긴다.
          const a = spotAt(strokes[n - 1].points.at(-1)!), b = spotAt(strokes[n].points[0])
          const p = (now - ends[n - 1]) / (starts[n] - ends[n - 1]), e = glide(p), far = Math.hypot(b.x - a.x, b.y - a.y)
          up = far > 80 // 짧게 건널 때까지 기울이면 펜이 떨려 보인다
          tip = { x: a.x + (b.x - a.x) * e, y: a.y + (b.y - a.y) * e - Math.sin(p * Math.PI) * Math.min(10, far * 0.2) }
        }
        if (!calm() && !clock.rushing) layer?.pen({ pageId: page.id, up, spot: tip })
      }
      paint()
    })
    restPen()
  }

  function restPen() {
    const tip = layer?.tip
    if (!tip) return
    layer!.pen({ ...tip, up: true })
    clearTimeout(penTimer)
    penTimer = window.setTimeout(hidePen, 900)
  }

  async function mark(region: Region, style: MarkStyle, me: number) {
    talk!.sources.push({ region, style, name: '' })
    await clock.until(saidAt + 350)
    const at = await visit(region, me)
    if (!at || me !== turn) return
    const { on, page } = at
    talk!.sources.at(-1)!.name = nameOf(region)
    focus = region
    if (away && !isSpot(region)) place = null
    look()
    const scan = scanPage(on, page, region.box)
    const box = scan ? whole(scan, region.box) : region.box
    if (!box) return // 읽은 뒤에 지운 글이다
    const dark = !!scan && isDark(scan, box)
    const strokes = (dark ? null : await handMark(style, box, page)) ?? markStrokes(style, box, page, dark)
    if (me !== turn) return
    await ink(on, page, strokes, inkTime(strokes), dark)
    lookUntil = Math.max(lookUntil, readUntil, clock.time) + lookingTime(box)
    markedHere = true
  }

  async function write(step: Extract<Step, { do: 'write' }>, me: number) {
    await clock.until(saidAt + 350)
    const at = await visit(step.region, me)
    if (!at || me !== turn) return say(step.text)
    const { on, page } = at
    if (step.latex || hasTex(step.text)) await needTex()
    const flow = !step.latex && hasTex(step.text)
    const scan = scanPage(on, page)
    const text: TextBox = { id: '', page: page.id, at: 0, tool: 'text', by: 'tutor', text: step.text, x: 0, y: 0, w: 0, size: 24, color: TUTOR_INK }
    const sum = step.latex ? tex(step.latex) : flow ? rich(step.text).html : undefined
    const measure = (w: number, size: number) => (sum ? sizeOfSum(sum, size, flow ? w : 0) : layout({ ...text, w, size }))
    const near = focus?.pageId === page.id ? focus.box : step.region.box
    const spot = (size: typeof measure) => (scan ? freeSpot(scan, step.region.box, near, size) : null)
    // 학생의 글씨는 글꼴보다 자리를 더 쓸 수 있다. 그 크기로 먼저 찾고, 없으면 글꼴로 찾는다.
    const byHand = await handMeasure(step.text, step.latex)
    if (me !== turn) return
    const roomy = byHand && spot(byHand), own = roomy && !isDark(scan!, roomy.box)
    const fit = own ? roomy : spot(measure)
    if (!fit) return say(step.text) // 여백이 없으면 답 안에 쓴다
    const region = { ...step.region, box: fit.box }
    focus = region
    spots = [...spots, region] // 쓰기 전에 말풍선이 비켜 준다
    place = null
    if (!(await visit(region, me)) || me !== turn) return
    placeIt()
    const dark = !!scan && isDark(scan, fit.box)
    const strokes = !own ? null : await handWrite(step.text, fit.box, fit.size, page, step.latex)
    if (me !== turn) return
    if (strokes) return scribble(on, page, strokes, writingTime(step.text), dark).then(wrote)
    const item = { ...text, ...fit.box, w: fit.box.w + 2, size: fit.size, color: dark ? TUTOR_LIGHT : TUTOR_INK }
    const base = { noteId: on.note.id, pageId: page.id, dark, tex: sum }
    const { lines } = layout(item), length = [...item.text].length, row = item.size * LINE_HEIGHT
    const widths = lines.map((l) => widthOf(l, item.size)), all = widths.reduce((n, w) => n + w, 0)
    const final: Drawn = { ...base, item }
    await movePen(page.id, { x: item.x, y: item.y + item.size }, on)
    if (sum) talk!.drawn.push(final)
    await clock.tween(calm() ? 0 : Math.max(700, Math.min(4200, length * 62)), (k) => {
      if (sum) {
        final.shown = k
        layer?.pen({ pageId: page.id, up: false, spot: { x: item.x + fit.box.w * k, y: item.y + fit.box.h * 0.8 } })
        return paint()
      }
      let w = k * all, at = 0
      while (at < widths.length - 1 && w > widths[at]) w -= widths[at++]
      live = k < 1 ? { ...base, item, shown: k, cut: { row: at, w } } : null
      if (k === 1) talk?.drawn.push(final)
      // 글자를 쓰는 손처럼 펜촉이 줄 안에서 오르내린다.
      const sway = Math.sin((w / item.size) * Math.PI * 2.4) * item.size * 0.22
      if (!calm() && !clock.rushing) layer?.pen({ pageId: page.id, up: false, spot: { x: item.x + w, y: item.y + (at + 0.58) * row + sway } })
      paint()
    })
    restPen()
    wrote()
  }
  function wrote() {
    lookUntil = Math.max(lookUntil, clock.time) + 900
    markedHere = true
    place = null // 방금 쓴 글을 가리지 않는 자리를 다시 찾는다
    placeIt()
  }

  let ruler: CanvasRenderingContext2D | undefined
  function widthOf(text: string, size: number) {
    ruler ??= document.createElement('canvas').getContext('2d')!
    ruler.font = `${size}px ${FONT}`
    return ruler.measureText(text).width
  }
  function sizeOfSum(html: string, size: number, width: number) {
    const box = Object.assign(document.createElement('div'), { className: 'tutor-sum', innerHTML: html })
    box.style.fontSize = `${size}px`
    if (width) {
      box.classList.add('flow')
      box.style.maxWidth = `${width}px`
    }
    document.body.append(box)
    const real = box.getBoundingClientRect()
    box.remove()
    return { w: Math.ceil(real.width), h: Math.ceil(real.height) }
  }

  function say(text: string, where?: 'bubble' | 'sidebar') {
    if (!talk) return
    talk.parts.push({ text, stop })
    talk.status = ''
    if (where === 'sidebar' || talk.parts.reduce((n, p) => n + p.text.length, 0) > BUBBLE_MAX) talk.where = 'sidebar'
    saidAt = clock.time
    readUntil = Math.max(readUntil, saidAt) + readingTime(text)
    look()
  }

  /** 앞 글을 읽고 표시를 볼 시간을 준다. 떠나기 전 첫 마디는 돌아와서 다시 보이므로 훑을 만큼만 기다린다. */
  const settle = () => clock.until(markedHere || away ? Math.max(readUntil, lookUntil) : Math.min(readUntil, saidAt + 1700))

  // ---- 재생 ----
  /** 어디를 볼지 없이 쪽만 적힌 이동이면, 곧이어 올 표시가 있는 곳으로 바로 간다. */
  async function spotIn(pageId: string, next: number): Promise<Box> {
    const step = await Promise.race([talk!.feed.at(next), sleep(250)]) as Step | undefined
    const region = step?.do === 'mark' || step?.do === 'write' ? step.region : null
    return region?.pageId === pageId ? region.box : { x: 40, y: 40, w: 600, h: 120 }
  }

  async function perform(step: Step, next: number, me: number) {
    if (step.do === 'status') return
    if (step.do === 'say') {
      // 다른 줄을 가리키는 말이면 앞의 말을 읽을 때까지 기다린다. 말풍선이 그 줄로 옮겨 가기 때문이다.
      if (step.refs?.length && markedHere) await clock.until(readUntil)
      if (me !== turn) return
      if (!step.text) return cite(step.refs ?? [])
      for (const region of step.refs ?? []) talk!.sources.push({ region, name: nameOf(region) })
      if (step.refs?.length) {
        spots = step.refs
        place = null
      }
      return say(step.text, step.where)
    }
    if (step.do === 'wait') return clock.tween(step.ms)
    if (step.do === 'mark') return mark(step.region, step.style, me)
    if (step.do === 'write') return write(step, me)
    if (step.do !== 'go' && step.do !== 'back') return // AI 필기 종이는 아직 그리지 않는다
    await settle()
    if (me !== turn) return
    if (step.do === 'back') {
      if (!away || clock.rushing) return
      await goHome()
      if (me === turn) await clock.tween(calm() ? 0 : HOME_MS)
      return
    }
    fadeBubble()
    stop = talk!.parts.length + 1 // 이 뒤로 하는 말은 그곳에서 하는 말이다
    markedHere = false
    readUntil = lookUntil = 0
    spots = []
    await visit({ noteId: step.noteId, pageId: step.pageId, box: step.box ?? await spotIn(step.pageId, next) }, me)
  }

  async function play() {
    const now = talk!, me = ++turn
    clock.stop()
    clock = createClock()
    Object.assign(now, { state: 'playing', parts: [], drawn: now.kept ? now.drawn : [], sources: [], message: '', toured: false, halted: false })
    stop = 0
    focus = live = null
    away = handsOn = markedHere = hushed = false
    readUntil = saidAt = lookUntil = 0
    spots = []
    place = dragged = null
    for (const said of [bubble, side]) said.querySelector('.said')!.replaceChildren()
    changed(true)
    look()
    for (let i = 0; ; i++) {
      clearTimeout(slowTimer)
      slow = false
      slowTimer = window.setTimeout(() => { slow = true; look() }, SLOW_MS)
      setTimeout(() => { if (me === turn && now.feed.waiting) look() }, 120)
      const step = await now.feed.at(i)
      clearTimeout(slowTimer)
      if (me !== turn) return
      await clock.gate()
      if (me !== turn || !step) break
      await perform(step, i + 1, me)
      if (me !== turn) return
    }
    if (me !== turn) return
    if (away) {
      await settle()
      await clock.gate()
      if (me !== turn) return
      await goHome()
    }
    if (me !== turn) return
    now.message = now.feed.failed
    now.state = now.message || !now.parts.length && !now.drawn.length ? 'failed' : 'done'
    now.message ||= now.state === 'failed' ? '답을 가져오지 못했어요.' : ''
    changed(false)
    look()
  }

  /** 가 보지 않은 근거. 단추로만 달아 두고, 누르면 그곳에 밑줄을 긋는다. */
  function cite(regions: Region[]) {
    for (const region of regions) {
      const source: Source = { region, style: 'underline', name: nameOf(region) }
      talk!.sources.push(source)
      if (region.noteId === desk?.note.id || region.noteId === book?.note.id) continue
      getNote(region.noteId).then((note) => {
        if (!note) return
        source.name = `${note.title || '제목 없음'} ${note.pages.findIndex((p) => p.id === region.pageId) + 1}쪽`
        look()
      }, () => {})
    }
  }

  /** 근거 단추: 그곳으로 가서 다시 긋고 머문다. */
  async function revisit({ region, style }: Source) {
    if (!talk || talk.state === 'playing') return
    const me = ++turn
    clock.stop()
    clock = createClock()
    handsOn = false
    const old = talk.drawn.filter((d) => d.pageId === region.pageId && d.noteId === region.noteId)
    const at = await visit(region, me)
    if (!at || me !== turn) return
    focus = region
    look()
    if (style && !old.length && !talk.kept) await mark(region, style, me).then(() => talk?.sources.pop())
    else if (style) {
      // 이미 그어 둔 표시를 펜으로 한 번 짚어 준다.
      await movePen(region.pageId, { x: region.box.x + region.box.w, y: region.box.y + region.box.h }, at.on)
      restPen()
    }
  }

  // ---- 보여 주기 ----
  const button = (label: string, run: () => void, primary = false) => {
    const b = Object.assign(document.createElement('button'), { type: 'button', textContent: label, onclick: run })
    b.classList.toggle('primary', primary)
    return b
  }

  function drawSaid(box: HTMLElement, all: boolean) {
    const said = box.querySelector('.said')!
    talk!.parts.forEach((part, i) => {
      let node = said.querySelector<HTMLElement>(`[data-part="${i}"]`)
      if (!node) {
        node = Object.assign(document.createElement('div'), { className: 'part' })
        node.dataset.part = String(i)
        node.dataset.tex = String(hasTex(part.text))
        node.innerHTML = rich(part.text).html
        // 긴 글은 더 촘촘히 나타나게 해서 읽는 사람을 기다리게 하지 않는다.
        node.style.setProperty('--gap', `${Math.min(46, 1500 / node.querySelectorAll('[style^="--i"]').length)}ms`)
        if (clock.rushing || calm() || talk!.state !== 'playing') node.classList.add('still')
        said.append(node)
      } else if (node.dataset.tex === 'true' && node.querySelector('code')) node.innerHTML = rich(part.text).html // 수식 글꼴이 늦게 왔다
      node.hidden = !all && part.stop !== stop
    })
  }

  function drawAfter(box: HTMLElement) {
    const after = box.querySelector('.after')!
    const { state, sources, drawn, kept, toured, halted, message } = talk!
    if (after.contains(document.activeElement) && document.activeElement instanceof HTMLInputElement) return // 이어 묻기를 쓰는 중이다
    after.replaceChildren()
    if (state === 'playing') {
      // 펜이 긋는 동안에는 그것이 설명이다. 할 말도 없이 빈 말풍선을 띄우지 않는다.
      const quiet = !talk!.parts.some((p) => box === side || p.stop === stop)
      if (quiet && clock.paused) after.append(Object.assign(document.createElement('p'), { className: 'think', textContent: '잠깐 멈췄어요' }))
      else if (talk!.feed.waiting && !clock.paused) {
        after.append(Object.assign(document.createElement('p'), { className: 'think', innerHTML: `<i class="orb"></i><span>${esc(talk!.status || (slow ? '자료를 더 찾아보고 있어요' : '생각하고 있어요'))}</span>`, ariaLabel: '답을 찾는 중' }))
      }
      return
    }
    if (message) after.append(Object.assign(document.createElement('p'), { className: 'oops', textContent: message }))
    if (halted) after.append(Object.assign(document.createElement('p'), { className: 'think', textContent: '설명을 중단했어요' }))
    // 같은 쪽이면 표시를 그었던 근거를 남긴다. 그래야 단추를 누를 때 다시 짚어 준다.
    const unique = [...sources].sort((a, b) => Number(!a.style) - Number(!b.style)).filter((s, i, all) => s.name && all.findIndex((o) => o.region.pageId === s.region.pageId && o.region.noteId === s.region.noteId) === i)
      .filter((s) => s.region.pageId !== talk!.ask.region.pageId || s.region.noteId !== talk!.ask.region.noteId)
    if (unique.length) {
      const row = Object.assign(document.createElement('div'), { className: 'sources' })
      for (const s of unique) row.append(button(s.name, () => { revisit(s) }))
      after.append(row)
    }
    const row = Object.assign(document.createElement('div'), { className: 'acts' })
    if (state === 'failed') row.append(button('다시 묻기', () => { const { ask } = talk!; open({ ...ask, id: newId() }) }, true))
    if (state === 'done') {
      if (talk!.feed.offer === 'find') row.append(button('자료에서 찾기', () => { const { ask, question, pen } = talk!; open({ ...ask, id: newId(), find: true }, { question, pen }) }))
      if (box === bubble) row.append(button('이어 묻기', () => followUp(after)))
      if (toured || halted) row.append(button('다시 보기', () => { play() }))
      if (drawn.length && !kept) row.append(button('표시 남기기', keep))
      if (kept) row.append(Object.assign(document.createElement('span'), { textContent: '노트에 남겼어요' }))
    }
    after.append(row)
  }

  function drawTour() {
    const paused = clock.paused && talk!.state === 'playing'
    const on = away || paused
    if (!on && !tour.hidden && tour.isConnected) leave(tour, { opacity: 0, transform: 'translateY(14px)' }, 240)
    tour.hidden = !on
    if (!on) return
    const key = `${talk!.state}${paused}${focus?.pageId}${away}`
    if (tour.dataset.key === key) return
    tour.dataset.key = key
    tour.replaceChildren()
    if (talk!.state !== 'playing') return tour.append(button('질문한 곳으로', () => { goHome() }, true))
    const small = (name: 'pause' | 'next', label: string, run: () => void) => Object.assign(document.createElement('button'), { type: 'button', className: 'icon', ariaLabel: label, title: label, innerHTML: icon(name), onclick: run })
    const stopper = button('중단하기', halt)
    stopper.className = 'halt'
    stopper.insertAdjacentHTML('afterbegin', icon('stop'))
    if (paused) tour.append(button(away ? '이어서 보기' : '짚어 주는 곳 보기', () => { resume() }, true), button('답만 보기', () => { rush() }), ...(away ? [stopper] : []))
    else tour.append(small('pause', '멈춤', pause), small('next', '다음', () => clock.skip()), button('답만 보기', () => { rush() }), stopper)
  }

  /** 지금 상태를 화면에 옮긴다. 여러 번 불러도 같다. */
  function look() {
    if (!talk || !desk || !stage) return
    const sidebar = talk.where === 'sidebar'
    // 글이 늘거나 자리가 바뀌기 전의 모습. 여기서부터 이어서 움직인다.
    const before = shownBubble()
    if (sidebar && !bubble.hidden) fadeBubble()
    if (sidebar && !side.isConnected) {
      for (const other of desk.el.parentElement!.querySelectorAll<HTMLElement>('.panel')) other.hidden = true
      desk.el.after(side)
      side.classList.toggle('still', stay)
      stay = false
      clip()
      side.querySelector('.earlier')!.innerHTML = talk.earlier.map((t) => `${asked(t)}<div class="said">${rich(t.parts.map((p) => p.text).join('\n')).html}</div>`).join('')
      side.querySelector('.asked')!.innerHTML = asked(talk)
    }
    if (!sidebar && side.isConnected) dropSide()
    bubble.hidden = sidebar
    const box = sidebar ? side : bubble
    drawSaid(box, sidebar || !away)
    drawAfter(box)
    if (sidebar) drawComposer()
    bubble.classList.toggle('mute', hushed || !bubble.querySelector('.part:not([hidden]), .after > *'))
    const turned = chat.dataset.state !== talk.state // 다 끝나 근거와 단추가 생길 때도 끝까지 내린다
    chat.dataset.state = talk.state
    if (sidebar && (turned || talk.state === 'playing')) chat.scrollTo({ top: chat.scrollHeight, behavior: calm() ? 'auto' : 'smooth' })
    box.classList.toggle('held', clock.paused)
    drawTour()
    glow()
    placeIt(before)
    paint()
  }

  /** 지금 눈에 보이는 말풍선의 자리. 안 보이면 null */
  function shownBubble(): Box | null {
    const host = stage?.el
    if (!host || !bubble.isConnected || bubble.hidden || bubble.style.visibility || bubble.classList.contains('mute') || !bubble.style.translate) return null
    const r = bubble.getBoundingClientRect(), h = host.getBoundingClientRect()
    return { x: r.x - h.x, y: r.y - h.y, w: r.width, h: r.height }
  }
  /** 말풍선을 지금 모습 그대로 흐려지게 하고, 진짜는 숨겨 다음 자리에서 새로 나타나게 한다. */
  function fadeBubble() {
    if (!shownBubble()) return
    leave(bubble, { opacity: 0, transform: 'scale(.97)' })
    for (const part of bubble.querySelectorAll('.part')) part.classList.add('still') // 다시 보일 때는 이미 읽은 글이다
    bubble.classList.add('mute')
  }
  let moving: Animation | undefined
  /** 처음 보일 때는 꼬리에서 자라나고, 보이던 것이 바뀌면 그 모습에서 이어진다. */
  function animateBubble(from: Box | null, to: Box) {
    if (from && Math.hypot(from.x - to.x, from.y - to.y) < 1 && Math.abs(from.h - to.h) < 1) return
    moving?.cancel()
    if (calm() || dragged) return
    const near = from && Math.hypot(from.x - to.x, from.y - to.y) < 260
    if (from && !near) leave(bubble, { opacity: 0 })
    moving = near
      ? bubble.animate([{ transform: `translate(${from.x - to.x}px, ${from.y - to.y}px)`, height: `${from.h}px` }, { transform: 'none', height: `${to.h}px` }], { duration: 340, easing: MOVE })
      : bubble.animate([{ opacity: 0, transform: 'scale(.92)' }, { opacity: 1, transform: 'none' }], { duration: 300, easing: EASE })
    // 늘어나는 동안 단추가 말풍선 밖에 먼저 보이지 않게 한다.
    if (near && to.h > from.h + 1) bubble.querySelector('.after')!.animate([{ opacity: 0 }, { opacity: 0, offset: 0.45 }, { opacity: 1 }], 380)
  }
  /** 커지는 중이어도 다 커졌을 때의 크기를 준다. */
  const bubbleSize = () => ({ w: bubble.offsetWidth, h: bubble.querySelector<HTMLElement>('.said')!.offsetHeight + bubble.querySelector<HTMLElement>('.after')!.offsetHeight + bubble.offsetHeight - bubble.clientHeight })

  /** 이어 물어서 다시 그리는 것이면 사이드바가 새로 밀려 들어오지 않게 한다. */
  let stay = false
  function dropSide() {
    leave(side, { transform: narrow() ? 'translateY(104%)' : 'translateX(calc(100% + 12px))' }, 340)
    side.remove()
  }

  const asked = (t: Talk) => (t.question ? `<p class="ask">${esc(t.question)}</p>` : t.clip ? `<p class="ask clip"><img src="${t.clip}" alt="누른 글"></p>` : '')
  /** 대화에 보일 질문. 직접 쓴 말이 없으면 누른 글을 오려 온다. */
  function clip() {
    const page = desk && talk && !talk.question && !talk.clip && pageOf(desk, talk.ask.region.pageId)
    if (page) talk!.clip = snapshot(desk!, page, talk!.ask.region.box)
  }
  function drawComposer() {
    const send = composer.querySelector('button')!, stops = talk?.state === 'playing' && !composer.querySelector('input')!.value.trim()
    const label = stops ? '중단하기' : '묻기'
    if (send.ariaLabel === label) return
    send.ariaLabel = send.title = label
    send.innerHTML = icon(stops ? 'stop' : 'send')
  }

  const meets = (a: Region, b: Region) => a.noteId === b.noteId && a.pageId === b.pageId && touching(a.box, b.box)
  const isSpot = (region: Region) => spots.some((s) => meets(s, region))
  /** 짚는 곳이 이어진 여러 줄이면 한 덩이로 보고 그 옆에 놓는다. 너무 크면 지금 긋는 줄만 본다. */
  function wholeFocus(on: Desk, at: Region): Region {
    const near = isSpot(at) ? spots.filter((s) => s.noteId === at.noteId && s.pageId === at.pageId) : []
    const x = Math.min(at.box.x, ...near.map((s) => s.box.x)), y = Math.min(at.box.y, ...near.map((s) => s.box.y))
    const w = Math.max(at.box.x + at.box.w, ...near.map((s) => s.box.x + s.box.w)) - x
    const h = Math.max(at.box.y + at.box.h, ...near.map((s) => s.box.y + s.box.h)) - y
    return h * on.view().s < areaOf(on).h * 0.4 ? { ...at, box: { x, y, w, h } } : at
  }

  /** 말풍선을 짚는 글 옆에 둔다. 화면이 움직이면 종이에 붙은 것처럼 따라간다. */
  function placeIt(before = shownBubble()) {
    if (!talk || !stage || bubble.hidden) return
    const target = away && focus?.noteId === stage.note.id ? wholeFocus(stage, focus) : talk.ask.region
    if (target.noteId !== stage.note.id || stage.top(target.pageId) === undefined) return void (bubble.style.visibility = 'hidden')
    const at = onScreen(stage, target), size = bubbleSize(), all = stage.size()
    // 글이 화면 밖이면 함께 나간다.
    bubble.style.visibility = at.x > all.w || at.y > all.h || at.x + at.w < 0 || at.y + at.h < 60 ? 'hidden' : ''
    const area = areaOf(stage)
    if (dragged) {
      const { x, y } = into({ x: 4, y: 4, w: all.w - 8, h: all.h - 8 }, { x: at.x + dragged.x, y: at.y + dragged.y }, size)
      bubble.dataset.side = 'over'
      bubble.style.translate = `${x}px ${y}px`
      return
    }
    const key = `${target.noteId}/${target.pageId}`
    if (cover?.key !== key || !cover.scan) cover = { key, scan: scanPage(stage, pageOf(stage, target.pageId)!) }
    const scan = cover.scan, { s } = stage.view(), origin = toScreen(stage, target.pageId, { x: 0, y: 0 })
    const hides = (b: Box) => {
      const box = { x: (b.x - origin.x) / s, y: (b.y - origin.y) / s, w: b.w / s, h: b.h / s }
      const onPage = (d: { noteId: string; pageId: string }) => d.noteId === target.noteId && d.pageId === target.pageId
      // 비서가 쓴 것과 이제 짚거나 쓸 자리도 가리지 않는다.
      if (talk!.drawn.some((d) => onPage(d) && touching(bounds(d.item), box)) || spots.some((r) => onPage(r) && touching(r.box, box))) return 1
      if (!scan) return 0
      return Math.min(1, (inkIn(scan, box) / ((box.w * box.h) / 6.25)) * 8)
    }
    const spotOf = (p: Place) => placeAt(p.side, p.align, at, size, p.far)
    const now = `${size.w}x${size.h}`
    const fits = place && place.side !== 'over' && (() => {
      const spot = spotOf(place), kept = into(area, spot, size)
      const inside = place.side === 'above' || place.side === 'below' ? Math.abs(spot.y - kept.y) < 1 : Math.abs(spot.x - kept.x) < 1
      // 말이 늘어 커진 말풍선이 글을 덮게 됐으면 자리를 다시 찾는다.
      return inside && (now === placedSize || hides({ ...kept, ...size }) <= CLEAR)
    })()
    const fresh = !fits || now !== placedSize || !before
    if (!fits) place = placeBubble(area, at, size, hides, talk.pen)
    placedSize = now
    const spot = place!.side === 'over' ? place! : into(area, spotOf(place!), size)
    bubble.dataset.side = place!.far ? 'over' : place!.side
    bubble.style.setProperty('--tail', `${Math.max(22, Math.min(size.w - 22, at.x + Math.min(at.w / 2, 120) - spot.x))}px`)
    bubble.style.setProperty('--tail-y', `${Math.max(22, Math.min(size.h - 22, at.y + at.h / 2 - spot.y))}px`)
    const end = { x: Math.round(spot.x), y: Math.round(spot.y), ...size }
    bubble.style.translate = `${end.x}px ${end.y}px`
    bubble.style.transformOrigin = `var(--tail) ${place!.side === 'above' ? 100 : 0}%`
    if (fresh && !bubble.classList.contains('mute') && !bubble.style.visibility) animateBubble(before, end)
  }

  function onFrame() {
    if (!talk || !stage) return
    const view = stage.view(), { w, h } = stage.size()
    const moved = seen && seen.w === w && seen.h === h && (Math.abs(view.x - seen.view.x) > 1 || Math.abs(view.y - seen.view.y) > 1 || view.s !== seen.view.s)
    if (seen && (seen.w !== w || seen.h !== h)) place = null
    seen = { view, w, h }
    if (moved && !flying) touched()
    placeIt()
    paint()
  }

  // ---- 학생이 하는 일 ----
  function keep() {
    if (!talk) return
    for (const noteId of new Set(talk.drawn.map((d) => d.noteId))) {
      const list = talk.drawn.filter((d) => d.noteId === noteId)
      const at = Date.now()
      const items: Item[] = list.map(({ item }, i) => ({ ...item, ...(item.tool === 'text' ? { text: item.text.replaceAll('$', '') } : {}), id: newId(), at: at + i }))
      const on = desk?.note.id === noteId ? desk : book?.note.id === noteId ? book : null
      if (on) on.keep(items)
      else saveItems(noteId, items, []).catch(console.error)
    }
    talk.drawn = []
    talk.kept = true
    look()
  }

  function askMore(text: string) {
    if (talk) open({ id: newId(), region: talk.ask.region, blockIds: talk.ask.blockIds, text, followUpOf: talk.ask.id })
  }

  function followUp(after: Element) {
    const form = Object.assign(document.createElement('form'), { className: 'composer' })
    form.innerHTML = `<input type="text" aria-label="이어서 물을 말" placeholder="이어서 물어보세요" maxlength="500" autocomplete="off"><button aria-label="묻기">${icon('send')}</button>`
    form.onsubmit = (e) => {
      e.preventDefault()
      const text = form.querySelector('input')!.value.trim()
      if (!text || !talk) return
      form.querySelector('input')!.blur()
      askMore(text)
    }
    after.querySelector('.acts')!.replaceWith(form)
    form.querySelector('input')!.focus({ preventScroll: true })
    placeIt()
  }

  bubble.querySelector<HTMLElement>('.grip')!.onpointerdown = (e) => {
    const grip = e.currentTarget as HTMLElement
    if ((e.target as HTMLElement).closest('button') || !talk || !stage) return
    grip.setPointerCapture(e.pointerId)
    const target = away && focus ? wholeFocus(stage, focus) : talk.ask.region
    const at = onScreen(stage, target), now = bubble.getBoundingClientRect(), host = stage.el.getBoundingClientRect()
    const from = { x: now.x - host.x - at.x - e.clientX, y: now.y - host.y - at.y - e.clientY }
    grip.onpointermove = (m) => {
      dragged = { x: from.x + m.clientX, y: from.y + m.clientY }
      placeIt()
    }
    grip.onpointerup = grip.onpointercancel = () => { grip.onpointermove = null }
  }

  const ours = (e: Event) => (e.target as Element).closest?.('.bubble, .tour, .toolbar, .selection, .book header, textarea')
  const onDown = (e: Event) => { if (!ours(e)) touched() }
  /** 쓰는 펜이 말풍선 밑으로 들어가면 비쳐 보이게 한다. */
  const onMove = (e: PointerEvent) => {
    if (!talk || bubble.hidden) return
    const r = bubble.getBoundingClientRect()
    bubble.classList.toggle('faint', !!desk?.busy() && e.clientX > r.left - 20 && e.clientX < r.right + 20 && e.clientY > r.top - 20 && e.clientY < r.bottom + 20)
  }
  const onKey = (e: KeyboardEvent) => {
    if (!talk || (e.target as HTMLElement).closest?.('dialog, .popup, textarea')) return
    if (e.key === 'Escape') {
      if (talk.state === 'playing' && away) rush()
      else close()
    }
    if (e.key === ' ' && talk.state === 'playing' && (away || clock.paused) && !(e.target as HTMLElement).closest?.('input, button')) {
      e.preventDefault()
      if (clock.paused) resume()
      else pause()
    }
  }

  function end() {
    turn++
    clock.stop()
    clearTimeout(slowTimer)
    hidePen()
    talk?.cancel.abort()
    live = null
    closeBook()
    for (const [id, job] of books) {
      books.delete(id)
      job.then((b) => b?.close())
    }
    away = flying = hushed = false
    flight++
    cover = null
    glow()
  }

  function close() {
    if (!talk) return
    fadeBubble()
    if (!tour.hidden && tour.isConnected) leave(tour, { opacity: 0, transform: 'translateY(14px)' }, 240)
    end()
    talk = null
    stage = null
    glow()
    layer?.close()
    layer = null
    bubble.remove()
    if (side.isConnected) dropSide()
    tour.remove()
    changed(false)
  }

  function open(ask: Ask, { question = ask.text ?? '', pen = false } = {}) {
    if (!desk || desk.note.id !== ask.region.noteId || desk.top(ask.region.pageId) === undefined) return
    clip()
    const before = ask.followUpOf && talk?.ask.id === ask.followUpOf ? talk : null
    const where = before?.where ?? 'bubble'
    fadeBubble()
    if (talk) end()
    if (!before && side.isConnected) dropSide()
    const cancel = new AbortController()
    talk = {
      ask, question, where, cancel, pen, parts: [], drawn: [], sources: [], home: homeOf(desk), earlier: before ? [...before.earlier, before] : [],
      state: 'playing', message: '', status: '', toured: false, kept: false, halted: false, feed: null!,
    }
    talk.feed = createFeed(source(ask, cancel.signal), { step: prepare, end: () => look() })
    stay = !!before && side.isConnected
    if (stay) side.remove() // 앞 질문을 접어 다시 그린다
    mount(desk)
    play().catch((error) => {
      console.error(error)
      if (talk) Object.assign(talk, { state: 'failed', message: '설명을 보여 주지 못했어요.' })
      changed(false)
      look()
    })
  }

  return {
    open, close,
    get busy() { return talk?.state === 'playing' },
    attach(next: Desk) {
      desk = next
      const stops = [next.watch(() => { if (stage === next) onFrame() })]
      next.el.addEventListener('pointerdown', onDown, true)
      next.el.addEventListener('wheel', onDown, { capture: true, passive: true })
      next.el.addEventListener('pointermove', onMove, { capture: true, passive: true })
      addEventListener('keydown', onKey)
      unwatch = () => {
        for (const run of stops) run()
        removeEventListener('keydown', onKey)
      }
      // 묻고 나서 다른 노트를 보고 왔으면 답이 그대로 있다.
      if (talk?.ask.region.noteId === next.note.id && next.top(talk.ask.region.pageId) !== undefined) {
        place = null
        if (talk.state !== 'playing') for (const part of bubble.querySelectorAll('.part')) part.classList.add('still')
        mount(next)
      }
      return () => {
        // 편집기가 닫힌다. 남은 답은 글로만 받아 두었다가 이 노트로 돌아오면 보여 준다.
        unwatch()
        if (talk?.state === 'playing') {
          grabbed = true
          clock.rush()
        }
        if (away && talk) next.setView(homeView(next, talk.home)) // 다시 열면 짚던 곳이 아니라 질문한 곳이 보인다
        live = null
        closeBook()
        away = flying = hushed = false
        flight++
        glow()
        stop = 0
        layer?.close()
        layer = stage = desk = null
        bubble.remove()
        side.remove()
        tour.remove()
      }
    },
  }
}
