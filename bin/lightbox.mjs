#!/usr/bin/env node
import { mkdir, writeFile } from "node:fs/promises"
import { createRequire } from "node:module"
import { join, resolve } from "node:path"
import { pathToFileURL } from "node:url"
import { parseArgs } from "node:util"
import { describe, ranges } from "../src/fit.js"
import { batches, parseWidths } from "../src/widths.js"

const usage = `lightbox: every state and flow of a feature, for people and agents

Usage
  lightbox list     [--feature <f>]... [--tag <t>] [--components] [--json]
  lightbox shoot    [--feature <f>]... [--tag <t>] [--state <id>]... [--width 320,480]
                    [--theme dark,light] [--out .lightbox] [--each] [--layers] [--junit <file>]
                    [--check] [--stress text,long,rows]
  lightbox coverage [--components] [--json] [--min <percent>]

  list      What there is: features, their states, flows, matrices, gaps and tags.
            --components also draws every state once and names the components each renders.
  shoot     One image per feature (or per tag with --tag) holding every state, flow step and
            matrix cell, plus report.json. A flow on a whole page is shot from one run, step by
            step, into an image of its own. --each also writes one image per frame. --layers
            reads each frame's layers and reports what shows through, spills or ties.
            --junit writes one case per state tagged like RULE-001 or RULE-001/scenario.
  coverage  What the inventory names against what the state files draw. --components also
            draws every state once and lists the app's components no state renders.
            --min fails (exit 1) below that percent of named states and flows.

Options
  --feature   a feature's id or a part of its title; repeat for several
  --tag       only states with this tag, all on one sheet
  --state     a state id; repeat for several
  --width     widths in px, comma separated (default: each state's own); a range like
              200..1600/10 (every 10 px), and "breakpoints" for each of the app's media
              query breakpoints and the pixel before it
  --check     check how each frame fits at every width: content drawn over other content,
              text squeezed or cut off, content wider than the frame. Prints each problem
              once, over the run of widths it holds for, with the worst width's image
  --stress    shoot each state again pushed past its usual data, and check it: text (fonts
              half again as large), long (every label three times over), rows (each list
              filled out to 60 rows); "all" for every one. Implies --check
  --theme     theme names, comma separated (default: the first theme)
  --url       a running gallery (e.g. http://localhost:5173/__lightbox/); default: start Vite here
  --config    the Vite config file (default: Vite's own lookup)
  --base      where the plugin serves the gallery (default: /__lightbox/)
  --jobs      pages drawing at once (default: 4; whole-page flows use half, at least one)
  --motion    shoot with motion on; by default pages ask for reduced motion, so each frame
            shows where its transitions land
`

const { values: flags, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    feature: { type: "string", multiple: true },
    tag: { type: "string" },
    state: { type: "string", multiple: true },
    width: { type: "string" },
    theme: { type: "string" },
    out: { type: "string", default: ".lightbox" },
    each: { type: "boolean", default: false },
    layers: { type: "boolean", default: false },
    junit: { type: "string" },
    components: { type: "boolean", default: false },
    json: { type: "boolean", default: false },
    min: { type: "string" },
    url: { type: "string" },
    config: { type: "string" },
    base: { type: "string", default: "/__lightbox/" },
    jobs: { type: "string", default: "4" },
    motion: { type: "boolean", default: false },
    check: { type: "boolean", default: false },
    stress: { type: "string" },
    help: { type: "boolean", short: "h", default: false },
  },
})

const jobCount = Number(flags.jobs)
if (!Number.isInteger(jobCount) || jobCount < 1) {
  process.stderr.write(`--jobs must be a whole number of at least 1, not ${flags.jobs}\n`)
  process.exit(1)
}

const stressKinds = ["text", "long", "rows"]
const stressed = flags.stress === undefined ? [] : flags.stress === "all" ? stressKinds : flags.stress.split(",").filter(Boolean)
const unknownStress = stressed.filter((kind) => !stressKinds.includes(kind))
if (unknownStress.length) {
  process.stderr.write(`--stress takes ${stressKinds.join(", ")} or all, not ${unknownStress.join(", ")}\n`)
  process.exit(1)
}
const checking = flags.check || stressed.length > 0

const command = positionals[0]
if (flags.help || !command || !["list", "shoot", "coverage"].includes(command)) {
  process.stdout.write(usage)
  process.exit(flags.help ? 0 : 1)
}

const cwd = process.cwd()
const requireHere = createRequire(join(cwd, "package.json"))
const importHere = async (name) => import(pathToFileURL(requireHere.resolve(name)).href)
const clock = () => performance.now()
const seconds = (ms) => `${(ms / 1000).toFixed(1)} s`
const say = (line) => process.stderr.write(`${line}\n`)
const out = (line) => process.stdout.write(`${line}\n`)

async function startServer() {
  if (flags.url) return { url: new URL(flags.url).href, close: async () => {}, ms: 0, reused: true }
  const started = clock()
  const { createServer } = await importHere("vite")
  const server = await createServer({
    root: cwd,
    configFile: flags.config ? resolve(flags.config) : undefined,
    logLevel: "error",
    clearScreen: false,
    server: { port: 0, strictPort: false, hmr: false, open: false },
  })
  await server.listen()
  const local = server.resolvedUrls?.local?.[0]
  if (!local) throw new Error("Vite started but gave no local address")
  return { url: new URL(flags.base, local).href, close: () => server.close(), ms: clock() - started, reused: false }
}

async function openBrowser() {
  const loaded = await importHere("playwright")
  const chromium = loaded.chromium ?? loaded.default?.chromium
  return chromium.launch(process.env.LIGHTBOX_CHROMIUM ? { executablePath: process.env.LIGHTBOX_CHROMIUM } : {})
}

async function readIndex(browser, url) {
  const page = await browser.newPage()
  const errors = []
  page.on("pageerror", (error) => errors.push(error.message))
  await page.goto(url)
  await page.waitForFunction(() => window.__lightbox, undefined, { timeout: 120_000 })
  const index = await page.evaluate(() => ({
    states: window.__lightbox.list(),
    errors: window.__lightbox.errors(),
    coverage: window.__lightbox.coverage(),
  }))
  const declared = command === "coverage" && flags.components ? await page.evaluate(() => window.__lightbox.components()) : []
  const breakpoints = /breakpoints/.test(flags.width ?? "") ? await page.evaluate(() => window.__lightbox.breakpoints?.() ?? []) : []
  await page.close()
  return { ...index, declared, breakpoints, errors: [...index.errors, ...errors] }
}

const unique = (components) => [...new Map(components.map((used) => [`${used.name} ${used.file}`, used])).values()]

const slug = (text) =>
  text
    .replace(/([a-z0-9])([A-Z])/g, "$1-$2")
    .replace(/([A-Z])([A-Z][a-z])/g, "$1-$2")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")

function pick(states) {
  const wanted = flags.feature ?? []
  const matchesFeature = (state) =>
    wanted.length === 0 ||
    wanted.some((given) => slug(state.feature) === slug(given) || state.feature.toLowerCase().includes(given.toLowerCase()))
  return states.filter(
    (state) => matchesFeature(state) && (!flags.tag || state.tags.includes(flags.tag)) && (!flags.state || flags.state.includes(state.id)),
  )
}

/** The widths asked for, or nothing for each state's own; a bad --width ends the run. */
function widthsAsked(index) {
  if (!flags.width) return undefined
  const read = parseWidths(flags.width, index.breakpoints)
  if (read.error) {
    say(`--width ${read.error}`)
    process.exit(1)
  }
  if (/breakpoints/.test(flags.width)) say(`  breakpoints: ${index.breakpoints.join(", ") || "none found in the app's CSS"}`)
  return read.widths.length ? read.widths : undefined
}

/**
 * Many widths split into runs: a whole page draws one width at a time, a
 * sheet as many widths as fit one page side by side.
 */
function byWidths(sheets, widths) {
  if (!widths) return sheets
  return sheets.flatMap((sheet) => {
    const runs = sheet.kind === "page" ? widths.map((width) => [width]) : batches(widths)
    return runs.map((run) => ({
      ...sheet,
      widths: run,
      name: runs.length > 1 ? `${sheet.name}@${run[0]}${run.length > 1 ? `-${run.at(-1)}` : ""}` : sheet.name,
    }))
  })
}

/**
 * What each image holds. Light states share a sheet per feature (or tag);
 * an entry drawn on a whole page gets an image of its own, shot from one run
 * so the page boots once, not once per step.
 */
function sheetsFor(states) {
  const light = states.filter((state) => !state.page)
  const heavy = states.filter((state) => state.page)
  const sheets = []
  if (flags.state && light.length) sheets.push({ kind: "sheet", name: "states", title: "Picked states", query: { state: light.map((state) => state.id) }, states: light })
  else if (flags.tag && light.length)
    sheets.push({
      kind: "sheet",
      name: `tag-${slug(flags.tag)}`,
      title: `#${flags.tag}`,
      query: (flags.feature ?? []).length ? { state: light.map((state) => state.id) } : { tag: flags.tag, nopages: "" },
      states: light,
    })
  else {
    const byFeature = new Map()
    for (const state of light) byFeature.set(state.feature, [...(byFeature.get(state.feature) ?? []), state])
    for (const [feature, list] of byFeature) sheets.push({ kind: "sheet", name: slug(feature), title: feature, query: { feature: slug(feature), nopages: "" }, states: list })
  }
  const byEntry = new Map()
  for (const state of heavy) {
    const key = state.entry.kind === "flow" ? state.entry.id : state.id
    byEntry.set(key, [...(byEntry.get(key) ?? []), state])
  }
  for (const [key, list] of byEntry) {
    list.sort((a, b) => (a.step ?? 0) - (b.step ?? 0))
    const title = list[0].entry.kind === "flow" || list[0].entry.kind === "state" ? list[0].entry.name : list[0].name
    sheets.push({ kind: "page", name: key, title: `${list[0].feature} / ${title}`, states: list })
  }
  return sheets
}

function sheetUrl(base, query, theme, widths) {
  const params = new URLSearchParams({ sheet: "" })
  for (const [name, value] of Object.entries(query)) for (const one of [value].flat()) params.append(name, one)
  if (widths) params.set("w", widths.join(","))
  if (theme) params.set("theme", theme)
  if (flags.layers) params.set("layers", "")
  return `${base}?${params.toString().replace(/=(&|$)/g, "$1")}`
}

async function newPage(browser, width) {
  const page = await browser.newPage({ deviceScaleFactor: 1, reducedMotion: flags.motion ? "no-preference" : "reduce" })
  await page.setViewportSize({ width: Math.max(1280, Math.ceil(width)), height: 900 })
  return page
}

/**
 * What a sheet settled, plus a failure for every asked-for state that drew
 * no frame at all: one that suspended forever, or a sheet that mounted
 * nothing. "Nothing pending" is not "everything drawn".
 */
function withMissing(sheet, settled, theme) {
  const drawnIds = new Set(settled.map((frame) => frame.id))
  const missing = sheet.states
    .filter((state) => !drawnIds.has(state.id))
    .map((state) => ({
      id: state.id,
      width: state.widths[0],
      theme: theme ?? null,
      status: { kind: "failed", ms: 0, message: "Never drawn: the sheet mounted no frame for it" },
      checks: [],
      components: [],
      missing: true,
    }))
  return [...settled, ...missing]
}

/** A frame's picture, or nothing when it has none to give (empty, gone): a capture never stops the run. */
async function capture(locator) {
  try {
    return await locator.screenshot({ timeout: 5000 })
  } catch {
    return undefined
  }
}

/** The gallery's own crashes on this page: its errors past the load errors every page repeats. */
async function sheetCrashes(page) {
  return page.evaluate(() => window.__lightbox.errors().filter((error) => error.startsWith("Gallery crashed")))
}

/** How long a sheet may take before its unsettled frames are reported failed: generous, but never forever. */
const sheetDeadline = (sheet) => 30_000 + Math.max(...sheet.states.map((state) => state.timeout ?? 30_000))

async function drawSheet(browser, url, sheet, theme, widths) {
  const shownWidths = widths ?? [...new Set(sheet.states.flatMap((state) => state.widths))]
  const page = await newPage(browser, shownWidths.reduce((sum, width) => sum + width, 0) + 24 * shownWidths.length + 64)
  const errors = []
  page.on("pageerror", (error) => errors.push(error.message))
  const started = clock()
  await page.goto(sheetUrl(url, sheet.query, theme, widths))
  await page.waitForFunction(() => window.__lightbox, undefined, { timeout: 120_000 })
  const settled = await page.evaluate((deadline) => window.__lightbox.settled(deadline), sheetDeadline(sheet))
  const crashes = await sheetCrashes(page)
  const fits = checking ? await page.evaluate((stress) => window.__lightbox.fit(stress ?? undefined), sheet.stress ?? null) : []
  const frames = withMissing(sheet, settled, theme).map((frame) => {
    const fit = fits.find((each) => each.id === frame.id && each.width === frame.width)
    return fit ? { ...frame, fit: fit.findings } : frame
  })
  return { page, frames, ms: clock() - started, errors, crashes }
}

/**
 * A whole-page entry, shot from one run: the last step is drawn alone and,
 * after every step, waits while its frame is captured. A plain page state is
 * one step with no steps. Steps after one that failed are not reached.
 */
async function drawPageEntry(browser, url, sheet, theme, widths) {
  const last = sheet.states.at(-1)
  const width = widths?.[0] ?? last.widths[0]
  const page = await newPage(browser, width + 64)
  const errors = []
  page.on("pageerror", (error) => errors.push(error.message))
  const shots = new Map()
  const stepLayers = new Map()
  const stepFits = new Map()
  const fitNow = async (step) => {
    if (!checking) return
    const [fit] = await page.evaluate((stress) => window.__lightbox.fit(stress ?? undefined), sheet.stress ?? null)
    if (fit) stepFits.set(step, fit.findings)
  }
  await page.exposeFunction("__lightboxShoot", async (step, layers) => {
    await fitNow(step)
    const shot = await capture(page.locator("[data-lightbox-canvas]").first())
    if (shot) shots.set(step, shot)
    if (layers) stepLayers.set(step, layers)
  })
  await page.addInitScript(() => {
    window.__lightboxStepped = (_id, _width, step, layers) => window.__lightboxShoot(step, layers)
  })
  const started = clock()
  await page.goto(sheetUrl(url, { state: last.id, pages: "1" }, theme, [width]))
  await page.waitForFunction(() => window.__lightbox, undefined, { timeout: 120_000 })
  const [found] = await page.evaluate((deadline) => window.__lightbox.settled(deadline), sheetDeadline(sheet))
  const settled = found ?? {
    id: last.id,
    width,
    theme,
    status: { kind: "failed", ms: 0, message: "Never drawn: the sheet mounted no frame for it" },
    checks: [],
    components: [],
  }
  const crashes = await sheetCrashes(page)
  const canvases = page.locator("[data-lightbox-canvas]")
  if (found?.status.kind === "drawn" && last.entry.kind !== "flow" && (await canvases.count()) > 0) {
    await fitNow(0)
    const shot = await capture(canvases.first())
    if (shot) shots.set(0, shot)
  }
  const failed = settled?.status.kind === "failed" ? settled.status : undefined
  const firstMissing = sheet.states.findIndex((state) => !shots.has(state.step ?? 0))
  const failedAt = failed ? (firstMissing === -1 ? sheet.states.length - 1 : firstMissing) : -1
  const frames = sheet.states.map((state, index) => {
    const reached = failedAt === -1 || index < failedAt
    return {
      id: state.id,
      width,
      theme: theme ?? settled?.theme,
      status: reached
        ? { kind: "drawn", ms: settled?.status.ms ?? 0 }
        : { kind: "failed", ms: failed.ms, message: index === failedAt ? failed.message : "Not reached: an earlier step failed" },
      checks: index === sheet.states.length - 1 ? (settled?.checks ?? []) : [],
      components: [],
      layers: stepLayers.get(state.step ?? 0) ?? (index === sheet.states.length - 1 ? settled?.layers : undefined),
      fit: reached ? stepFits.get(state.step ?? 0) : undefined,
      shot: shots.get(state.step ?? 0),
    }
  })
  await page.close()
  return { frames, ms: clock() - started, errors, crashes }
}

const escape = (text) => String(text).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" })[c])

/** One image for a page entry: each step's capture, numbered, side by side. */
async function stripImage(browser, sheet, frames, path) {
  const cells = frames
    .map((frame, index) => {
      const state = sheet.states[index]
      const name = escape(state.name)
      const body = frame.shot
        ? `<img src="data:image/png;base64,${frame.shot.toString("base64")}">`
        : `<div class="gap">${escape(frame.status.message ?? "not drawn")}</div>`
      return `<figure><figcaption><b>${sheet.states.length > 1 ? index + 1 : ""}</b> ${name}</figcaption>${body}</figure>`
    })
    .join("")
  const page = await browser.newPage({ deviceScaleFactor: 1 })
  await page.setContent(
    `<style>body{margin:0;padding:24px;background:#eef0f3;font:12px system-ui;display:flex;gap:20px;width:max-content}figure{margin:0;display:flex;flex-direction:column;gap:6px}figcaption b{display:inline-block;min-width:16px;height:16px;border-radius:8px;background:#111;color:#fff;text-align:center;font-size:10px;line-height:16px}img{display:block;border-radius:6px;box-shadow:0 1px 2px #0002}.gap{width:320px;padding:16px;border:1px dashed #bbb;border-radius:6px;color:#991b1b}</style><h3 style="position:absolute;margin:0;top:4px">${escape(sheet.title)}</h3>${cells}`,
  )
  await page.screenshot({ path, fullPage: true })
  await page.close()
}

async function drawEverything(browser, url, sheets, theme, widths, onDone) {
  const jobs = [...sheets]
  const results = []
  const heavyJobs = Math.max(1, Math.floor(jobCount / 2))
  let heavyRunning = 0
  const worker = async () => {
    for (let sheet = jobs.shift(); sheet; sheet = jobs.shift()) {
      if (sheet.kind === "page") {
        while (heavyRunning >= heavyJobs) await new Promise((wake) => setTimeout(wake, 50))
        heavyRunning++
        try {
          results.push(await onDone(sheet, await drawPageEntry(browser, url, sheet, theme, sheet.widths ?? widths)))
        } finally {
          heavyRunning--
        }
      } else results.push(await onDone(sheet, await drawSheet(browser, url, sheet, theme, sheet.widths ?? widths)))
    }
  }
  await Promise.all(Array.from({ length: jobCount }, worker))
  return results
}

function printLayers(frame) {
  for (const issue of frame.layers?.issues ?? []) say(`      layers ${frame.id} @ ${frame.width}: ${issue.said}`)
}

async function list(browser, server, index) {
  const states = pick(index.states)
  const widths = widthsAsked(index)
  let components = new Map()
  if (flags.components) {
    const sheets = sheetsFor(states).filter((sheet) => sheet.kind === "sheet")
    await drawEverything(browser, server.url, sheets, undefined, widths, async (sheet, drawn) => {
      for (const frame of drawn.frames) components.set(frame.id, frame.components)
      await drawn.page?.close()
    })
  }
  const byFeature = new Map()
  for (const state of states) byFeature.set(state.feature, [...(byFeature.get(state.feature) ?? []), state])
  const features = [...byFeature].map(([feature, list]) => ({
    feature,
    id: slug(feature),
    file: list[0]?.file,
    components: flags.components ? unique(list.flatMap((state) => components.get(state.id) ?? [])) : undefined,
    states: list.map((state) => ({ id: state.id, name: state.name, entry: state.entry, tags: state.tags, widths: state.widths, page: state.page, components: components.get(state.id) })),
  }))
  if (flags.json) out(JSON.stringify({ features }, null, 2))
  else
    for (const feature of features) {
      out(`${feature.feature}  (${feature.id}, ${feature.file?.replace(/^\//, "")})`)
      if (feature.components) {
        out(`  components:`)
        for (const used of feature.components) out(`    ${used.name.padEnd(28)} ${used.file}`)
      }
      for (const state of feature.states) {
        const tags = state.tags.length ? `  #${state.tags.join(" #")}` : ""
        const kind = state.entry.kind === "state" ? "" : `${state.entry.kind}: `
        out(`  ${kind}${state.name}  [${state.id}]${state.page ? "  (page)" : ""}${tags}`)
        if (state.components) out(`    uses ${[...new Set(state.components.map((used) => used.name))].join(", ") || "none of the app's own"}`)
      }
    }
  say(`listed ${states.length} frames`)
  return 0
}

async function shoot(browser, server, index, total) {
  const states = pick(index.states)
  const widths = widthsAsked(index)
  const themes = flags.theme?.split(",").filter(Boolean) ?? [undefined]
  await mkdir(resolve(flags.out), { recursive: true })
  say(`  ${server.reused ? "gallery" : "vite"} ready in ${seconds(server.ms + index.ms)}, ${states.length} frames`)
  const results = []
  let failedFrames = 0
  let shots = 0
  let layerIssues = 0
  const shootStarted = clock()
  const samples = new Map()
  for (const theme of themes)
    for (const stress of [undefined, ...stressed]) {
      // A flow's later steps press what earlier ones drew; stressing it in place would break the run, so flows are checked unstressed only.
      const sheets = byWidths(sheetsFor(states), widths)
        .filter((sheet) => !stress || sheet.kind !== "page" || sheet.states.at(-1).entry.kind !== "flow")
        .map((sheet) => ({ ...sheet, stress }))
      await drawEverything(browser, server.url, sheets, theme, widths, async (sheet, drawn) => {
        const suffix = `${theme ? `.${theme}` : ""}${stress ? `.stress-${stress}` : ""}`
        const wanted = (frame) => flags.each || frame.fit?.length > 0
        const image = join(flags.out, `${sheet.name}${suffix}.png`)
        const images = new Map()
        if (sheet.kind === "page") {
          await stripImage(browser, sheet, drawn.frames, image)
          for (const frame of drawn.frames) {
            if (!frame.shot || !wanted(frame)) continue
            const file = join(flags.out, sheet.name, `${frame.id.split("--").at(-1)}@${frame.width}${suffix}.png`)
            await mkdir(join(flags.out, sheet.name), { recursive: true })
            await writeFile(file, frame.shot)
            images.set(`${frame.id}@${frame.width}`, file)
          }
        } else {
          await drawn.page.screenshot({ path: image, fullPage: true })
          for (const frame of drawn.frames) {
            if (frame.status.kind !== "drawn" || !wanted(frame)) continue
            const file = join(flags.out, sheet.name, `${frame.id.split("--").at(-1)}@${frame.width}${suffix}.png`)
            await mkdir(join(flags.out, sheet.name), { recursive: true })
            const shot = await capture(drawn.page.locator(`[data-lightbox-frame="${frame.id}"][data-lightbox-width="${frame.width}"] [data-lightbox-canvas]`).first())
            if (!shot) continue
            await writeFile(file, shot)
            images.set(`${frame.id}@${frame.width}`, file)
          }
          await drawn.page.close()
        }
        const failed = drawn.frames.filter((frame) => frame.status.kind === "failed")
        failedFrames += failed.length + drawn.crashes.length
        shots += drawn.frames.length
        layerIssues += drawn.frames.reduce((sum, frame) => sum + (frame.layers?.issues.length ?? 0), 0)
        say(`  ${failed.length ? "✗" : "✓"} ${sheet.title}${theme ? ` (${theme})` : ""}  ${drawn.frames.length} frames  ${seconds(drawn.ms)}  → ${image}`)
        for (const frame of failed) say(`      ${frame.id} @ ${frame.width}: ${frame.status.message}`)
        for (const frame of drawn.frames) printLayers(frame)
        if (checking)
          for (const frame of drawn.frames) {
            if (frame.status.kind !== "drawn" || !frame.fit) continue
            const key = `${frame.id}\u0000${theme ?? ""}\u0000${stress ?? ""}`
            const list = samples.get(key) ?? []
            list.push({ width: frame.width, findings: frame.fit, image: images.get(`${frame.id}@${frame.width}`) })
            samples.set(key, list)
          }
        for (const error of drawn.crashes) say(`      ${error}`)
        for (const error of drawn.errors) say(`      page error (reported, does not fail): ${error}`)
        results.push({
          sheet: sheet.title,
          theme: theme ?? null,
          stress: stress ?? null,
          image,
          ms: Math.round(drawn.ms),
          states: sheet.states.map((state) => ({
            id: state.id,
            name: state.name,
            feature: state.feature,
            entry: state.entry,
            step: state.step,
            tags: state.tags,
            frames: drawn.frames
              .filter((frame) => frame.id === state.id)
              .sort((a, b) => a.width - b.width)
              .map(({ shot: _shot, ...frame }) => ({ ...frame, image: images.get(`${frame.id}@${frame.width}`) })),
          })),
        })
      })
    }
  const fit = checking ? foldFit(states, samples) : undefined
  if (fit) {
    const text = fitText(fit)
    out(text)
    await writeFile(join(flags.out, "fit.txt"), `${text}\n`)
    say(`  wrote ${join(flags.out, "fit.txt")}`)
  }
  const report = {
    server: { url: server.url, reused: server.reused, readyMs: Math.round(server.ms + index.ms) },
    shootMs: Math.round(clock() - shootStarted),
    totalMs: Math.round(clock() - total),
    frames: shots,
    failed: failedFrames,
    layerIssues: flags.layers ? layerIssues : undefined,
    sheets: results,
    fit,
  }
  await writeFile(join(flags.out, "report.json"), `${JSON.stringify(report, null, 2)}\n`)
  say(`  wrote ${join(flags.out, "report.json")}`)
  if (flags.junit) {
    await writeFile(flags.junit, junit(results))
    say(`  wrote ${flags.junit}`)
  }
  say(`  done in ${seconds(clock() - total)}: ${shots} frames, ${failedFrames} failed${flags.layers ? `, ${layerIssues} layer issues` : ""}`)
  return failedFrames > 0 ? 1 : 0
}

/** Every state's findings over the widths it was checked at, as ranges, worst first. */
function foldFit(states, samples) {
  const byId = new Map(states.map((state) => [state.id, state]))
  const found = []
  for (const [key, list] of samples) {
    const [id, theme, stress] = key.split("\u0000")
    const state = byId.get(id)
    const images = new Map(list.map((sample) => [sample.width, sample.image]))
    found.push({
      id,
      title: state ? `${state.feature} / ${state.name}` : id,
      theme: theme || null,
      stress: stress || null,
      widths: list.map((sample) => sample.width).sort((a, b) => a - b),
      problems: ranges(list).map((range) => ({ ...range, said: describe(range), image: images.get(range.worst.width) })),
    })
  }
  return found.sort((a, b) => a.title.localeCompare(b.title) || (a.stress ?? "").localeCompare(b.stress ?? "") || (a.theme ?? "").localeCompare(b.theme ?? ""))
}

/** The fit check as text an agent reads before opening any image: the worst problems per state, then where to look. */
function fitText(fit, shown = 12) {
  const span = (widths) => (widths.length === 1 ? `${widths[0]} px` : `${widths.length} widths, ${widths[0]} to ${widths.at(-1)} px`)
  const bad = fit.filter((each) => each.problems.length)
  const lines = [`Fit check: ${bad.length} of ${fit.length} checked states have problems`]
  for (const each of bad) {
    const how = [each.theme, each.stress && `stress: ${each.stress}`].filter(Boolean).join(", ")
    lines.push("", `${each.title}${how ? ` (${how})` : ""}  [${span(each.widths)}]`)
    for (const problem of each.problems.slice(0, shown)) lines.push(`  ${problem.kind.padEnd(8)} ${problem.said}`)
    if (each.problems.length > shown) lines.push(`  and ${each.problems.length - shown} more in report.json`)
    const images = [
      ...new Map(
        each.problems
          .slice(0, shown)
          .filter((problem) => problem.image)
          .map((problem) => [problem.worst.width, problem.image]),
      ).entries(),
    ].sort((a, b) => a[0] - b[0])
    for (const [width, image] of images) lines.push(`  image at ${width} px: ${image}`)
  }
  return lines.join("\n")
}

async function coverage(browser, server, index) {
  const covered = index.coverage
  const percent = covered.expected === 0 ? 100 : (covered.mapped / covered.expected) * 100
  let undrawn
  if (flags.components) {
    const drawnComponents = new Set()
    const sheets = sheetsFor(index.states).filter((sheet) => sheet.kind === "sheet")
    await drawEverything(browser, server.url, sheets, undefined, undefined, async (_sheet, drawn) => {
      for (const frame of drawn.frames) for (const used of frame.components) drawnComponents.add(`${used.name} ${used.file}`)
      await drawn.page.close()
    })
    undrawn = index.declared.filter((one) => !drawnComponents.has(`${one.name} ${one.file}`))
  }
  if (flags.json)
    out(
      JSON.stringify(
        {
          mapped: covered.mapped,
          expected: covered.expected,
          percent: Math.floor(percent),
          features: covered.rows.map(({ title, file, mapped, missing, extra }) => ({ title, file, mapped, missing, extra })),
          components: undrawn && { declared: index.declared.length, undrawn },
        },
        null,
        2,
      ),
    )
  else {
    let area = ""
    for (const row of covered.rows) {
      const group = row.title.split("/").slice(0, -1).join(" / ")
      if (group !== area) out(`\n${(area = group) || "Other"}`)
      const total = row.expected.length + row.extra.length
      out(`  ${row.missing.length ? "○" : "●"} ${row.title.split("/").at(-1).padEnd(34)} ${String(row.mapped.length).padStart(3)}/${total}`)
      for (const name of row.missing) out(`      to map: ${name}`)
    }
    out(`\n${covered.mapped} of ${covered.expected} states and flows mapped (${Math.floor(percent)}%)`)
    if (undrawn) {
      out(`${index.declared.length - undrawn.length} of ${index.declared.length} components drawn by some state; not drawn:`)
      for (const one of undrawn) out(`  ${one.name.padEnd(34)} ${one.file}`)
    }
  }
  const min = flags.min === undefined ? undefined : Number(flags.min)
  if (min !== undefined && percent < min) {
    say(`coverage ${Math.floor(percent)}% is under --min ${min}%`)
    return 1
  }
  return 0
}

async function run() {
  const total = clock()
  const server = await startServer()
  const browser = await openBrowser()
  try {
    const ready = clock()
    const index = await readIndex(browser, server.url)
    index.ms = clock() - ready
    for (const error of index.errors) say(`  ! ${error}`)
    const loadFailed = index.errors.length > 0 ? 1 : 0
    if (command === "list") return await list(browser, server, index)
    if (command === "coverage") return Math.max(loadFailed, await coverage(browser, server, index))
    return Math.max(loadFailed, await shoot(browser, server, index, total))
  } finally {
    await browser.close()
    await server.close()
  }
}

const rule = /^([A-Z][A-Z0-9]*-\d+)(?:\/([a-z0-9][a-z0-9-]*))?$/

function junit(results) {
  const cases = []
  for (const sheet of results) {
    for (const state of sheet.states) {
      for (const tag of state.tags) {
        const matched = rule.exec(tag)
        if (!matched) continue
        const name = `[${matched[1]}|test${matched[2] ? `|${matched[2]}` : ""}] ${state.feature} / ${state.name}${sheet.theme ? ` (${sheet.theme})` : ""}`
        const failed = state.frames.filter((frame) => frame.status.kind === "failed")
        const time = (state.frames.reduce((sum, frame) => sum + (frame.status.ms ?? 0), 0) / 1000).toFixed(3)
        const body = failed.length
          ? `<failure message="${escape(failed[0].status.message)}">${escape(failed.map((frame) => `${frame.width}px: ${frame.status.message}`).join("\n"))}</failure>`
          : ""
        cases.push(`    <testcase classname="lightbox" name="${escape(name)}" time="${time}">${body}</testcase>`)
      }
    }
  }
  const failures = cases.filter((line) => line.includes("<failure")).length
  return `<?xml version="1.0" encoding="UTF-8"?>\n<testsuites>\n  <testsuite name="lightbox" tests="${cases.length}" failures="${failures}">\n${cases.join("\n")}\n  </testsuite>\n</testsuites>\n`
}

run().then(
  (code) => process.exit(code),
  (error) => {
    say(error instanceof Error ? (error.stack ?? error.message) : String(error))
    process.exit(2)
  },
)
