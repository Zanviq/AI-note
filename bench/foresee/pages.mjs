/**
 * 예측 점검용으로 지어낸 쪽들. 실제 학생의 기록이 아니다.
 * 줄 모양: 출처(i 손글씨, p PDF) 구실 | 글 | 표시. 앞에 *가 있으면 학생이 물어볼 만하다고 미리 정한 줄이다.
 * dev로 점수를 맞추고 held는 마지막에 재기만 한다.
 */
export const PAGES = {
  dev: [
    `생명과학 노트
     i heading | 광합성
     i body | 엽록체에서 빛에너지를 화학에너지로 바꾼다
     i body | 명반응: 틸라코이드 막, ATP와 NADPH 생성
     i body | 암반응: 스트로마, 포도당 합성
    *i question | 암반응은 밤에만 일어나는 건가?
     i body | 광계Ⅱ 다음에 광계Ⅰ | star
    *i memo | 번호가 왜 거꾸로지??`,
    `미적분 풀이
     i heading | 연습문제 12
     p question | 12. 함수 f(x)=x³-3x의 극댓값을 구하시오.
     i solution | f'(x) = 3x² - 3
     i solution | f'(x) = 0 이면 x = ±1
    *i solution | 증감표를 그리면 f(-1) =`,
    `물리 교재
     p heading | 전자기 유도
     p body | 코일을 통과하는 자기 선속이 변하면 코일에 전류가 흐른다.
    *p body | 유도 전류는 자기 선속의 변화를 방해하는 방향으로 흐른다. 이를 렌츠 법칙(Lenz's law)이라 한다. | underline,star
     p body | 유도 기전력의 크기는 자기 선속의 시간적 변화율에 비례한다.
    *i memo | 방해하는 방향이 무슨 뜻
     p body | 발전기와 변압기는 이 원리를 이용한다.`,
    `경제 필기
     i heading | 탄력성
     i body | 수요의 가격 탄력성 = 수요량 변화율 / 가격 변화율
     i body | 필수재는 비탄력적
    *i body | 기펜재랑 열등재 차이
     i question | 사치재는 왜 탄력적일까? → 없어도 살 수 있으니까`,
    `전부 칠한 한국사
     p body | 1876년 강화도 조약이 체결되었다. | highlight
     p body | 1882년 임오군란이 일어났다. | highlight
     p body | 1884년 갑신정변이 일어났다. | highlight
     p body | 1894년 동학 농민 운동이 일어났다. | highlight
    *p body | 1894년 갑오개혁이 추진되었다. | highlight,circle
     p body | 1896년 독립 협회가 설립되었다. | highlight`,
    `할 일
     i heading | 이번 주
     i body | 수학 숙제 34~36쪽
     i body | 영어 단어 시험 금요일
     i body | 언제든 질문 환영이라고 하심
     i body | 발표 자료 만들기`,
  ],
  held: [
    `화학 노트
     i heading | 산과 염기
     i body | 아레니우스: H+ 내놓으면 산
     i body | 브뢴스테드-로리: 양성자 주개가 산
    *i question | 물은 산이야 염기야?
     i body | pH = -log[H+]
    *i solution | 0.01M HCl 이면 pH = -log(0.01) =`,
    `운영체제 교재
     p heading | 교착 상태
     p body | 교착 상태(deadlock)는 둘 이상의 프로세스가 서로의 자원을 기다리며 멈춘 상태이다.
     p body | 상호 배제, 점유와 대기, 비선점, 순환 대기가 모두 성립할 때 일어난다. | underline
    *p body | 은행원 알고리즘(banker's algorithm)은 안전 상태를 유지하도록 자원을 할당한다. | circle
    *i memo | 안전 상태가 뭐더라
     p question | 연습 3. 네 가지 조건 중 하나를 제거하는 방법을 서술하라.`,
    `통계 교재
     p heading | 가설 검정
     p body | 귀무가설이 참일 때 이를 기각하는 오류를 제1종 오류라 한다.
    *p body | p값은 귀무가설이 참이라고 가정할 때 관측값 이상으로 극단적인 결과가 나올 확률이다.
     p body | 유의수준은 보통 0.05로 둔다.
     i memo | 시험에 나옴
    *i memo | p값 작으면 기각? 헷갈림`,
    `국어 필기
     i heading | 윤동주 서시
     i body | 잎새에 이는 바람 = 작은 시련
     i body | 별 = 이상, 순수
    *i body | 밤이 상징하는 것 | star
     i question | 화자의 태도는? 답: 부끄럼 없는 삶을 다짐`,
    `선형대수 풀이
     p question | 5. 다음 행렬의 고윳값을 구하시오.
     i solution | det(A - λI) = 0
     i solution | (2-λ)(3-λ) - 2 = 0
     i solution | λ² - 5λ + 4 = 0
     i solution | λ = 1, 4`,
    `세계사 교재
     p body | 30년 전쟁은 베스트팔렌 조약으로 끝났다.
    *p body | 이 조약으로 주권 국가 체제가 성립하였다.
     p body | 이후 프랑스가 유럽의 강국으로 떠올랐다. | underline
     i body | 프랑스 중요!`,
  ],
}

const ROLE = { i: 'ink', p: 'pdf' }
export function read(text, n) {
  const [title, ...lines] = text.split('\n')
  const asked = new Set()
  const blocks = lines.map((line, i) => {
    const [head, body, marks = ''] = line.trim().split(/\s\|\s/)
    const [source, role] = head.replace('*', '').split(' ')
    const id = `p${n}-${i}`
    if (head.startsWith('*')) asked.add(id)
    return {
      id, noteId: 'n', pageId: `p${n}`, source: ROLE[source], role, text: body, confidence: 0.95,
      box: { x: 80, y: 80 + i * 70, w: 700, h: 44 }, emphasis: marks.trim() ? marks.trim().split(',') : undefined,
    }
  })
  return { title: title.trim(), blocks, asked }
}
