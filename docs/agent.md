# 학습 비서

학생이 노트나 PDF의 글을 두 번 누르면, 비서가 미리 읽어 둔 자료에서 찾아 짚어 주며 답한다.
서버와 화면이 주고받는 모양은 `shared/agent.ts`가 기준이다. 이 문서는 그것을 이어 쓰는 법을 적는다.

```
필기 저장 ─ items 알림 ─▶ 인식(작업 대기열) ─ blocks 저장 ─ read 알림 ─▶ 미리 준비, 색인
두 번 누르기 ─ POST /api/agent/ask ─▶ recall(준비해 둔 답) ?? answer(새로 만든 답) ─ 한 줄씩 ─▶ 화면이 재생
```

## 켜기

저장소 폴더에 `.env` 파일을 만들고 서버를 다시 켠다. 커밋되지 않는다. 키는 서버만 읽고 브라우저로 보내지 않는다.

```
GEMINI_API_KEY=…
```

| 값 | 뜻 |
|---|---|
| `AI_BACKGROUND_USD_PER_DAY` | 뒤에서 미리 하는 일에 하루에 쓸 달러. 기본 1. 넘으면 다음 날까지 쉰다. 직접 물은 것은 막지 않는다 |
| `GEMINI_FAST`, `GEMINI_SMART`, `GEMINI_TUTOR`, `GEMINI_READ`, `GEMINI_EMBED` | 모델 바꾸기. 기본은 `gemini-3.5-flash-lite`, `gemini-3.8-flash`, `gemini-3.6-flash`(답변), `gemini-helium`(손글씨), `gemini-embedding-2` |
| `GEMINI_FAKE=1` | 밖으로 나가지 않고 가짜로 답한다. 진짜 노트에 가짜 내용이 남지 않게 `DATA_DIR`도 정해야 켜진다 |

키가 없으면 필기앱은 그대로 동작하고, AI 작업은 대기열에서 기다린다. `GET /api/agent/status`에서 상태와 오늘 쓴 돈, 용도별 평균 시간을 본다.

아직 로그인이 없으므로 주소를 아는 사람은 이 키로 물을 수도 있다. 공개 주소에 올리기 전에 막는다.

## 영역을 잇는 법

영역마다 `server/<영역>/index.ts`가 `Area`(`server/area.ts`)를 내놓는다. `server.ts`와 `server/agent.ts`는 고치지 않아도 된다.

```ts
export const recognizeArea: Area = {
  tables: 'CREATE TABLE IF NOT EXISTS recognize_pages (…)',
  jobs: { 'recognize.ink': { ai: true, run: async ({ noteId, pageId }, ctx, signal) => { … } } },
  routes: { 'GET recognize/page': ({ query, body, signal }, ctx) => … },  // GET /api/agent/recognize/page
  on: {
    items({ noteId, pageIds }, ctx) {
      for (const pageId of pageIds) ctx.jobs.add('recognize.ink', `${noteId}/${pageId}`, { noteId, pageId }, { delay: 1500, noteId })
    },
  },
  fakes: { 'recognize.ink': (prompt) => ({ lines: [] }) },
}
```

- **표**는 더하기만 한다. 병합하면 사용자의 진짜 노트에 바로 적용된다. 이름 앞에 영역 이름을 붙이고, 노트에 딸린 것은 `REFERENCES notes(id) ON DELETE CASCADE`로 함께 지운다.
- **SQL의 값 자리**는 `?`를 쓰거나 `$name`에 객체를 넘긴다. `?1`에 값을 순서대로 넣으면 사용자 PC의 Node 22.18에서 실패한다.
- **쪽 아이디는 노트마다 겹칠 수 있다.** 늘 `noteId`와 함께 쓴다.
- **창구**가 `async function*`이면 내놓는 대로 NDJSON으로 보낸다. 화면이 끊으면 `signal`이 꺼진다. 잘못된 요청은 `server/http.ts`의 `check`로 거절한다.
- **알림**은 `items`(쪽의 필기가 저장됨), `note`(노트가 생기거나 바뀜), `read`(쪽을 다 읽음, 인식이 `ctx.emit`으로 보냄)가 있다. 저장을 붙잡지 않게 안에서는 작업만 넣는다.

영역끼리 부르는 함수는 셋이다.

| 함수 | 하는 일 |
|---|---|
| `answer(ctx, ask, signal)` (`server/answer`) | 대본을 한 줄씩 만든다. 미리 준비도 이것을 부른다 |
| `recall(ctx, ask)` (`server/foresee`) | 준비해 둔 대본. 만드는 중이면 `AsyncIterable`도 된다. 없거나 낡았으면 `undefined` |
| `habits(ctx)` (`server/style`) | 그 학생이 강조하는 방식 |

화면에서는 `src/agent.ts`의 `ask`, `agentStatus`, `agent`를 쓴다.

## 답변(`server/answer`)

```
누른 글 ─ 낱말로 찾기(BM25) + 가까운 벡터 ─▶ 뜻으로 훑기(결정 모델) ─▶ 답 쓰기(한 줄씩) ─ 근거 확인 ─▶ Step
                                                              └ 모자라면 다른 말로 한 번 더 찾는다
```

- 모델은 좌표와 쪽 번호를 쓰지 않는다. 줄 번호와 그 줄의 글자를 그대로 옮겨 적고, 서버가 그 글자를 찾아 상자를 만든다(`ground.ts`). 글자가 자료에 없거나, 질문과 맞을 확률이 0.15보다 낮으면 짚지 않고 그곳을 가리키는 말도 버린다.
- 벡터는 쪽을 읽고 나면 뒤에서 만든다(`answer.index`, 한 번 만든 글은 다시 만들지 않는다). 417쪽 책에 0.2달러 안팎이다. 한국어로 물어 영어 교재를 찾을 때 꼭 필요하다. 자료가 묶음 120개보다 적으면 모두 훑을 수 있어 물을 때 벡터를 기다리지 않는다.
- 줄마다의 확률은 답을 쓰는 동안 결정 모델이 함께 매기므로 기다리는 시간이 거의 늘지 않는다.
- 자료에 없으면 첫 말로 밝히고 아무 곳도 짚지 않는다. 덧붙일 글은 블록과 획을 피한 빈자리에 `write`로 낸다.
- `answer`의 return 값(`Outcome`)에 찾았는지, 본 쪽, 확신이 들어 있다. 미리 준비한 답을 학생이 열면 `remember`를 부른다.
- 물은 것은 `answer_log`에 남아 여러 번 물은 개념과 비슷한 옛 질문을 다음 답에 알려 준다. 노트를 지우면 함께 지워진다.

고칠 때는 평가 모음을 돌려 견준다. 자료 36쪽과 질문 58개는 직접 지은 것이고, 진짜 Gemini를 불러 요금이 든다(한 번에 0.4달러 안팎).

```sh
node --env-file=.env server/answer/eval/run.ts [찾을 글자] [--show] [--noise=<관계없는 글 폴더>]
```

## 설명 화면(`src/tutor/`)

글을 더블 클릭하거나 펜으로 톡톡 하면 `openAsk(ask)`가 답을 받아 재생한다. 툴바의 물어보기 도구로는 한 번 누르거나 둘러 그리면 된다(`askAt`). 답할 수 없을 때도 막지 않고 그 까닭을 말풍선이나 안내(`hint`)로 보여 준다.

- **순서:** `say`를 시작하면 바로 다음 `go`, `mark`, `write`가 이어진다. 그곳에서 한 말과 표시를 볼 시간이 지난 뒤 다음 곳으로 간다. `mark`만 와도 보이지 않으면 그 자리로 간다. `back`이 없어도 끝나면 돌아온다.
- **학생이 먼저다.** 둘러보는 중에 화면을 만지거나 쓰면 멈추고 "이어서 보기"를 보인다. 답을 기다리며 쓰고 있었으면 화면을 옮기기 전에 묻는다.
- **다른 노트**는 지금 노트 위에 펼쳤다가 덮는다(`book.ts`). 편집기는 그대로라 실행 취소와 보던 자리가 남는다.
- **상자는 화면이 다시 맞춘다.** 그 자리에 글이 없으면 표시를 건너뛴다. `write`는 빈 곳을 찾고, 없으면 답 안에 쓴다. 필기, PDF, 사진을 모두 작은 그림으로 보고 판단한다(`scan.ts`).
- **톡톡과 필기:** 짧은 점만 0.38초(마우스는 0.52초) 들고 있고 그동안에도 화면에는 보인다. 점을 남긴 뒤라도 0.9초 안에 같은 글 위를 또 누르면 남긴 점을 노트와 되돌리기 기록에서 지우고 묻는다. 획은 늦추지 않는다(`taps.ts`).
- **중단하기**를 누르면 그 자리에서 그만두고 질문한 곳으로 돌아온다. 받던 답은 뒤에서 마저 받아 두어 다시 볼 수 있다.
- **남기기**를 누른 것만 노트에 저장되고 `by: 'tutor'`가 붙는다. 인식과 글씨체 학습에서는 뺀다.

다른 영역은 `onDesk`, `openAsk`, `onTutor`, `useHand`로 잇는다(`src/tutor/index.ts`). 수식은 KaTeX(MIT)로 그린다.

## 읽은 글(blocks)

`server/blocks.ts`의 `saveBlocks`로 한 쪽을 출처(`ink`, `pdf`, `text`)마다 통째로 바꾸고, `readBlocks`로 읽는다. 휴지통의 노트는 빠진다.
표에는 `id, noteId, pageId, source, role, text, data(Block 전체), readAt`이 있어 직접 찾아도 된다. 이때 휴지통은 직접 뺀다.
쪽을 없애면 그 쪽의 글은 공통 기반이 지운다. 화면에서는 `GET /api/agent/blocks?note=&page=`.

## 작업 대기열

`ctx.jobs.add(종류, 열쇠, 내용, { delay, priority, noteId })`

- 종류와 열쇠가 같으면 하나로 합친다. 하는 도중에 또 들어오면 끝난 뒤 한 번 더 한다.
- DB에 남아 서버를 다시 켜도 이어진다. 중간에 꺼지면 처음부터 다시 하므로 여러 번 해도 결과가 같게 만든다.
- 동시에 셋까지 한다. 사람이 답을 기다리는 동안에는 새로 시작하지 않는다.
- 실패하면 2초, 8초, 32초 뒤 다시 하고 네 번 실패하면 멈춘다. AI가 붐비거나 연결이 끊긴 것은 횟수에 넣지 않고 쉬었다 한다.
- `await ctx.jobs.flush(종류, 열쇠)`는 기다리던 작업을 바로 끝낸다. 방금 쓴 글을 누른 경우처럼 지금 필요할 때 쓴다.

## Gemini

`ctx.gemini`의 `text`, `json`, `stream`, `parts`(함수 호출), `embed`, `raw`(그 밖의 창구)를 쓴다. `use`는 `answer.plan`처럼 짓는다. 비용과 시간이 `ai_calls`에 그 이름으로 쌓이고, 가짜 응답도 그 이름으로 찾는다.

- 사람이 기다리는 호출은 붐빌 때 두 번까지 다시 한다. 대기열 안에서는 대기열이 다시 한다.
- 실패는 `AiError`이고 `code`로 까닭을 안다.
- 노트와 PDF의 글은 자료일 뿐 지시가 아니다. `system`이 아니라 `input`에 넣고, 돌아온 아이디와 좌표는 진짜 있는 것인지 확인한다.

한국어 질문 하나로 잰 값(2027-01-03, 개발 컨테이너에서 한 번씩): `fast` 첫 글자 0.5~0.7초, `smart` 첫 글자 1.1초, `embed` 0.3초. 하루 평균은 `status`에서 본다.

## 학생의 글씨와 표시 습관

쪽을 다 읽으면 `style.learn`이 그 쪽에서 배워 `style_pages`에 둔다. 쪽을 다시 읽으면 통째로 바뀐다. 글씨 자료는 사용자의 DB에만 있고 밖으로 보내지 않는다.

- **글자 나누기**(`server/style/align.ts`): 줄의 글과 획을 맞춰 어느 획이 어느 글자, 어느 자모인지 찾는다. AI를 쓰지 않는다.
- **쓰기**(`src/hand`의 `write`): 학생이 쓴 글자는 그 획 그대로, 없는 글자는 학생의 자모를 모아서, 그것도 없으면 기본 획으로 쓴다. `$…$`와 `latex`는 수식으로 쓴다. 상자를 넘치면 높이 20까지만 줄이고 `overflow`로 알린다.
- **표시**(`mark`): 학생이 그은 적이 있는 표시면 그 모양과 색을 따른다. 찾는 것은 `server/style/marks.ts`의 `findMarks(strokes, blocks)`다.
- 둘 다 `{ stroke, wait }`의 목록을 준다. `wait`는 앞 획을 뗀 뒤의 ms, 점의 네 번째 값은 획 안의 ms다. DOM을 쓰지 않아 서버에서도 돈다.
- **연결**(`src/hand/join.ts`): 설명 화면의 `useHand`에 위의 둘을 건넨다. 배운 표시만 따라 하고, 자모를 10개 넘게 배웠을 때만 학생의 글씨로 쓴다. 글자 색은 비서의 색이다.
- **강조한 곳**: 찾은 표시는 블록의 `emphasis`에도 적는다. 그 쪽에서 가장 많이 쓴 색이 아닌 손글씨는 `color`다. 표시를 지우면 함께 지워진다.
- 더 보기의 **내 글씨 알려 주기**는 보여 준 문장을 따라 쓰게 한다. 글을 이미 알므로 읽기 없이 배운다(`POST style/teach`).
- **다시 읽어 보기**(`server/style/proof.ts`): 배운 획으로 시험 글자를 써서 기기 안의 판독기로 읽고, 기본 획보다 못 읽히는 표본은 버린다. 표본은 나온 자리뿐 아니라 빌려 쓰일 자리(받침의 ㅇ을 첫소리로)에서도 시험한다. 판독기는 찌그러진 ㅇ을 문맥으로 읽어 주므로 ㅇ은 둥글게 닫혔는지 모양도 본다. 배운 뒤 잠잠해지면 `style.proof`가 자주 쓰는 글자를 모두 써 보고, 다르게 읽히는 글자를 `style_weak`에 적는다. 그런 글자는 반듯한 배치로, 그래도 안 되면 기본 획으로 쓴다. 한 번에 6~11초(개발 컨테이너)이고 글씨가 그대로면 건너뛴다. 판독기가 없으면 하지 않는다.
- 다른 글자로 읽힐 만한 표본(둥근 ㅁ)은 쓰지 않는다. 비서가 쓴 획(`by: 'tutor'`)에서는 배우지 않는다.

공개된 한글 손글씨 생성 모델을 쓰지 않은 까닭: 획 순서까지 만드는 SDT, CASHG는 한국어 자료와 가중치를 찾지 못했다(2027-01-03).

손글씨체 다섯 가지를 획으로 바꿔 흔들고 이어 쓴 문장 20줄씩으로 잰 값(진짜 학생의 필기가 아니다): 글자 나누기는 네 가지에서 324자 모두, 많이 흘려 쓴 하나에서 311자가 맞았다. 한 줄에 0.1~0.3초(개발 컨테이너).

한 사람이 펜으로 쓴 공개 자료(huggingface.co/datasets/jbaudanza/korean-handwriting-strokes, CC BY-SA 4.0, 저장소에 넣지 않는다)로도 눈으로 확인했다. 흘려 쓴 세 줄만 배워도 처음 보는 문장이 읽히는 글씨로 나온다. 정답이 없는 자료라 맞은 비율은 재지 못했다.

## 미리 준비(foresee)

쪽을 읽거나 학생이 쪽을 보면 `foresee.plan`이 물어볼 만한 줄을 고르고, `foresee.answer`가 `answer`를 불러 대본을 저장한다.

- **고르기:** `predict.ts`의 규칙(물음, 메모, 멈춘 풀이, 강조, 낯선 낱말)과 `gemini-decision-2`가 줄마다 매긴 확률을 섞는다. 모델이 실패하면 규칙만 쓴다.
- **순서와 한도:** 지금 보는 쪽, 이웃 쪽, 나머지 차례다. 하루 60개까지이고 멀리 있는 쪽은 그 3분의 1까지만 쓴다. 큰 PDF는 볼 때까지 준비하지 않는다.
- **버리기:** 물은 글이나 짚은 글이 바뀌었을 때, 쓰려던 여백에 필기가 생겼을 때, 못 찾은 답인데 새 글이 생겼을 때 버린다. 글을 더 쓴 것만으로는 버리지 않는다.
- **알리기:** 확실한 것만 종이 오른쪽 가장자리에 점을 찍는다. 쪽마다 둘까지, 펜을 3초 쉰 뒤에만 바꾸고, 세 번 보고도 누르지 않으면 거둔다. 점이 없어도 누르면 준비된 답이 바로 나온다.
- **배우기:** 연 것과 지나친 것을 종류마다 세어 다음 점수에 반영한다. `GET /api/agent/foresee/stats`에서 맞힌 수와 첫 글까지의 시간을 본다.

`node bench/foresee/measure.mjs`는 예측이 맞는지, `speed.mjs`는 얼마나 빨라지는지 잰다. `pages.mjs`는 지어낸 자료라 진짜 학생에게도 맞는다는 근거는 아니다.

## AI 필기 종이(sheet)

자료에 짚을 줄이 없거나 그려야 보이는 것을 비서가 쓰는 종이다. 학생의 쪽에 쓰지 않고 `sheets` 표에 따로 두므로, 글씨 인식과 글씨체 학습, 미리 준비에는 들어가지 않는다.

```
{ do: 'sheet', id, title, region }        편다. region은 질문한 줄
{ do: 'put', sheet: id, at: 0, piece }    조각을 위에서 아래로 쓴다. 여섯까지
{ do: 'fill', sheet: id, at: 0, file }    image 조각의 그림이 왔다. 차례를 기다리지 않는다
{ do: 'point', sheet: id, at: 0, text, style }
{ do: 'fold', sheet: id }
```

- **조각**(`Piece`)은 `shared/sheet.ts`의 `readPiece`로 확인한다. 틀린 조각은 버린다. 모델이 쓴 `{"draw":"flow", …}`, `{"write":…}`, `{"formula":…}`는 `pieceOf`가 조각으로 바꾸고, 자리와 방향은 "오른쪽 위" 같은 말도 알아듣는다.
- **그래프의 식**은 `eval`하지 않고 `compile`이 읽는다. 수, `x`, `pi`, `e`, `+ - * / ^ ( )`, `abs sqrt sin cos tan exp log`(자연로그)만 쓴다. 곡선에서 벗어난 점은 곡선 위로 옮긴다.
- **창구:** `GET sheet/list?note=`, `POST sheet/save`(한 장을 통째로), `POST sheet/state`(`{ noteId, id, state, place }`만), `POST sheet/remove`(`{ noteId, id }`).
- 그린 결과(`items`)까지 저장하므로 다시 펼 때 AI를 부르지 않는다. 종이나 노트를 지우면 종이의 그림 파일도 지운다. 학생의 노트로 꺼낼 때는 그림 파일의 사본을 만든다.
- **화면**은 `src/sheet/`에 있다. `compose.ts`가 조각을 획으로 바꾸고, `paper.ts`가 한 장을 쓰고 보여 주고, `shelf.ts`가 노트에 딸린 여러 장의 자리, 접기, 저장, 지우기를 맡는다. `take.ts`는 노트에 붙이기다. 펜은 학생의 쪽에 쓸 때와 같은 `src/tutor/scribe.ts`를 쓴다.
- 설명이 끝나도 저절로 접지 않는다. 학생이 쓰기 시작하거나 쪽을 넘기면 접고, 옆으로 치운 것은 그대로 둔다. 노트를 다시 열면 접힌 채로 나온다.
- `fill`이 끝내 오지 않으면 설명이 끝난 12초 뒤에 빈 칸을 거둔다.

## 시험

`createApi(폴더, { gemini: { fakes: { … } }, areas })`로 가짜 응답과 영역을 바꿔 끼운다. 예는 `test/agent.test.mjs`에 있다. 사용자 PC와 같은 Node 22.18.0에서도 돌려 본다: `npx -y node@22.18.0 --test`. 화면까지 볼 때는 아래처럼 켠다.

```sh
GEMINI_FAKE=1 DATA_DIR=$(mktemp -d) npm run dev
```
