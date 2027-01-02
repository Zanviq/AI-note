import type { Sheet } from '../shared/agent.ts'
import { fileUrl, type Item, type Page, type Paper } from './ink.ts'

export type Note = {
  id: string
  title: string
  createdAt: number
  updatedAt: number
  folderId: string | null
  star: 0 | 1
  trashedAt: number | null
  /** 표지 색 이름, 표지 그림 파일, 또는 빈 글자(첫 쪽을 표지로) */
  cover: string
  paper: Paper
  /** 가져온 PDF 파일. 직접 만든 노트면 null */
  file: string | null
  pages: Page[]
}
export type Folder = { id: string; name: string; color: string; createdAt: number }

// crypto.randomUUID는 https에서만 되므로, 태블릿에서 http로 열어도 되는 방식으로 만든다.
export const newId = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`

async function request(method: string, path: string, body?: unknown) {
  const json = body === undefined ? undefined : JSON.stringify(body)
  const response = await fetch(`/api/${path}`, {
    method,
    body: json,
    headers: { 'content-type': 'application/json' },
    keepalive: !!json && json.length < 20_000, // 창을 닫는 중에도 마지막 획을 보낸다 (브라우저 한도 64KB)
  })
  if (response.ok) return response
  throw Object.assign(new Error(`${method} ${path}: ${response.status}`), { status: response.status })
}

// 저장은 한 줄로 세워 순서대로 보내고, 연결이 끊기면 다시 이어질 때까지 되풀이한다.
let queue: Promise<unknown> = Promise.resolve()
let waiting = 0
let report = (_offline: boolean) => {}
export const onOffline = (listener: (offline: boolean) => void) => { report = listener }

function save(method: string, path: string, body?: unknown) {
  waiting++
  const job = queue.then(async () => {
    for (;;) {
      try {
        await request(method, path, body)
        return report(false)
      } catch (error) {
        if (((error as { status?: number }).status ?? 500) < 500) throw error
        report(true)
        await new Promise((resolve) => setTimeout(resolve, 2000))
      }
    }
  }).finally(() => { waiting-- })
  queue = job.catch(() => {})
  return job
}

addEventListener('beforeunload', (e) => { if (waiting) e.preventDefault() })

/** 지금까지 바꾼 것이 모두 저장되면 끝난다. */
export const saved = () => queue

async function load<T>(path: string) {
  await queue // 방금 쓴 것이 빠진 채로 읽지 않는다
  return (await request('GET', path)).json() as Promise<T>
}

export const listNotes = () => load<Note[]>('notes')
export const getNote = (id: string) =>
  load<Note>(`notes/${encodeURIComponent(id)}`).catch((error) => {
    if (error.status === 404 || error.status === 400) return undefined
    throw error
  })
export const createNote = (note: Note) => save('PUT', `notes/${note.id}`, note)
export const patchNote = (id: string, fields: Partial<Note>) => save('PATCH', `notes/${id}`, fields)
export const deleteNote = (id: string) => save('DELETE', `notes/${id}`)

/** 타자로 쓴 글자에 이 말이 들어 있는 노트의 아이디 */
export const searchText = (q: string) => load<string[]>(`search?q=${encodeURIComponent(q)}`)

export const noteItems = (id: string) => load<Item[]>(`notes/${id}/items`)
export const pageItems = (id: string, page: string) => load<Item[]>(`notes/${id}/items?page=${page}`)
/** 획을 뗄 때마다 바뀐 것만 보낸다. */
export const saveItems = (id: string, add: Item[], remove: Item[]) =>
  save('POST', `notes/${id}/items`, { add, remove: remove.map((item) => item.id) })

/** AI 필기 종이. 필기처럼 한 줄로 세워 저장하고 연결이 끊기면 다시 보낸다. */
export const listSheets = (note: string) => load<Sheet[]>(`agent/sheet/list?note=${note}`)
export const saveSheet = (sheet: Sheet) => save('POST', 'agent/sheet/save', sheet)
export const stateSheet = ({ noteId, id, state, place }: Sheet) => save('POST', 'agent/sheet/state', { noteId, id, state, place })
export const removeSheet = ({ noteId, id }: Sheet) => save('POST', 'agent/sheet/remove', { noteId, id })

export const listFolders = () => load<Folder[]>('folders')
export const saveFolder = (folder: Folder) => save('PUT', `folders/${folder.id}`, folder)
export const deleteFolder = (id: string) => save('DELETE', `folders/${id}`)

/** 파일을 올리고 저장된 이름을 준다. */
export async function upload(blob: Blob) {
  const name = `${newId()}.${blob.type.split('/')[1].replace('jpeg', 'jpg')}`
  const response = await fetch(fileUrl(name), { method: 'PUT', body: blob, headers: { 'content-type': blob.type } })
  if (!response.ok) throw new Error(`upload: ${response.status}`)
  return name
}
