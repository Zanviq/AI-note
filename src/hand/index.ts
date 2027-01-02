import { agent } from '../agent.ts'
import { BLANK_HAND, type Hand } from './types.ts'

export { mark } from './mark.ts'
export { measure, write, SMALLEST, type Written } from './write.ts'
export { BLANK_HAND, type Hand, type Inked } from './types.ts'

let cached: { hand: Promise<Hand>; at: number } | undefined

/** 학생의 글씨와 표시 습관. 배운 것이 없거나 받지 못해도 기본 손글씨를 준다. 1분 동안은 다시 묻지 않는다. */
export function loadHand(fresh = false): Promise<Hand> {
  if (fresh || !cached || Date.now() - cached.at > 60_000) {
    cached = { at: Date.now(), hand: agent<Hand>('GET', 'style/hand').catch(() => { cached = undefined; return BLANK_HAND }) }
  }
  return cached.hand
}
