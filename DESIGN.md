# 디자인 기준

화면을 고치거나 AI에게 맡길 때 먼저 읽는 문서다. 값의 원본은 `src/style.css`다.

## 방향

먹과 노랑. 검은 펜으로 긋고 노란 형광펜으로 표시한 것처럼 보이는 요즘 앱.
공책 제본이나 나무 책상 같은 실물은 흉내 내지 않고, AI가 만든 화면처럼 매끈하고 똑같은 모양도 피한다.
기억에 남는 것은 **굵은 펜으로 그은 선**이다. 앱 표시, 표지, 만들기 단추, 펜 단추가 모두 이 모양을 쓴다.
배치와 조작은 플렉슬(Flexcil)을 참고하되 로고, 아이콘, 이미지는 가져오지 않는다.

- **색:** 먹 `#1a1b1f`, 노랑 `#ffdf3d`, 바탕 회색 `#eeeff1`, 판 흰색. 노랑은 표시할 때만 쓴다: 고른 탭의 형광펜 줄, 가장 중요한 단추 하나, 그림.
- **모서리:** 큰 판 16~18px, 단추와 표지 12px, 작은 것 7~10px. 완전히 둥근 것은 색 동그라미, 스위치, 슬라이더뿐이다.
- **상자:** 회색으로 채우지 않고 얇은 테두리만 둔다. 그림자는 떠 있는 것에만 짧고 옅게 준다.
- **상단바와 하단바:** 필기 화면의 위아래 띠는 `--bar`(바탕보다 진한 회색)에 얇은 선을 둔다. 바탕(책상)과 종이 어느 쪽과도 색이 겹치지 않아야 한다. 하단바는 왼쪽이 쪽 이동, 오른쪽이 배율이고, 100%는 화면 폭에 맞춘 크기다.
- **펜 단추:** 펜 그림 대신 그 펜으로 그은 획을 보여 준다. 종류, 색, 두께가 그대로 보인다. 펜 종류를 고르는 칸도 같은 방식으로 보여 준다.
- **준비된 답의 점:** 종이 오른쪽 가장자리에 먹 테두리를 두른 12px 노란 점. 깜빡이거나 숫자를 달지 않는다. 누르는 곳은 28×44px이다.
- **글꼴:** Wanted Sans 하나. 제목은 굵고 좁게, 보조 글자는 `--muted`.
- **누르는 곳:** 44px 안팎. 카드 메뉴와 탭 닫기처럼 좁은 곳도 한 변이 44px에 가깝거나 32px 이상이다.
- **움직임:** 사람의 동작에 답할 때만, 0.2초 안에.
- **설명 화면:** 비서의 펜은 먹과 노랑, 비서가 긋고 쓰는 잉크는 남색 `--t #2746c9`다. 남색은 비서만 쓴다: 표시, 여백 글, 기다리는 점, 근거 쪽 단추. 말풍선은 흰 판에 먹 테두리 1.5px와 꼬리를 두고, 누른 글을 가리지 않는다. 여기서는 선생님이 짚는 속도를 따르므로 움직임이 0.2초를 넘는다(이동 0.3~0.75초, 표시 0.3~0.9초). 움직임 줄이기를 켜면 바로 바뀐다.
- **쓰지 않는다:** 그러데이션, 번들거리는 입체 그림, 유리 효과, 실물 재질, 알약 모양 상자, 제목 위 작은 꼬리표, 카드 안의 카드, 이모지 아이콘.

## 그림과 아이콘

- `src/art/`의 그림은 Gemini(`gemini-3.1-flash-image`)로 만들었다. 굵은 펜으로 그린 듯한 선과 평평한 면만 있고, 검정과 흰색 두 가지로만 그린다.
- 표지 소재는 필기할 때 긋는 것들이다: 한 획 낙서, 형광펜 줄, 물결선, 별표, 빗금.
- 그림 파일에는 명암만 담고 색은 CSS가 입힌다. 바탕이 `--d`, 그 위에 얹는 색이 `--l`이다.
- 아이콘은 순수한 자홍 배경(#FF00FF)에 글자 없이 만든 뒤, 배경을 지우고 모양(`-shape`)과 밝은 면(`-light`)으로 나눠 저장한다.
- 되돌리기나 닫기 같은 작은 선 아이콘은 Lucide(ISC)를 쓴다. 작은 크기에서 또렷해야 하기 때문이다.
- API 키는 저장소에 두지 않는다. 앱은 키를 쓰지 않는다.

## 참고한 디자인 지침 (2027-01-01 확인)

[Anthropic frontend-design](https://github.com/anthropics/skills), [Anthropic 프런트엔드 프롬프트 안내](https://platform.claude.com/cookbook/coding-prompting-for-frontend-aesthetics), [OpenAI Frontend prompt](https://developers.openai.com/api/docs/guides/frontend-prompt), [Impeccable](https://github.com/pbakaus/impeccable), [make-interfaces-feel-better](https://github.com/jakubkrehel/make-interfaces-feel-better), [Emil Kowalski skills](https://github.com/emilkowalski/skills), [Vercel Web Interface Guidelines](https://github.com/vercel-labs/web-interface-guidelines), [Taste Skill](https://github.com/Leonxlnx/taste-skill)
