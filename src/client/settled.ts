import type { Settled } from "./frame"

/**
 * The one owner of "has every frame on this page settled". Each mount of a
 * frame at one width and theme is a handle of its own: the frame opens it,
 * its run settles exactly that handle, and closing it removes only it. Two
 * mounts of one state never share an entry, so neither can wipe the other's
 * result. A handle can settle before it is opened (a render error is heard in
 * the commit, before the frame's own effect), and then it is never pending.
 */
export interface Handle {
  readonly id: string
  readonly width: number
  readonly theme: string
}

const pending = new Set<Handle>()
const results = new Map<Handle, Settled>()
/** Closed handles: a run's late result for a mount that is gone is dropped, not kept. */
const closed = new WeakSet<Handle>()
let waiters: (() => void)[] = []

/**
 * Wakes the waiters once nothing is pending, checked after the current task's
 * microtasks: within one commit a closing handle (a frame that stops waiting)
 * comes before the opening one (its run), and that moment of nothing pending
 * is not "all settled".
 */
function wake() {
  queueMicrotask(() => {
    if (pending.size > 0) return
    const ready = waiters
    waiters = []
    ready.forEach((each) => each())
  })
}

export function open(handle: Handle) {
  closed.delete(handle)
  if (!results.has(handle)) pending.add(handle)
}

export function close(handle: Handle) {
  closed.add(handle)
  pending.delete(handle)
  results.delete(handle)
  wake()
}

export function settle(handle: Handle, settled: Settled) {
  if (closed.has(handle)) return
  pending.delete(handle)
  results.set(handle, settled)
  wake()
}

const frame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))

/**
 * Every open frame's result once none is pending; a frame still pending at
 * `deadline` ms is reported failed. Whether every frame that should be here
 * mounted at all is the caller's to check against what it asked for.
 */
export async function allSettled(deadline = 120_000): Promise<Settled[]> {
  await frame()
  await frame()
  const start = performance.now()
  await new Promise<void>((resolve) => {
    const timer = setTimeout(() => {
      for (const handle of [...pending])
        settle(handle, {
          ...handle,
          status: { kind: "failed", ms: Math.round(performance.now() - start), message: `Never settled within ${deadline / 1000} s` },
          checks: [],
          components: [],
        })
    }, deadline)
    waiters.push(() => {
      clearTimeout(timer)
      resolve()
    })
    wake()
  })
  return [...results.values()]
}
