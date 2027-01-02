import { glyph, lends, partKey, random } from '../../src/hand/compose.ts'
import { frame, partsOf } from '../../src/hand/hangul.ts'
import { BLANK_HAND, type Hand, type Ink } from '../../src/hand/types.ts'
import type { Line } from '../recognize/lines.ts'
import { work } from '../recognize/thread.ts'
import type { Lesson } from './learn.ts'

/*
 * 비서가 배운 획으로 쓴 글이 다른 글자로 읽히면 안 된다.
 * 배운 획으로 시험 글자를 써서 이 컴퓨터의 판독기로 읽어 보고, 기본 획으로 쓴 것보다 못 읽히는 표본은 버린다.
 */

/** 자모마다 시험해 볼 글자. 자주 쓰는 글자에서 고른다. */
const COMMON = [...new Set('가각간갈감갑값강같개거건걸검것게겨격결경계고곡곤골공과관광교구국군굴권귀규균그극근글금급기긴길김까깨꺼꼭꽃꿈끝나난날남내너널넘네년노녹논놀농높누눈뉴느는늘능니다단달담당대더덕던덜데도독돈돌동되된두둘뒤듀드득든들등디따때떠또뜨라락란람랑래량러럼레려력련렬령로록론료루류률르른를름리린림립마막만많말맛망매머먼메며면명모목몰몸못무묵문물미민밀바박반받발밝밤방배버번벌법베벽변별병보복본볼봄부북분불붙브블비빛빠뿌사산살삼상새색생서석선설섬성세소속손솔송쇠수숙순술숨숫쉬스슬습승시식신실심십싸쓰씨아악안앉않알암압앞야약양어억언얼엄업없에여역연열염영예오옥온올옮옷와완왕외요욕용우욱운울움웃원월위유육율으은을음응의이익인일임입있자작잔잘잠잡장재저적전절점접정제조족존졸종좋좌주죽준줄중즈즉증지직진질짐집짜째쪽차착찬찰참창채처척천철첫청체초촉촌총최추축출춤충취측층치칙친침카칸커컴케켜코콩쾌쿠크큰키타탁탄탈탐태터털텅테토통투트특튼틀티파판팔패퍼편펼평포폭표푸풀품풍프피필하학한할함합항해핵햇했행향허험혀현혈협형호혹혼홀화확환활황회획효후훈휘휴흐흔흘흙흡흥희흰히힘갯갱겁겠곧괄굵굽궁궤귀긋긍껍께꾸꾼낌넓넣넷닐닝닥닫답닿댐덟덤덧덩돕돼둔둡딩딱딸떤떨똑뚜뚫뜻띠랍랐랑랙랜랭렀렇렉렌롭롯룡룰룹릉릇릎맘맞맡맥맨맵맹멀멈멍몇몽묘묶뭉밑밖밭배백뱀버벽볍볏뷰빌빙빨빼뻐뽑뿐삭삿샘섞섯섰셀셈셋셔솟쇄쉽슷싱싶쌍쌓썩썼쏘쐐쓴쓸씀씩씻앗앙앞앨얇얕얗얻엇엉엎엔엘였옆옛옵옹왔왜욱웅웨윗융읽잃잊잎앉않았있잖잡쟁젊젖젤좁좋죄죠죽쥐즐즘짓짖짙짧쪼쪽쭉찌찍찢찧챔척첩첼쳐촘춥췌칠칭칸칼캐캠켓켰콤쿨퀴큼킬킴킵탑탕탱턱털텍톤톨톱퇴툴튀튼틈팀팅팡팬팽펌페펴폐폴퐁퓨픽핀핏핑핥햄햇헌헐헤헬헷혜홈홍훌훔훨휠흑흠힌')]
const PROBES = 4, ROW = 6

type Put = { char: string; ink: Ink }

/** 글자를 한 줄로 늘어놓는다. */
function lineOf(list: Put[], id: string): Line {
  let x = 0
  const strokes = list.flatMap(({ ink }, i) => {
    const { x: left, w } = frame(ink), at = x
    x += w + 20
    return ink.map((line, k) => ({ id: `${id}${i}_${k}`, tool: 'pen', at: i, width: 8, points: line.map(([px, py]): [number, number, number, number] => [px - left + at, py, 0.5, 0]) }))
  })
  const box = frame(strokes.map((s) => s.points))
  return { strokes, box, em: 100 }
}

/** 글자마다 제대로 읽혔는지. 빠지거나 더해진 글자가 있어도 맞출 수 있는 만큼 맞춘다. */
export function readRight(want: string[], got: string) {
  const b = [...got.replace(/\s/g, '')], n = want.length, m = b.length
  const best = Array.from({ length: n + 1 }, () => new Int32Array(m + 1))
  for (let i = n - 1; i >= 0; i--) for (let k = m - 1; k >= 0; k--) best[i][k] = want[i] === b[k] ? best[i + 1][k + 1] + 1 : Math.max(best[i + 1][k], best[i][k + 1])
  const right = want.map(() => false)
  for (let i = 0, k = 0; i < n && k < m;) {
    if (want[i] === b[k]) { right[i++] = true; k++ } else if (best[i + 1][k] >= best[i][k + 1]) i++
    else k++
  }
  return right
}

const plain = (char: string) => glyph(char, BLANK_HAND, random(1))!.ink
/** 기본 획으로 썼을 때 읽힌 결과. 글자 모양이 늘 같으므로 기억해 둔다. */
const known = new Map<string, boolean[]>()

async function check(rows: Put[][]) {
  const fresh = [...new Map(rows.map((row) => [row.map((p) => p.char).join(''), row])).entries()].filter(([text]) => !known.has(text))
  const lines = [...fresh.map(([, row], i) => lineOf(row.map(({ char }) => ({ char, ink: plain(char) })), `p${i}`)), ...rows.map((row, i) => lineOf(row, `m${i}`))]
  const read = await work('ink', lines)
  // 판독기가 이 컴퓨터에서 돌지 않으면 알 수 없다.
  if (read.some((r) => !r)) return
  fresh.forEach(([text], i) => known.set(text, readRight([...text], read[i]!.text)))
  return rows.map((row, i) => ({ mine: readRight(row.map((p) => p.char), read[fresh.length + i]!.text), base: known.get(row.map((p) => p.char).join(''))! }))
}

const probes = new Map<string, string[]>()
const spread = (all: string[]) => Array.from({ length: Math.min(PROBES, all.length) }, (_, i) => all[Math.floor((i * all.length) / Math.min(PROBES, all.length))])
/** 표본이 나온 자리의 글자와, 빌려 쓰일 다른 자리의 글자를 따로 고른다. 받침으로는 읽혀도 첫소리로는 안 읽히는 표본이 있다. */
function probesOf(key: string) {
  let list = probes.get(key)
  if (!list) {
    const own = COMMON.filter((c) => partsOf(c)!.some((p) => partKey(p) === key))
    const lent = COMMON.filter((c) => !own.includes(c) && partsOf(c)!.some((p) => lends(key, p)))
    probes.set(key, (list = [...spread(own), ...spread(lent)]))
  }
  return list
}

/** 동그라미가 제대로 도는지. 판독기는 찌그러진 ㅇ도 앞뒤를 보고 읽어 주지만 사람 눈에는 ㄷ처럼 보인다. */
export function round(ink: Ink) {
  const { w, h } = frame(ink)
  // 두 번에 나눠 그린 동그라미는 이어지는 쪽으로 뒤집어 잇는다.
  const loop = ink.reduce<number[][]>((all, line) => {
    const end = all.at(-1), a = line[0], b = line.at(-1)!
    const back = end && Math.hypot(b[0] - end[0], b[1] - end[1]) < Math.hypot(a[0] - end[0], a[1] - end[1])
    return [...all, ...(back ? [...line].reverse() : line)]
  }, [])
  const area = loop.reduce((sum, [x, y], i) => sum + x * loop[(i + 1) % loop.length][1] - y * loop[(i + 1) % loop.length][0], 0) / 2
  const [a, b] = [loop[0], loop.at(-1)!]
  // 진짜 필기의 동그라미는 대부분 상자의 0.6~0.85를 채우고, 처음과 끝이 상자 대각선의 0.3 안에서 만난다.
  return Math.abs(area) > w * h * 0.55 && Math.hypot(a[0] - b[0], a[1] - b[1]) < Math.hypot(w, h) * 0.4
}

/** 잘못 읽히는 표본을 뺀다. 판독기가 없으면 그대로 둔다. */
export async function proof(lesson: Lesson, keep = 3) {
  for (const key of Object.keys(lesson.parts)) if (key.startsWith('ㅇ:') && !(lesson.parts[key] = lesson.parts[key].filter((s) => round(s.ink))).length) delete lesson.parts[key]
  for (const list of [...Object.values(lesson.chars), ...Object.values(lesson.parts)]) list.sort((a, b) => a.cost - b.cost).splice(keep)
  const parts = Object.entries(lesson.parts).flatMap(([key, list]) => list.map((sample) => ({ key, sample, chars: probesOf(key) }))).filter((p) => p.chars.length)
  const chars = Object.entries(lesson.chars).filter(([char]) => partsOf(char)).flatMap(([char, list]) => list.map((sample) => ({ char, sample })))
  const rows: Put[][] = parts.map(({ key, sample, chars }) => {
    const hand: Hand = { ...BLANK_HAND, parts: { [key]: [sample.ink] } }
    return chars.map((char) => ({ char, ink: glyph(char, hand, random(1))!.ink }))
  })
  for (let i = 0; i < chars.length; i += ROW) rows.push(chars.slice(i, i + ROW).map(({ char, sample }) => ({ char, ink: sample.ink })))
  if (!rows.length) return
  const found = await check(rows)
  if (!found) return
  const bad = new Set<unknown>()
  parts.forEach(({ sample }, i) => {
    const { mine, base } = found[i], sure = base.filter(Boolean).length
    if (base.filter((ok, k) => ok && mine[k]).length < sure * 0.8) bad.add(sample)
  })
  chars.forEach(({ sample }, i) => {
    const { mine, base } = found[parts.length + Math.floor(i / ROW)], k = i % ROW
    if (base[k] && !mine[k]) bad.add(sample)
  })
  for (const group of [lesson.chars, lesson.parts]) {
    for (const key of Object.keys(group)) if (!(group[key] = group[key].filter((s) => !bad.has(s))).length) delete group[key]
  }
}

/** 이 손으로 쓰면 다르게 읽히는 글자들. 표본은 멀쩡해도 모아 놓으면 다르게 읽힐 수 있다. */
export async function weakOf(hand: Hand, signal?: AbortSignal): Promise<NonNullable<Hand['weak']>> {
  const weak: NonNullable<Hand['weak']> = {}
  let all = [...new Set([...COMMON, ...Object.keys(hand.chars).filter((c) => partsOf(c))])]
  for (const next of [1, 2] as const) {
    const wrong = new Set<string>(), now: Hand = { ...hand, weak: { ...weak } }
    for (let i = 0; i < all.length; i += ROW * 8) {
      signal?.throwIfAborted()
      const some = all.slice(i, i + ROW * 8), rows: Put[][] = []
      // 표본이 여럿이면 쓸 때마다 다른 것이 나오므로 세 번 본다.
      for (const seed of [1, 2, 3]) for (let k = 0; k < some.length; k += ROW) rows.push(some.slice(k, k + ROW).map((char, n) => ({ char, ink: glyph(char, now, random(seed * 1000 + i + k + n))!.ink })))
      // 나눠 보내 그 사이에 필기를 읽을 수 있게 한다.
      const found = await check(rows)
      if (!found) return {}
      found.forEach(({ mine, base }, r) => rows[r].forEach(({ char }, k) => { if (base[k] && !mine[k]) wrong.add(char) }))
    }
    all = [...wrong]
    for (const char of all) weak[char] = next
  }
  return weak
}
