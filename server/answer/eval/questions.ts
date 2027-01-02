/**
 * 질문, 자료, 기대하는 줄을 짝지은 평가 모음. 자료는 corpus.txt에 있고 모두 직접 지어 썼다.
 * gold: 근거로 짚어야 하는 줄('노트/쪽/그 줄에 든 글자'). 여럿이면 모두 찾아야 하고, ||로 이으면 그중 하나면 된다.
 * ok: 짚어도 틀리지 않은 줄. gold가 비면 자료에 없는 질문이라 아무 곳도 짚지 말아야 한다.
 */
export type Case = { at: string; text?: string; gold: string[]; ok?: string[]; kind: Kind }
export type Kind = 'direct' | 'paraphrase' | 'multi' | 'noisy' | 'missing'
const q = (kind: Kind, at: string, text: string, gold: string[] = [], ok: string[] = []): Case => ({ kind, at, text, gold, ok })

export const CASES: Case[] = [
  // 말이 그대로 있는 것
  q('direct', 'calc/7', '사잇값 정리가 뭐였지?', ['calc/2/사잇값'], ['calc/2/방정식의']),
  q('direct', 'calc/7', '연속의 조건', ['calc/2/연속의 세 조건'], ['calc/2/①', 'calc/2/②', 'calc/2/③', 'calc/2/하나라도']),
  q('direct', 'calc/7', '미분계수의 기하학적 의미', ['calc/3/기하학적'], ['calc/3/미분계수 f']),
  q('direct', 'bio/5', '기질 특이성이란?', ['bio/2/기질 특이성']),
  q('direct', 'bio/6', '명반응은 어디에서 일어나?', ['bio/3/명반응은'], ['bio/3/명반응 산물']),
  q('direct', 'bio/1', '삼투가 뭐야', ['bio/6/삼투']),
  q('direct', 'hist/5', '대동법은 왜 실시했나', ['hist/4/방납의'], ['hist/4/대동법']),
  q('direct', 'hist/1', '측우기 만든 왕', ['hist/2/측우기'], ['hist/2/세종의']),
  q('direct', 'hist/1', '균역법', ['hist/4/균역법'], ['hist/4/대공']),
  q('direct', 'os/6', 'starvation 해결 방법', ['os/3/starvation']),
  q('direct', 'os/3', '교착 상태의 조건', ['os/5/네 조건'], ['os/5/네 가지가', 'os/5/하나만']),
  q('direct', 'os/1', 'TLB가 뭐야?', ['os/6/TLB는'], ['os/6/TLB hit']),
  q('direct', 'stat/4', '독립과 배반의 차이', ['stat/2/독립: P', 'stat/2/배반사건은'], ['stat/2/독립이랑']),
  q('direct', 'phys/4', '충격량', ['phys/2/충격량 I'], ['phys/2/운동량과 충격량', 'phys/2/에어백']),
  q('direct', 'stat/4', '이항분포의 분산', ['stat/3/이항분포 B'], ['stat/3/n이']),

  // 다른 말로 물은 것
  q('paraphrase', 'calc/7', '미분되면 무조건 이어져 있는 거야?', ['calc/3/미분가능하면'], ['calc/3/반례']),
  q('paraphrase', 'calc/7', '괄호 통째로 세제곱된 식은 어떻게 미분해?', ['calc/4/합성함수'], ['calc/4/y=(2x+1)', 'calc/4/안쪽 미분']),
  q('paraphrase', 'calc/1', '끝점에서도 제일 큰 값이 나올 수 있어?', ['calc/5/닫힌구간의'], ['calc/5/그럼 최댓값']),
  q('paraphrase', 'bio/6', '식물이 햇빛으로 양분을 만드는 원리', ['bio/3/광합성은 빛'], ['bio/3/명반응은', 'bio/3/암반응', 'bio/3/엽록체']),
  q('paraphrase', 'bio/1', '열이 심하게 나면 왜 몸속 촉매가 망가져?', ['bio/2/온도가'], ['bio/2/효소는 활성화']),
  q('paraphrase', 'bio/1', '달리기하면 다리가 뻐근해지는 이유', ['bio/5/젖산'], ['bio/5/산소가']),
  q('paraphrase', 'hist/5', '한글은 언제 만들어졌지', ['hist/2/훈민정음']),
  q('paraphrase', 'hist/5', '학이 날개 편 모양으로 싸운 전투', ['hist/3/한산도']),
  q('paraphrase', 'os/6', 'CPU가 다른 프로그램으로 넘어갈 때 하는 일', ['os/1/Context'], ['os/1/문맥', 'os/1/PCB']),
  q('paraphrase', 'os/6', '여러 프로세스가 같은 변수를 동시에 고치면 생기는 문제', ['os/4/Race'], ['os/4/Critical', 'os/4/임계']),
  q('paraphrase', 'os/1', '데드락을 막으려면?', ['os/5/하나만'], ['os/5/네 조건', 'os/5/네 가지가', 'os/5/Banker']),
  q('paraphrase', 'phys/4', '차가 부딪힐 때 덜 다치게 해 주는 장치의 원리', ['phys/2/에어백'], ['phys/2/충격량 I']),
  q('paraphrase', 'phys/4', '책상이 나를 밀어내는 힘과 내가 미는 힘은 왜 안 상쇄돼?', ['phys/1/평형이 아니다||phys/1/제3법칙']),
  q('paraphrase', 'stat/4', '순서 상관없이 고르는 방법의 수', ['stat/1/조합 nCr'], ['stat/1/nCr =']),

  // 여러 곳을 오가야 하는 것
  q('multi', 'bio/6', '광합성과 세포 호흡을 비교해 줘', ['bio/3/광합성은 빛', 'bio/4/세포 호흡은'], ['bio/3/', 'bio/4/', 'bio/1/']),
  q('multi', 'calc/7', '극한의 존재 조건이 연속의 조건에 어떻게 쓰여?', ['calc/1/좌극한', 'calc/2/②'], ['calc/2/', 'calc/1/']),
  q('multi', 'hist/5', '조선 전기와 후기의 세금 제도 정리', ['hist/2/공법', 'hist/4/대동법'], ['hist/4/', 'hist/1/과전법']),
  q('multi', 'os/6', '문맥 교환이랑 라운드 로빈 시간 할당량은 무슨 관계야?', ['os/1/Context', 'os/3/시간 할당량이'], ['os/1/문맥', 'os/3/Round']),
  q('multi', 'phys/4', '운동량 보존이랑 역학적 에너지 보존 조건', ['phys/2/외력이', 'phys/3/마찰이'], ['phys/2/', 'phys/3/']),
  q('multi', 'bio/1', 'ATP가 만들어지는 곳을 다 알려줘', ['bio/3/명반응은', 'bio/4/산화적'], ['bio/3/', 'bio/4/', 'bio/5/']),

  // 노트에 적힌 물음과 막힌 풀이를 그대로 누른 것
  { kind: 'direct', at: 'calc/7/(3x²-1)^5', gold: ['calc/4/합성함수'], ok: ['calc/4/'] },
  { kind: 'direct', at: 'calc/7/여기서부터', gold: ['calc/5/극대'], ok: ['calc/5/', 'calc/7/'] },
  { kind: 'direct', at: 'calc/5/그럼 최댓값', gold: ['calc/5/닫힌구간의'], ok: ['calc/5/'] },
  { kind: 'paraphrase', at: 'calc/6/넓이가 음수로', gold: ['calc/6/두 곡선'], ok: ['calc/6/'] },
  { kind: 'paraphrase', at: 'bio/6/적혈구를', gold: ['bio/6/삼투'], ok: ['bio/6/'] },
  { kind: 'direct', at: 'stat/4/표본을 4배', gold: ['stat/4/신뢰도'], ok: ['stat/4/'] },

  // 손글씨를 잘못 읽은 것
  q('noisy', 'calc/7', '사잇갑 정리', ['calc/2/사잇값'], ['calc/2/방정식의']),
  q('noisy', 'bio/6', '광합섬', ['bio/3/광합성은 빛'], ['bio/3/']),
  q('noisy', 'hist/5', '대동밥이 뭐야', ['hist/4/대동법'], ['hist/4/']),
  q('noisy', 'stat/4', '조건부확룰', ['stat/2/P(B|A)'], ['stat/2/']),
  q('noisy', 'os/1', '세마포머', ['os/4/세마포어']),

  // 자료에 없는 것. 아래쪽은 주제는 있지만 답이 없어 더 헷갈린다
  q('missing', 'bio/1', 'DNA 복제 과정'),
  q('missing', 'calc/7', '행렬의 역행렬 구하는 법'),
  q('missing', 'hist/1', '3·1 운동은 언제 일어났어?'),
  q('missing', 'os/1', 'TCP 3-way handshake'),
  q('missing', 'phys/4', '도플러 효과'),
  q('missing', 'stat/1', '카이제곱 검정'),
  { kind: 'missing', at: 'hist/5/정약용이', gold: [], ok: ['hist/5/정조'] },
  q('missing', 'bio/3', '광합성을 처음 발견한 사람', [], ['bio/3/광합성은 빛']),
  q('missing', 'hist/3', '한산도 대첩에서 왜군 배는 몇 척이었어?', [], ['hist/3/한산도']),
  q('missing', 'os/6', 'TLB의 평균 적중률은 몇 퍼센트야?', [], ['os/6/TLB']),
  q('missing', 'calc/4', '로그함수의 도함수 공식', [], []),
  q('missing', 'phys/1', '뉴턴은 몇 살에 운동 법칙을 발표했어?', [], ['phys/1/']),
]
