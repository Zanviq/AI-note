import type { Box } from '../ink.ts'
import { drops, frame, partInk, partsOf, plainInk, fit, type Part } from './hangul.ts'
import type { Dot, Hand, Ink, Slot } from './types.ts'

/** 씨앗이 같으면 같은 글씨가 나온다. 다시 그려도 흔들리지 않게 하려는 것이다. */
export function random(seed: number) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
export type Random = () => number

export const partKey = ({ jamo, slot, half }: Pick<Part, 'jamo' | 'slot' | 'half'>) => `${jamo}:${slot}${half ? '/' : ''}`

const CONSONANT: Slot[] = ['side', 'corner', 'top', 'final']
/** 배운 적 없는 자리에는 같은 자모의 다른 자리 표본을 빌려 쓴다. 이 표본이 쓰일 수 있는 자리인지. */
export const lends = (key: string, part: Part) => key.startsWith(part.jamo + ':') && (!CONSONANT.includes(part.slot) ? partKey(part).replace('/', '') === key.replace('/', '') : !bends(part.jamo) || drops(key.split(':')[1].replace('/', '') as Slot) === drops(part.slot))
/** ㄱ과 ㅋ은 모음 옆과 위에서 모양이 달라 서로 빌리지 않는다. */
const bends = (jamo: string) => jamo === 'ㄱ' || jamo === 'ㅋ'

function samplesOf(part: Part, hand: Hand) {
  const slots = CONSONANT.includes(part.slot)
    ? CONSONANT.filter((slot) => !bends(part.jamo) || drops(slot) === drops(part.slot)).sort((a, b) => near(a, part.slot) - near(b, part.slot))
    : [part.slot]
  for (const slot of slots) {
    for (const half of [part.half, !part.half]) {
      const found = hand.parts[partKey({ jamo: part.jamo, slot, half })]
      if (found?.length) return found
    }
  }
}
const near = (a: Slot, b: Slot) => (a === b ? 0 : drops(a) === drops(b) ? 1 : 2)

const THIN = 14
/** 표본을 놓을 자리에 맞춘다. 모양이 너무 찌그러지면 쓰지 않는다. */
function seat(ink: Ink, to: Box): Ink | undefined {
  const from = frame(ink)
  const thinX = Math.min(from.w, to.w) < THIN, thinY = Math.min(from.h, to.h) < THIN
  let kx = to.w / (from.w || 1), ky = to.h / (from.h || 1)
  if (thinX && thinY) return
  if (thinX) kx = Math.min(1.4, ky)
  if (thinY) ky = Math.min(1.4, kx)
  if (kx / ky > 2 || ky / kx > 2) return
  const w = from.w * kx, h = from.h * ky
  return fit(ink, from, { x: to.x + (to.w - w) / 2, y: to.y + (to.h - h) / 2, w, h })
}

/** 기본 배치를 학생의 버릇만큼 옮긴다. */
export function placed(part: Part, hand: Hand): Box {
  const habit = hand.places[part.place]
  if (!habit) return part.box
  const [dx, dy, kw, kh] = habit, { x, y, w, h } = part.box
  return { x: x + w / 2 + dx - (w * kw) / 2, y: y + h / 2 + dy - (h * kh) / 2, w: w * kw, h: h * kh }
}

const lean = (ink: Ink, slant: number): Ink => (slant ? ink.map((line) => line.map(([x, y, p, ms]): Dot => [x + (50 - y) * slant, y, p, ms])) : ink)

/** 펜을 쥔 손의 작은 흔들림. 기본 획이 글꼴처럼 똑같아 보이지 않게 한다. */
function wobble(ink: Ink, rand: Random, amount: number): Ink {
  return ink.map((line) => {
    const [a, b, c, d] = [rand() * 7, rand() * 7, (rand() - 0.5) * amount, (rand() - 0.5) * amount]
    return line.map(([x, y, p, ms]): Dot => [x + Math.sin(y / 23 + a) * amount * 0.5 + c, y + Math.sin(x / 19 + b) * amount * 0.5 + d, p, ms])
  })
}

/** own은 학생의 획으로 쓴 정도: 2 글자 통째로, 1 자모를 모음, 0 기본 획 */
export type Glyph = { ink: Ink; w: number; own: 0 | 1 | 2 }

/** 한 글자를 쓴다. 학생이 쓴 글자가 있으면 그 획을, 없으면 학생의 자모를 모아, 그것도 없으면 기본 획을 쓴다. */
export function glyph(char: string, hand: Hand, rand: Random): Glyph | undefined {
  // 그대로 쓰면 다른 글자로 읽히는 글자는 반듯한 쪽으로 물러난다. 기울기와 간격은 그대로다.
  const weak = hand.weak?.[char]
  if (weak) hand = { ...hand, chars: {}, places: {}, ...(weak === 2 && { parts: {} }) }
  const whole = hand.chars[char]
  let ink: Ink | undefined
  let own: Glyph['own'] = 0
  if (whole?.length) {
    ink = wobble(whole[Math.floor(rand() * whole.length)], rand, 1)
    own = 2
  } else {
    ink = partsOf(char)?.flatMap((part) => {
      const samples = samplesOf(part, hand), to = placed(part, hand)
      const mine = samples && seat(samples[Math.floor(rand() * samples.length)], to)
      if (mine) own = 1
      return mine ? wobble(mine, rand, 1) : lean(wobble(partInk({ ...part, box: to }), rand, 2.4), hand.slant)
    }) ?? plainInk(char)
    if (!ink) return
    if (!partsOf(char)) ink = lean(wobble(ink, rand, 1.6), hand.slant)
  }
  const { x, w } = frame(ink)
  return { ink: ink.map((line) => line.map(([px, y, p, ms]): Dot => [px - x, y, p, ms])), w, own }
}
