import assert from "node:assert/strict"
import { test } from "node:test"
import { covered, keyOf, overlaps, ranges } from "../src/fit.js"

/** A small deterministic random source, so a failure replays. */
function random(seed) {
  let at = seed >>> 0
  return () => {
    at = (at * 1664525 + 1013904223) >>> 0
    return at / 2 ** 32
  }
}

function brute(pieces) {
  const keys = []
  for (let i = 0; i < pieces.length; i++)
    for (let j = i + 1; j < pieces.length; j++) {
      const a = pieces[i]
      const b = pieces[j]
      if (a.w <= 0 || a.h <= 0 || b.w <= 0 || b.h <= 0) continue
      if ((a.layer ?? 0) !== (b.layer ?? 0) || a.within.includes(b.id) || b.within.includes(a.id)) continue
      if (!covered(a, b)) continue
      keys.push([a.label, b.label].sort().join("+"))
    }
  return keys.sort()
}

test("the sweep finds exactly the pairs a check of every pair finds", () => {
  for (let seed = 1; seed <= 3000; seed++) {
    const next = random(seed)
    const count = 1 + Math.floor(next() * 14)
    const pieces = Array.from({ length: count }, (_, id) => ({
      id,
      label: `p${String(id).padStart(2, "0")}`,
      x: Math.floor(next() * 60) + (next() < 0.3 ? 0.5 : 0),
      y: Math.floor(next() * 40),
      w: Math.floor(next() * 30),
      h: Math.floor(next() * 20),
      within: [],
      layer: next() < 0.7 ? 0 : 1 + Math.floor(next() * 2),
    }))
    for (const piece of pieces) if (next() < 0.2 && piece.id > 0) piece.within.push(Math.floor(next() * piece.id))
    const found = overlaps(pieces).map((finding) => [finding.a, finding.b].join("+")).sort()
    assert.deepEqual(found, brute(pieces), `seed ${seed}`)
  }
})

test("touching edges and sub-pixel rounding are not overlaps; a container never overlaps what it holds", () => {
  const row = (id, x, w, within = []) => ({ id, label: `p${id}`, x, y: 0, w, h: 10, within })
  assert.equal(overlaps([row(0, 0, 10), row(1, 10, 10)]).length, 0)
  assert.equal(overlaps([row(0, 0, 10), row(1, 9.5, 10)]).length, 0)
  assert.equal(overlaps([row(0, 0, 10), row(1, 8, 10)]).length, 1)
  assert.equal(overlaps([row(0, 0, 100), row(1, 10, 10, [0])]).length, 0)
})

test("the issue row that spilled: the lead's name over Decide is found, and how much", () => {
  const decide = { id: 1, label: "IssueRow .issue-decide “Decide”", x: 114, y: 0, w: 39, h: 16, within: [] }
  const who = { id: 2, label: "IssueLead .issue-who “Command drawn in order”", x: 33, y: 0, w: 168, h: 16, within: [] }
  const [finding] = overlaps([decide, who])
  assert.equal(finding.kind, "overlap")
  assert.equal(finding.severity, 100)
})

test("ranges join consecutive checked widths and break at a width without the finding", () => {
  const finding = (severity) => ({ kind: "overlap", a: "a", b: "b", severity, said: "a and b" })
  const samples = [300, 310, 320, 330, 340, 350].map((width) => ({
    width,
    findings: width === 330 ? [] : [finding(width === 310 ? 80 : 20)],
  }))
  const found = ranges(samples)
  assert.deepEqual(
    found.map((range) => [range.from, range.to, range.worst.width, range.widths]),
    [
      [300, 320, 310, 3],
      [340, 350, 340, 2],
    ],
  )
})

test("ranges cover every sample's findings exactly once, for any order of samples", () => {
  for (let seed = 1; seed <= 500; seed++) {
    const next = random(seed)
    const widths = [...new Set(Array.from({ length: 2 + Math.floor(next() * 20) }, () => 100 + Math.floor(next() * 40) * 10))]
    const samples = widths.map((width) => ({
      width,
      findings: ["a", "b", "c"].filter(() => next() < 0.5).map((a) => ({ kind: "overlap", a, b: "z", severity: Math.floor(next() * 100), said: a })),
    }))
    const found = ranges(samples.slice().sort(() => next() - 0.5))
    const sortedWidths = widths.slice().sort((x, y) => x - y)
    for (const sample of samples)
      for (const finding of sample.findings) {
        const holding = found.filter((range) => range.key === keyOf(finding) && range.from <= sample.width && sample.width <= range.to)
        assert.equal(holding.length, 1, `seed ${seed}: ${finding.a} at ${sample.width}`)
      }
    for (const range of found) {
      const inside = sortedWidths.filter((width) => range.from <= width && width <= range.to)
      assert.equal(inside.length, range.widths, `seed ${seed}: every width in a range is checked and holds it`)
      for (const width of inside) assert.ok(samples.find((sample) => sample.width === width).findings.some((finding) => keyOf(finding) === range.key))
    }
  }
})
