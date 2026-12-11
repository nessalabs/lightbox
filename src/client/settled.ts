import type { Settled } from "./frame"

/**
 * The one owner of "has every frame on this page settled": a frame registers
 * when it mounts and leaves when it unmounts; `noteSettled` moves it to done.
 * `allSettled` resolves once no registered frame is pending, or at its
 * deadline, when every frame still pending is reported failed. Nothing counts
 * frames ahead of time, so what is drawn and what is waited for cannot drift.
 */
type Key = string
const pending = new Map<Key, { readonly id: string; readonly width: number; readonly theme: string; readonly since: number }>()
const done = new Map<Key, Settled>()
let waiters: (() => void)[] = []

const keyOf = (id: string, width: number, theme: string) => `${id}@${width}@${theme}`

function wake() {
  if (pending.size > 0) return
  const ready = waiters
  waiters = []
  ready.forEach((each) => each())
}

/** A frame is on the page and owes a result. Returns its leaving. */
export function register(id: string, width: number, theme: string): () => void {
  const key = keyOf(id, width, theme)
  // A frame can settle before its registration runs: a render error is
  // heard in the commit, ahead of the parent's effect.
  if (!done.has(key)) pending.set(key, { id, width, theme, since: performance.now() })
  return () => {
    pending.delete(key)
    done.delete(key)
    wake()
  }
}

export function noteSettled(settled: Settled) {
  const key = keyOf(settled.id, settled.width, settled.theme)
  pending.delete(key)
  done.set(key, settled)
  wake()
}

const frame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))

/** Every frame's result once none is pending; a frame still pending at `deadline` ms is reported failed. */
export async function allSettled(deadline = 120_000): Promise<Settled[]> {
  await frame()
  await frame()
  const start = performance.now()
  await new Promise<void>((resolve) => {
    const timer = setTimeout(() => {
      for (const [key, frame] of pending) {
        pending.delete(key)
        done.set(key, {
          id: frame.id,
          width: frame.width,
          theme: frame.theme,
          status: { kind: "failed", ms: Math.round(performance.now() - start), message: `Never settled within ${deadline / 1000} s` },
          checks: [],
          components: [],
        })
      }
      wake()
    }, deadline)
    waiters.push(() => {
      clearTimeout(timer)
      resolve()
    })
    wake()
  })
  return [...done.values()]
}
