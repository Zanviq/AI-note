// 순서가 곧 우선순위다. 같은 무게의 규칙은 아래 파일이 이긴다.
import './css/tokens.css'
import './css/base.css'
import './css/library.css'
import './css/editor.css'
import './css/tools.css'
import './css/tutor.css'
import './css/motion.css'
import { getNote, onOffline } from './api.ts'
import { openEditor } from './editor.ts'
import { startDots } from './foresee/index.ts'
import { openLibrary } from './library.ts'
import { calm } from './motion.ts'
import { dropTab } from './tabs.ts'

const app = document.querySelector<HTMLElement>('#app')!
const errorBox = document.querySelector<HTMLElement>('#error')!
let timer = 0

function fail(error: unknown, message = '저장하거나 불러오지 못했어요. 새로고침해 주세요.') {
  console.error(error)
  errorBox.textContent = message
  errorBox.hidden = false
  clearTimeout(timer)
  timer = window.setTimeout(() => { errorBox.hidden = true }, 8000)
}

let offline = false
onOffline((now) => {
  if (now === offline) return
  offline = now
  clearTimeout(timer)
  errorBox.textContent = '서버에 연결할 수 없어 아직 저장하지 못했어요. 창을 닫지 마세요. 연결되면 저장할게요.'
  errorBox.hidden = !offline
})

let close = () => {}
let visit = 0

async function show() {
  const mine = ++visit
  close()
  close = () => {}
  const root = document.createElement('div')
  const place = location.hash.slice(1)
  let closeThis: () => void
  if (place.startsWith('note/')) {
    const id = place.slice(5)
    const note = await getNote(id)
    if (!note || note.trashedAt !== null) {
      dropTab(id)
      if (mine === visit) location.replace('#')
      return
    }
    closeThis = await openEditor(root, note, fail)
  } else closeThis = await openLibrary(root, place, fail)
  // 여는 동안 다른 화면으로 옮겼으면 버린다.
  if (mine !== visit) return closeThis()
  close = closeThis
  const before = app.querySelector('.editor'), first = !app.childElementCount
  app.replaceChildren(root)
  // 목록과 노트를 오갈 때만. 탭을 바꿀 때는 같은 화면이 깜빡이는 것으로 보인다.
  if (!first && !calm() && !(before && root.querySelector('.editor'))) root.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 200, easing: 'ease-out' })
}

startDots()
addEventListener('hashchange', () => show().catch((error) => fail(error)))
show().catch((error) => fail(error))
