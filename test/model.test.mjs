import assert from "node:assert/strict"
import { test } from "node:test"
import { coverage, label, listed, loadFile } from "../src/client/model.ts"
import { flow, matrix, page, todo } from "../src/index.js"

const setup = { widths: [320, 720] }

test("states, flows, matrices and gaps load in export order", () => {
  const exports = {
    default: { title: "Chat/Composer", tags: ["chat"] },
    Empty: () => null,
    Sending: { render: () => null, tags: ["busy"] },
    SendAMessage: flow(() => null, { Typed: () => {}, Sent: () => {}, "Sent ": () => {} }),
    Sizes: matrix({ size: ["sm", "lg"], busy: [false, true] }, () => null),
    Offline: todo("needs a fake gateway"),
    __lightboxOrder: ["Empty", "Sending", "SendAMessage", "Sizes", "Offline"],
  }
  const loaded = loadFile("/src/composer.states.tsx", exports, setup)
  assert.ok(!(loaded instanceof Error))
  assert.deepEqual(loaded.entries.map((entry) => entry.kind), ["state", "state", "flow", "matrix", "todo"])
  const flowEntry = loaded.entries[2]
  assert.deepEqual(flowEntry.steps.map((step) => step.name), ["Typed", "Sent", "Sent "])
  assert.equal(new Set(flowEntry.steps.map((step) => step.id)).size, 3, "step ids are unique even when names slug alike")
  assert.deepEqual(flowEntry.steps.map((step) => step.steps.length), [1, 2, 3], "step k takes steps 1..k")
  assert.deepEqual(flowEntry.steps[0].widths, [720], "a flow is drawn at the widest width")
  const cells = loaded.entries[3].cells
  assert.deepEqual(cells.map((cell) => cell.name), ["sm · false", "sm · true", "lg · false", "lg · true"])
  assert.deepEqual(cells[0].widths, [320], "a matrix is drawn at the narrowest width")
  assert.equal(loaded.states.length, 2 + 3 + 4, "a gap draws nothing")
  assert.deepEqual(loaded.states[1].tags, ["chat", "busy"])
  const index = listed([loaded])
  assert.equal(index.find((one) => one.step === 1)?.entry.kind, "flow")
  assert.equal(index.every((one) => one.page === false), true)
})

test("a flow from a page() start is a page flow", () => {
  const loaded = loadFile("/x.states.tsx", { default: { title: "Window/Chat" }, Open: flow(page("/desktop.html"), { Opened: () => {} }) }, setup)
  assert.equal(loaded.states[0].page.url, "/desktop.html")
  assert.equal(listed([loaded])[0].page, true)
})

test("a file without a titled default export is an error", () => {
  assert.ok(loadFile("/x.states.tsx", { A: () => null }, setup) instanceof Error)
})

test("coverage counts inventory names drawn, gaps, extras and features with no file", () => {
  const composer = loadFile(
    "/c.states.tsx",
    { default: { title: "Chat/Composer" }, Empty: () => null, SendAMessage: flow(() => null, { A: () => {} }), Offline: todo(), Extra: () => null },
    setup,
  )
  const result = coverage([composer], {
    "Chat/Composer": ["Empty", "Send a message", "Offline", "Send failed"],
    "Settings/Accounts": ["Signed out", "Signed in"],
  })
  const row = result.rows.find((one) => one.title === "Chat/Composer")
  assert.deepEqual(row.mapped, ["Empty", "Send a message", "Extra"])
  assert.deepEqual(row.missing, ["Offline", "Send failed"])
  const accounts = result.rows.find((one) => one.title === "Settings/Accounts")
  assert.deepEqual(accounts.missing, ["Signed out", "Signed in"])
  assert.equal(accounts.file, undefined)
  assert.equal(result.expected, 4 + 1 + 2)
  assert.equal(result.mapped, 3)
})

test("a feature the inventory leaves out counts what it draws", () => {
  const loaded = loadFile("/a.states.tsx", { default: { title: "A/B" }, One: () => null, Two: todo() }, setup)
  const result = coverage([loaded], {})
  assert.equal(result.expected, 2)
  assert.equal(result.mapped, 1)
})

test("matrix labels read plainly", () => {
  assert.equal(label("sm"), "sm")
  assert.equal(label(3), "3")
  assert.equal(label(undefined), "undefined")
  assert.equal(label({ a: 1 }), '{"a":1}')
})

test("a matrix drawn by a page() is a page per cell, and play gets the cell", async () => {
  const played = []
  const exports = {
    default: { title: "Settings" },
    Sections: matrix({ section: ["Appearance", "Workspace"] }, page("/app.html"), {
      play: (_context, cell) => {
        played.push(cell.section)
      },
    }),
  }
  const loaded = loadFile("/src/settings.states.tsx", exports, setup)
  assert.ok(!(loaded instanceof Error))
  assert.deepEqual(loaded.states.map((state) => state.page?.url), ["/app.html", "/app.html"])
  for (const state of loaded.states) await state.state.play({})
  assert.deepEqual(played, ["Appearance", "Workspace"])
})

test("a page() url can come from the cell", () => {
  const exports = {
    default: { title: "Settings" },
    Views: matrix({ view: ["a", "b"] }, page(({ view }) => `/s.html?view=${view}`, { height: 500 })),
  }
  const loaded = loadFile("/src/settings.states.tsx", exports, setup)
  assert.ok(!(loaded instanceof Error))
  assert.deepEqual(loaded.states.map((state) => state.page?.height), [500, 500])
  assert.deepEqual(loaded.states.map((state) => state.state.render().props.src), ["/s.html?view=a", "/s.html?view=b"])
})

test("coverage counts a matrix cell or a flow step named by the inventory", () => {
  const exports = {
    default: { title: "Window" },
    Views: matrix({ view: ["Agents overview", "Quick switcher"] }, () => null),
    Open: flow(() => null, { "Picked a chat": () => {} }),
  }
  const loaded = loadFile("/src/window.states.tsx", exports, setup)
  const report = coverage([loaded], { Window: ["Agents overview", "Picked a chat", "Places"] })
  assert.deepEqual(report.rows[0].missing, ["Places"])
  assert.deepEqual(report.rows[0].extra, [])
})
