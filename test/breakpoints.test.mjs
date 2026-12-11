import assert from "node:assert/strict"
import { test } from "node:test"
import { between, collect, widthsIn } from "../src/client/breakpoints.ts"

test("every way of writing a width condition names the first width on its far side", () => {
  const cases = [
    ["(min-width: 640px)", [640]],
    ["(max-width: 767px)", [768]],
    ["(max-width: 767.98px)", [768]],
    ["(width >= 40rem)", [640]],
    ["(width < 48rem)", [768]],
    ["(width <= 767px)", [768]],
    ["(width > 767px)", [768]],
    ["(40rem <= width < 64rem)", [640, 1024]],
    ["(48rem < width)", [769]],
    ["screen and (min-width: 1280px) and (max-width: 1535px)", [1280, 1536]],
    ["(min-inline-size: 30em)", [480]],
    ["(inline-size > 400px)", [401]],
    ["(prefers-color-scheme: dark)", []],
    ["(min-height: 600px)", []],
    ["(min-width: 50%)", []],
    ["(min-width: 0px)", []],
  ]
  for (const [said, widths] of cases) assert.deepEqual(widthsIn(said).sort((a, b) => a - b), widths, said)
})

test("rem follows the root size", () => {
  assert.deepEqual(widthsIn("(width >= 40rem)", 10), [400])
})

test("collect keeps one per width and kind, narrowest first", () => {
  const found = collect([
    { kind: "media", said: "(width >= 48rem)" },
    { kind: "media", said: "(min-width: 768px)" },
    { kind: "container", said: "(min-width: 768px)" },
    { kind: "media", said: "(width >= 40rem)" },
  ])
  assert.deepEqual(
    found.map((each) => `${each.kind}:${each.width}`),
    ["media:640", "container:768", "media:768"],
  )
})

test("between finds the range a width is in, at every width", () => {
  const points = collect([{ kind: "media", said: "(40rem <= width < 64rem)" }, { kind: "media", said: "(min-width: 1280px)" }])
  for (let width = 0; width <= 2000; width++) {
    const { from, to } = between(points, width)
    if (from) assert.ok(from.width <= width)
    if (to) assert.ok(to.width > width)
    for (const each of points) {
      if (each.width <= width) assert.ok(from && from.width >= each.width, "from is the widest at or under")
      else assert.ok(to && to.width <= each.width, "to is the next one up")
    }
  }
})
