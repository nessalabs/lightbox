import { Component, StrictMode, useEffect, useRef, useState, type ReactNode } from "react"
import { createRoot } from "react-dom/client"
import type { Setup } from "../index"
import { CoverageView } from "./coverage-view"
import { Entries, TagRows } from "./entries"
import type { Settled } from "./frame"
import { Live } from "./live"
import { coverage, listed, loadFile, type Listed, type Loaded } from "./model"
import { componentInventory, type Declared } from "./components"
import { hrefFor, readLocation, type Shown } from "./route"
import { Sheet } from "./sheet"
import { Sidebar, TopBar } from "./chrome"
import { allSettled } from "./settled"
import { readBreakpoints } from "./breakpoints"
import type { Finding } from "../fit.js"
import { applyStress, measureFit, type Stress } from "./fit-dom"
import { restore, save, step, typing, type WorkspaceEvent } from "./workspace"
import "./lightbox.css"

type Files = Record<string, () => Promise<Record<string, unknown>>>
type Sources = Record<string, () => Promise<string>>

interface Registry {
  list: () => Listed[]
  /** Every frame's result once none is pending; frames still pending after `deadline` ms are reported failed. */
  settled: (deadline?: number) => Promise<Settled[]>
  errors: () => string[]
  coverage: () => ReturnType<typeof coverage>
  /** Every component the app's source declares, read from the plugin's `components` globs. */
  components: () => Promise<Declared[]>
  /** How every frame on the page fits, after stressing it when asked: one entry per drawn frame. */
  fit: (stress?: Stress) => Promise<FrameFit[]>
  /** The widths where the app's media queries change. */
  breakpoints: () => number[]
}

interface FrameFit {
  readonly id: string
  readonly width: number
  readonly findings: Finding[]
}

/** Measure every drawn frame on this page, stressing each first when asked; waits two frames so the stress is laid out. */
async function fitAll(stress?: Stress): Promise<FrameFit[]> {
  const frames = Array.from(document.querySelectorAll<HTMLElement>("[data-lightbox-frame][data-lightbox-width]"))
  const canvases = frames.map((frame) => [frame, frame.querySelector("[data-lightbox-canvas]")] as const).filter(([, canvas]) => canvas)
  if (stress) for (const [, canvas] of canvases) applyStress(canvas!, stress)
  await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))
  return canvases.map(([frame, canvas]) => ({ id: frame.dataset.lightboxFrame!, width: Number(frame.dataset.lightboxWidth), findings: measureFit(canvas!) }))
}

declare global {
  interface Window {
    __lightbox?: Registry
  }
}

/** A state is drawn in the app's own type, colour and colour scheme, not the gallery's: the body's, read again whenever the theme changes. */
function adoptAppStyle(): boolean {
  const body = getComputedStyle(document.body)
  const root = document.documentElement.style
  root.setProperty("--lb-app-font", body.font)
  root.setProperty("--lb-app-color", body.color)
  root.setProperty("--lb-app-scheme", body.colorScheme || "normal")
  return /dark/.test(body.colorScheme) || /dark/.test(getComputedStyle(document.documentElement).colorScheme)
}

const workspaceKey = "lightbox:workspace"

function readStored(): string | null {
  try {
    return localStorage.getItem(workspaceKey)
  } catch {
    return null
  }
}

export async function mount({ files, setup, sources = {} }: { files: Files; setup: Setup; sources?: Sources }) {
  const started = performance.now()
  const errors: string[] = []
  const features: Loaded[] = []
  await Promise.all(
    Object.entries(files).map(async ([file, load]) => {
      try {
        const loaded = loadFile(file, await load(), setup)
        if (loaded instanceof Error) errors.push(loaded.message)
        else features.push(loaded)
      } catch (error) {
        errors.push(`${file}: ${error instanceof Error ? error.message : String(error)}`)
      }
    }),
  )
  features.sort((a, b) => a.feature.title.localeCompare(b.feature.title))
  let declared: Promise<Declared[]> | undefined
  window.__lightbox = {
    list: () => listed(features),
    errors: () => errors,
    coverage: () => coverage(features, setup.inventory),
    components: () => (declared ??= componentInventory(sources)),
    settled: allSettled,
    fit: (stress) => fitAll(stress),
    breakpoints: () =>
      readBreakpoints(document)
        .filter((each) => each.kind === "media")
        .map((each) => each.width),
  }
  adoptAppStyle()
  const root = document.getElementById("lightbox-root")!
  createRoot(root).render(
    <StrictMode>
      <RootBoundary errors={errors}>
        <App features={features} setup={setup} errors={errors} loadMs={Math.round(performance.now() - started)} />
      </RootBoundary>
    </StrictMode>,
  )
}

/** A crash outside any frame is the gallery's own: recorded in `errors()` for the CLI and shown, rather than a blank page. */
class RootBoundary extends Component<{ errors: string[]; children: ReactNode }, { message?: string }> {
  state: { message?: string } = {}
  static getDerivedStateFromError(error: unknown) {
    return { message: error instanceof Error ? error.message : String(error) }
  }
  componentDidCatch(error: unknown) {
    this.props.errors.push(`Gallery crashed: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`)
  }
  render() {
    return this.state.message ? <pre className="lb-crash">Lightbox crashed: {this.state.message}</pre> : this.props.children
  }
}

function App({ features, setup, errors, loadMs }: { features: readonly Loaded[]; setup: Setup; errors: readonly string[]; loadMs: number }) {
  const [shown, setShown] = useState(readLocation)
  const [workspace, setWorkspace] = useState(() => restore(readStored()))
  const [schemeDark, setSchemeDark] = useState(false)
  const themes = setup.themes ?? []
  const theme = shown.theme ?? themes[0]?.name ?? "default"
  useEffect(() => {
    themes.find((each) => each.name === theme)?.apply(document)
    setSchemeDark(adoptAppStyle())
  }, [theme, themes])
  const dark = schemeDark || /dark/i.test(theme)
  const act = (event: WorkspaceEvent) => setWorkspace((was) => step(was, event))
  useEffect(() => {
    try {
      localStorage.setItem(workspaceKey, save(workspace))
    } catch {
      // Storage may be off; the workspace still works for this visit.
    }
  }, [workspace])
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === "j") {
        event.preventDefault()
        act({ kind: "toggle-panel" })
        return
      }
      if (event.metaKey || event.ctrlKey || event.altKey || typing()) return
      const panel = event.key === "[" ? "toggle-left" : event.key === "]" ? "toggle-panel" : event.key === "\\" ? "toggle-both" : undefined
      if (!panel) return
      event.preventDefault()
      act({ kind: panel })
    }
    addEventListener("keydown", key)
    return () => removeEventListener("keydown", key)
  }, [])
  useEffect(() => {
    const back = () => setShown(readLocation())
    addEventListener("popstate", back)
    return () => removeEventListener("popstate", back)
  }, [])
  const go = (next: Partial<Shown>) => {
    const merged = { ...shown, ...next }
    history.pushState(null, "", hrefFor(merged))
    setShown(merged)
  }
  const route = shown.route
  const mainRef = useRef<HTMLElement>(null)
  const place = JSON.stringify(route)
  useEffect(() => {
    mainRef.current?.scrollTo(0, 0)
  }, [place])
  if (route.view === "sheet") {
    document.documentElement.classList.add("lb-sheet-mode")
    return <Sheet features={features} setup={setup} route={route} widths={shown.widths} theme={theme} layers={shown.layers} />
  }
  const feature =
    route.view === "feature"
      ? (features.find((each) => each.id === route.feature) ?? features[0])
      : route.view === "state"
        ? features.find((each) => each.states.some((state) => state.id === route.state))
        : undefined
  const state = route.view === "state" ? feature?.states.find((each) => each.id === route.state) : undefined
  return (
    <div className="lb-app" data-chrome={dark ? "dark" : "light"}>
      <TopBar
        shown={shown}
        go={go}
        workspace={workspace}
        act={act}
        themes={themes.map((each) => each.name)}
        theme={theme}
        allWidths={[...new Set(features.flatMap((each) => each.states.flatMap((one) => one.widths)))].sort((a, b) => a - b)}
      />
      <div className="lb-body">
        {workspace.left ? <Sidebar features={features} shown={shown} go={go} current={feature?.id} /> : null}
        <main className="lb-main" ref={mainRef} data-lightbox-scroller>
          {errors.length > 0 ? (
            <div className="lb-load-errors">
              {errors.map((error) => (
                <pre key={error}>{error}</pre>
              ))}
            </div>
          ) : null}
          {route.view === "coverage" ? (
            <CoverageView features={features} setup={setup} go={go} />
          ) : features.length === 0 ? (
            <div className="lb-empty">
              No states yet. Add a <code>*.states.tsx</code> file whose default export has a title.
            </div>
          ) : route.view === "state" && feature && state ? (
            <Live key={`${route.state}@${theme}`} feature={feature} state={state} setup={setup} theme={theme} go={go} workspace={workspace} act={act} />
          ) : route.view === "tag" ? (
            <TagRows key={`tag:${route.tag}@${theme}@${shown.layers}`} tag={route.tag} features={features} setup={setup} theme={theme} widths={shown.widths} layers={shown.layers} go={go} />
          ) : feature ? (
            <Entries key={`${feature.id}@${theme}@${shown.layers}`} feature={feature} setup={setup} theme={theme} widths={shown.widths} layers={shown.layers} loadMs={loadMs} go={go} />
          ) : null}
        </main>
      </div>
    </div>
  )
}
