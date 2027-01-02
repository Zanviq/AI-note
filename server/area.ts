import type { DatabaseSync } from 'node:sqlite'
import type { Fakes, Gemini } from './gemini.ts'
import type { Jobs } from './jobs.ts'

export type Ctx = {
  db: DatabaseSync
  /** PDF와 사진이 있는 폴더 */
  files: string
  gemini: Gemini
  jobs: Jobs
  /** 다른 영역에 알린다. 받는 쪽의 오류는 기록만 하고 넘어간다. */
  emit<K extends keyof Events>(name: K, event: Events[K]): void
}

export type Events = {
  /** 쪽의 획, 글자, 사진이 바뀌어 저장됐다 */
  items: { noteId: string; pageIds: string[] }
  /** 노트가 만들어졌거나 제목, 쪽 구성, 휴지통 여부가 바뀌었다 */
  note: { noteId: string }
  /** 쪽을 다 읽어 blocks를 새로 썼다 */
  read: { noteId: string; pageId: string }
}

export type Call = { query: URLSearchParams; body: any; signal: AbortSignal }

/** 영역 하나가 서버에 더하는 것 */
export type Area = {
  /** CREATE TABLE IF NOT EXISTS … 켤 때마다 실행한다. */
  tables?: string
  /** ai: Gemini를 쓰는 작업. 키가 없거나 하루 한도를 넘으면 시작하지 않고 기다린다. */
  jobs?: Record<string, { ai?: boolean; run(payload: any, ctx: Ctx, signal: AbortSignal): Promise<void> }>
  /**
   * 'GET recognize/blocks' → GET /api/agent/recognize/blocks. 값을 주면 JSON으로, undefined면 404로 답한다.
   * async function*이면 내놓는 대로 한 줄씩(NDJSON) 보낸다.
   */
  routes?: Record<string, (call: Call, ctx: Ctx) => unknown>
  on?: { [K in keyof Events]?: (event: Events[K], ctx: Ctx) => void }
  /** 이 노트에 딸린 파일의 이름. 노트를 완전히 지울 때 함께 지운다. */
  files?(noteId: string, ctx: Ctx): string[]
  /** GEMINI_FAKE=1일 때의 응답. 이름은 호출의 use와 같다. */
  fakes?: Fakes
}
