import type { PDFImage, PDFOperator, PDFPage } from '@cantoo/pdf-lib'
import { noteItems, type Note } from './api.ts'
import { FONT, GRAIN, PAGE_W, bounds, drawItem, drawPaper, fileUrl, grain, trace, type Item, type Picture, type Stroke, type TextBox } from './ink.ts'
import { openPdf } from './pdf.ts'

/** A4 폭(pt) */
const A4 = 595.28
/** 글자 상자를 그림으로 바꿀 때의 배율 */
const SHARP = 4
const MAX_SIDE = 3000

const png = (canvas: HTMLCanvasElement, type = 'image/png') =>
  new Promise<ArrayBuffer>((resolve, reject) => canvas.toBlob((blob) => (blob ? resolve(blob.arrayBuffer()) : reject(new Error('toBlob'))), type, 0.92))

function newCanvas(w: number, h: number) {
  const canvas = Object.assign(document.createElement('canvas'), { width: Math.ceil(w), height: Math.ceil(h) })
  return [canvas, canvas.getContext('2d')!] as const
}

/** 노트를 PDF로 만들어 내려받는다. 가져온 PDF는 원본 쪽 위에 필기만 얹어 글자 선택과 선명함이 그대로 남는다. */
export async function exportNote(note: Note) {
  // 내보낼 때만 받는다.
  const lib = await import('@cantoo/pdf-lib')
  const { rgb, PDFDocument, BlendMode } = lib
  const items = new Map<string, Item[]>()
  for (const item of (await noteItems(note.id)).sort((a, b) => a.at - b.at)) items.set(item.page, [...(items.get(item.page) ?? []), item])

  // 쓰면 저절로 붙는 마지막 빈 쪽은 빼고 내보낸다.
  const last = note.pages.findLastIndex((p) => p.pdf !== undefined || items.has(p.id))
  const pages = note.pages.slice(0, Math.max(1, last + 1))

  const out = await PDFDocument.create()
  out.setTitle(note.title || '제목 없음')
  const bytes = note.file ? await (await fetch(fileUrl(note.file))).arrayBuffer() : undefined
  // 둘 다 받은 배열을 가져가 버릴 수 있어 하나는 복사해서 준다.
  const source = bytes && await PDFDocument.load(bytes.slice(0), { password: '' })
  const view = bytes && await openPdf(bytes)

  const images = new Map<string, Promise<PDFImage>>()
  const grains = new Map<string, Promise<PDFImage>>()
  async function embedPicture({ file }: Picture) {
    const bitmap = await createImageBitmap(await (await fetch(fileUrl(file))).blob())
    const k = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height))
    const [canvas, ctx] = newCanvas(bitmap.width * k, bitmap.height * k)
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
    bitmap.close()
    return file.endsWith('.jpg') ? out.embedJpg(await png(canvas, 'image/jpeg')) : out.embedPng(await png(canvas))
  }

  // shortcut: 타자로 쓴 글자는 그림으로 들어가 PDF에서 선택할 수 없다. 필요해지면 글꼴을 PDF에 넣는다.
  async function embedText(box: TextBox) {
    await document.fonts.load(`${box.size}px ${FONT}`, box.text)
    const { w, h } = bounds(box)
    const k = Math.min(SHARP, MAX_SIDE / Math.max(w, h))
    const [canvas, ctx] = newCanvas((w + box.size) * k, h * k)
    ctx.scale(k, k)
    drawItem(ctx, { ...box, x: 0, y: 0 }, false)
    return { image: await out.embedPng(await png(canvas)), x: box.x, y: box.y, w: canvas.width / k, h: canvas.height / k }
  }

  const color = (hex: string) => {
    const { red, green, blue } = rgb(...([1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255) as [number, number, number]))
    return lib.setFillingRgbColor(red, green, blue)
  }
  const r = (n: number) => Math.round(n * 100) / 100

  async function drawStroke(page: PDFPage, stroke: Stroke) {
    const state = page.node.newExtGState('GS', out.context.obj({
      Type: 'ExtGState', ca: stroke.opacity ?? 1, BM: stroke.tool === 'marker' ? BlendMode.Multiply : BlendMode.Normal,
    }))
    const path: PDFOperator[] = []
    let [x, y] = [0, 0]
    trace(stroke, {
      moveTo(nx, ny) {
        path.push(lib.moveTo(r(nx), r(ny)))
        ;[x, y] = [nx, ny]
      },
      lineTo(nx, ny) { path.push(lib.lineTo(r(nx), r(ny))) },
      quadraticCurveTo(cx, cy, nx, ny) {
        // PDF에는 2차 곡선이 없어 같은 모양의 3차 곡선으로 바꾼다.
        path.push(lib.appendBezierCurve(r(x + (cx - x) * 2 / 3), r(y + (cy - y) * 2 / 3), r(nx + (cx - nx) * 2 / 3), r(ny + (cy - ny) * 2 / 3), r(nx), r(ny)))
        ;[x, y] = [nx, ny]
      },
      closePath() { path.push(lib.closePath()) },
    })
    if (!path.length) return
    page.pushOperators(lib.pushGraphicsState(), lib.setGraphicsState(state), ...path)
    if (stroke.kind === 'pencil') {
      // 연필은 획 모양으로 오려 낸 자리에 결 무늬를 깐다.
      if (!grains.has(stroke.color)) grains.set(stroke.color, out.embedPng(await png(grain(stroke.color))))
      const image = await grains.get(stroke.color)!
      page.pushOperators(lib.clip(), lib.endPath())
      const box = bounds(stroke), margin = stroke.width
      for (let ty = Math.floor((box.y - margin) / GRAIN) * GRAIN; ty < box.y + box.h + margin; ty += GRAIN) {
        for (let tx = Math.floor((box.x - margin) / GRAIN) * GRAIN; tx < box.x + box.w + margin; tx += GRAIN) drawImage(page, image, tx, ty, GRAIN, GRAIN)
      }
    } else page.pushOperators(color(stroke.color), lib.fill())
    page.pushOperators(lib.popGraphicsState())
  }

  function drawImage(page: PDFPage, image: PDFImage, x: number, y: number, w: number, h: number) {
    const name = page.node.newXObject('Image', image.ref)
    page.pushOperators(lib.pushGraphicsState(), lib.concatTransformationMatrix(w, 0, 0, -h, x, y + h), lib.drawObject(name), lib.popGraphicsState())
  }

  try {
    const first = new Map<number, PDFPage>()
    if (source) {
      const numbers = [...new Set(pages.flatMap((p) => p.pdf ?? []))]
      const copied = await out.copyPages(source, numbers.map((n) => n - 1))
      numbers.forEach((n, i) => first.set(n, copied[i]))
    }
    for (const page of pages) {
      let sheet: PDFPage
      let matrix = [A4 / PAGE_W, 0, 0, -A4 / PAGE_W, 0, (page.h * A4) / PAGE_W]
      if (page.pdf !== undefined && source && view) {
        // 같은 쪽을 복제했으면 두 번째부터는 따로 복사해야 필기가 섞이지 않는다.
        sheet = out.addPage(first.get(page.pdf) ?? (await out.copyPages(source, [page.pdf - 1]))[0])
        first.delete(page.pdf)
        matrix = await view.toPdf(page.pdf)
      } else sheet = out.addPage([A4, (page.h * A4) / PAGE_W])
      const [a, b, c, d, e, f] = matrix
      sheet.pushOperators(lib.pushGraphicsState(), lib.concatTransformationMatrix(a, b, c, d, e, f), lib.rectangle(0, 0, PAGE_W, page.h), lib.clip(), lib.endPath())
      if (page.pdf === undefined) {
        drawPaper({
          fillStyle: '',
          fillRect(x, y, w, h) { sheet.pushOperators(color(String(this.fillStyle)), lib.rectangle(x, y, w, h), lib.fill()) },
        }, page.h, note.paper)
      }
      for (const item of items.get(page.id) ?? []) {
        if (item.tool === 'image') {
          if (!images.has(item.file)) images.set(item.file, embedPicture(item))
          drawImage(sheet, await images.get(item.file)!, item.x, item.y, item.w, item.h)
        } else if (item.tool === 'text') {
          const { image, x, y, w, h } = await embedText(item)
          drawImage(sheet, image, x, y, w, h)
        } else await drawStroke(sheet, item)
      }
      sheet.pushOperators(lib.popGraphicsState())
    }
  } finally {
    view?.close()
  }

  const link = document.createElement('a')
  link.href = URL.createObjectURL(new Blob([(await out.save()) as BlobPart], { type: 'application/pdf' }))
  link.download = `${note.title || '제목 없음'}.pdf`
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 60_000)
}
