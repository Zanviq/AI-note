import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { InferenceSession, Tensor } from 'onnxruntime-node'
import { resize, type Gray } from './image.ts'
import type { Box } from './lines.ts'

/**
 * 이 컴퓨터에서 바로 읽는 판독기(PaddleOCR PP-OCRv5, Apache-2.0). 키도 인터넷도 필요 없고 한 줄에 0.02초쯤 걸린다.
 * 반듯한 글은 잘 읽지만 흘려 쓴 글과 수식은 약해서, Gemini가 다시 읽을 때까지의 첫 결과로 쓴다.
 */
export type Reading = { text: string; confidence: number }

const HEIGHT = 48
const dir = join(import.meta.dirname, 'models')
type Tools = { ort: typeof import('onnxruntime-node'); rec: InferenceSession; det: InferenceSession; letters: string[] }
let tools: Promise<Tools | undefined> | undefined

/** 처음 쓸 때 연다. 이 컴퓨터에서 돌지 않으면 undefined이고, 그때는 Gemini만으로 읽는다. */
const open = () => (tools ??= (async () => {
  try {
    const ort = await import('onnxruntime-node')
    const options: InferenceSession.SessionOptions = { intraOpNumThreads: 2, interOpNumThreads: 1, logSeverityLevel: 3 }
    const [rec, det] = await Promise.all(['korean-rec.onnx', 'text-det.onnx'].map((name) => ort.InferenceSession.create(join(dir, name), options)))
    // 사전의 첫 줄은 비어 있어, 줄 번호가 그대로 모델의 번호다(0번은 CTC blank). 사전 밖의 마지막 번호는 띄어쓰기다.
    return { ort, rec, det, letters: readFileSync(join(dir, 'korean-dict.txt'), 'utf8').split(/\r?\n/) }
  } catch (error) {
    console.error('기기 안의 글자 인식을 켜지 못해 Gemini로만 읽는다:', error)
  }
})())

export const readerReady = async () => !!(await open())

function input(ort: Tools['ort'], image: Gray, mean: number[], std: number[]): Tensor {
  const size = image.w * image.h
  const data = new Float32Array(size * 3)
  for (let c = 0; c < 3; c++) for (let i = 0; i < size; i++) data[c * size + i] = (image.data[i] / 255 - mean[c]) / std[c]
  return new ort.Tensor('float32', data, [1, 3, image.h, image.w])
}

/** 한 줄짜리 그림을 읽는다. */
export async function readLine(image: Gray, box: Box = { x: 0, y: 0, w: image.w, h: image.h }): Promise<Reading | undefined> {
  const t = await open()
  if (!t) return
  const w = Math.max(16, Math.min(3200, Math.round((box.w * HEIGHT) / box.h)))
  const line = image.h === HEIGHT && box.w === image.w ? image : resize(image, box, w, HEIGHT)
  const out = (await t.rec.run({ [t.rec.inputNames[0]]: input(t.ort, line, [0.5, 0.5, 0.5], [0.5, 0.5, 0.5]) }))[t.rec.outputNames[0]]
  const [, steps, classes] = out.dims, odds = out.data as Float32Array
  let text = '', last = 0, sum = 0, count = 0
  for (let s = 0; s < steps; s++) {
    let best = 0
    for (let c = 1; c < classes; c++) if (odds[s * classes + c] > odds[s * classes + best]) best = c
    if (best && best !== last) {
      text += t.letters[best] || ' '
      count++
      sum += odds[s * classes + best]
    }
    last = best
  }
  return { text: text.trim(), confidence: count ? sum / count : 0 }
}

/** 그림에서 글줄의 자리를 찾는다. 자리는 그림의 픽셀이다. */
export async function findLines(image: Gray): Promise<Box[]> {
  const t = await open()
  if (!t) return []
  const scale = Math.min(1, 1536 / Math.max(image.w, image.h))
  const w = Math.max(32, Math.round((image.w * scale) / 32) * 32), h = Math.max(32, Math.round((image.h * scale) / 32) * 32)
  const small = resize(image, { x: 0, y: 0, w: image.w, h: image.h }, w, h)
  const out = await t.det.run({ [t.det.inputNames[0]]: input(t.ort, small, [0.485, 0.456, 0.406], [0.229, 0.224, 0.225]) })
  const map = out[t.det.outputNames[0]].data as Float32Array
  const seen = new Uint8Array(w * h), boxes: Box[] = []
  for (let start = 0; start < map.length; start++) {
    if (seen[start] || map[start] < 0.3) continue
    let [x0, y0, x1, y1, sum, count] = [w, h, 0, 0, 0, 0]
    const todo = [start]
    seen[start] = 1
    while (todo.length) {
      const i = todo.pop()!, x = i % w, y = (i / w) | 0
      x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y)
      sum += map[i]; count++
      for (const [j, ok] of [[i - 1, x > 0], [i + 1, x < w - 1], [i - w, y > 0], [i + w, y < h - 1]] as const) {
        if (ok && !seen[j] && map[j] >= 0.3) { seen[j] = 1; todo.push(j) }
      }
    }
    if (count < 12 || sum / count < 0.55) continue
    // 모델은 글줄을 안쪽으로 줄여서 찾으므로 다시 키운다.
    const bw = x1 - x0 + 1, bh = y1 - y0 + 1, grow = (bw * bh * 1.5) / (2 * (bw + bh))
    const [gx, gy] = [image.w / w, image.h / h]
    const x = Math.max(0, x0 - grow) * gx, y = Math.max(0, y0 - grow) * gy
    boxes.push({ x, y, w: Math.min(image.w, (x1 + 1 + grow) * gx) - x, h: Math.min(image.h, (y1 + 1 + grow) * gy) - y })
  }
  return boxes.sort((a, b) => a.y - b.y)
}
