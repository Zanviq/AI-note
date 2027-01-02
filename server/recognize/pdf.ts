import { readFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { init, type WrappedPdfiumModule } from '@embedpdf/pdfium'
import type { Gray } from './image.ts'
import type { Box } from './lines.ts'

/** PDF 쪽의 글줄. 낱말 상자는 글자 하나하나의 자리에서 나온다. */
export type TextLine = { text: string; box: Box; size: number; bold: boolean; words: { text: string; box: Box }[] }

// pdf.js는 글 조각의 폭만 알려 줘서 낱말 자리를 어림해야 한다. PDFium(BSD-3, 감싼 꾸러미는 MIT)은 글자마다 상자를 준다.
let engine: Promise<WrappedPdfiumModule> | undefined
const open = () => (engine ??= (async () => {
  const file = createRequire(import.meta.url).resolve('@embedpdf/pdfium/pdfium.wasm')
  const lib = await init({ wasmBinary: readFileSync(file).buffer as ArrayBuffer })
  lib.PDFiumExt_Init()
  return lib
})())

export type PdfPages = Awaited<ReturnType<typeof openPdf>>

export async function openPdf(path: string) {
  const lib = await open()
  const memory = lib.pdfium
  const { malloc, free } = memory.wasmExports as unknown as { malloc(n: number): number; free(p: number): void }
  const bytes = await readFile(path)
  const at = malloc(bytes.length)
  memory.HEAPU8.set(bytes, at)
  const doc = lib.FPDF_LoadMemDocument(at, bytes.length, '')
  if (!doc) {
    free(at)
    throw new Error(`PDF를 열지 못했다(${lib.FPDF_GetLastError()})`)
  }
  const spare = malloc(64)

  /** 쪽 번호는 1부터. 좌표는 앱의 쪽 좌표(폭 1000)다. 돌려진 쪽과 잘린 쪽도 맞는다. */
  function read(number: number): TextLine[] {
    const page = lib.FPDF_LoadPage(doc, number - 1)
    if (!page) return []
    const text = lib.FPDFText_LoadPage(page)
    try {
      // 정수로만 바꿔 주므로 1000배로 크게 잡아 소수 자리를 살린다.
      const FINE = 1000, W = 1000 * FINE, H = Math.round((W * lib.FPDF_GetPageHeightF(page)) / lib.FPDF_GetPageWidthF(page))
      const toPage = (x: number, y: number) => {
        lib.FPDF_PageToDevice(page, 0, 0, W, H, 0, x, y, spare + 32, spare + 36)
        return [memory.HEAP32[(spare + 32) >> 2] / FINE, memory.HEAP32[(spare + 36) >> 2] / FINE]
      }
      const letters: Letter[] = []
      const count = lib.FPDFText_CountChars(text)
      for (let i = 0; i < count; i++) {
        const code = lib.FPDFText_GetUnicode(text, i)
        // 0과 깨진 글자는 버린다. 보조 평면 글자는 짝으로 나뉘어 온다.
        if (!code || code === 0xfffe || code === 0xffff) continue
        const letter = String.fromCharCode(code)
        if (/\s/.test(letter)) { letters.push({ letter: ' ', x0: 0, y0: 0, x1: 0, y1: 0, size: 0, bold: false }); continue }
        lib.FPDFText_GetLooseCharBox(text, i, spare)
        const [l, t, r, b] = memory.HEAPF32.subarray(spare >> 2, (spare >> 2) + 4)
        const [ax, ay] = toPage(l, t), [bx, by] = toPage(r, b)
        const weight = lib.FPDFText_GetFontWeight(text, i)
        letters.push({ letter, x0: Math.min(ax, bx), y0: Math.min(ay, by), x1: Math.max(ax, bx), y1: Math.max(ay, by), size: Math.abs(by - ay), bold: weight >= 600 })
      }
      return toLines(letters)
    } finally {
      lib.FPDFText_ClosePage(text)
      lib.FPDF_ClosePage(page)
    }
  }

  /** 쪽을 회색 그림으로 그린다. 스캔본을 읽을 때 쓴다. */
  function draw(number: number, width: number): Gray {
    const page = lib.FPDF_LoadPage(doc, number - 1)
    const w = Math.round(width), h = Math.max(1, Math.min(w * 6, Math.round((w * lib.FPDF_GetPageHeightF(page)) / lib.FPDF_GetPageWidthF(page))))
    const bitmap = lib.FPDFBitmap_Create(w, h, 0)
    try {
      lib.FPDFBitmap_FillRect(bitmap, 0, 0, w, h, 0xffffffff)
      lib.FPDF_RenderPageBitmap(bitmap, page, 0, 0, w, h, 0, 0x01)
      const from = lib.FPDFBitmap_GetBuffer(bitmap), stride = lib.FPDFBitmap_GetStride(bitmap)
      const data = new Uint8Array(w * h)
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const i = from + y * stride + x * 4
        data[y * w + x] = (memory.HEAPU8[i] * 29 + memory.HEAPU8[i + 1] * 150 + memory.HEAPU8[i + 2] * 77) >> 8
      }
      return { w, h, data }
    } finally {
      lib.FPDFBitmap_Destroy(bitmap)
      lib.FPDF_ClosePage(page)
    }
  }

  return {
    count: lib.FPDF_GetPageCount(doc),
    read, draw,
    close() {
      lib.FPDF_CloseDocument(doc)
      free(at)
      free(spare)
    },
  }
}

type Letter = { letter: string; x0: number; y0: number; x1: number; y1: number; size: number; bold: boolean }

/** PDF에 적힌 차례를 따라 줄을 나눈다. 줄이 바뀌거나 옆 단으로 건너뛰면 새 줄이다. */
function toLines(letters: Letter[]): TextLine[] {
  const lines: Letter[][] = []
  let line: Letter[] = [], space = false
  let bottom = 0, top = 0, right = 0
  for (const l of letters) {
    if (l.letter === ' ') { space = true; continue }
    const same = line.length && Math.min(bottom, l.y1) - Math.max(top, l.y0) > Math.min(bottom - top, l.y1 - l.y0) * 0.4
      && l.x0 > right - l.size * 2 && l.x0 - right < Math.max(l.size, bottom - top) * 1.8
    if (!same) {
      lines.push((line = []))
      ;[top, bottom, space] = [l.y0, l.y1, false]
    } else if (space || l.x0 - right > l.size * 0.3) line.push({ ...l, letter: ' ' })
    line.push(l)
    // 첨자 때문에 줄의 높이가 흔들리지 않게 큰 글자만 본다.
    if (l.size > (bottom - top) * 0.8) [top, bottom] = [l.y0, l.y1]
    right = l.x1
    space = false
  }
  return lines.map((row) => {
    const words: TextLine['words'] = []
    let start = true
    for (const l of row) {
      if (l.letter === ' ') { start = true; continue }
      if (start) words.push({ text: '', box: { x: l.x0, y: l.y0, w: 0, h: 0 } })
      start = false
      const word = words.at(-1)!, b = word.box
      const x = Math.min(b.x, l.x0), y = Math.min(b.y, l.y0)
      word.box = { x, y, w: Math.max(b.x + b.w, l.x1) - x, h: Math.max(b.y + b.h, l.y1) - y }
      word.text += l.letter
    }
    const real = row.filter((l) => l.letter !== ' ')
    const sizes = real.map((l) => l.size).sort((a, b) => a - b)
    const x = Math.min(...words.map((w) => w.box.x)), y = Math.min(...words.map((w) => w.box.y))
    return {
      text: words.map((w) => w.text).join(' ').normalize('NFC'), words,
      box: { x, y, w: Math.max(...words.map((w) => w.box.x + w.box.w)) - x, h: Math.max(...words.map((w) => w.box.y + w.box.h)) - y },
      size: sizes[sizes.length >> 1], bold: real.filter((l) => l.bold).length * 2 > real.length,
    }
  })
}
