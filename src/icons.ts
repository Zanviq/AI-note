import {
  ArrowDownWideNarrow, ChevronLeft, Clock, Ellipsis, Eraser, FilePlus, Files, FileText, Folder, FolderPlus, Image, Lasso, Notebook, NotebookPen,
  PanelRight, Plus, Pointer, Redo2, Search, Star, Trash, Type, Undo2, X, Zap,
} from 'lucide'

const shapes = {
  back: ChevronLeft, close: X, plus: Plus, more: Ellipsis, finger: Pointer, undo: Undo2, redo: Redo2, pages: PanelRight, text: Type,
  image: Image, lasso: Lasso, trash: Trash, note: Notebook, newNote: NotebookPen, pdf: FileText, newPdf: FilePlus, folder: Folder,
  eraser: Eraser, search: Search, newFolder: FolderPlus, docs: Files, clock: Clock, quick: Zap, sort: ArrowDownWideNarrow, star: Star,
}
export type IconName = keyof typeof shapes

export const icon = (name: IconName) =>
  `<svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${shapes[name]
    .map(([tag, attrs]) => `<${tag} ${Object.entries(attrs).map(([key, value]) => `${key}="${value}"`).join(' ')}/>`).join('')}</svg>`

/** 펜 단추: 그 펜으로 그은 획을 그대로 보여 준다. */
export const penIcon = (tool: 'pen' | 'marker', color: string, width: number) =>
  `<svg aria-hidden="true" width="36" height="36" viewBox="0 0 36 36" fill="none" stroke="${color}" stroke-linecap="round" stroke-linejoin="round">${tool === 'marker'
    ? `<path d="M10 23 26 13" stroke-width="${Math.min(16, 8 + width / 6)}" opacity=".55"/>`
    : `<path d="M6 25C10 8 18 7 18 18s8 10 12-7" stroke-width="${Math.min(7.5, 1.4 + width * 0.5)}"/>`}</svg>`

/** Gemini로 만든 그림. 명암만 담겨 있고 색은 style.css에서 입힌다. */
export const art = (name: 'folder' | 'new' | 'quick' | 'pdf' | 'sheets' | 'bin' | 'doc') => `<span class="art ${name}" aria-hidden="true"></span>`
