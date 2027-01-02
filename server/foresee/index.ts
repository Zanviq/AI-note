import type { Ask, Step } from '../../shared/agent.ts'
import type { Area, Ctx } from '../area.ts'

/** 미리 준비해 둔 답. 만드는 중이면 이어서 흘려보낸다. 없거나 그사이 필기가 바뀌어 낡았으면 undefined */
export function recall(_ctx: Ctx, _ask: Ask): Iterable<Step> | AsyncIterable<Step> | undefined {
  return undefined
}

export const foreseeArea: Area = {}
