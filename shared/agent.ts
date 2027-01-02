/** 학습 비서의 서버와 화면이 함께 쓰는 약속. 설명은 docs/agent.md에 있다. */
import type { Box } from '../src/ink.ts'

/** 쪽 좌표(폭 1000, 높이 page.h)의 한 자리. 옛 노트끼리는 쪽 아이디가 겹치므로 늘 noteId와 함께 쓴다. */
export type Region = { noteId: string; pageId: string; box: Box }

export type Source = 'ink' | 'pdf' | 'text'
export type Role = 'body' | 'question' | 'term' | 'solution' | 'memo' | 'heading' | 'formula' | 'figure'
export type MarkStyle = 'underline' | 'circle' | 'box' | 'highlight' | 'arrow' | 'star'

/** 읽은 글 한 덩이. 줄 단위가 기본이고, 낱말 상자는 words에 둔다. */
export type Block = Region & {
  id: string
  source: Source
  role: Role
  /** 쓴 그대로. 틀리게 쓴 글자도 고치지 않는다. */
  text: string
  /** 잘못 쓴 것이 뚜렷할 때만, 쓰려던 것으로 보이는 글 */
  meant?: string
  latex?: string
  /** 0~1 */
  confidence: number
  words?: { text: string; box: Box }[]
  /** 손글씨면 어느 획인지 */
  strokeIds?: string[]
  emphasis?: (MarkStyle | 'color')[]
  /** PDF 여백 메모가 가리키는 본문 */
  nearBlockId?: string
}

/** 설명 대본의 한 줄. 답변 엔진이 만드는 대로 흘려보내고 화면이 차례로 재생한다. */
export type Step =
  /** 기다리는 동안 잠깐 보이는 말. 저장하지 않는다. */
  | { do: 'status'; text: string }
  | { do: 'say'; text: string; where: 'bubble' | 'sidebar'; /** 근거가 있는 자리 */ refs?: Region[] }
  | { do: 'go'; noteId: string; pageId: string; box?: Box }
  | { do: 'mark'; region: Region; style: MarkStyle }
  /** 여백에 쓰기 */
  | { do: 'write'; region: Region; text: string; latex?: string }
  | { do: 'wait'; ms: number }
  /** 질문한 곳으로 돌아가기 */
  | { do: 'back' }

export type Ask = {
  /** 화면이 만든다. 이어 물을 때 followUpOf로 가리킨다. */
  id: string
  region: Region
  /** 누른 자리(쪽 좌표). 줄 안의 어느 낱말인지 가린다. */
  at?: { x: number; y: number }
  blockIds: string[]
  /** 이어서 직접 쓴 질문 */
  text?: string
  /** 이어 묻는 앞 질문의 아이디 */
  followUpOf?: string
  /** 기본은 바로 답하기 */
  mode?: 'answer' | 'hint'
}

/** POST /api/agent/ask가 한 줄에 하나씩 보내는 것. 마지막은 늘 done이나 fail이다. 둘 다 없이 끝나면 연결이 끊긴 것이다. */
export type AskEvent =
  | Step
  /** prepared: 미리 준비해 둔 답이었는지 */
  | { do: 'done'; prepared: boolean }
  /** message는 그대로 보여 줘도 되는 말 */
  | { do: 'fail'; code: AiCode; message: string }

/** none: 키 없음, key: 키가 틀림, busy: 한도 초과나 혼잡, blocked: 안전 기준으로 거절, 나머지는 이름 그대로 */
export type AiCode = 'none' | 'key' | 'busy' | 'network' | 'timeout' | 'blocked' | 'bad'

/** 그 학생이 강조하는 방식. 아직 모르는 것은 비어 있다. */
export type Habits = {
  marks: Partial<Record<'important' | 'term' | 'question' | 'link', { style: MarkStyle; color: string; width: number }>>
}

export type AgentStatus = {
  /** 지금 물어볼 수 있는지 */
  ready: boolean
  ai: 'ready' | 'none' | 'key' | 'fake'
  jobs: { waiting: number; running: number; failed: number }
  today: { usd: number; backgroundUsd: number; backgroundLimit: number }
  /** 지난 하루의 호출을 용도와 모델별로 모은 것 */
  calls: { use: string; model: string; count: number; failed: number; usd: number; firstMs: number | null; ms: number }[]
}
