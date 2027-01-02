import {
  ArrowDownWideNarrow, ArrowUp, ChevronDown, ChevronLeft, ChevronUp, Clock, Ellipsis, Eraser, FilePlus, Files, FileText, Folder, FolderPlus, Image, Lasso, MessageCircleQuestionMark, Minus, Notebook, NotebookPen,
  PanelRight, Pause, Plus, Pointer, Redo2, Search, SkipForward, Square, Star, Trash, Type, Undo2, X, Zap,
} from 'lucide'

const shapes = {
  back: ChevronLeft, close: X, plus: Plus, minus: Minus, up: ChevronUp, down: ChevronDown, more: Ellipsis, finger: Pointer, undo: Undo2, redo: Redo2, pages: PanelRight, text: Type,
  image: Image, lasso: Lasso, trash: Trash, note: Notebook, newNote: NotebookPen, pdf: FileText, newPdf: FilePlus, folder: Folder,
  eraser: Eraser, search: Search, newFolder: FolderPlus, docs: Files, clock: Clock, quick: Zap, sort: ArrowDownWideNarrow, star: Star,
  ask: MessageCircleQuestionMark, send: ArrowUp, stop: Square, pause: Pause, next: SkipForward,
}
export type IconName = keyof typeof shapes

export const icon = (name: IconName) =>
  `<svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${shapes[name]
    .map(([tag, attrs]) => `<${tag} ${Object.entries(attrs).map(([key, value]) => `${key}="${value}"`).join(' ')}/>`).join('')}</svg>`

/** Gemini로 만든 그림. 명암만 담겨 있고 색은 style.css에서 입힌다. */
export const art = (name: 'folder' | 'new' | 'quick' | 'pdf' | 'sheets' | 'bin' | 'doc') => `<span class="art ${name}" aria-hidden="true"></span>`
