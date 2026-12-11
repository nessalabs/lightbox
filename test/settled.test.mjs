import assert from "node:assert/strict"
import { test } from "node:test"

globalThis.requestAnimationFrame = (run) => setTimeout(run, 0)
const { allSettled, close, open, settle } = await import("../src/client/settled.ts")

const result = (handle, kind = "drawn") => ({ ...handle, status: kind === "drawn" ? { kind, ms: 1 } : { kind, ms: 1, message: "x" }, checks: [], components: [] })
const pause = () => new Promise((resolve) => setTimeout(resolve, 5))

test("a frame that stops waiting and starts drawing in one commit keeps the page pending", async () => {
  const waiting = { id: "a", width: 1, theme: "t" }
  open(waiting)
  let resolved = false
  const done = allSettled(1000).then((all) => ((resolved = true), all))
  await pause()
  const drawing = { id: "a", width: 1, theme: "t" }
  close(waiting)
  open(drawing)
  await pause()
  assert.equal(resolved, false, "the gap between close and open is not all settled")
  settle(drawing, result(drawing))
  const all = await done
  assert.deepEqual(all.map((one) => one.id), ["a"])
  close(drawing)
})

test("a handle settled before it opens is never pending; a closed handle's late result is dropped", async () => {
  const early = { id: "b", width: 1, theme: "t" }
  settle(early, result(early, "failed"))
  open(early)
  const gone = { id: "c", width: 1, theme: "t" }
  open(gone)
  close(gone)
  settle(gone, result(gone))
  const all = await allSettled(1000)
  assert.deepEqual(all.map((one) => `${one.id} ${one.status.kind}`), ["b failed"])
  close(early)
})

test("a frame still pending at the deadline is reported failed", async () => {
  const stuck = { id: "d", width: 1, theme: "t" }
  open(stuck)
  const all = await allSettled(30)
  assert.equal(all.find((one) => one.id === "d").status.kind, "failed")
  close(stuck)
})

test("the deadline counts from the last frame that moved, and fails only what is stuck", async () => {
  const slow = { id: "slow", width: 1, theme: "t" }
  const stuck = { id: "stuck", width: 1, theme: "t" }
  open(slow)
  open(stuck)
  const done = allSettled(1500)
  await new Promise((resolve) => setTimeout(resolve, 1200))
  settle(slow, result(slow))
  const all = await done
  assert.equal(all.find((one) => one.id === "slow").status.kind, "drawn", "a frame that settled before the stall is kept")
  assert.equal(all.find((one) => one.id === "stuck").status.kind, "failed")
  close(slow)
  close(stuck)
})
