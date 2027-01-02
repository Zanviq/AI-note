import type { Box } from '../ink.ts'
import { jamoInk, signInk } from './glyphs.ts'
import type { Dot, Ink, Slot } from './types.ts'

const FIRST = [...'ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ']
const MIDDLE = 'ㅏ ㅐ ㅑ ㅒ ㅓ ㅔ ㅕ ㅖ ㅗ ㅗㅏ ㅗㅐ ㅗㅣ ㅛ ㅜ ㅜㅓ ㅜㅔ ㅜㅣ ㅠ ㅡ ㅡㅣ ㅣ'.split(' ')
const LAST = ' ㄱ ㄱㄱ ㄱㅅ ㄴ ㄴㅈ ㄴㅎ ㄷ ㄹ ㄹㄱ ㄹㅁ ㄹㅂ ㄹㅅ ㄹㅌ ㄹㅍ ㄹㅎ ㅁ ㅂ ㅂㅅ ㅅ ㅅㅅ ㅇ ㅈ ㅊ ㅋ ㅌ ㅍ ㅎ'.split(' ')
const TWIN: Record<string, string> = { ㄲ: 'ㄱㄱ', ㄸ: 'ㄷㄷ', ㅃ: 'ㅂㅂ', ㅆ: 'ㅅㅅ', ㅉ: 'ㅈㅈ', ㄳ: 'ㄱㅅ', ㄵ: 'ㄴㅈ', ㄶ: 'ㄴㅎ', ㄺ: 'ㄹㄱ', ㄻ: 'ㄹㅁ', ㄼ: 'ㄹㅂ', ㄽ: 'ㄹㅅ', ㄾ: 'ㄹㅌ', ㄿ: 'ㄹㅍ', ㅀ: 'ㄹㅎ', ㅄ: 'ㅂㅅ' }

/** 세로 모음의 폭과 첫소리와의 사이 */
const TALL: Record<string, [width: number, gap: number]> = {
  ㅏ: [30, 9], ㅑ: [30, 9], ㅓ: [38, 0], ㅕ: [38, 0], ㅣ: [8, 11], ㅐ: [34, 8], ㅒ: [36, 8], ㅔ: [44, 0], ㅖ: [46, 0],
}
const FLAT = 'ㅗㅛㅜㅠㅡ'

export type Part = { jamo: string; slot: Slot; /** 배치를 배울 때 묶는 이름 */ place: string; box: Box; half: boolean }

const box = (x: number, y: number, w: number, h: number): Box => ({ x, y, w, h })
const flatBox = (v: string, x: number, w: number, end: boolean, corner: boolean) =>
  v === 'ㅡ' ? box(x, end ? 45 : 72, w, end ? 3 : 5)
  : 'ㅗㅛ'.includes(v) ? box(x, end ? 33 : corner ? 54 : 53, w, end ? 20 : 31)
  : box(x, end ? 38 : 58, w, end ? 21 : 38)

export const isHangul = (char: string) => char >= '가' && char <= '힣'

/** 한글 한 글자를 자모와 놓을 자리로 나눈다. 겹자음과 겹모음도 낱자모로 쪼갠다. 한글이 아니면 undefined */
export function partsOf(char: string): Part[] | undefined {
  if (!isHangul(char)) {
    if (!/^[ㄱ-ㅣ]$/.test(char)) return
    const list = [...(TWIN[char] ?? MIDDLE[char.charCodeAt(0) - 'ㅏ'.charCodeAt(0)] ?? char)]
    if (list.length === 1 && TALL[char]) return [{ jamo: char, slot: 'tall', place: 'alone', box: box(0, 2, TALL[char][0], 96), half: false }]
    if (list.length === 1 && FLAT.includes(char)) return [{ jamo: char, slot: 'flat', place: 'alone', box: flatBox(char, 0, 90, false, false), half: false }]
    const w = 66 / list.length
    return list.map((jamo, i) => ({ jamo, slot: 'top', place: 'alone', box: box(i * (w + 4), 24, w, 60), half: list.length > 1 }))
  }
  const code = char.charCodeAt(0) - 0xac00
  const first = FIRST[Math.floor(code / 588)], middle = MIDDLE[Math.floor((code % 588) / 28)], last = LAST[code % 28]
  const end = last !== ''
  const flat = [...middle].find((v) => FLAT.includes(v)), tall = [...middle].find((v) => !FLAT.includes(v))
  const out: Part[] = []
  const put = (jamos: string, slot: Slot, { x, y, w, h }: Box) => {
    const list = [...jamos], gap = 5, one = (w - gap * (list.length - 1)) / list.length
    list.forEach((jamo, i) => out.push({
      jamo, slot, place: `${slot}${end ? '+' : ''}${list.length > 1 ? i + 1 : ''}`, box: box(x + i * (one + gap), y, one, h), half: list.length > 1,
    }))
  }
  const start = TWIN[first] ?? first
  if (tall) {
    const [w, gap] = TALL[tall], x = 96 - w
    if (flat) put(start, 'corner', end ? box(12, 3, 36, 26) : box(12, 12, 38, 37))
    else put(start, 'side', end ? box(4, 7, x - gap - 4, 41) : box(4, 20, x - gap - 4, 58))
    if (flat) put(flat, 'flat', flatBox(flat, 3, Math.min(60, x - 4), end, true))
    put(tall, 'tall', end ? box(x, 0, w, 57) : box(x, 0, w, 100))
  } else {
    put(start, 'top', end ? box(25, 0, 50, 29) : box(23, 4, 54, 43))
    put(flat!, 'flat', flatBox(flat!, 2, 96, end, false))
  }
  if (end) put(last, 'final', tall ? box(24, 64, 62, 35) : box(21, 64, 58, 35))
  return out
}

/** 이 자리에서 세로로 내려오는 모양(고, 각의 받침)을 쓰는지 */
export const drops = (slot: Slot) => slot !== 'side' && slot !== 'corner'

export const fit = (ink: Ink, from: Box, to: Box): Ink => {
  const kx = from.w > 1 ? to.w / from.w : 1, ky = from.h > 1 ? to.h / from.h : 1
  const ox = from.w > 1 ? to.x : to.x + to.w / 2 - from.w / 2, oy = from.h > 1 ? to.y : to.y + to.h / 2 - from.h / 2
  return ink.map((line) => line.map(([x, y, p, ms]): Dot => [ox + (x - from.x) * kx, oy + (y - from.y) * ky, p, ms]))
}

export function frame(ink: number[][][]): Box {
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity]
  for (const line of ink) for (const [x, y] of line) [x0, y0, x1, y1] = [Math.min(x0, x), Math.min(y0, y), Math.max(x1, x), Math.max(y1, y)]
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 }
}

const UNIT = box(0, 0, 100, 100)
export const partInk = ({ jamo, slot, box }: Part): Ink => fit(jamoInk(jamo, drops(slot))!, UNIT, box)

/** 배운 글씨를 쓰지 않은 기본 글자. 모르는 글자면 undefined */
export function plainInk(char: string): Ink | undefined {
  return partsOf(char)?.flatMap(partInk) ?? signInk(char)
}
