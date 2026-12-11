import { StrictMode, useEffect, useState } from "react"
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
  settled: () => Promise<Settled[]>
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
  // A state is drawn in the app's own type, not the gallery's: the body's font, read before the gallery styles anything inside it.
  document.documentElement.style.setProperty("--lb-app-font", getComputedStyle(document.body).font)
  const root = document.getElementById("lightbox-root")!
  createRoot(root).render(
    <StrictMode>
      <App features={features} setup={setup} errors={errors} loadMs={Math.round(performance.now() - started)} />
    </StrictMode>,
  )
}

function App({ features, setup, errors, loadMs }: { features: readonly Loaded[]; setup: Setup; errors: readonly string[]; loadMs: number }) {
  const [shown, setShown] = useState(readLocation)
  const themes = setup.themes ?? []
  const theme = shown.theme ?? themes[0]?.name ?? "default"
  useEffect(() => {
    themes.find((each) => each.name === theme)?.apply(document)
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
            <TagRows key={`tag:${route.tag}@${theme}`} tag={route.tag} features={features} setup={setup} theme={theme} widths={shown.widths} layers={shown.layers} go={go} />
          ) : feature ? (
            <Entries key={`${feature.id}@${theme}`} feature={feature} setup={setup} theme={theme} widths={shown.widths} layers={shown.layers} loadMs={loadMs} go={go} />
          ) : null}
        </main>
      </div>
    </div>
  )
}
