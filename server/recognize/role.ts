import type { Role } from '../../shared/agent.ts'

const ASKS = /[?？]\s*$|(뭐지|뭘까|일까|할까|인가|는가|은가|나요|까요|을까|무엇|왜\s.*(지|까))\s*$|(하시오|하여라|구하라|구하여라|서술하라|설명하라|고르시오|쓰시오)\.?\s*$/

/** AI가 읽기 전에, 글의 모양만으로 어림한 역할 */
export function roleOf(text: string): Role {
  if (ASKS.test(text)) return 'question'
  const marks = text.match(/[=+−×÷√∫∑≤≥^<>]/g)?.length ?? 0
  const words = text.match(/[가-힣]{2,}|[A-Za-z]{4,}/g)?.length ?? 0
  return marks && !words ? 'formula' : 'body'
}
