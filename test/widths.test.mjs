import assert from "node:assert/strict"
import { test } from "node:test"
import { batches, parseWidths } from "../src/widths.js"

test("lists, ranges and breakpoints, sorted and each once", () => {
  assert.deepEqual(parseWidths("480,320,480").widths, [320, 480])
  assert.deepEqual(parseWidths("200..240").widths, [200, 210, 220, 230, 240])
  assert.deepEqual(parseWidths("10..300/10").widths.length, 30)
  assert.deepEqual(parseWidths("200..205/2").widths, [200, 202, 204])
  assert.deepEqual(parseWidths("breakpoints,700", [640, 768]).widths, [639, 640, 700, 767, 768])
  assert.deepEqual(parseWidths("breakpoints", []).widths, [])
})

test("bad parts are named", () => {
  for (const bad of ["0", "abc", "300..200", "200..300/0", "-5", "200..", "1..100000/1"]) assert.ok(parseWidths(bad).error, bad)
})

test("batches keep order, lose nothing, and stay within the room unless one width is wider", () => {
  for (let count = 0; count <= 60; count++) {
    const widths = Array.from({ length: count }, (_, index) => 100 + ((index * 137) % 1900))
    const runs = batches(widths)
    assert.deepEqual(runs.flat(), widths)
    for (const run of runs) assert.ok(run.length === 1 || run.reduce((sum, width) => sum + width + 24, 0) <= 6000)
  }
})
