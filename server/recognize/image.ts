import { crc32, deflateSync } from 'node:zlib'
import type { Box, Ink } from './lines.ts'

/** 회색 그림. 흰 종이가 255다. 그림 라이브러리 없이 어디서나(윈도우, 라즈베리파이) 똑같이 그린다. */
export type Gray = { w: number; h: number; data: Uint8Array }

export const blank = (w: number, h: number): Gray => ({ w, h, data: new Uint8Array(w * h).fill(255) })

/** 상자 안의 획을 scale배로 그린다. 굵기는 읽기 좋은 값으로 통일한다(형광펜이나 붓의 굵기는 글자 모양을 흐린다). */
export function drawInk(strokes: Ink[], box: Box, scale: number, pad: number, width: number): Gray {
  const image = blank(Math.ceil(box.w * scale + pad * 2), Math.ceil(box.h * scale + pad * 2))
  const { w, h, data } = image
  const r = width / 2
  for (const { points } of strokes) {
    for (let i = points.length > 1 ? 1 : 0; i < points.length; i++) {
      const [px, py] = points[Math.max(0, i - 1)], [qx, qy] = points[i]
      const ax = (px - box.x) * scale + pad, ay = (py - box.y) * scale + pad
      const dx = (qx - px) * scale, dy = (qy - py) * scale, length2 = dx * dx + dy * dy
      const x0 = Math.max(0, Math.floor(Math.min(ax, ax + dx) - r - 1)), x1 = Math.min(w - 1, Math.ceil(Math.max(ax, ax + dx) + r + 1))
      const y0 = Math.max(0, Math.floor(Math.min(ay, ay + dy) - r - 1)), y1 = Math.min(h - 1, Math.ceil(Math.max(ay, ay + dy) + r + 1))
      for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
        const t = length2 ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / length2)) : 0
        const shade = 255 * Math.max(0, Math.min(1, Math.hypot(x - ax - t * dx, y - ay - t * dy) - r + 0.5))
        if (shade < data[y * w + x]) data[y * w + x] = shade
      }
    }
  }
  return image
}

/** 일부를 잘라 w×h로 줄이거나 늘린다. 줄일 때는 칸의 평균을 쓴다. */
export function resize(src: Gray, box: Box, w: number, h: number): Gray {
  const out = blank(w, h)
  const sx = box.w / w, sy = box.h / h
  const at = (x: number, y: number) => src.data[Math.max(0, Math.min(src.h - 1, y)) * src.w + Math.max(0, Math.min(src.w - 1, x))]
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const nx = Math.max(1, Math.round(sx)), ny = Math.max(1, Math.round(sy))
    let sum = 0
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      const fx = box.x + (x + (i + 0.5) / nx) * sx - 0.5, fy = box.y + (y + (j + 0.5) / ny) * sy - 0.5
      const ix = Math.floor(fx), iy = Math.floor(fy), u = fx - ix, v = fy - iy
      sum += (at(ix, iy) * (1 - u) + at(ix + 1, iy) * u) * (1 - v) + (at(ix, iy + 1) * (1 - u) + at(ix + 1, iy + 1) * u) * v
    }
    out.data[y * w + x] = sum / (nx * ny)
  }
  return out
}

export function paste(to: Gray, from: Gray, x: number, y: number) {
  for (let row = 0; row < from.h; row++) to.data.set(from.data.subarray(row * from.w, (row + 1) * from.w), (y + row) * to.w + x)
}

// 줄 번호를 적는 3×5 숫자
const DIGITS = [
  [7, 5, 5, 5, 7], [2, 6, 2, 2, 7], [7, 1, 7, 4, 7], [7, 1, 7, 1, 7], [5, 5, 7, 1, 1], [7, 4, 7, 1, 7], [7, 4, 7, 5, 7], [7, 1, 1, 1, 1], [7, 5, 7, 5, 7], [7, 5, 7, 1, 7],
]
const LABEL = 64

/** 줄마다 번호를 붙여 한 장으로 쌓는다. 한 장이면 줄마다 보내는 것보다 토큰이 훨씬 적게 든다. */
export function stack(rows: Gray[]): Gray {
  const out = blank(LABEL + Math.max(...rows.map((r) => r.w)), rows.reduce((sum, r) => sum + Math.max(r.h, 24) + 14, 0))
  let y = 0
  rows.forEach((row, n) => {
    const height = Math.max(row.h, 24)
    String(n + 1).split('').forEach((digit, i) => DIGITS[+digit].forEach((bits, j) => {
      for (let b = 0; b < 3; b++) if (bits & (4 >> b)) for (let v = 0; v < 4; v++) out.data.fill(110, (y + (height >> 1) - 10 + j * 4 + v) * out.w + 8 + i * 16 + b * 4, (y + (height >> 1) - 10 + j * 4 + v) * out.w + 12 + i * 16 + b * 4)
    }))
    paste(out, row, LABEL, y)
    y += height + 14
    out.data.fill(225, (y - 7) * out.w, (y - 6) * out.w)
  })
  return out
}

export function png({ w, h, data }: Gray) {
  const raw = Buffer.alloc((w + 1) * h)
  for (let y = 0; y < h; y++) raw.set(data.subarray(y * w, (y + 1) * w), y * (w + 1) + 1)
  const chunk = (type: string, body: Buffer) => {
    const part = Buffer.concat([Buffer.alloc(4), Buffer.from(type), body, Buffer.alloc(4)])
    part.writeUInt32BE(body.length)
    part.writeUInt32BE(crc32(part.subarray(4, -4)), part.length - 4)
    return part
  }
  const head = Buffer.alloc(13)
  head.writeUInt32BE(w); head.writeUInt32BE(h, 4); head[8] = 8
  return Buffer.concat([Buffer.from('\x89PNG\r\n\x1a\n', 'latin1'), chunk('IHDR', head), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))])
}
