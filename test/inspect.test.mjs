import assert from "node:assert/strict"
import { test } from "node:test"
import { gaps, grow, holds, negate, px } from "../src/client/inspect.ts"

const spots = [0, 10, 35, 60, 100]
const sizes = [0, 5, 20, 50, 120]
const rects = []
for (const x of spots) for (const y of spots) for (const width of sizes) for (const height of sizes) rects.push({ x, y, width, height })

const right = (rect) => rect.x + rect.width
const bottom = (rect) => rect.y + rect.height

test("every gap between every pair of boxes is a straight, positive line that matches its length", () => {
  let pairs = 0
  for (const a of rects)
    for (const b of rects) {
      pairs++
      for (const gap of gaps(a, b)) {
        assert.ok(gap.x1 === gap.x2 || gap.y1 === gap.y2, "horizontal or vertical")
        assert.ok(gap.length > 0.5, "no zero-length gaps")
        assert.equal(gap.length, Math.abs(gap.x2 - gap.x1) + Math.abs(gap.y2 - gap.y1))
      }
    }
  assert.ok(pairs > 300000)
})

test("a box inside another measures to all four edges, and the parts add up", () => {
  for (const outer of rects)
    for (const inner of rects) {
      if (!holds(outer, inner) || holds(inner, outer)) continue
      const found = gaps(inner, outer)
      const across = found.filter((gap) => gap.y1 === gap.y2).reduce((sum, gap) => sum + gap.length, 0)
      const down = found.filter((gap) => gap.x1 === gap.x2).reduce((sum, gap) => sum + gap.length, 0)
      assert.equal(across + inner.width, outer.width, "left + width + right = outer width")
      assert.equal(down + inner.height, outer.height, "top + height + bottom = outer height")
      assert.deepEqual(gaps(outer, inner), found, "the same whichever one is selected")
    }
})

test("two boxes apart measure exactly the space between them", () => {
  for (const a of rects)
    for (const b of rects) {
      if (holds(a, b) || holds(b, a)) continue
      const found = gaps(a, b)
      const across = found.find((gap) => gap.y1 === gap.y2)
      const down = found.find((gap) => gap.x1 === gap.x2)
      const apartX = Math.max(b.x - right(a), a.x - right(b))
      const apartY = Math.max(b.y - bottom(a), a.y - bottom(b))
      if (apartX > 0.5) assert.equal(across?.length, apartX)
      else assert.equal(across, undefined, "no horizontal gap when they overlap across")
      if (apartY > 0.5) assert.equal(down?.length, apartY)
      else assert.equal(down, undefined, "no vertical gap when they overlap down")
    }
})

test("growing by the sides and back is no change, and px reads whole numbers whole", () => {
  const sides = { top: 4, right: 8, bottom: 2, left: 6 }
  for (const rect of rects) {
    if (rect.width < 14 || rect.height < 6) continue
    assert.deepEqual(grow(grow(rect, sides), negate(sides)), rect)
  }
  assert.equal(px(12), "12")
  assert.equal(px(12.02), "12")
  assert.equal(px(12.5), "12.5")
})
