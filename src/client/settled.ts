import type { Settled } from "./frame"

const settledFrames = new Map<string, Settled>()
let expected = 0
let waiters: (() => void)[] = []

/** Starts counting frames for a page that draws `total` of them; `allSettled()` waits for all. */
export function expectFrames(total: number) {
  settledFrames.clear()
  expected = total
}

export function noteSettled(settled: Settled) {
  settledFrames.set(`${settled.id}@${settled.width}@${settled.theme}`, settled)
  if (settledFrames.size >= expected) {
    const ready = waiters
    waiters = []
    ready.forEach((wake) => wake())
  }
}

export function allSettled(): Promise<Settled[]> {
  return new Promise((resolve) => {
    const done = () => resolve([...settledFrames.values()])
    if (settledFrames.size >= expected) done()
    else waiters.push(done)
  })
}
