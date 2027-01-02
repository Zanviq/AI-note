import { pageItems, type Note } from './api.ts'
import { FONT, PAGE_W, bounds, drawPage, fileUrl, layout, pictureReady, type Item, type Page } from './ink.ts'
import { openPdf } from './pdf.ts'
import { token } from './tokens.ts'

/** 쪽에서 보여 줄 부분(쪽 좌표)과 그림의 폭(px). 높이는 폭에 대한 비율이다. */
type Shot = { page: Page; width: number; ratio: number; x?: number; w?: number; middle?: number }

/** 그려 둔 그림의 주소. 노트를 고치면 열쇠가 달라져 다시 그린다. */
const drawn = new Map<string, { key: string; url: string }>()

const keyOf = (note: Note, { page, middle }: Pick<Shot, 'page' | 'middle'>) => [note.updatedAt, note.title, note.paper, page.id, middle].join('|')

/** 이미 그려 둔 그림이 있으면 그 주소 */
export function ready(slot: string, note: Note, shot: Pick<Shot, 'page' | 'middle'>) {
  const have = drawn.get(slot)
  return have?.key === keyOf(note, shot) ? have.url : undefined
}

/** 그려서 그림 주소를 준다. slot이 같은 옛 그림은 버린다. */
export async function draw(slot: string, note: Note, shot: Shot) {
  const url = URL.createObjectURL(await picture(note, shot))
  const old = drawn.get(slot)
  if (old) URL.revokeObjectURL(old.url)
  drawn.set(slot, { key: keyOf(note, shot), url })
  return url
}

async function picture(note: Note, { page, width, ratio, x = 0, w = PAGE_W, middle }: Shot) {
  const [items, pdf] = await Promise.all([pageItems(note.id, page.id), pdfPage(note, page, width)])
  items.sort((a, b) => a.at - b.at)
  await Promise.all(items.map((item) => (item.tool === 'image' ? pictureReady(item.file) : item.tool === 'text' ? document.fonts.load(`20px ${FONT}`, item.text) : undefined)))
  const empty = !items.length && page.pdf === undefined
  const h = w * ratio
  const top = middle === undefined || empty ? 0 : topOf(page, items, middle, h)

  const canvas = Object.assign(document.createElement('canvas'), { width, height: Math.round(width * ratio) })
  const ctx = canvas.getContext('2d')!
  ctx.fillStyle = token('--surface')
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.scale(width / w, width / w)
  ctx.translate(-x, -top)
  drawPage(ctx, page, items, note.paper, pdf)
  if (empty && note.title) await writeTitle(ctx, note.title)
  return new Promise<Blob>((resolve, reject) => canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('toBlob'))), 'image/webp', 0.92))
}

/** 보던 자리를 가운데에 둔다. 거기에 쓴 것이 없으면 가장 가까운 필기로 옮긴다. PDF에는 빈 곳에도 글이 있으므로 그대로 둔다. */
function topOf(page: Page, items: Item[], middle: number, h: number) {
  const fit = (top: number) => Math.max(0, Math.min(page.h - h, top))
  const top = fit(middle - h / 2)
  if (page.pdf !== undefined) return top
  const spans = items.map(bounds)
  if (spans.some((box) => box.y < top + h * 0.85 && box.y + box.h > top + h * 0.15)) return top
  const far = (box: { y: number; h: number }) => Math.abs(box.y + box.h / 2 - middle)
  const near = spans.reduce((a, b) => (far(b) < far(a) ? b : a))
  return fit(near.y + near.h / 2 - h / 2)
}

/** 빈 쪽에는 제목을 괘선 위에 크게 쓴다. */
async function writeTitle(ctx: CanvasRenderingContext2D, title: string) {
  const size = 84
  await document.fonts.load(`600 ${size}px ${FONT}`, title)
  const { lines } = layout({ id: '', page: '', at: 0, tool: 'text', x: 0, y: 0, w: 760, size, color: '', text: title })
  ctx.font = `600 ${size}px ${FONT}`
  ctx.fillStyle = token('--ink')
  ctx.textBaseline = 'alphabetic'
  lines.slice(0, 6).forEach((line, i) => ctx.fillText(line.trim(), 90, 226 + i * 120))
}

/** PDF 쪽의 그림. 첫 쪽은 가져올 때 만들어 둔 작은 그림으로 충분하면 그것을 쓰고, 아니면 PDF를 연다. */
async function pdfPage(note: Note, page: Page, width: number) {
  if (page.pdf === undefined || !note.file) return
  if (page.pdf === 1 && width <= 480 && note.cover.includes('.')) {
    const image = await createImageBitmap(await (await fetch(fileUrl(note.cover))).blob()).catch(() => undefined)
    if (image) return image
  }
  const pdf = await openPdf(fileUrl(note.file))
  try {
    return await pdf.picture(page.pdf, width)
  } finally {
    pdf.close()
  }
}
