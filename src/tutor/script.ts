import type { MarkStyle, Region, Step } from '../../shared/agent.ts'
import { MAX_PIECES, isFile, readPiece } from '../../shared/sheet.ts'
import { PAGE_W, type Box } from '../ink.ts'

const STYLES: MarkStyle[] = ['underline', 'circle', 'box', 'highlight', 'arrow', 'star']
const isText = (v: unknown): v is string => typeof v === 'string' && v.trim() !== '' && v.length <= 8000
const isSlot = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 0 && (v as number) < MAX_PIECES
const isId = (v: unknown): v is string => typeof v === 'string' && v !== '' && v.length <= 100

/** 쪽 밖으로 나간 상자는 쪽 안으로 자르고, 쓸 수 없는 상자는 버린다. */
function boxOf(v: any): Box | undefined {
  if (!v || ![v.x, v.y, v.w, v.h].every(Number.isFinite)) return
  const x = Math.max(0, v.x), y = Math.max(0, v.y)
  const w = Math.min(PAGE_W, v.x + v.w) - x, h = v.y + v.h - y
  return w > 0 && h > 0 ? { x, y, w, h } : undefined
}
function regionOf(v: any): Region | undefined {
  const box = boxOf(v?.box)
  return box && isId(v.noteId) && isId(v.pageId) ? { noteId: v.noteId, pageId: v.pageId, box } : undefined
}

/** 모델이 만든 것이므로 그대로 믿지 않는다. 틀린 줄은 그 줄만 버린다. */
export function readStep(v: any): Step | undefined {
  const region = regionOf(v?.region)
  switch (v?.do) {
    case 'say': return isText(v.text) || (v.text === '' && v.refs?.length) ? {
      do: 'say', text: v.text, where: v.where === 'sidebar' ? 'sidebar' : 'bubble',
      ...(Array.isArray(v.refs) ? { refs: v.refs.slice(0, 20).map(regionOf).filter((r: Region | undefined) => r !== undefined) } : {}),
    } : undefined
    case 'status': return isText(v.text) ? { do: 'status', text: v.text } : undefined
    case 'go': return isId(v.noteId) && isId(v.pageId) ? { do: 'go', noteId: v.noteId, pageId: v.pageId, box: boxOf(v.box) } : undefined
    case 'mark': return region && { do: 'mark', region, style: STYLES.includes(v.style) ? v.style : 'underline' }
    case 'write': return region && isText(v.text) ? { do: 'write', region, text: v.text, ...(isText(v.latex) ? { latex: v.latex } : {}) } : undefined
    case 'wait': return Number.isFinite(v.ms) ? { do: 'wait', ms: Math.max(0, Math.min(4000, v.ms)) } : undefined
    case 'back': return { do: 'back' }
    case 'sheet': return region && isId(v.id) && isText(v.title) ? { do: 'sheet', id: v.id, title: v.title.trim().slice(0, 60), region } : undefined
    case 'put': {
      const piece = readPiece(v.piece)
      return piece && isId(v.sheet) && isSlot(v.at) ? { do: 'put', sheet: v.sheet, at: v.at, piece } : undefined
    }
    case 'fill': return isId(v.sheet) && isSlot(v.at) && (v.file === null || isFile(v.file)) ? { do: 'fill', sheet: v.sheet, at: v.at, file: v.file } : undefined
    case 'point': return isId(v.sheet) && isSlot(v.at) && isText(v.text) ? { do: 'point', sheet: v.sheet, at: v.at, text: v.text, style: STYLES.includes(v.style) ? v.style : 'underline' } : undefined
    case 'fold': return isId(v.sheet) ? { do: 'fold', sheet: v.sheet } : undefined
  }
}

/** 읽는 데 걸리는 시간(ms). 조용히 훑는 속도라 답답하지 않게 짧게 잡았다. 수식 명령은 글자로 세지 않는다. */
export const readingTime = (text: string) => Math.min(6500, 500 + text.replace(/\\[a-zA-Z]+|\\.|[\s${}^_]/g, '').length * 60)

/** 밑줄 그은 글을 읽는 시간(ms). 글자 수를 모르므로 줄의 길이로 어림한다. */
export const lookingTime = ({ w, h }: { w: number; h: number }) => Math.min(2600, 500 + (w / Math.max(h, 12)) * 40)

/** 여백에 글씨를 쓰는 시간(ms). 길어도 학생이 다 쓰기를 기다리며 지루하지 않을 만큼만 쓴다. */
export const writingTime = (text: string) => Math.max(1000, Math.min(5200, text.replace(/\s/g, '').length * 95))
