import { Component, StrictMode, useEffect, useState, type ReactNode } from "react"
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
}

declare global {
  interface Window {
    __lightbox?: Registry
  }
}

/** A state is drawn in the app's own type, colour and colour scheme, not the gallery's: the body's, read again whenever the theme changes. */
function adoptAppStyle() {
  const body = getComputedStyle(document.body)
  const root = document.documentElement.style
  root.setProperty("--lb-app-font", body.font)
  root.setProperty("--lb-app-color", body.color)
  root.setProperty("--lb-app-scheme", body.colorScheme || "normal")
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
  const themes = setup.themes ?? []
  const theme = shown.theme ?? themes[0]?.name ?? "default"
  useEffect(() => {
    themes.find((each) => each.name === theme)?.apply(document)
    adoptAppStyle()
  }, [theme, themes])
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
    <div className="lb-app">
      <TopBar
        shown={shown}
        go={go}
        themes={themes.map((each) => each.name)}
        theme={theme}
        allWidths={[...new Set(features.flatMap((each) => each.states.flatMap((one) => one.widths)))].sort((a, b) => a - b)}
      />
      <div className="lb-body">
        <Sidebar features={features} shown={shown} go={go} current={feature?.id} inventory={setup.inventory} />
        <main className="lb-main" data-lightbox-scroller>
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
            <Live key={`${route.state}@${theme}`} feature={feature} state={state} setup={setup} theme={theme} go={go} />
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
