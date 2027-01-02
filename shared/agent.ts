/** 학습 비서의 서버와 화면이 함께 쓰는 약속. 설명은 docs/agent.md에 있다. */
import type { Box, Item } from '../src/ink.ts'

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

export type Place9 = 'top-left' | 'top' | 'top-right' | 'left' | 'center' | 'right' | 'bottom-left' | 'bottom' | 'bottom-right'
export type Dir8 = 'up' | 'up-right' | 'right' | 'down-right' | 'down' | 'down-left' | 'left' | 'up-left'

/**
 * AI 필기 종이에 올리는 것 하나. 자리는 적지 않는다. 화면이 위에서 아래로 놓는다.
 * 만들거나 받은 것은 shared/sheet.ts의 readPiece로 확인한다.
 */
export type Piece =
  /** 글 속의 $…$는 수식 */
  | { kind: 'text'; text: string }
  | { kind: 'formula'; latex: string; /** 이 줄에서 한 일 */ why?: string }
  /** links의 번호는 nodes의 순서(0부터) */
  | { kind: 'flow'; nodes: string[]; links: [from: number, to: number, label?: string][] }
  /** 둘 이상이 차례로 주고받는 것. 위에서 아래로 시간이 흐른다. */
  | { kind: 'lanes'; who: string[]; sends: [from: number, to: number, label: string][] }
  /** f는 x의 식. shared/sheet.ts의 compile이 읽는 것만 쓴다. */
  | { kind: 'plot'; curves: { f: string; label?: string }[]; x: [number, number]; points?: { x: number; y: number; label: string }[] }
  | { kind: 'table'; head: string[]; rows: string[][] }
  /** 좌표를 맡기면 방향이 틀리므로 자리는 아홉 칸, 방향은 여덟 가지에서 고른다. */
  | {
    kind: 'scene'
    things: { id: string; shape: 'circle' | 'box' | 'ground' | 'wave'; place: Place9; size: 's' | 'm' | 'l' }[]
    arrows: { from: string; toward: Dir8; label: string }[]
  }
  /** 그림은 나중에 fill로 온다. */
  | { kind: 'image'; caption: string }

/** 저장된 AI 필기 종이 한 장. 학생의 필기(strokes)와 따로 둔다. */
export type Sheet = {
  id: string
  noteId: string
  pageId: string
  /** 어느 질문의 설명인지 */
  askId: string | null
  title: string
  /** 질문한 줄(쪽 좌표) */
  anchor: Box
  /** open 펼침, folded 질문한 줄 옆의 탭, side 화면 가장자리의 탭 */
  state: 'open' | 'folded' | 'side'
  /** 학생이 옮겨 둔 자리. 없으면 화면이 정한다. */
  place: { x: number; y: number } | null
  pieces: Piece[]
  /** 그린 결과. 폭이 1000인 종이의 좌표이고 page는 종이의 아이디다. */
  items: Item[]
  /** 종이의 높이 */
  h: number
  at: number
}

/** 설명 대본의 한 줄. 답변 엔진이 만드는 대로 흘려보내고 화면이 차례로 재생한다. */
export type Step =
  /** 기다리는 동안 잠깐 보이는 말. 저장하지 않는다. */
  | { do: 'status'; text: string }
  | { do: 'say'; text: string; where: 'bubble' | 'sidebar'; /** 근거가 있는 자리. text가 비면 화면을 옮기지 않고 출처 단추만 단다 */ refs?: Region[] }
  | { do: 'go'; noteId: string; pageId: string; box?: Box }
  | { do: 'mark'; region: Region; style: MarkStyle }
  /** 여백에 쓰기 */
  | { do: 'write'; region: Region; text: string; latex?: string }
  | { do: 'wait'; ms: number }
  /** 질문한 곳으로 돌아가기 */
  | { do: 'back' }
  /** AI 필기 종이를 편다. region은 질문한 줄. 한 대본에 한 장이다. */
  | { do: 'sheet'; id: string; title: string; region: Region }
  /** 종이에 하나를 쓴다. at은 몇 번째 조각인지(0부터 차례로, MAX_PIECES개까지) */
  | { do: 'put'; sheet: string; at: number; piece: Piece }
  /** image 조각의 그림이 왔다(files 폴더의 이름). null이면 못 만들었다. 차례를 기다리지 않고 바로 보인다. */
  | { do: 'fill'; sheet: string; at: number; file: string | null }
  /** at번째 조각에 쓴 글 text를 다시 짚는다. */
  | { do: 'point'; sheet: string; at: number; text: string; style: MarkStyle }
  /** 설명이 끝났다. 학생이 쓰거나 쪽을 넘기면 접는다. */
  | { do: 'fold'; sheet: string }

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
  /** "자료에서 찾기"를 눌렀다. 공부 물음이 아닌 것으로 보여도 자료에서 찾는다. */
  find?: true
}

/** POST /api/agent/ask가 한 줄에 하나씩 보내는 것. 마지막은 늘 done이나 fail이다. 둘 다 없이 끝나면 연결이 끊긴 것이다. */
export type AskEvent =
  | Step
  /** prepared: 미리 준비해 둔 답이었는지 */
  /** offer: 공부 물음이 아닌 것으로 보고 자료를 찾지 않았다. 화면은 "자료에서 찾기"를 권하고, 누르면 find를 붙여 다시 묻는다. */
  | { do: 'done'; prepared: boolean; offer?: 'find' }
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
