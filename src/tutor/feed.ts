import type { AskEvent, Step } from '../../shared/agent.ts'
import { readStep } from './script.ts'

const LOST = '연결이 끊겨 답을 다 받지 못했어요.'

/** 도착한 대본을 모아 두고 차례로 내준다. 아직 안 왔으면 기다리고, 다시 보기를 하면 처음부터 다시 준다. */
export function createFeed(source: AsyncIterable<AskEvent>, on: { step: (step: Step) => void; end: () => void }) {
  const steps: Step[] = []
  let done = false, failed = '', offer: 'find' | undefined
  let wake: (() => void)[] = []
  const ring = () => { for (const go of wake.splice(0)) go() }
  ;(async () => {
    let ended = false
    try {
      for await (const event of source) {
        if (event.do === 'done') {
          ended = true
          if (event.offer === 'find') offer = 'find'
        }
        if (event.do === 'fail') {
          ended = true
          failed = event.message || LOST
        }
        const step = readStep(event)
        if (!step) continue
        if (step.do !== 'status') steps.push(step) // 기다리는 동안의 말은 다시 보지 않는다
        on.step(step)
        ring()
      }
      if (!ended) failed = LOST
    } catch (error) {
      if ((error as Error).name !== 'AbortError') console.error(error)
      failed = LOST
    }
    done = true
    on.end()
    ring()
  })()
  return {
    get done() { return done },
    /** 답을 끝까지 받지 못한 까닭 */
    get failed() { return failed },
    /** 자료를 찾지 않고 답했으니 찾아볼지 권한다. */
    get offer() { return offer },
    /** 다음 줄을 기다리는 중인지 */
    get waiting() { return wake.length > 0 },
    async at(i: number): Promise<Step | undefined> {
      while (i >= steps.length && !done) await new Promise<void>((go) => wake.push(go))
      return steps[i]
    },
  }
}
export type Feed = ReturnType<typeof createFeed>
