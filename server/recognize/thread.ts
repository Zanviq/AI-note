import { Worker } from 'node:worker_threads'
import type { WorkerJobs } from './worker.ts'

// 그림을 그리고 글자를 읽는 계산은 다른 스레드에서 한다. 여기서 하면 그동안 필기 저장이 멈춘다.
let worker: Worker | undefined
let count = 0
const waiting = new Map<number, { done(value: any): void; fail(error: Error): void }>()

function start() {
  worker = new Worker(new URL('./worker.ts', import.meta.url))
  worker.on('message', ({ id, value, error }) => {
    const call = waiting.get(id)
    waiting.delete(id)
    if (!waiting.size) worker?.unref()
    if (error === undefined) call?.done(value)
    else call?.fail(new Error(error))
  })
  const broken = (error: Error) => {
    worker = undefined
    for (const call of waiting.values()) call.fail(error)
    waiting.clear()
  }
  worker.on('error', broken)
  worker.on('exit', (code) => { if (waiting.size) broken(new Error(`읽는 스레드가 꺼졌다(${code})`)) })
  return worker
}

export function work<K extends keyof WorkerJobs>(name: K, ...args: Parameters<WorkerJobs[K]>): Promise<Awaited<ReturnType<WorkerJobs[K]>>> {
  return new Promise((done, fail) => {
    const id = ++count
    waiting.set(id, { done, fail })
    const to = worker ?? start()
    to.ref()
    to.postMessage({ id, name, args })
  })
}
