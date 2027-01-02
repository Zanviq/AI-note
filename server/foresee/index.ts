import type { Ask, Step } from '../../shared/agent.ts'
import type { Area, Ctx } from '../area.ts'

/** 미리 준비해 둔 답. 없거나 그사이 필기가 바뀌어 낡았으면 undefined */
export function recall(_ctx: Ctx, _ask: Ask): Step[] | undefined {
  return undefined
}

export const foreseeArea: Area = {}
