import type { PDFDocumentProxy } from 'pdfjs-dist'
import { PAGE_W } from './ink.ts'

const WIDTHS = [600, 1200, 2400]
/** 태블릿 메모리를 넘기지 않게, 크게 그린 쪽은 이만큼만 둔다. */
const KEEP = 6
const MAX_PIXELS = 12_000_000

async function load(source: string | ArrayBuffer) {
  // PDF를 열 때만 받는다. legacy는 몇 년 된 태블릿에서도 도는 빌드다.
  const [pdfjs, worker] = await Promise.all([
    import('pdfjs-dist/legacy/build/pdf.mjs'),
    import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url'),
  ])
  pdfjs.GlobalWorkerOptions.workerSrc = worker.default
  const base = new URL(import.meta.env.DEV ? '/node_modules/pdfjs-dist/' : '/pdfjs/', location.href).href
  return pdfjs.getDocument({
    ...(typeof source === 'string' ? { url: source } : { data: source }),
    cMapUrl: `${base}cmaps/`,
    standardFontDataUrl: `${base}standard_fonts/`,
    wasmUrl: `${base}wasm/`,
    iccUrl: `${base}iccs/`,
  })
}

async function render(doc: PDFDocumentProxy, number: number, width: number) {
  const page = await doc.getPage(number)
  const size = page.getViewport({ scale: 1 })
  const scale = Math.min(width / size.width, Math.sqrt(MAX_PIXELS / (size.width * size.height)))
  const viewport = page.getViewport({ scale })
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(viewport.width)
  canvas.height = Math.round(viewport.height)
  await page.render({ canvas, viewport }).promise
  page.cleanup()
  return canvas
}

export type Pdf = Awaited<ReturnType<typeof openPdf>>

export async function openPdf(source: string | ArrayBuffer, onReady = () => {}) {
  const task = await load(source)
  const doc = await task.promise
  const ready = new Map<number, { width: number; canvas: HTMLCanvasElement }>()
  const small = new Map<number, Promise<HTMLCanvasElement>>()
  let wanted = new Map<number, number>()
  /** 곧 볼 쪽. 지금 보는 쪽을 다 그린 뒤에 그린다. */
  const soon = new Set<number>()
  let busy = false
  let closed = false

  async function work() {
    if (busy) return
    busy = true
    while ((wanted.size || soon.size) && !closed) {
      const [number, width] = wanted.size ? wanted.entries().next().value! : [soon.values().next().value!, WIDTHS[1]] as const
      wanted.delete(number)
      if (soon.delete(number) && ready.has(number) && ready.get(number)!.width >= width) continue
      try {
        const canvas = await render(doc, number, width)
        ready.delete(number)
        ready.set(number, { width, canvas })
        for (const old of ready.keys()) if (ready.size > KEEP) ready.delete(old)
      } catch (error) {
        if (closed) break
        console.error(error) // 이 쪽만 비워 두고 계속한다
        ready.set(number, { width, canvas: Object.assign(document.createElement('canvas'), { width: 0 }) })
      }
      onReady()
    }
    busy = false
  }

  return {
    count: doc.numPages,
    /** 쪽 폭을 PAGE_W로 맞췄을 때의 높이 */
    async height(number: number) {
      const { width, height } = (await doc.getPage(number)).getViewport({ scale: 1 })
      return Math.round((PAGE_W * height) / width)
    },
    /** 쪽 좌표(폭 PAGE_W, 아래로 갈수록 커짐)를 PDF 좌표로 바꾸는 행렬. 돌려진 쪽과 잘린 쪽도 맞는다. */
    async toPdf(number: number) {
      const page = await doc.getPage(number)
      const [a, b, c, d, e, f] = page.getViewport({ scale: PAGE_W / page.getViewport({ scale: 1 }).width }).transform
      const det = a * d - b * c
      return [d / det, -b / det, -c / det, a / det, (c * f - d * e) / det, (b * e - a * f) / det]
    },
    /** 새 화면을 그리기 시작한다. 지나간 쪽의 예약은 버린다. */
    begin() { wanted = new Map() },
    /** 지금 가진 그림을 주고, 화면 크기에 맞는 것이 없으면 그리도록 예약한다. */
    get(number: number, screenWidth: number) {
      const width = WIDTHS.find((w) => w >= screenWidth) ?? WIDTHS.at(-1)!
      const have = ready.get(number)
      if (have) {
        ready.delete(number)
        ready.set(number, have) // 최근에 쓴 것을 뒤로
      }
      if (!have || have.width < width) { // 이미 더 크게 그려 둔 것이 있으면 줄여 쓴다
        wanted.set(number, width)
        queueMicrotask(work)
      }
      return have?.canvas.width ? have.canvas : undefined
    },
    /** 지금 가진 그림만 본다. 예약하지 않는다. */
    peek: (number: number) => (ready.get(number)?.canvas.width ? ready.get(number)!.canvas : undefined),
    /** 곧 볼 쪽을 미리 그려 둔다. */
    warm(number: number) {
      if (number < 1 || number > doc.numPages || ready.has(number)) return
      soon.add(number)
      queueMicrotask(work)
    },
    // shortcut: 작은 그림은 문서를 닫을 때까지 모두 둔다(쪽당 약 0.2MB). 수백 쪽 PDF가 흔해지면 버리는 처리를 넣는다.
    thumbnail(number: number) {
      let canvas = small.get(number)
      if (!canvas) small.set(number, (canvas = render(doc, number, 200)))
      return canvas
    },
    cover: () => render(doc, 1, 480),
    /** 한 번만 쓸 그림 */
    picture: (number: number, width: number) => render(doc, number, width),
    close() {
      closed = true
      task.destroy()
    },
  }
}
