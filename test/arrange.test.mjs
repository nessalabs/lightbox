import assert from "node:assert/strict"
import { test } from "node:test"
import { arrange, reach, restore, save } from "../src/client/arrange.ts"

// Every sequence of up to 4 events over this alphabet, from the empty arrangement.
const keys = ["a@1280", "b@390", ""]
const steps = [{ x: 10, y: 0 }, { x: -10, y: 0 }, { x: 3.6, y: -7.2 }, { x: 0, y: 0 }, { x: Number.NaN, y: 5 }, { x: 1e9, y: -1e9 }]
const alphabet = [
  ...keys.flatMap((key) => steps.map((by) => ({ kind: "moved", key, by }))),
  ...keys.map((key) => ({ kind: "put-back", key })),
  { kind: "reset" },
]

function* sequences(length) {
  if (length === 0) return yield []
  for (const rest of sequences(length - 1)) for (const event of alphabet) yield [...rest, event]
}

const valid = (arrangement) =>
  Object.entries(arrangement).every(
    ([key, at]) =>
      key !== "" &&
      Number.isInteger(at.x) &&
      Number.isInteger(at.y) &&
      Math.abs(at.x) <= reach &&
      Math.abs(at.y) <= reach &&
      (at.x !== 0 || at.y !== 0),
  )

test("every reachable arrangement is valid, round-trips through storage, and each event only touches its own frame", () => {
  let checked = 0
  for (let length = 0; length <= 4; length++)
    for (const events of sequences(length)) {
      let at = {}
      for (const event of events) {
        const next = arrange(at, event)
        assert.ok(valid(next), JSON.stringify({ events, next }))
        if (event.kind === "moved" || event.kind === "put-back")
          for (const key of Object.keys({ ...at, ...next })) if (key !== event.key) assert.deepEqual(next[key], at[key], "other frames stay put")
        if (event.kind === "put-back") assert.equal(next[event.key], undefined)
        if (event.kind === "reset") assert.deepEqual(next, {})
        if (next !== at) assert.notDeepEqual(next, at, "a new object only when something changed")
        at = next
      }
      assert.deepEqual(restore(save(at)), at)
      checked++
    }
  assert.ok(checked > 100000)
})

test("moving there and back puts a frame back in the flow", () => {
  for (const by of [{ x: 10, y: -4 }, { x: 250, y: 0 }]) {
    const there = arrange({}, { kind: "moved", key: "a@1280", by })
    assert.deepEqual(arrange(there, { kind: "moved", key: "a@1280", by: { x: -by.x, y: -by.y } }), {})
  }
})

test("restore keeps what it can read and drops the rest", () => {
  assert.deepEqual(restore(null), {})
  assert.deepEqual(restore("{oops"), {})
  assert.deepEqual(restore("[1,2]"), {})
  assert.deepEqual(restore(JSON.stringify({ "a@1": { x: 4.4, y: -2 }, "b@2": { x: "1", y: 2 }, "c@3": { x: 0, y: 0 }, "d@4": { x: 1e12, y: 0 } })), {
    "a@1": { x: 4, y: -2 },
    "d@4": { x: reach, y: 0 },
  })
})
