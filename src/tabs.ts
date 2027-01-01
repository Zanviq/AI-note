import type { Note } from './api.ts'

export type Tab = { id: string; title: string }

export const openTabs = (): Tab[] => JSON.parse(localStorage.getItem('tabs') ?? '[]')
const store = (tabs: Tab[]) => localStorage.setItem('tabs', JSON.stringify(tabs.slice(-12)))

export function keepTab({ id, title }: Note) {
  const tabs = openTabs()
  const tab = tabs.find((t) => t.id === id)
  if (tab) tab.title = title
  else tabs.push({ id, title })
  store(tabs)
}

/** 탭을 닫고, 대신 보여 줄 옆 탭을 준다. */
export function dropTab(id: string): Tab | undefined {
  const tabs = openTabs()
  const at = tabs.findIndex((t) => t.id === id)
  if (at < 0) return
  tabs.splice(at, 1)
  store(tabs)
  return tabs[at] ?? tabs[at - 1]
}
