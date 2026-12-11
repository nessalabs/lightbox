import assert from "node:assert/strict"
import { test } from "node:test"
import { fitScale, opened, panelHeights, restore, save, step, tabs, zoomLevels } from "../src/client/workspace.ts"

const froms = [0.1, 0.25, 0.4, 0.5, 1, 1.2, 2, 3]
const alphabet = [
  { kind: "toggle-left" },
  { kind: "toggle-panel" },
  { kind: "tab", tab: "components" },
  { kind: "tab", tab: "layers" },
  { kind: "tab", tab: "nope" },
  { kind: "toggle-both" },
  { kind: "zoom", zoom: "fit" },
  { kind: "zoom", zoom: 1 },
  { kind: "zoom", zoom: 0.5 },
  { kind: "zoom", zoom: 0.33 },
  { kind: "panel-height", height: 40 },
  { kind: "panel-height", height: 412.6 },
  { kind: "panel-height", height: 5000 },
  { kind: "panel-height", height: Number.NaN },
  ...froms.flatMap((from) => [
    { kind: "zoom-in", from },
    { kind: "zoom-out", from },
  ]),
]
const valid = (workspace) =>
  typeof workspace.left === "boolean" && typeof workspace.panel === "boolean" && tabs.includes(workspace.tab) && (workspace.zoom === "fit" || zoomLevels.includes(workspace.zoom)) &&
  Number.isInteger(workspace.height) && workspace.height >= panelHeights.min && workspace.height <= panelHeights.max

function* sequences(length) {
  if (length === 0) return yield []
  for (const rest of sequences(length - 1)) for (const event of alphabet) yield [...rest, event]
}

test("every event sequence up to length 4 keeps the workspace's rules", () => {
  let checked = 0
  for (let length = 0; length <= 4; length++) {
    for (const events of sequences(length)) {
      let workspace = opened
      for (const event of events) {
        const was = workspace
        workspace = step(was, event)
        assert.ok(valid(workspace), `valid after ${JSON.stringify(events)}`)
        assert.deepEqual(restore(save(workspace)), workspace, "survives a reload")
        switch (event.kind) {
          case "toggle-left":
            assert.equal(workspace.left, !was.left)
            assert.equal(workspace.panel, was.panel)
            assert.deepEqual(step(workspace, event), was, "toggling twice is no change")
            break
          case "toggle-panel":
            assert.equal(workspace.panel, !was.panel)
            assert.equal(workspace.left, was.left)
            assert.deepEqual(step(workspace, event), was, "toggling twice is no change")
            break
          case "toggle-both":
            assert.equal(workspace.left, workspace.panel, "both panels move together")
            assert.equal(workspace.left, !was.left && !was.panel, "closes when either was open")
            break
          case "tab":
            if (!tabs.includes(event.tab)) assert.equal(workspace, was, "an unknown tab changes nothing")
            else {
              assert.equal(workspace.tab, event.tab)
              assert.equal(workspace.panel, true, "picking a tab opens the panel")
              assert.equal(workspace.left, was.left)
            }
            break
          case "zoom":
            if (event.zoom !== "fit" && !zoomLevels.includes(event.zoom)) assert.equal(workspace, was, "an unknown level changes nothing")
            else assert.equal(workspace.zoom, event.zoom)
            break
          case "zoom-in":
            if (workspace !== was) assert.ok(workspace.zoom > event.from, "zooming in enlarges")
            else assert.ok(event.from >= zoomLevels.at(-1) - 1e-6 || was.zoom === zoomLevels.find((each) => each > event.from), "stops only at the top")
            break
          case "zoom-out":
            if (workspace !== was) assert.ok(workspace.zoom < event.from, "zooming out shrinks")
            else assert.ok(event.from <= zoomLevels[0] + 1e-6 || was.zoom === [...zoomLevels].reverse().find((each) => each < event.from), "stops only at the bottom")
            break
          case "panel-height":
            if (Number.isNaN(event.height)) assert.equal(workspace, was, "a height that is not a number changes nothing")
            else assert.equal(workspace.height, Math.round(Math.min(panelHeights.max, Math.max(panelHeights.min, event.height))), "the height is clamped and whole")
            assert.deepEqual({ ...workspace, height: 0 }, { ...was, height: 0 }, "the height moves nothing else")
            break
        }
        if (event.kind !== "panel-height") assert.equal(workspace.height, was.height, "only panel-height moves the height")
        if (event.kind !== "zoom" && event.kind !== "zoom-in" && event.kind !== "zoom-out") assert.equal(workspace.zoom, was.zoom, "panels never move the zoom")
        else {
          assert.equal(workspace.left, was.left, "zoom never moves the panels")
          assert.equal(workspace.panel, was.panel, "zoom never moves the panels")
          assert.equal(workspace.tab, was.tab, "zoom never moves the tab")
        }
        if (event.kind !== "tab") assert.equal(workspace.tab, was.tab, "only picking a tab moves the tab")
        checked++
      }
    }
  }
  assert.ok(checked > 100000)
})

test("anything stored restores to a valid workspace", () => {
  for (const raw of [null, undefined, "", "{", "null", "[]", "42", '{"left":"yes"}', '{"zoom":0.3}', '{"zoom":"fill"}', '{"left":false,"panel":false,"zoom":2}', '{"tab":"x"}']) {
    assert.ok(valid(restore(raw)), String(raw))
  }
  assert.deepEqual(restore('{"left":false,"panel":true,"tab":"checks","zoom":0.5}'), { left: false, panel: true, tab: "checks", zoom: 0.5, height: opened.height })
  assert.equal(restore('{"height":9999}').height, panelHeights.max)
  assert.equal(restore('{"height":"tall"}').height, opened.height)
  assert.deepEqual(restore("{"), opened)
})

test("fit puts the content whole inside the room and never enlarges it", () => {
  for (const width of [100, 320, 1280, 4000])
    for (const height of [50, 800, 3000])
      for (const roomWidth of [0, 200, 900, 2000])
        for (const roomHeight of [0, 300, 1200]) {
          const scale = fitScale({ width, height }, { width: roomWidth, height: roomHeight })
          assert.ok(scale > 0 && scale <= 1)
          if (roomWidth > 0 && roomHeight > 0 && scale > 0.05) {
            assert.ok(width * scale <= roomWidth + 1e-6)
            assert.ok(height * scale <= roomHeight + 1e-6)
          }
        }
})
