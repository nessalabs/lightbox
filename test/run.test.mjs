import assert from "node:assert/strict"
import { test } from "node:test"
import { isFinal, next, restart, settledBy, started } from "../src/client/run.ts"

const now = [
  { kind: "ready" },
  { kind: "stepped", step: 1 },
  { kind: "stepped", step: 2 },
  { kind: "played", ms: 1 },
  { kind: "error", ms: 1, message: "x" },
  { kind: "gone" },
].map((event) => ({ ...event, version: 0 }))
const alphabet = [
  ...now,
  { kind: "played", ms: 9, version: -1 },
  { kind: "error", ms: 9, message: "late", version: -1 },
  { kind: "restart" },
  { kind: "ready", version: 1 },
  { kind: "played", ms: 4, version: 1 },
]

function* sequences(length) {
  if (length === 0) return yield []
  for (const rest of sequences(length - 1)) for (const event of alphabet) yield [...rest, event]
}

test("every event sequence up to length 6 keeps the frame's rules", () => {
  let checked = 0
  for (let length = 0; length <= 6; length++) {
    for (const events of sequences(length)) {
      let run = started
      let settles = 0
      let readySeen = false
      let playingSince = -1
      for (const [index, event] of events.entries()) {
        if (event.kind === "restart") {
          const was = run.version
          run = restart(run)
          assert.equal(run.version, was + 1)
          assert.equal(run.phase.kind, "drawing")
          settles = 0
          readySeen = false
          playingSince = -1
          continue
        }
        const before = run
        run = next(run, event)
        if (settledBy(before, run)) settles++
        if (before.gone) assert.equal(run, before, "nothing changes a gone frame")
        if (event.version !== run.version) assert.equal(run, before, "a result from an older run changes nothing")
        if (isFinal(before.phase)) assert.deepEqual(run.phase, before.phase, "a settled frame stays settled")
        if (run.phase.kind === "playing" && before.phase.kind === "drawing") playingSince = index
        if (event.kind === "ready" && event.version === before.version && !before.gone && !isFinal(before.phase)) readySeen = true
        if (run.phase.kind === "drawn") assert.ok(readySeen && playingSince >= 0, "drawn only after it was ready and played")
        if (run.phase.kind === "playing") assert.ok(readySeen, "playing only after ready")
        if (run.phase.kind === "playing" && before.phase.kind === "playing")
          assert.ok(run.phase.step === before.phase.step || run.phase.step === before.phase.step + 1, "steps go one at a time")
      }
      assert.ok(settles <= 1, "a frame reports at most once")
      if (isFinal(run.phase) && !run.gone) assert.equal(settles, 1, "a settled frame reported exactly once")
      checked++
    }
  }
  assert.ok(checked > 1500000)
})

test("a restarted frame drops the first run's late results and settles once on its own", () => {
  const first = next(started, { kind: "ready", version: 0 })
  const second = restart(next(first, { kind: "gone", version: 0 }))
  const late = next(second, { kind: "played", ms: 1, version: 0 })
  assert.equal(late, second)
  const ready = next(late, { kind: "ready", version: 1 })
  const drawn = next(ready, { kind: "played", ms: 2, version: 1 })
  assert.equal(settledBy(ready, drawn), true)
  assert.deepEqual(drawn.phase, { kind: "drawn", ms: 2 })
})

test("a late result after the frame is gone is dropped", () => {
  const gone = next(next(started, { kind: "ready", version: 0 }), { kind: "gone", version: 0 })
  const after = next(gone, { kind: "played", ms: 3, version: 0 })
  assert.equal(after, gone)
  assert.equal(settledBy(gone, after), false)
})

test("an error while drawing fails without ever playing", () => {
  const failed = next(started, { kind: "error", ms: 2, message: "boom", version: 0 })
  assert.deepEqual(failed.phase, { kind: "failed", ms: 2, message: "boom" })
  assert.equal(settledBy(started, failed), true)
})
