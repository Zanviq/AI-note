import {
  createNote, deleteFolder, deleteNote, listFolders, listNotes, newId, pageItems, patchNote, saveFolder, searchText, upload,
  type Folder, type Note,
} from './api.ts'
import { exportNote } from './export.ts'
import { art, icon } from './icons.ts'
import { PAGE_H, PAGE_W, drawPage, fileUrl, onPicture, type Page, type Paper } from './ink.ts'
import { openPdf } from './pdf.ts'
import { dropTab } from './tabs.ts'
import { COLORS, ask, askName, busy, esc, menu, segments, swatches, textField, type Entry } from './ui.ts'

const COVERS = ['loop', 'petal', 'wave', 'bloom', 'arch']
const PAPERS: [Paper, string][] = [['line', '줄'], ['grid', '모눈'], ['dot', '점'], ['blank', '무지']]
const SORTS: Record<string, [label: string, compare: (a: Note, b: Note) => number]> = {
  edited: ['최신 편집순', (a, b) => b.updatedAt - a.updatedAt],
  created: ['최신 생성순', (a, b) => b.createdAt - a.createdAt],
  name: ['이름순', (a, b) => nameOf(a).localeCompare(nameOf(b), 'ko')],
}
const KINDS = { all: '전체', pdf: 'PDF', note: '노트' }

const nameOf = (note: Note) => note.title || '제목 없음'
const ago = new Intl.RelativeTimeFormat('ko', { numeric: 'auto' })
function dateOf(time: number) {
  const date = new Date(time), now = new Date()
  const days = Math.round((new Date(time).setHours(0, 0, 0, 0) - new Date().setHours(0, 0, 0, 0)) / 864e5)
  if (days > -7) return ago.format(days, 'day')
  return date.toLocaleDateString('ko-KR', { year: date.getFullYear() === now.getFullYear() ? undefined : 'numeric', month: 'long', day: 'numeric' })
}

let kind: keyof typeof KINDS = 'all'
let side: 'recent' | 'star' = 'recent'
/** 찾는 말. 노트를 열었다 돌아오면 그대로 있고, 다른 폴더로 가면 지운다. */
let query = ''
let lastPlace = ''

/** place: '' 전체 문서, 'trash' 휴지통, 'folder/아이디' 폴더 */
export async function openLibrary(root: HTMLElement, place: string, fail: (error: unknown, message?: string) => void) {
  let notes: Note[] = []
  let folders: Folder[] = []
  /** 안에 찾는 글자가 있는 노트 */
  let found = new Set<string>()
  if (place !== lastPlace) query = ''
  lastPlace = place
  const redrawCovers: (() => void)[] = []
  const onLatePicture = () => redrawCovers.forEach((draw) => draw())
  onPicture.add(onLatePicture)

  const trash = place === 'trash'
  const folderId = place.startsWith('folder/') ? place.slice(7) : null

  const act = (job: Promise<unknown>) => job.then(refresh).catch(fail)

  // ---- 만들기 ----
  function blankNote(fields: Partial<Note>): Note {
    const now = Date.now()
    return {
      id: newId(), title: '', createdAt: now, updatedAt: now, folderId, star: 0, trashedAt: null,
      cover: 'loop', paper: 'line', file: null, pages: [{ id: newId(), h: PAGE_H }], ...fields,
    }
  }
  async function add(note: Note) {
    await createNote(note)
    location.hash = `note/${note.id}`
  }
  function lastChoice(): { cover: string; paper: Paper } {
    const last = JSON.parse(localStorage.getItem('newNote') ?? '{"cover":"loop","paper":"line"}')
    return last.cover && !COVERS.includes(last.cover) ? { ...last, cover: COVERS[0] } : last // 예전 표지 이름
  }

  async function askNote() {
    const last = lastChoice()
    const covers = [...COVERS, '']
    const form = await ask('새 노트', `
      ${textField('title', '제목', '', '제목 없음')}
      <fieldset><legend>표지</legend><div class="choices">${covers.map((c) => `
        <label><input type="radio" name="cover" value="${c}"${c === last.cover ? ' checked' : ''}>
        <span class="cover ${c || 'none'}"></span><small>${c ? '' : '첫 쪽'}</small></label>`).join('')}</div></fieldset>
      <fieldset><legend>속지</legend><div class="choices">${PAPERS.map(([p, label]) => `
        <label><input type="radio" name="paper" value="${p}"${p === last.paper ? ' checked' : ''}>
        <span class="sheet ${p}"></span><small>${label}</small></label>`).join('')}</div></fieldset>`)
    if (!form) return
    const choice = { cover: String(form.get('cover')), paper: form.get('paper') as Paper }
    localStorage.setItem('newNote', JSON.stringify(choice))
    await add(blankNote({ title: String(form.get('title')).trim(), ...choice }))
  }

  async function askFolder(folder?: Folder) {
    const form = await ask(folder ? '폴더 바꾸기' : '새 폴더', `
      ${textField('name', '이름', folder?.name ?? '', '새 폴더')}
      <fieldset><legend>색</legend>${swatches('color', folder?.color ?? COLORS[8])}</fieldset>`)
    if (!form) return
    await saveFolder({
      id: folder?.id ?? newId(), createdAt: folder?.createdAt ?? Date.now(),
      name: String(form.get('name')).trim() || '새 폴더', color: String(form.get('color')),
    })
    await refresh()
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
        title: file.name.replace(/\.pdf$/i, '').slice(0, 100), paper: 'blank', pages, file: names[0], cover: names[1] ?? 'wave',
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
  const noteMenu = (note: Note, anchor: Element): Entry[] => trash
    ? [
        { label: '복원', icon: 'undo', run: () => act(patchNote(note.id, { trashedAt: null })) },
        { label: '영구 삭제', icon: 'trash', danger: true, run: () => remove(note) },
      ]
    : [
        { label: '이름 바꾸기', icon: 'edit', run: () => rename(note) },
        { label: '폴더로 옮기기', icon: 'folder', run: () => menu(anchor, [
          { label: '문서 (폴더 밖)', checked: note.folderId === null, run: () => act(patchNote(note.id, { folderId: null })) },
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
      if (confirm(`"${folder.name}" 폴더를 삭제할까요? 안에 있는 문서는 폴더 밖으로 옮겨져요.`)) act(deleteFolder(folder.id))
    } },
  ]

  // ---- 그리기 ----
  function coverOf(note: Note) {
    if (COVERS.includes(note.cover)) return `<span class="cover ${note.cover}"></span>`
    if (note.cover) return `<span class="cover none"><img src="${fileUrl(note.cover)}" alt="" loading="lazy"></span>`
    return `<span class="cover none"><canvas width="360" height="480" data-first="${note.id}"></canvas></span>`
  }

  // shortcut: 첫 쪽이 표지인 노트는 목록을 열 때마다 모두 그린다. 수백 개가 되면 화면에 보일 때만 그리도록 바꾼다.
  async function drawFirstPage(canvas: HTMLCanvasElement) {
    const note = notes.find((n) => n.id === canvas.dataset.first)!
    const items = (await pageItems(note.id, note.pages[0].id)).sort((a, b) => a.at - b.at)
    const ctx = canvas.getContext('2d')!
    const scale = canvas.width / PAGE_W
    ctx.scale(scale, scale)
    const draw = () => drawPage(ctx, note.pages[0], items, note.paper)
    draw()
    redrawCovers.push(draw)
  }

  function sideList() {
    const live = notes.filter((n) => n.trashedAt === null && (side === 'recent' || n.star)).slice(0, 10)
    return live.map((n) => `<a href="#note/${n.id}">${icon(n.file ? 'pdf' : 'note')}<span>${esc(nameOf(n))}</span></a>`).join('')
      || `<p>${side === 'recent' ? '아직 문서가 없어요.' : '별표를 누르면 여기에 모여요.'}</p>`
  }

  const has = (text: string) => text.toLowerCase().includes(query.toLowerCase())

  async function search(typed: string) {
    query = typed.trim()
    const q = query
    const ids = q ? await searchText(q) : []
    if (q !== query) return // 그사이 더 썼다
    found = new Set(ids)
    renderMain()
  }

  function render() {
    root.innerHTML = `
      <div class="library">
        <nav class="side" aria-label="문서함">
          <h1>${art('sheets')}AI 노트</h1>
          <a href="#"${trash ? '' : ' aria-current="page"'}>${icon('docs')}<span>문서</span></a>
          <a href="#trash"${trash ? ' aria-current="page"' : ''}>${icon('trash')}<span>휴지통</span></a>
          <label class="search">${icon('search')}<input type="search" value="${esc(query)}" placeholder="제목, 글자로 찾기" aria-label="제목이나 글자로 찾기" maxlength="100" autocomplete="off" enterkeyhint="search"></label>
          <div class="side-more">
            ${segments('side', { recent: '최근', star: '즐겨찾기' }, side)}
            <div class="side-list">${sideList()}</div>
          </div>
        </nav>
        <main></main>
      </div>`
    renderMain()
  }

  /** 찾는 동안 입력칸이 새로 그려지면 한글 입력이 끊기므로 본문만 따로 그린다. */
  function renderMain() {
    const folder = folders.find((f) => f.id === folderId)
    const sort = localStorage.getItem('sort') ?? 'edited'
    const [sortLabel, compare] = SORTS[sort] ?? SORTS.edited
    const here = notes
      .filter((n) => (trash ? n.trashedAt !== null : n.trashedAt === null && (query || n.folderId === folderId)))
      .filter((n) => !query || has(nameOf(n)) || found.has(n.id))
      .filter((n) => kind === 'all' || (kind === 'pdf') === !!n.file)
      .sort(compare)
    const shownFolders = trash || kind !== 'all' ? [] : query ? folders.filter((f) => has(f.name)) : place === '' ? folders : []
    redrawCovers.length = 0
    root.querySelector('main')!.innerHTML = `
          <header>
            <div class="where">${query ? '<h2>찾은 문서</h2>' : folder ? `<a class="icon" href="#" aria-label="문서로">${icon('back')}</a><h2>${esc(folder.name)}</h2>` : `<h2>${trash ? '휴지통' : '문서'}</h2>`}</div>
            ${segments('kind', KINDS, kind)}
            <button type="button" class="sort" data-do="sort">${icon('sort')}<span>${sortLabel}</span></button>
          </header>
          ${trash || query ? '' : `<div class="make">
            <button type="button" data-do="note">${art('new')}<span>새 노트</span></button>
            <button type="button" data-do="quick">${art('quick')}<span>빠른 노트</span></button>
            <button type="button" data-do="pdf">${art('pdf')}<span>PDF 가져오기</span></button>
            ${folderId ? '' : `<button type="button" data-do="folder">${art('folder')}<span>새 폴더</span></button>`}
          </div>`}
          ${shownFolders.length ? `<ul class="folders">${shownFolders.map((f) => `
              <li><a href="#folder/${f.id}"><span style="--f:${f.color}">${art('folder')}</span><strong>${esc(f.name)}</strong><small>${notes.filter((n) => n.folderId === f.id && n.trashedAt === null).length}</small></a>
                <button type="button" class="more" data-folder="${f.id}" aria-label="${esc(f.name)} 메뉴">${icon('more')}</button></li>`).join('')}</ul>` : ''}
          <ul class="grid">
            ${here.map((n) => `
              <li>${trash ? coverOf(n) : `<a class="open" href="#note/${n.id}">${coverOf(n)}</a>`}
                <div class="name"><strong>${esc(nameOf(n))}</strong><button type="button" class="more" data-note="${n.id}" aria-label="${esc(nameOf(n))} 메뉴">${icon('more')}</button></div>
                <div class="meta"><span>${n.file ? 'PDF ' : ''}${n.pages.length}쪽</span><time>${dateOf(n.updatedAt)}</time>${trash ? '' : `
                  <button type="button" class="star" data-star="${n.id}" aria-pressed="${!!n.star}" aria-label="${esc(nameOf(n))} 즐겨찾기">${icon('star')}</button>`}</div></li>`).join('')}
          </ul>
          ${here.length || shownFolders.length ? '' : `<div class="empty">${query ? `${art('doc')}<p>찾는 문서가 없어요.</p>` : trash ? `${art('bin')}<p>휴지통이 비어 있어요.</p>`
            : kind === 'pdf' ? `${art('doc')}<p>PDF를 가져오면 그 위에 바로 쓸 수 있어요.</p>` : `${art('sheets')}<p>첫 노트를 만들어 보세요.</p>`}</div>`}`
    for (const canvas of root.querySelectorAll<HTMLCanvasElement>('canvas[data-first]')) drawFirstPage(canvas).catch(fail)
  }

  root.onclick = (e) => {
    const b = (e.target as HTMLElement).closest('button')
    if (!b) return
    const { dataset: d } = b
    if (d.side) side = d.side as typeof side
    if (d.kind) kind = d.kind as typeof kind
    if (d.side || d.kind) return render()
    if (d.star) {
      const note = notes.find((n) => n.id === d.star)!
      return act(patchNote(note.id, { star: note.star ? 0 : 1 }))
    }
    if (d.note) return menu(b, noteMenu(notes.find((n) => n.id === d.note)!, b))
    if (d.folder) return menu(b, folderMenu(folders.find((f) => f.id === d.folder)!))
    if (d.do === 'sort') {
      const now = localStorage.getItem('sort') ?? 'edited'
      return menu(b, Object.entries(SORTS).map(([key, [label]]) => ({ label, checked: key === now, run: () => {
        localStorage.setItem('sort', key)
        render()
      } })))
    }
    if (d.do === 'note') askNote().catch(fail)
    if (d.do === 'pdf') pickPdf()
    if (d.do === 'quick') add(blankNote(lastChoice())).catch(fail)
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
    render()
  }
  await refresh()
  return () => { onPicture.delete(onLatePicture) }
}
