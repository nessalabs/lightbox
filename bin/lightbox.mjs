#!/usr/bin/env node
import { mkdir, writeFile } from "node:fs/promises"
import { createRequire } from "node:module"
import { join, resolve } from "node:path"
import { pathToFileURL } from "node:url"
import { parseArgs } from "node:util"

const usage = `lightbox: every state of a feature, for people and agents

Usage
  lightbox list  [--feature <f>]... [--tag <t>] [--components] [--json]
  lightbox shoot [--feature <f>]... [--tag <t>] [--state <id>]... [--width 320,480]
                 [--theme dark,light] [--out .lightbox] [--each] [--junit <file>]

  list    What there is: features, their states and tags. --components also draws
          every state once and names the components each one renders.
  shoot   One image per feature (or per tag with --tag) holding every state at every
          chosen width, plus report.json. --each also writes one image per frame.
          --junit writes a JUnit report: one case per state tagged like RULE-001 or
          RULE-001/scenario, for spec-test or any CI.

Options
  --feature   a feature's id or a part of its title; repeat for several
  --tag       only states with this tag, all on one sheet
  --state     a state id; repeat for several
  --width     widths in px, comma separated (default: each state's own)
  --theme     theme names, comma separated (default: the first theme)
  --url       a running gallery (e.g. http://localhost:5173/__lightbox/); default: start Vite here
  --config    the Vite config file (default: Vite's own lookup)
  --base      where the plugin serves the gallery (default: /__lightbox/)
  --jobs      pages drawing at once (default: 4)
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
    junit: { type: "string" },
    components: { type: "boolean", default: false },
    json: { type: "boolean", default: false },
    url: { type: "string" },
    config: { type: "string" },
    base: { type: "string", default: "/__lightbox/" },
    jobs: { type: "string", default: "4" },
    help: { type: "boolean", short: "h", default: false },
  },
})

const command = positionals[0]
if (flags.help || !command || !["list", "shoot"].includes(command)) {
  process.stdout.write(usage)
  process.exit(flags.help ? 0 : 1)
}

const cwd = process.cwd()
const requireHere = createRequire(join(cwd, "package.json"))
const importHere = async (name) => import(pathToFileURL(requireHere.resolve(name)).href)
const clock = () => performance.now()
const seconds = (ms) => `${(ms / 1000).toFixed(1)} s`
const say = (line) => process.stderr.write(`${line}\n`)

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
  return chromium.launch(
    process.env.LIGHTBOX_CHROMIUM ? { executablePath: process.env.LIGHTBOX_CHROMIUM } : {},
  )
}

async function readIndex(browser, url) {
  const page = await browser.newPage()
  const errors = []
  page.on("pageerror", (error) => errors.push(error.message))
  await page.goto(url)
  await page.waitForFunction(() => window.__lightbox, undefined, { timeout: 120_000 })
  const index = await page.evaluate(() => ({ states: window.__lightbox.list(), errors: window.__lightbox.errors() }))
  await page.close()
  return { ...index, errors: [...index.errors, ...errors] }
}

const unique = (components) => [...new Map(components.map((used) => [`${used.name} ${used.file}`, used])).values()]

const slug = (text) =>
  text
    .replace(/([a-z0-9])([A-Z])/g, "$1-$2")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")

function pick(states) {
  const wanted = flags.feature ?? []
  const matchesFeature = (state) =>
    wanted.length === 0 ||
    wanted.some((given) => slug(state.feature) === slug(given) || state.feature.toLowerCase().includes(given.toLowerCase()))
  return states.filter(
    (state) =>
      matchesFeature(state) &&
      (!flags.tag || state.tags.includes(flags.tag)) &&
      (!flags.state || flags.state.includes(state.id)),
  )
}

function sheetsFor(states) {
  if (flags.tag) return [{ name: `tag-${slug(flags.tag)}`, title: `#${flags.tag}`, query: { tag: flags.tag }, states }]
  const byFeature = new Map()
  for (const state of states) {
    const list = byFeature.get(state.feature) ?? []
    list.push(state)
    byFeature.set(state.feature, list)
  }
  return [...byFeature].map(([feature, list]) => ({
    name: slug(feature),
    title: feature,
    query: { feature: slug(feature) },
    only: flags.state ? list.map((state) => state.id) : undefined,
    states: list,
  }))
}

async function drawSheet(browser, url, sheet, theme, widths) {
  const page = await browser.newPage({ deviceScaleFactor: 1 })
  const errors = []
  page.on("pageerror", (error) => errors.push(error.message))
  const shownWidths = widths ?? [...new Set(sheet.states.flatMap((state) => state.widths))]
  const longestRow = shownWidths.reduce((sum, width) => sum + width, 0) + 24 * shownWidths.length + 64
  await page.setViewportSize({ width: Math.max(1280, Math.ceil(longestRow)), height: 900 })
  const params = new URLSearchParams({ sheet: "", ...sheet.query })
  if (sheet.only?.length === 1) params.set("state", sheet.only[0])
  if (widths) params.set("w", widths.join(","))
  if (theme) params.set("theme", theme)
  const started = clock()
  await page.goto(`${url}?${params.toString().replace(/sheet=&/, "sheet&")}`)
  await page.waitForFunction(() => window.__lightbox, undefined, { timeout: 120_000 })
  const frames = await page.evaluate(() => window.__lightbox.settled())
  const ms = clock() - started
  return { page, frames, ms, errors }
}

async function run() {
  const total = clock()
  const server = await startServer()
  const browser = await openBrowser()
  try {
    const ready = clock()
    const index = await readIndex(browser, server.url)
    const indexMs = clock() - ready
    for (const error of index.errors) say(`  ! ${error}`)
    const states = pick(index.states)
    const widths = flags.width?.split(",").map(Number).filter((n) => n > 0)
    const themes = flags.theme?.split(",").filter(Boolean) ?? [undefined]
    const sheets = sheetsFor(states)

    if (command === "list") {
      let components = new Map()
      if (flags.components) {
        const drawn = await Promise.all(
          sheets.map(async (sheet) => {
            const smallest = [Math.min(...sheet.states.flatMap((state) => state.widths))]
            const { page, frames } = await drawSheet(browser, server.url, sheet, themes[0], widths ?? smallest)
            await page.close()
            return frames
          }),
        )
        components = new Map(drawn.flat().map((frame) => [frame.id, frame.components]))
      }
      const features = sheetsFor(states).map((sheet) => ({
        feature: sheet.title,
        id: sheet.name,
        file: sheet.states[0]?.file,
        components: flags.components ? unique(sheet.states.flatMap((state) => components.get(state.id) ?? [])) : undefined,
        states: sheet.states.map((state) => ({
          id: state.id,
          name: state.name,
          tags: state.tags,
          widths: state.widths,
          components: components.get(state.id),
        })),
      }))
      if (flags.json) {
        process.stdout.write(`${JSON.stringify({ features }, null, 2)}\n`)
      } else {
        for (const feature of features) {
          process.stdout.write(`${feature.feature}  (${feature.id}, ${feature.file?.replace(/^\//, "")})\n`)
          if (feature.components) {
            process.stdout.write(`  components:\n`)
            for (const used of feature.components) process.stdout.write(`    ${used.name.padEnd(28)} ${used.file}\n`)
          }
          for (const state of feature.states) {
            const tags = state.tags.length ? `  #${state.tags.join(" #")}` : ""
            process.stdout.write(`  ${state.name}  [${state.id}]${tags}\n`)
            if (state.components) process.stdout.write(`    uses ${[...new Set(state.components.map((used) => used.name))].join(", ") || "none of the app's own"}\n`)
          }
        }
      }
      say(`listed ${states.length} states in ${seconds(clock() - total)}`)
      return 0
    }

    await mkdir(resolve(flags.out), { recursive: true })
    say(`  ${server.reused ? "gallery" : "vite"} ready in ${seconds(server.ms + indexMs)}, ${states.length} states`)
    const jobs = []
    for (const sheet of sheets) for (const theme of themes) jobs.push({ sheet, theme })
    const results = []
    let failedFrames = 0
    let shots = 0
    const shootStarted = clock()
    const worker = async () => {
      for (let job = jobs.shift(); job; job = jobs.shift()) {
        const { sheet, theme } = job
        const { page, frames, ms, errors } = await drawSheet(browser, server.url, sheet, theme, widths)
        const suffix = theme ? `.${theme}` : ""
        const image = join(flags.out, `${sheet.name}${suffix}.png`)
        await page.screenshot({ path: image, fullPage: true })
        const images = new Map()
        if (flags.each) {
          for (const frame of frames) {
            const file = join(flags.out, sheet.name, `${frame.id.split("--").at(-1)}@${frame.width}${suffix}.png`)
            await mkdir(join(flags.out, sheet.name), { recursive: true })
            await page
              .locator(`[data-lightbox-frame="${frame.id}"][data-lightbox-width="${frame.width}"] [data-lightbox-canvas]`)
              .screenshot({ path: file })
            images.set(`${frame.id}@${frame.width}`, file)
          }
        }
        await page.close()
        const failed = frames.filter((frame) => frame.status.kind === "failed")
        failedFrames += failed.length
        shots += frames.length
        const mark = failed.length ? "✗" : "✓"
        say(`  ${mark} ${sheet.title}${theme ? ` (${theme})` : ""}  ${frames.length} frames  ${seconds(ms)}  → ${image}`)
        for (const frame of failed) say(`      ${frame.id} @ ${frame.width}: ${frame.status.message}`)
        for (const error of errors) say(`      page error: ${error}`)
        results.push({
          sheet: sheet.title,
          theme: theme ?? null,
          image,
          ms: Math.round(ms),
          states: sheet.states.map((state) => ({
            id: state.id,
            name: state.name,
            feature: state.feature,
            tags: state.tags,
            frames: frames
              .filter((frame) => frame.id === state.id)
              .sort((a, b) => a.width - b.width)
              .map((frame) => ({ ...frame, image: images.get(`${frame.id}@${frame.width}`) })),
          })),
        })
      }
    }
    await Promise.all(Array.from({ length: Math.max(1, Number(flags.jobs)) }, worker))
    const shootMs = clock() - shootStarted
    const report = {
      server: { url: server.url, reused: server.reused, readyMs: Math.round(server.ms + indexMs) },
      shootMs: Math.round(shootMs),
      totalMs: Math.round(clock() - total),
      frames: shots,
      failed: failedFrames,
      sheets: results,
    }
    await writeFile(join(flags.out, "report.json"), `${JSON.stringify(report, null, 2)}\n`)
    say(`  wrote ${join(flags.out, "report.json")}`)
    if (flags.junit) {
      await writeFile(flags.junit, junit(results))
      say(`  wrote ${flags.junit}`)
    }
    say(`  done in ${seconds(clock() - total)}: ${shots} frames, ${failedFrames} failed`)
    return failedFrames > 0 ? 1 : 0
  } finally {
    await browser.close()
    await server.close()
  }
}

const rule = /^([A-Z][A-Z0-9]*-\d+)(?:\/([a-z0-9][a-z0-9-]*))?$/

function junit(results) {
  const escape = (text) =>
    String(text).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" })[c])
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
