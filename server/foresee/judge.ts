import type { Block } from '../../shared/agent.ts'
import type { Gemini } from '../gemini.ts'

const MODEL = 'gemini-decision-2'
const MAX_LINES = 200
const CRITERIA = {
  true_description: '학생이 스스로 물음을 적고 아직 답을 적지 않았거나, 헷갈린다고 적었거나, 계산을 끝내지 못했거나, 뜻을 바로 알기 어려운 핵심 개념이라 설명이 필요하다',
  false_description: '제목, 이미 이해하고 정리한 내용, 답을 적어 둔 물음, 단순한 사실, 공부와 관계없는 메모다',
}

/**
 * 줄마다 학생이 막혔거나 궁금해할 확률을 한 번의 호출로 받는다.
 * 판단만 하는 모델이라 출력 요금이 없고 빠르다(2027-01-02에 여섯 줄짜리 쪽이 0.3초, 512토큰. 값은 100만 토큰에 0.1달러).
 */
export async function judge(gemini: Gemini, blocks: Block[], signal?: AbortSignal) {
  const lines = blocks.filter((b) => b.text.trim()).slice(0, MAX_LINES)
  const { answers } = await gemini.raw<{ answers?: Record<string, { noul: number }> }>({
    use: 'foresee.judge', model: MODEL, path: 'decisions', signal,
    body: {
      model: MODEL,
      input: lines.map((b, i) => `[${i}] (${b.source === 'pdf' ? '교재' : '학생 필기'}) ${b.text.slice(0, 400)}${b.emphasis?.length ? ` <${b.emphasis.join(',')}>` : ''}`).join('\n'),
      questions: Object.fromEntries(lines.map((_, i) => [`b${i}`, { type: 'noul', instructions: `학생이 [${i}]번 줄에서 막혔거나 궁금해하는가?`, criteria: CRITERIA }])),
    },
  })
  return answers && new Map(lines.map((b, i) => [b.id, answers[`b${i}`]?.noul ?? 0]))
}
