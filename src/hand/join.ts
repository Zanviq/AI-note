import type { Stroke } from '../ink.ts'
import { TUTOR_INK } from '../tutor/marks.ts'
import { useHand } from '../tutor/index.ts'
import { loadHand, mark, measure, write, type Hand, type Inked } from './index.ts'

/** 자모를 이만큼은 배워야 학생의 글씨로 보인다. 잘못 읽히는 표본을 뺀 수라, 첫 문장 하나면 넘게 낮게 둔다. */
const ENOUGH = 6

const knows = (hand: Hand) => Object.keys(hand.parts).length >= ENOUGH

const strokes = (ink: Inked[]): Stroke[] => ink.map((i) => i.stroke)

/** 설명 화면이 학생의 글씨와 표시 방식을 쓰게 한다. 아직 배우지 않은 것은 null을 주어 화면의 기본을 쓴다. */
export function joinTutor() {
  loadHand()
  const ready = <T>(run: (hand: Hand) => T | null) => loadHand().then(run)
  useHand({
    // 여러 줄을 감싼 상자는 화면의 기본 표시(옆에 긋는 세로줄)가 낫다.
    mark: (style, box, page) => ready((hand) => (hand.marks[style] && box.h <= 90 ? strokes(mark(style, box, { page: page.id, hand })) : null)),
    measure: (text, latex) => ready((hand) => (knows(hand) ? measure(latex ? { text: '', latex } : { text }, { hand }) : null)),
    // 글자 모양은 학생의 것이지만 색은 비서의 색이라 누가 썼는지 헷갈리지 않는다.
    write: (text, box, size, page, latex) => ready((hand) => {
      if (!knows(hand)) return null
      const done = write(latex ? { text: '', latex } : { text }, box, { page: page.id, hand, size, color: TUTOR_INK })
      return done.overflow || done.missing.length ? null : strokes(done.ink)
    }),
  })
}
