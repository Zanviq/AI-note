import type { Spot } from '../ink.ts'

/** 펜이 닿았다 떨어진 한 번. travel은 그동안 가장 멀리 벗어난 거리(화면 px), from과 to는 시각(ms), mouse는 마우스나 터치패드인지 */
export type Touch = Spot & { from: number; to: number; travel: number; mouse?: boolean }

/** 이보다 오래 누르거나 많이 움직이면 글씨다. */
const TAP_MS = 300, TAP_MOVE = 6
/** 두 번째 톡까지 기다리는 시간과 거리. 점 하나를 찍으면 이만큼 늦게 저장될 뿐 화면에는 바로 보인다. */
export const PAIR_MS = 380
/** 마우스와 터치패드는 단추를 누르는 데 오래 걸리고, 윈도우의 더블 클릭은 0.5초까지 기다린다. */
const MOUSE_TAP_MS = 450, MOUSE_PAIR_MS = 520
const PAIR_PX = 24
/** 첫 점을 이미 글씨로 남겼어도 이 안에 같은 글 위를 또 누르면 톡톡이다. 남긴 점은 지운다. */
const LATE_MS = 900
/** 두 점이 이보다 떨어져 있으면 글 바로 위를 누른 것일 때만 톡톡이다. 글 옆이면 쌍점이나 말줄임표를 찍는 중이다. */
const LOOSE_PX = 7
/** 방금 이 근처에 글씨를 썼으면 마침표나 쌍점을 찍는 중이다. */
const WRITING_MS = 450, WRITING_PX = 90
/**
 * 톡톡이 열렸을 때, 바로 앞서 빗나간 톡톡이 남긴 점 두 개도 함께 지운다.
 * 이미 쓴 줄 위나 바로 아래를 잇달아 두 번만 누른 것이라야 한다. 점 하나, 세 점, 줄 끝이나 옆에 찍은 점은 글씨일 수 있으므로 남긴다.
 */
const MISS_MS = 4000, MISS_PX = 160, CALM_MS = 1500, RUN_MS = 900, RUN_PX = 60
/** 두 번 톡 한 뒤 바로 옆에 또 점을 찍으면 말줄임표다. */
const MORE_MS = 320, MORE_PX = 40, SAME_PX = 7

const far = (a: Spot, b: Spot) => Math.hypot(a.x - b.x, a.y - b.y)

/**
 * 필기와 톡톡을 가른다. 쓰는 중에는 아무것도 늦추지 않고, 짧은 점만 잠깐 들고 있는다.
 * Ink는 그 점으로 생긴 획이다. 톡톡이면 버리고, 아니면 commit으로 돌려준다.
 */
export function createTaps<Ink>(on: {
  /** 톡톡일 수도 있는 곳인지. 점을 찍을 때마다 부르므로 가벼워야 한다. */
  allow: (spot: Spot) => boolean
  /** 두 번째 톡에서 무엇을 눌렀는지 찾는다. loose면 글 바로 위여야 한다. 글이 없으면 false. */
  aim: (spot: Spot, first: Spot, loose: boolean) => boolean
  commit: (inks: Ink[]) => void
  ask: () => void
  /** 글씨로 남겼던 점이 톡톡의 첫 번째였다. */
  retract: (ink: Ink) => void
  /** 그 자리의 글 한 줄. 어떤 자리가 그 줄의 위나 바로 아래인지 답하는 함수로 준다. 글이 없으면 null. */
  line: (spot: Spot) => ((spot: Spot) => boolean) | null
  /** 빗나간 톡이 남긴 점들. 아닐 수도 있으니 되돌릴 수 있게 지운다. */
  sweep: (inks: Ink[]) => void
  /** 톡톡인 줄 알았는데 글씨였다. */
  cancel: () => void
}) {
  let first: { touch: Touch; ink?: Ink } | null = null
  let late: { touch: Touch; ink?: Ink } | null = null
  let asked: { touch: Touch; inks: Ink[] } | null = null
  let wrote: { spot: Spot; at: number } | null = null
  /** line은 첫 점을 찍을 때 그 자리에 있던 줄, over는 모든 점이 그 줄에 걸렸는지 */
  let runs: { dots: { touch: Touch; ink: Ink }[]; line: ((spot: Spot) => boolean) | null; over: boolean }[] = []
  /** 마지막으로 획(점이 아닌 글씨)을 쓴 시각 */
  let strokeAt = -Infinity
  let timer: ReturnType<typeof setTimeout> | undefined
  const pairMs = (touch: Touch) => (touch.mouse ? MOUSE_PAIR_MS : PAIR_MS)

  function flush() {
    clearTimeout(timer)
    const ink = first?.ink
    late = first
    first = null
    if (ink === undefined) return
    miss(late!.touch, ink)
    on.commit([ink])
  }

  /** 글씨로 남는 점을 잇달아 찍은 것끼리 묶어 적어 둔다. 종이에 그리기 전에 불러야 그 점이 줄에 섞이지 않는다. */
  function miss(touch: Touch, ink?: Ink) {
    if (ink === undefined) return
    runs = runs.filter((run) => touch.from - run.dots.at(-1)!.touch.to <= MISS_MS)
    const run = runs.at(-1), last = run?.dots.at(-1)!
    if (run && touch.from - last.touch.to <= RUN_MS && far(last.touch, touch) <= RUN_PX) {
      run.dots.push({ touch, ink })
      run.over &&= run.line!(touch)
    } else {
      const line = touch.from - strokeAt > CALM_MS ? on.line(touch) : null
      runs.push({ dots: [{ touch, ink }], line, over: !!line?.(touch) })
    }
  }

  function open(touch: Touch, inks: (Ink | undefined)[]) {
    asked = { touch, inks: inks.filter((i) => i !== undefined) }
    const gone = runs.flatMap(({ dots, over }) => {
      const rest = dots.filter((dot) => !inks.includes(dot.ink))
      return over && rest.length === 2 && rest.every((dot) => touch.from - dot.touch.to <= MISS_MS && far(dot.touch, touch) <= MISS_PX) ? rest.map((dot) => dot.ink) : []
    })
    runs = []
    if (gone.length) on.sweep(gone)
    on.ask()
  }

  return {
    /** 아직 글씨인지 모르는 점. 화면에는 계속 그려야 한다. */
    get held() { return first?.ink },
    flush,
    down(spot: Spot, at: number) {
      if (first && (at - first.touch.to > pairMs(first.touch) || far(first.touch, spot) > PAIR_PX)) flush()
      clearTimeout(timer) // 두 번째가 닿아 있는 동안에는 정하지 않는다
    },
    /** true면 가져갔으니 편집기는 이 획을 저장하지 않는다. */
    up(touch: Touch, ink?: Ink): boolean {
      const tap = touch.to - touch.from <= (touch.mouse ? MOUSE_TAP_MS : TAP_MS) && touch.travel <= TAP_MOVE
      if (asked && touch.from - asked.touch.to <= MORE_MS && far(asked.touch, touch) <= MORE_PX) {
        if (tap && far(asked.touch, touch) <= SAME_PX) {
          asked.touch = touch // 같은 자리를 세 번 눌러도 점을 남기지 않는다
          return true
        }
        const { inks } = asked
        asked = null
        on.cancel()
        if (inks.length) on.commit(inks)
        wrote = { spot: touch, at: touch.to }
        return false
      }
      asked = null
      if (!tap) {
        flush()
        late = null
        runs = []
        strokeAt = touch.to
        wrote = { spot: touch, at: touch.to }
        return false
      }
      const slow = late
      late = null
      if (!first && slow && touch.from - slow.touch.to <= LATE_MS && far(slow.touch, touch) <= LOOSE_PX && on.aim(touch, slow.touch, true)) {
        if (slow.ink !== undefined) on.retract(slow.ink)
        open(touch, [slow.ink, ink])
        return true
      }
      if (first && !on.aim(touch, first.touch, far(first.touch, touch) > LOOSE_PX)) {
        flush()
        miss(touch, ink)
        wrote = { spot: touch, at: touch.to }
        return false
      }
      if (first) {
        const before = first.ink
        first = null
        open(touch, [before, ink])
        return true
      }
      const writing = wrote && touch.from - wrote.at < WRITING_MS && far(wrote.spot, touch) < WRITING_PX
      if (writing || !on.allow(touch)) {
        miss(touch, ink)
        wrote = { spot: touch, at: touch.to }
        return false
      }
      first = { touch, ink }
      timer = setTimeout(flush, pairMs(touch))
      return ink !== undefined
    },
  }
}
export type Taps<Ink> = ReturnType<typeof createTaps<Ink>>
