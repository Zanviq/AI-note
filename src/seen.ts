/** 마지막에 보던 자리. y는 화면 가운데에 있던 곳의 쪽 좌표다. 이 브라우저에만 저장한다. */
export type Seen = { id: string; pageId: string; y: number; at: number }

const KEEP = 60

/** 마지막에 본 노트부터 차례로 */
export function recent(): Seen[] {
  try {
    const list = JSON.parse(localStorage.getItem('seen') ?? '[]')
    return Array.isArray(list) ? list : []
  } catch {
    return [] // 읽지 못하면 본 적이 없는 것으로 친다
  }
}

export function remember(id: string, spot: { pageId: string; y: number }) {
  const list = [{ id, ...spot, at: Date.now() }, ...recent().filter((seen) => seen.id !== id)]
  localStorage.setItem('seen', JSON.stringify(list.slice(0, KEEP)))
}

/** 노트를 떠날 때 save를 부른다. 노트를 연 채 앱을 닫는 때도 놓치지 않는다. 돌려준 함수는 다른 화면으로 옮길 때 부른다. */
export function onLeave(save: () => void) {
  const hidden = () => { if (document.hidden) save() }
  document.addEventListener('visibilitychange', hidden)
  addEventListener('pagehide', save)
  return () => {
    document.removeEventListener('visibilitychange', hidden)
    removeEventListener('pagehide', save)
    save()
  }
}

/** 노트에서 돌아갈 목록의 주소. 전체에서 열었으면 전체로, 폴더에서 열었으면 그 폴더로 돌아간다. */
export const list = { place: '' }
