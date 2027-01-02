import type { Box, Page, Stroke } from '../ink.ts'
import type { MarkStyle } from '../../shared/agent.ts'

type Maybe<T> = T | null | Promise<T | null>
/** 학생의 방식으로 긋고 쓰는 손. 못 하면 null을 주고, 그러면 기본 표시와 글꼴을 쓴다. */
export type Hand = {
  mark?(style: MarkStyle, box: Box, page: Page): Maybe<Stroke[]>
  /** 그 폭과 크기로 쓰면 차지하는 크기를 재는 함수. 글꼴보다 넓거나 높을 수 있어 자리를 잡기 전에 부른다. */
  measure?(text: string, latex?: string): Maybe<(w: number, size: number) => { w: number; h: number }>
  /** latex가 있으면 text 대신 수식을 쓴다. */
  write?(text: string, box: Box, size: number, page: Page, latex?: string): Maybe<Stroke[]>
}
let hand: Hand = {}
export const useHand = (next: Hand) => { hand = next }

/** 늦으면 설명이 끊기므로 잠깐만 기다린다. */
async function soon<T>(job: () => Maybe<T> | undefined): Promise<T | null> {
  try {
    const late = new Promise<null>((done) => setTimeout(done, 300, null))
    return (await Promise.race([job() ?? null, late])) || null
  } catch (error) {
    console.error(error)
    return null
  }
}
const some = async (job: Promise<Stroke[] | null>) => { const list = await job; return list?.length ? list : null }
export const handMark = (...args: Parameters<NonNullable<Hand['mark']>>) => some(soon(() => hand.mark?.(...args)))
export const handWrite = (...args: Parameters<NonNullable<Hand['write']>>) => some(soon(() => hand.write?.(...args)))
export const handMeasure = (...args: Parameters<NonNullable<Hand['measure']>>) => soon(() => hand.measure?.(...args))
