import { parentPort } from 'node:worker_threads'
import { drawInk, png, resize, stack, type Gray } from './image.ts'
import { boxOf, type Box, type Line } from './lines.ts'
import { openPdf, type PdfPages } from './pdf.ts'
import { findLines, readLine, type Reading } from './reader.ts'

/** 스캔한 쪽의 글줄. atoms는 상자 안에서 잉크가 이어진 가로 구간(0~1) */
export type ScanLine = { box: Box; atoms: [number, number][]; reading?: Reading }

const SCAN_WIDTH = 1600
/** Gemini에 보내는 줄 그림에서 글자 하나의 높이와 줄의 가장 긴 폭 */
const LETTER = 44, WIDEST = 1500

let last: { path: string; pdf: PdfPages } | undefined
async function pdfOf(path: string) {
  if (last?.path !== path) {
    last?.pdf.close()
    last = undefined
    last = { path, pdf: await openPdf(path) }
  }
  return last.pdf
}

function atomsOf(image: Gray, box: Box): [number, number][] {
  const x0 = Math.floor(box.x), n = Math.max(1, Math.floor(box.w)), y0 = Math.floor(box.y), y1 = Math.min(image.h, Math.ceil(box.y + box.h))
  const columns = Array.from({ length: n }, (_, x) => {
    let dark = 255
    for (let y = y0; y < y1; y++) dark = Math.min(dark, image.data[y * image.w + x0 + x])
    return dark
  })
  const sorted = [...columns].sort((a, b) => a - b)
  const limit = (sorted[Math.floor(n * 0.1)] + sorted[Math.floor(n * 0.98)]) / 2
  const atoms: [number, number][] = []
  columns.forEach((value, x) => {
    if (value >= limit) return
    if (x && columns[x - 1] < limit) atoms.at(-1)![1] = (x + 1) / n
    else atoms.push([x / n, (x + 1) / n])
  })
  return atoms
}

const jobs = {
  async ink(lines: Line[]) {
    const out: (Reading | undefined)[] = []
    for (const { strokes } of lines) {
      const box = boxOf(strokes), scale = 40 / Math.max(box.h, 12)
      out.push(await readLine(drawInk(strokes, box, scale, 4, 2.6)))
    }
    return out
  },
  inkSheet(lines: Line[]) {
    return png(stack(lines.map(({ strokes, em }) => {
      const box = boxOf(strokes), scale = Math.min(LETTER / em, WIDEST / box.w)
      return drawInk(strokes, box, scale, 10, 2)
    })))
  },
  figure({ strokes, box }: Line) {
    return png(drawInk(strokes, box, Math.min(2, 768 / Math.max(box.w, box.h)), 12, 3))
  },
  async text(path: string, page: number) {
    return (await pdfOf(path)).read(page)
  },
  async scan(path: string, page: number): Promise<ScanLine[]> {
    const image = (await pdfOf(path)).draw(page, SCAN_WIDTH), k = 1000 / SCAN_WIDTH
    const lines: ScanLine[] = []
    for (const box of await findLines(image)) {
      lines.push({ box: { x: box.x * k, y: box.y * k, w: box.w * k, h: box.h * k }, atoms: atomsOf(image, box), reading: await readLine(image, box) })
    }
    return lines
  },
  async scanSheet(path: string, page: number, boxes: Box[]) {
    const image = (await pdfOf(path)).draw(page, SCAN_WIDTH), k = SCAN_WIDTH / 1000
    return png(stack(boxes.map((b) => {
      const box = { x: b.x * k, y: b.y * k, w: b.w * k, h: b.h * k }
      const scale = Math.min(1.5, (LETTER * 1.2) / box.h, WIDEST / box.w)
      return resize(image, box, Math.max(1, Math.round(box.w * scale)), Math.max(1, Math.round(box.h * scale)))
    })))
  },
}
export type WorkerJobs = typeof jobs

// 한 번에 하나씩 한다. PDF는 마지막에 연 것 하나만 들고 있는다.
let queue: Promise<unknown> = Promise.resolve()
parentPort?.on('message', ({ id, name, args }: { id: number; name: keyof WorkerJobs; args: unknown[] }) => {
  queue = queue.then(async () => {
    try {
      parentPort!.postMessage({ id, value: await (jobs[name] as (...args: any[]) => unknown)(...args) })
    } catch (error) {
      parentPort!.postMessage({ id, error: String((error as Error)?.message ?? error) })
    }
  })
})
