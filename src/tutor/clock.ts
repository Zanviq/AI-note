type Job = { from: number; ms: number; step: (k: number) => void; done: () => void }

const nextFrame: (run: (now: number) => void) => unknown =
  globalThis.requestAnimationFrame?.bind(globalThis) ?? ((run) => setTimeout(() => run(performance.now()), 4))

/** 설명이 쓰는 시계. 멈추고, 이어 가고, 건너뛰고, 끝까지 한 번에 넘길 수 있다. 창이 가려지면 저절로 멈춘다. */
export function createClock() {
  const jobs = new Set<Job>()
  let waiting: (() => void)[] = []
  let time = 0, last = 0, ticking = false, paused = false, rushing = false

  function tick(now: number) {
    ticking = false
    if (paused || !jobs.size) return
    time += Math.min(40, Math.max(0, now - last)) // 잠깐 버벅여도 건너뛰지 않고 이어서 움직인다
    last = now
    for (const job of [...jobs]) {
      const k = job.ms > 0 ? Math.min(1, (time - job.from) / job.ms) : 1
      job.step(k)
      if (k === 1 && jobs.delete(job)) job.done()
    }
    start()
  }
  function start() {
    if (ticking || paused || !jobs.size) return
    ticking = true
    nextFrame(tick)
  }
  function finish() {
    for (const job of [...jobs]) {
      jobs.delete(job)
      job.step(1)
      job.done()
    }
  }
  const open = () => { for (const go of waiting.splice(0)) go() }

  const tween = (ms: number, step: (k: number) => void = () => {}) => new Promise<void>((done) => {
    if (rushing || ms <= 0) {
      step(1)
      return done()
    }
    jobs.add({ from: time, ms, step, done })
    if (!ticking) last = performance.now()
    start()
  })

  return {
    get time() { return time },
    get paused() { return paused },
    get rushing() { return rushing },
    tween,
    until: (at: number) => tween(at - time),
    /** 멈춰 있으면 이어질 때까지 기다린다. */
    gate: () => (paused ? new Promise<void>((go) => waiting.push(go)) : Promise.resolve()),
    pause() { paused = true },
    resume() {
      if (!paused) return
      paused = false
      last = performance.now()
      start()
      open()
    },
    /** 지금 하는 것만 바로 끝낸다. */
    skip: finish,
    /** 남은 것을 모두 기다리지 않고 끝낸다. */
    rush() {
      rushing = true
      paused = false
      finish()
      open()
    },
    stop() {
      jobs.clear()
      waiting = []
    },
  }
}
export type Clock = ReturnType<typeof createClock>
