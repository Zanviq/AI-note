import type { Habits } from '../../shared/agent.ts'
import type { Area, Ctx } from '../area.ts'

/** 그 학생이 평소 강조하는 방식 */
export function habits(_ctx: Ctx): Habits {
  return { marks: {} }
}

export const styleArea: Area = {}
