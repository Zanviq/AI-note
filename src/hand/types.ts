import type { Kind, Stroke } from '../ink.ts'

/** 글씨 좌표의 점. 글자 높이(em)가 100이고, x는 글자 왼쪽 끝, y는 줄 윗선이 0이다. */
export type Dot = [x: number, y: number, pressure: number, ms: number]
export type Ink = Dot[][]

/** 자모 하나가 글자 안에서 놓이는 자리. 같은 ㄱ도 가, 고, 각의 받침에서 모양이 다르다. */
export type Slot = 'side' | 'top' | 'corner' | 'tall' | 'flat' | 'final'
export type Look = { color: string; width: number; kind?: Kind; tool: 'pen' | 'marker'; opacity?: number }

export type MarkStyle = 'underline' | 'circle' | 'box' | 'highlight' | 'arrow' | 'star'
export type MarkHabit = {
  count: number
  look: Look
  /** 표시한 글의 높이로 나눈 모양. 상자의 왼쪽 위가 0,0이고 오른쪽 아래가 1,1인 좌표로 바꿔 둔다. */
  ink?: Dot[][]
  /** 글 높이를 1로 본 여백. 밑줄이면 글 아래 끝에서 줄까지, 별이면 글과 별 사이다. */
  gap: number
  /** 글 높이를 1로 본 크기. 별과 화살표에 쓴다. */
  size: number
  /** 밑줄이 물결이면 흔들리는 폭과 한 번 흔들리는 길이(글 높이가 1) */
  wave?: [height: number, length: number]
  lines?: number
}

/** 학생의 글씨와 표시 습관. 배운 것이 없으면 BLANK_HAND다. */
export type Hand = {
  /** 학생의 획으로 쓰면 다르게 읽히는 글자. 1은 자모만 학생의 것으로 반듯하게, 2는 기본 획으로 쓴다. */
  weak?: Record<string, 1 | 2>
  version: 1
  /** 글자 하나를 통째로 쓴 표본 */
  chars: Record<string, Ink[]>
  /** `자모:자리`별 표본. 글자 안에서의 좌표 그대로다. */
  parts: Record<string, Ink[]>
  /** 자리별로 기본 배치에서 얼마나 옮기고 키우는지: [dx, dy, 폭 배율, 높이 배율, 표본 수] */
  places: Record<string, [number, number, number, number, number]>
  /** 글자 높이(쪽 좌표), 글자 사이, 낱말 사이(em=100), 줄 간격 배수, 기울기, 누르는 힘, 1초에 긋는 길이(em), 획 사이 ms */
  size: number
  gap: number
  space: number
  leading: number
  slant: number
  pressure: number
  speed: number
  lift: number
  look: Look
  marks: Partial<Record<MarkStyle, MarkHabit>>
  /** 중요한 글을 쓸 때 바꿔 쓰는 색. 많이 쓴 순서 */
  colors: string[]
  memo?: { size: number; color: string; side: 'left' | 'right' | 'above' | 'below'; count: number }
}

/** wait는 앞 획을 뗀 뒤 이 획을 대기까지의 ms. 획 안의 시간은 점에 들어 있다. */
export type Inked = { stroke: Stroke; wait: number }

export const BLANK_HAND: Hand = {
  version: 1, chars: {}, parts: {}, places: {},
  size: 34, gap: 13, space: 46, leading: 1.5, slant: 0, pressure: 0.5, speed: 9, lift: 70,
  look: { tool: 'pen', color: '#1b1d20', width: 3 },
  marks: {}, colors: [],
}
