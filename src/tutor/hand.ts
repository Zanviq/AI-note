import type { Box, Page, Stroke } from '../ink.ts'
import type { MarkStyle } from '../../shared/agent.ts'

type Maybe<T> = T | null | Promise<T | null>
/** 학생의 방식으로 긋고 쓰는 손. 못 하면 null을 주고, 그러면 기본 표시와 글꼴을 쓴다. */
export type Hand = {
  mark?(style: MarkStyle, box: Box, page: Page): Maybe<Stroke[]>
  /** latex가 있으면 text 대신 수식을 쓴다. */
  write?(text: string, box: Box, size: number, page: Page, latex?: string): Maybe<Stroke[]>
}
let hand: Hand = {}
export const useHand = (next: Hand) => { hand = next }

/** 늦으면 설명이 끊기므로 잠깐만 기다린다. */
async function soon(job: () => Maybe<Stroke[]> | undefined) {
  try {
    const late = new Promise<null>((done) => setTimeout(done, 300, null))
    const strokes = await Promise.race([job() ?? null, late])
    return strokes?.length ? strokes : null
  } catch (error) {
    console.error(error)
    return null
  }
}
export const handMark = (...args: Parameters<NonNullable<Hand['mark']>>) => soon(() => hand.mark?.(...args))
export const handWrite = (...args: Parameters<NonNullable<Hand['write']>>) => soon(() => hand.write?.(...args))
