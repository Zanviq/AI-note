import {
  createNote, deleteFolder, deleteNote, listFolders, listNotes, newId, patchNote, saveFolder, searchText, upload,
  type Folder, type Note,
} from './api.ts'
import { exportNote } from './export.ts'
import { foreseeSettings } from './foresee/index.ts'
import { teachHand } from './hand/teach.ts'
import { icon } from './icons.ts'
import { PAGE_H, PAGE_W, type Page, type Paper } from './ink.ts'
import { openPdf } from './pdf.ts'
import { draw, ready } from './preview.ts'
import { list, recent } from './seen.ts'
import { dropTab } from './tabs.ts'
import { COLORS, ask, askName, busy, esc, menu, swatches, textField, type Entry } from './ui.ts'

const PAPERS: [Paper, string][] = [['line', '줄'], ['grid', '모눈'], ['dot', '점'], ['blank', '무지']]
const SORTS: Record<string, [label: string, compare: (a: Note, b: Note) => number]> = {
  edited: ['최근 수정순', (a, b) => b.updatedAt - a.updatedAt],
  created: ['최근 만든순', (a, b) => b.createdAt - a.createdAt],
  name: ['이름순', (a, b) => nameOf(a).localeCompare(nameOf(b), 'ko')],
}
/** 새 폴더의 색. 색 점은 학생이 다른 색을 골랐을 때만 보인다. */
const PLAIN = COLORS[8]
/** 이어서 쓰기에서 보여 줄 쪽의 왼쪽 끝과 폭. 여백을 조금 잘라 글씨를 크게 보인다. */
const PEEK_X = 30, PEEK_W = PAGE_W - PEEK_X * 2
const LOGO = '<svg viewBox="0 0 30 30" aria-hidden="true"><path d="M4 21C7 8 12 5 13.6 8.4 15.3 12 8.4 20.5 11.6 22c2.6 1.2 5.2-6.6 7.6-6.2 1.7.3.6 3.6 2.6 3.9" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"/><circle cx="25.8" cy="19.6" r="2.3" fill="currentColor"/></svg>'

/** 이어서 쓰기의 넓은 칸과 좁은 칸은 비율이 달라 그림을 따로 그린다. */
type Peek = 'wide' | 'narrow' | undefined

const nameOf = (note: Note) => note.title || '제목 없음'
const ago = new Intl.RelativeTimeFormat('ko', { numeric: 'auto' })
function dateOf(time: number) {
  const date = new Date(time)
  const days = Math.round((new Date(time).setHours(0, 0, 0, 0) - new Date().setHours(0, 0, 0, 0)) / 864e5)
  if (days === 0) {
    const minutes = Math.floor((Date.now() - time) / 6e4)
    return minutes < 1 ? '방금' : minutes < 60 ? `${minutes}분 전` : `${Math.floor(minutes / 60)}시간 전`
  }
  if (days > -7) return ago.format(days, 'day')
  return date.toLocaleDateString('ko-KR', { year: days > -180 ? undefined : 'numeric', month: 'long', day: 'numeric' })
}

/** 찾는 말. 노트를 열었다 돌아오면 그대로 있고, 다른 폴더로 가면 지운다. */
let query = ''
/** 목록을 떠날 때의 스크롤. 같은 목록으로 돌아오면 보던 곳에서 이어 간다. */
let scrolled = 0

/** place: '' 전체, 'star' 즐겨찾기, 'trash' 휴지통, 'folder/아이디' 폴더 */
export async function openLibrary(root: HTMLElement, place: string, fail: (error: unknown, message?: string) => void) {
  let notes: Note[] = []
  let folders: Folder[] = []
  /** 안에 찾는 글자가 있는 노트 */
  let found = new Set<string>()
  const back = place === list.place
  if (!back) query = ''
  list.place = place
  const folderId = () => (place.startsWith('folder/') ? place.slice(7) : null)

  const act = (job: Promise<unknown>) => job.then(refresh).catch(fail)

  // ---- 만들기 ----
  function blankNote(fields: Partial<Note>): Note {
    const now = Date.now()
    return {
      id: newId(), title: '', createdAt: now, updatedAt: now, folderId: folderId(), star: 0, trashedAt: null,
      cover: '', paper: 'line', file: null, pages: [{ id: newId(), h: PAGE_H }], ...fields,
    }
  }
  async function add(note: Note) {
    await createNote(note)
    location.hash = `note/${note.id}`
  }
  const lastPaper = (): Paper => JSON.parse(localStorage.getItem('newNote') ?? '{}').paper ?? 'line'

  async function askNote() {
    const last = lastPaper()
    const form = await ask('새 노트', `
      ${textField('title', '제목', '', '제목 없음')}
      <fieldset><legend>속지</legend><div class="choices">${PAPERS.map(([p, label]) => `
        <label><input type="radio" name="paper" value="${p}"${p === last ? ' checked' : ''}>
        <span class="sheet ${p}"></span><small>${label}</small></label>`).join('')}</div></fieldset>`)
    if (!form) return
    const paper = form.get('paper') as Paper
    localStorage.setItem('newNote', JSON.stringify({ paper }))
    await add(blankNote({ title: String(form.get('title')).trim(), paper }))
  }

  async function askFolder(folder?: Folder) {
    const form = await ask(folder ? '폴더 바꾸기' : '새 폴더', `
      ${textField('name', '이름', folder?.name ?? '', '새 폴더')}
      <fieldset><legend>색</legend>${swatches('color', folder?.color ?? PLAIN)}</fieldset>`)
    if (!form) return
    const id = folder?.id ?? newId()
    await saveFolder({
      id, createdAt: folder?.createdAt ?? Date.now(),
      name: String(form.get('name')).trim() || '새 폴더', color: String(form.get('color')),
    })
    await refresh()
    if (!folder) go(`folder/${id}`)
  }

  function pickPdf() {
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = 'application/pdf'
    input.onchange = () => {
      const file = input.files?.[0]
      if (file) busy('PDF를 가져오는 중이에요…', importPdf(file)).catch((error) => fail(error, error?.name === 'PasswordException'
        ? '암호가 걸린 PDF는 아직 열 수 없어요.'
        : 'PDF를 가져오지 못했어요. 파일이 열리는지 확인해 주세요.'))
    }
    input.click()
  }
  async function importPdf(file: File) {
    const pdf = await openPdf(await file.arrayBuffer())
    try {
      const pages: Page[] = []
      for (let i = 1; i <= pdf.count; i++) pages.push({ id: newId(), h: await pdf.height(i), pdf: i })
      const cover = await new Promise<Blob | null>(async (resolve) => (await pdf.cover()).toBlob(resolve, 'image/jpeg', 0.85))
      const names = await Promise.all([upload(new Blob([file], { type: 'application/pdf' })), cover && upload(cover)])
      await add(blankNote({
        title: file.name.replace(/\.pdf$/i, '').slice(0, 100), paper: 'blank', pages, file: names[0], cover: names[1] ?? '',
      }))
    } finally {
      pdf.close()
    }
  }

  // ---- 메뉴 ----
  async function rename(note: Note) {
    const title = await askName('이름 바꾸기', note.title)
    if (title !== null) act(patchNote(note.id, { title }))
  }
  const remove = (note: Note) => {
    if (!confirm(`"${nameOf(note)}"을(를) 영구 삭제할까요? 되돌릴 수 없어요.`)) return
    act(deleteNote(note.id))
  }
  const noteMenu = (note: Note, anchor: Element): Entry[] => place === 'trash'
    ? [
        { label: '복원', icon: 'undo', run: () => act(patchNote(note.id, { trashedAt: null })) },
        { label: '영구 삭제', icon: 'trash', danger: true, run: () => remove(note) },
      ]
    : [
        { label: note.star ? '즐겨찾기에서 빼기' : '즐겨찾기', icon: 'star', run: () => act(patchNote(note.id, { star: note.star ? 0 : 1 })) },
        { label: '이름 바꾸기', icon: 'edit', run: () => rename(note) },
        { label: '폴더로 옮기기', icon: 'folder', run: () => menu(anchor, [
          { label: '폴더 없음', checked: note.folderId === null, run: () => act(patchNote(note.id, { folderId: null })) },
          ...folders.map((f) => ({ label: f.name, checked: note.folderId === f.id, run: () => { act(patchNote(note.id, { folderId: f.id })) } })),
        ]) },
        { label: 'PDF로 내보내기', icon: 'export', run: () => { busy('PDF를 만드는 중이에요…', exportNote(note)).catch((error) => fail(error, 'PDF로 내보내지 못했어요. 다시 해 보세요.')) } },
        { label: '휴지통으로', icon: 'trash', danger: true, run: () => {
          dropTab(note.id)
          act(patchNote(note.id, { trashedAt: Date.now() }))
        } },
      ]
  const folderMenu = (folder: Folder): Entry[] => [
    { label: '이름과 색 바꾸기', icon: 'edit', run: () => { askFolder(folder).catch(fail) } },
    { label: '폴더 삭제', icon: 'trash', danger: true, run: () => {
      if (confirm(`"${folder.name}" 폴더를 삭제할까요? 안에 있는 노트는 지워지지 않고 전체에 남아요.`)) act(deleteFolder(folder.id))
    } },
  ]

  const makeMenu = (): Entry[] => [
    { label: '새 노트', icon: 'note', run: () => { askNote().catch(fail) } },
    { label: '빠른 노트', icon: 'edit', run: () => { add(blankNote({ paper: lastPaper() })).catch(fail) } },
    { label: 'PDF 가져오기', icon: 'pdf', run: pickPdf },
    { label: '새 폴더', icon: 'folder', run: () => { askFolder().catch(fail) } },
  ]
  const moreMenu = (): Entry[] => {
    const gone = notes.filter((n) => n.trashedAt !== null).length
    return [
      { label: gone ? `휴지통 (${gone})` : '휴지통', icon: 'trash', run: () => go('trash') },
      { label: '내 글씨 알려 주기', icon: 'write', run: teachHand },
      { label: '미리 준비하기 설정', icon: 'ready', run: () => { foreseeSettings().catch((error) => fail(error, '설정을 불러오거나 바꾸지 못했어요. 다시 해 보세요.')) } },
    ]
  }

  // ---- 그림: 보이는 것부터 하나씩 그린다 ----
  const wanted = new Set<HTMLElement>()
  let drawing = false
  const sight = new IntersectionObserver((entries) => {
    for (const { target, isIntersecting } of entries) wanted[isIntersecting ? 'add' : 'delete'](target as HTMLElement)
    work()
  }, { rootMargin: '300px' })

  async function work() {
    if (drawing) return
    drawing = true
    for (let el; (el = wanted.values().next().value);) {
      wanted.delete(el)
      sight.unobserve(el)
      const note = notes.find((n) => n.id === el.dataset.pic)
      if (!note) continue
      // 그리지 못한 그림 하나 때문에 목록이 멈추거나 오류 창이 뜨지 않게 한다. 그 칸만 빈 종이로 남는다.
      await paint(el, note).catch(console.error)
    }
    drawing = false
  }

  async function paint(el: HTMLElement, note: Note) {
    const peek = el.dataset.peek as Peek
    const size = peek
      ? { width: Math.min(1400, Math.round(el.clientWidth * devicePixelRatio)), ratio: el.clientHeight / el.clientWidth, x: PEEK_X, w: PEEK_W }
      : { width: 480, ratio: 4 / 3 }
    if (!el.isConnected || !size.width) return // 그사이 목록이 바뀌어 사라진 칸
    const spot = peek ? spotOf(note) : { page: note.pages[0] }, slot = slotOf(note, peek)
    const url = ready(slot, note, spot) ?? await draw(slot, note, { ...spot, ...size })
    el.innerHTML = `<img src="${url}" alt="">`
  }

  const slotOf = (note: Note, peek: Peek) => `${peek ?? 'first'}/${note.id}`

  /** 마지막에 보던 쪽과 그 자리. 본 적이 없거나 쪽이 지워졌으면 첫 쪽의 맨 위 */
  function spotOf(note: Note) {
    const seen = recent().find((s) => s.id === note.id)
    const page = note.pages.find((p) => p.id === seen?.pageId)
    return page ? { page, middle: seen!.y } : { page: note.pages[0], middle: 0 }
  }

  function picture(note: Note, peek?: Peek) {
    const url = ready(slotOf(note, peek), note, peek ? spotOf(note) : { page: note.pages[0] })
    return `<span class="${peek ? 'peek' : 'first'}"${url ? '' : ` data-pic="${note.id}"${peek ? ` data-peek="${peek}"` : ''}`}>${url ? `<img src="${url}" alt="">` : ''}</span>`
  }

  // ---- 목록 ----
  const has = (text: string) => text.toLowerCase().includes(query.toLowerCase())

  async function search(typed: string) {
    query = typed.trim()
    const q = query
    const ids = q ? await searchText(q) : []
    if (q !== query) return // 그사이 더 썼다
    found = new Set(ids)
    renderMain()
  }

  /** 화면을 새로 열지 않고 목록만 바꾼다. */
  function go(next: string) {
    if (next !== place) history.pushState(null, '', `#${next}`)
    place = list.place = next
    query = root.querySelector<HTMLInputElement>('.find input')!.value = ''
    renderMain()
  }

  function render() {
    root.innerHTML = `
      <div class="library">
        <header class="head"><div>
          <a class="brand" href="#" data-place="" aria-label="AI 노트, 전체 노트 보기">${LOGO}<span>AI 노트</span></a>
          <label class="find">${icon('search')}<input type="search" value="${esc(query)}" placeholder="제목, 글자로 찾기" aria-label="제목이나 글자로 찾기" maxlength="100" autocomplete="off" enterkeyhint="search"></label>
          <button type="button" class="btn main" data-do="make" aria-haspopup="menu" aria-label="새로 만들기">${icon('plus')}<span>새로 만들기</span></button>
          <button type="button" class="icon" data-do="more" aria-haspopup="menu" aria-label="더 보기" title="더 보기">${icon('more')}</button>
        </div></header>
        <main class="shelf"></main>
      </div>`
    renderMain()
  }

  function resume(live: Note[]) {
    const seen = new Map(recent().map((s) => [s.id, s.at]))
    const order = [...live].sort((a, b) => (seen.get(b.id) ?? 0) - (seen.get(a.id) ?? 0) || b.updatedAt - a.updatedAt).slice(0, 3)
    if (!order.length) return ''
    return `<h2>이어서 쓰기</h2>
      <div class="resume">${order.map((n, i) => {
        const at = n.pages.indexOf(spotOf(n).page) + 1
        return `<a href="#note/${n.id}">${picture(n, i ? 'narrow' : 'wide')}<span class="label"><b>${esc(nameOf(n))}</b><small>${n.pages.length > 1 ? `${at} / ${n.pages.length}쪽` : '1쪽'}, ${dateOf(seen.get(n.id) ?? n.updatedAt)}</small></span></a>`
      }).join('')}</div>`
  }

  /** count는 고른 것에만 붙는 노트 개수 */
  const chip = (count: number, to: string, label: string, color = PLAIN) =>
    `<button type="button" class="chip" data-place="${to}" aria-pressed="${!query && place === to}">${color === PLAIN ? '' : `<i style="--dot:${color}"></i>`}${esc(label)}${!query && place === to ? `<small>${count}</small>` : ''}</button>`

  function emptyText() {
    if (query) return '찾는 노트가 없어요.'
    if (place === 'trash') return '휴지통이 비어 있어요.'
    if (place === 'star') return '노트의 더 보기에서 즐겨찾기를 고르면 여기에 모여요.'
    return `${place ? '이 폴더에는 아직 노트가 없어요.' : '첫 노트를 만들거나, 공부할 PDF를 가져오세요.'}
      <span><button type="button" class="btn line" data-do="note">새 노트</button><button type="button" class="btn line" data-do="pdf">PDF 가져오기</button></span>`
  }

  /** 찾는 동안 입력칸이 새로 그려지면 한글 입력이 끊기므로 본문만 따로 그린다. */
  function renderMain() {
    const trash = place === 'trash'
    if (folderId() && !folders.some((f) => f.id === folderId())) { // 지워진 폴더
      history.replaceState(null, '', '#')
      place = list.place = ''
    }
    const live = notes.filter((n) => n.trashedAt === null)
    const [sortLabel, compare] = SORTS[localStorage.getItem('sort') ?? 'edited'] ?? SORTS.edited
    const here = (trash ? notes.filter((n) => n.trashedAt !== null) : live)
      .filter((n) => (query ? has(nameOf(n)) || found.has(n.id) : place === 'star' ? n.star : !folderId() || n.folderId === folderId()))
      .sort(compare)
    const folder = query ? undefined : folders.find((f) => f.id === folderId())
    const more = folder ? `<button type="button" class="icon" data-folder="${folder.id}" aria-label="${esc(folder.name)} 폴더 메뉴">${icon('more')}</button>` : ''
    const chips = query
      ? `<h2>${trash ? '휴지통에서 찾은 노트' : '찾은 노트'} ${here.length}</h2>${trash ? '' : folders.filter((f) => has(f.name)).map((f) => chip(here.length, `folder/${f.id}`, f.name, f.color)).join('')}`
      : trash ? `<button type="button" class="icon" data-place="" aria-label="전체 노트로">${icon('back')}</button><h2>휴지통</h2>`
      : `${chip(here.length, '', '전체')}${chip(here.length, 'star', '즐겨찾기')}${folders.map((f) => `${chip(here.length, `folder/${f.id}`, f.name, f.color)}${f === folder ? more : ''}`).join('')}
         <button type="button" class="icon" data-do="folder" aria-label="새 폴더" title="새 폴더">${icon('plus')}</button>`
    const main = root.querySelector('main')!, focused = main.contains(document.activeElement) && document.activeElement?.matches('.chip')
    sight.disconnect()
    wanted.clear()
    main.innerHTML = `
      ${trash || query ? '' : resume(live)}
      <div class="filter"><div>${chips}</div><button type="button" class="sort" data-do="sort" aria-haspopup="menu" aria-label="정렬: ${sortLabel}">${icon('sort')}<span>${sortLabel}</span></button></div>
      ${here.length ? `<ul class="notes">${here.map((n) => `
        <li>${trash ? picture(n) : `<a href="#note/${n.id}" aria-label="${esc(nameOf(n))} 열기">${picture(n)}</a>`}
          <div class="info"><b><span>${esc(nameOf(n))}</span>${n.star ? icon('star') : ''}</b><small>${n.file ? 'PDF ' : ''}${n.pages.length}쪽, ${dateOf(n.updatedAt)}</small>
            <button type="button" class="icon" data-note="${n.id}" aria-haspopup="menu" aria-label="${esc(nameOf(n))} 메뉴">${icon('more')}</button></div></li>`).join('')}</ul>`
        : `<div class="empty">${emptyText()}</div>`}`
    for (const el of main.querySelectorAll('[data-pic]')) sight.observe(el)
    if (focused) main.querySelector<HTMLElement>('.chip[aria-pressed=true]')?.focus({ preventScroll: true })
    showChip()
  }

  /** 폴더가 많아도 고른 폴더가 보이게 옆으로 민다. */
  function showChip() {
    const now = root.querySelector<HTMLElement>('.chip[aria-pressed=true]'), row = now?.parentElement
    if (now && row) row.scrollLeft = now.offsetLeft - (row.clientWidth - now.offsetWidth) / 2
  }

  root.onclick = (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('button, [data-place]')
    if (!b) return
    const { dataset: d } = b
    if (d.place !== undefined) {
      e.preventDefault()
      return go(d.place)
    }
    if (d.note) return menu(b, noteMenu(notes.find((n) => n.id === d.note)!, b))
    if (d.folder) return menu(b, folderMenu(folders.find((f) => f.id === d.folder)!))
    if (d.do === 'make') menu(b, makeMenu())
    if (d.do === 'more') menu(b, moreMenu())
    if (d.do === 'sort') {
      const now = localStorage.getItem('sort') ?? 'edited'
      menu(b, Object.entries(SORTS).map(([key, [label]]) => ({ label, checked: key === now, run: () => {
        localStorage.setItem('sort', key)
        renderMain()
      } })))
    }
    if (d.do === 'note') askNote().catch(fail)
    if (d.do === 'pdf') pickPdf()
    if (d.do === 'folder') askFolder().catch(fail)
  }

  let typing = 0
  root.oninput = (e) => {
    const input = e.target as HTMLInputElement
    if (input.type !== 'search') return
    clearTimeout(typing)
    typing = window.setTimeout(() => search(input.value).catch(fail), 150)
  }

  async function refresh() {
    const [allNotes, allFolders, ids] = await Promise.all([listNotes(), listFolders(), query ? searchText(query) : []])
    notes = allNotes
    folders = allFolders
    found = new Set(ids)
    if (root.firstElementChild) renderMain()
    else render()
  }
  await refresh()
  // 화면에 붙은 뒤에야 자리를 잴 수 있다.
  requestAnimationFrame(() => {
    if (back) scrollTo(0, scrolled)
    showChip()
  })
  return () => {
    scrolled = scrollY
    clearTimeout(typing)
    sight.disconnect()
    wanted.clear()
  }
}
