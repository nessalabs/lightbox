import { StrictMode, useEffect, useMemo, useRef, useState, type ReactNode } from "react"
import { createRoot } from "react-dom/client"
import type { Setup } from "../index"
import { Frame, type Settled } from "./frame"
import { defaultWidths, listed, loadFile, type Listed, type Loaded, type LoadedState } from "./model"
import "./lightbox.css"

type Files = Record<string, () => Promise<Record<string, unknown>>>

type Route =
  | { readonly view: "feature"; readonly feature?: string }
  | { readonly view: "tag"; readonly tag: string }
  | { readonly view: "state"; readonly state: string }
  | { readonly view: "sheet"; readonly feature?: string; readonly tag?: string; readonly state?: string }

interface Shown {
  readonly route: Route
  readonly widths?: readonly number[]
  readonly theme?: string
  readonly query: string
}

function readLocation(): Shown {
  const params = new URLSearchParams(location.search)
  const widths = params.get("w")?.split(",").map(Number).filter((n) => n > 0)
  const theme = params.get("theme") ?? undefined
  const query = params.get("q") ?? ""
  const sheet = params.has("sheet")
  const feature = params.get("feature") ?? undefined
  const tag = params.get("tag") ?? undefined
  const state = params.get("state") ?? undefined
  const route: Route = sheet
    ? { view: "sheet", feature, tag, state }
    : state
      ? { view: "state", state }
      : tag
        ? { view: "tag", tag }
        : { view: "feature", feature }
  return { route, widths: widths?.length ? widths : undefined, theme, query }
}

function hrefFor(shown: Shown): string {
  const params = new URLSearchParams()
  const route = shown.route
  if (route.view === "sheet") params.set("sheet", "")
  if ("feature" in route && route.feature) params.set("feature", route.feature)
  if ("tag" in route && route.tag) params.set("tag", route.tag)
  if ("state" in route && route.state) params.set("state", route.state)
  if (shown.widths) params.set("w", shown.widths.join(","))
  if (shown.theme) params.set("theme", shown.theme)
  if (shown.query) params.set("q", shown.query)
  const search = params.toString().replace(/=(&|$)/g, "$1")
  return location.pathname + (search ? `?${search}` : "")
}

interface Registry {
  list: () => Listed[]
  settled: () => Promise<Settled[]>
  errors: () => string[]
}

declare global {
  interface Window {
    __lightbox?: Registry
  }
}

const settledFrames = new Map<string, Settled>()
let expected = 0
let waiters: (() => void)[] = []
function noteSettled(settled: Settled) {
  settledFrames.set(`${settled.id}@${settled.width}@${settled.theme}`, settled)
  if (settledFrames.size >= expected) {
    const ready = waiters
    waiters = []
    ready.forEach((wake) => wake())
  }
}

export async function mount({ files, setup }: { files: Files; setup: Setup }) {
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
  window.__lightbox = {
    list: () => listed(features),
    errors: () => errors,
    settled: () =>
      new Promise((resolve) => {
        const done = () => resolve([...settledFrames.values()])
        if (settledFrames.size >= expected) done()
        else waiters.push(done)
      }),
  }
  const root = document.getElementById("lightbox-root")!
  createRoot(root).render(
    <StrictMode>
      <App features={features} setup={setup} errors={errors} loadMs={Math.round(performance.now() - started)} />
    </StrictMode>,
  )
}

function App({
  features,
  setup,
  errors,
  loadMs,
}: {
  features: readonly Loaded[]
  setup: Setup
  errors: readonly string[]
  loadMs: number
}) {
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
    return <Sheet features={features} setup={setup} route={route} widths={shown.widths} theme={theme} />
  }
  const feature =
    route.view === "feature"
      ? (features.find((each) => each.id === route.feature) ?? features[0])
      : route.view === "state"
        ? features.find((each) => each.states.some((state) => state.id === route.state))
        : undefined
  return (
    <div className="lb-app">
      <TopBar
        shown={shown}
        go={go}
        themes={themes.map((each) => each.name)}
        theme={theme}
        allWidths={[...new Set(features.flatMap((each) => each.states.flatMap((state) => state.widths)))].sort(
          (a, b) => a - b,
        )}
      />
      <div className="lb-body">
        <Sidebar features={features} shown={shown} go={go} current={feature?.id} />
        <main className="lb-main">
          {errors.length > 0 ? (
            <div className="lb-load-errors">
              {errors.map((error) => (
                <pre key={error}>{error}</pre>
              ))}
            </div>
          ) : null}
          {features.length === 0 ? (
            <div className="lb-empty">
              No states yet. Add a <code>*.states.tsx</code> file whose default export has a title.
            </div>
          ) : route.view === "state" && feature ? (
            <Live
              key={route.state}
              feature={feature}
              state={feature.states.find((each) => each.id === route.state)!}
              setup={setup}
              theme={theme}
              go={go}
            />
          ) : route.view === "tag" ? (
            <Rows
              key={`tag:${route.tag}@${theme}`}
              title={`#${route.tag}`}
              path="Tag"
              rows={features.flatMap((each) =>
                each.states.filter((state) => state.tags.includes(route.tag)).map((state) => ({ feature: each, state })),
              )}
              setup={setup}
              theme={theme}
              widths={shown.widths}
              loadMs={loadMs}
              go={go}
            />
          ) : feature ? (
            <Rows
              key={`${feature.id}@${theme}`}
              title={feature.feature.title.split("/").at(-1)!}
              path={feature.feature.title.split("/").slice(0, -1).join(" / ")}
              file={feature.file}
              rows={feature.states.map((state) => ({ feature, state }))}
              setup={setup}
              theme={theme}
              widths={shown.widths}
              loadMs={loadMs}
              go={go}
            />
          ) : null}
        </main>
      </div>
    </div>
  )
}

function TopBar({
  shown,
  go,
  themes,
  theme,
  allWidths,
}: {
  shown: Shown
  go: (next: Partial<Shown>) => void
  themes: readonly string[]
  theme: string
  allWidths: readonly number[]
}) {
  const on = new Set(shown.widths ?? allWidths)
  const toggle = (width: number) => {
    const next = allWidths.filter((each) => (each === width ? !on.has(each) : on.has(each)))
    go({ widths: next.length === allWidths.length || next.length === 0 ? undefined : next })
  }
  const search = useRef<HTMLInputElement>(null)
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (event.key === "/" && document.activeElement?.tagName !== "INPUT") {
        event.preventDefault()
        search.current?.focus()
      }
    }
    addEventListener("keydown", key)
    return () => removeEventListener("keydown", key)
  }, [])
  return (
    <header className="lb-top">
      <a className="lb-brand" href={location.pathname}>
        <svg width="20" height="20" viewBox="0 0 22 22" aria-hidden="true">
          <rect x="1" y="1" width="20" height="20" rx="5" fill="currentColor" />
          <rect x="5" y="5" width="5" height="5" rx="1" fill="#fff" />
          <rect x="12" y="5" width="5" height="5" rx="1" fill="#fff" opacity="0.55" />
          <rect x="5" y="12" width="5" height="5" rx="1" fill="#fff" opacity="0.55" />
          <rect x="12" y="12" width="5" height="5" rx="1" fill="#fff" opacity="0.3" />
        </svg>
        Lightbox
      </a>
      <label className="lb-search">
        <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.4" aria-hidden="true">
          <circle cx="6" cy="6" r="4.25" />
          <path d="M9.25 9.25 12.5 12.5" />
        </svg>
        <input
          ref={search}
          value={shown.query}
          placeholder="Find a feature, state or tag"
          onChange={(event) => go({ query: event.target.value })}
          aria-label="Find a feature, state or tag"
        />
        <kbd>/</kbd>
      </label>
      <div className="lb-top-end">
        {shown.route.view !== "state" ? (
          <div className="lb-chips" role="group" aria-label="Widths">
            <span>Widths</span>
            {allWidths.map((width) => (
              <button
                key={width}
                type="button"
                aria-pressed={on.has(width)}
                className="lb-chip"
                onClick={() => toggle(width)}
              >
                {width} px
              </button>
            ))}
          </div>
        ) : null}
        {themes.length > 1 ? (
          <div className="lb-segmented" role="radiogroup" aria-label="Theme">
            {themes.map((name) => (
              <button
                key={name}
                type="button"
                role="radio"
                aria-checked={name === theme}
                onClick={() => go({ theme: name })}
              >
                {name.charAt(0).toUpperCase() + name.slice(1)}
              </button>
            ))}
          </div>
        ) : null}
      </div>
    </header>
  )
}

interface Node {
  readonly name: string
  readonly children: Node[]
  readonly features: Loaded[]
}

function tree(features: readonly Loaded[]): Node {
  const top: Node = { name: "", children: [], features: [] }
  for (const feature of features) {
    let at = top
    for (const part of feature.feature.title.split("/").slice(0, -1)) {
      let next = at.children.find((child) => child.name === part)
      if (!next) {
        next = { name: part, children: [], features: [] }
        at.children.push(next)
      }
      at = next
    }
    at.features.push(feature)
  }
  return top
}

function Sidebar({
  features,
  shown,
  go,
  current,
}: {
  features: readonly Loaded[]
  shown: Shown
  go: (next: Partial<Shown>) => void
  current?: string
}) {
  const [byTag, setByTag] = useState(shown.route.view === "tag")
  const query = shown.query.trim().toLowerCase()
  const matches = (feature: Loaded) =>
    !query ||
    feature.feature.title.toLowerCase().includes(query) ||
    feature.states.some(
      (state) => state.name.toLowerCase().includes(query) || state.tags.some((tag) => tag.toLowerCase().includes(query)),
    )
  const shownFeatures = features.filter(matches)
  const tags = [...new Set(shownFeatures.flatMap((feature) => feature.states.flatMap((state) => state.tags)))].sort()
  const renderNode = (node: Node, depth: number): ReactNode => (
    <div key={node.name || "root"} className="lb-group">
      {node.name ? (
        <div className="lb-group-name" style={{ paddingLeft: 8 + depth * 12 }}>
          {node.name}
        </div>
      ) : null}
      {node.children.map((child) => renderNode(child, depth + (node.name ? 1 : 0)))}
      {node.features.map((feature) => {
        const open = feature.id === current
        return (
          <div key={feature.id}>
            <button
              type="button"
              className="lb-feature"
              aria-current={open ? "page" : undefined}
              style={{ paddingLeft: 8 + depth * 12 }}
              onClick={() => go({ route: { view: "feature", feature: feature.id } })}
            >
              <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.3" aria-hidden="true">
                <rect x="1.5" y="2.5" width="11" height="9" rx="2" />
                <path d="M1.5 5.5h11" />
              </svg>
              <span>{feature.feature.title.split("/").at(-1)}</span>
              <span className="lb-count">{feature.states.length}</span>
            </button>
            {open ? (
              <div className="lb-states" style={{ paddingLeft: 30 + depth * 12 }}>
                {feature.states.map((state) => (
                  <button
                    key={state.id}
                    type="button"
                    className="lb-state-link"
                    aria-current={shown.route.view === "state" && shown.route.state === state.id ? "page" : undefined}
                    onClick={() => go({ route: { view: "state", state: state.id } })}
                  >
                    {state.name}
                  </button>
                ))}
              </div>
            ) : null}
          </div>
        )
      })}
    </div>
  )
  return (
    <nav className="lb-side" aria-label="Features">
      <div className="lb-segmented lb-side-switch" role="radiogroup" aria-label="Group by">
        <button type="button" role="radio" aria-checked={!byTag} onClick={() => setByTag(false)}>
          Features
        </button>
        <button type="button" role="radio" aria-checked={byTag} onClick={() => setByTag(true)}>
          Tags
        </button>
      </div>
      {byTag ? (
        <div className="lb-group">
          {tags.length === 0 ? <div className="lb-group-name">No tags yet</div> : null}
          {tags.map((tag) => (
            <button
              key={tag}
              type="button"
              className="lb-feature"
              aria-current={shown.route.view === "tag" && shown.route.tag === tag ? "page" : undefined}
              onClick={() => go({ route: { view: "tag", tag } })}
            >
              <span>#{tag}</span>
              <span className="lb-count">
                {shownFeatures.reduce((sum, feature) => sum + feature.states.filter((state) => state.tags.includes(tag)).length, 0)}
              </span>
            </button>
          ))}
        </div>
      ) : (
        renderNode(tree(shownFeatures), 0)
      )}
    </nav>
  )
}

interface Row {
  readonly feature: Loaded
  readonly state: LoadedState
}

function useSettledCount(total: number) {
  const [results, setResults] = useState<Settled[]>([])
  const started = useRef(performance.now())
  const [ms, setMs] = useState<number>()
  useState(() => {
    settledFrames.clear()
    expected = total
  })
  const note = (settled: Settled) => {
    noteSettled(settled)
    setResults((list) => {
      const next = [...list, settled]
      if (next.length === total) setMs(Math.round(performance.now() - started.current))
      return next
    })
  }
  return { results, ms, note }
}

function Rows({
  title,
  path,
  file,
  rows,
  setup,
  theme,
  widths,
  loadMs,
  go,
}: {
  title: string
  path: string
  file?: string
  rows: readonly Row[]
  setup: Setup
  theme: string
  widths?: readonly number[]
  loadMs: number
  go: (next: Partial<Shown>) => void
}) {
  const framesOf = (row: Row) => row.state.widths.filter((width) => !widths || widths.includes(width))
  const total = rows.reduce((sum, row) => sum + framesOf(row).length, 0)
  const { results, ms, note } = useSettledCount(total)
  const failed = results.filter((each) => each.status.kind === "failed").length
  return (
    <>
      <div className="lb-head">
        <div className="lb-head-words">
          {path ? <div className="lb-path">{path}</div> : null}
          <h1>{title}</h1>
          {file ? <code className="lb-file">{file.replace(/^\//, "")}</code> : null}
        </div>
        <div className="lb-head-status">
          <span>
            <i className="lb-dot" data-tone="good" />
            {results.length - failed} drawn
          </span>
          {failed > 0 ? (
            <span>
              <i className="lb-dot" data-tone="bad" />
              {failed} failed
            </span>
          ) : null}
          <span className="lb-muted">{ms === undefined ? "Drawing…" : `Drawn in ${ms} ms, loaded in ${loadMs} ms`}</span>
        </div>
      </div>
      <div className="lb-rows">
        {rows.map((row) => (
          <section key={row.state.id} className="lb-row">
            <div className="lb-row-head">
              <span className="lb-row-name">{row.state.name}</span>
              {path === "Tag" ? <span className="lb-muted">{row.feature.feature.title}</span> : null}
              {row.state.tags.map((tag) => (
                <button key={tag} type="button" className="lb-tag" onClick={() => go({ route: { view: "tag", tag } })}>
                  {tag}
                </button>
              ))}
              <button type="button" className="lb-link" onClick={() => go({ route: { view: "state", state: row.state.id } })}>
                Open live
              </button>
            </div>
            <div className="lb-frames">
              {framesOf(row).map((width) => (
                <Frame
                  key={width}
                  state={row.state}
                  feature={row.feature.feature}
                  setup={setup}
                  width={width}
                  theme={theme}
                  onSettled={note}
                />
              ))}
            </div>
          </section>
        ))}
      </div>
    </>
  )
}

function Live({
  feature,
  state,
  setup,
  theme,
  go,
}: {
  feature: Loaded
  state: LoadedState
  setup: Setup
  theme: string
  go: (next: Partial<Shown>) => void
}) {
  const [width, setWidth] = useState(state.widths[Math.min(1, state.widths.length - 1)] ?? defaultWidths[1])
  const [round, setRound] = useState(0)
  const [result, setResult] = useState<Settled>()
  const [copied, setCopied] = useState(false)
  useState(() => {
    settledFrames.clear()
    expected = 1
  })
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      const index = Number(event.key) - 1
      if (document.activeElement?.tagName === "INPUT") return
      if (state.widths[index]) setWidth(state.widths[index])
    }
    addEventListener("keydown", key)
    return () => removeEventListener("keydown", key)
  }, [state.widths])
  const link = `${location.origin}${location.pathname}?state=${state.id}&theme=${theme}`
  return (
    <div className="lb-live">
      <div className="lb-live-bar">
        <button type="button" className="lb-link" onClick={() => go({ route: { view: "feature", feature: feature.id } })}>
          ← {feature.feature.title.split("/").at(-1)}
        </button>
        <span className="lb-muted">{feature.feature.title.split("/").join(" / ")} /</span>
        <strong>{state.name}</strong>
        <div className="lb-chips">
          <span>Snap to</span>
          {state.widths.map((each) => (
            <button key={each} type="button" className="lb-chip" aria-pressed={each === width} onClick={() => setWidth(each)}>
              {each}
            </button>
          ))}
          <button type="button" className="lb-chip" onClick={() => setRound((n) => n + 1)}>
            Redraw
          </button>
        </div>
      </div>
      <div className="lb-live-body">
        <div className="lb-live-stage">
          <p className="lb-muted">Drag the edge to resize, or press 1, 2, 3 for the snap widths. This is the real component.</p>
          <Frame
            key={round}
            state={state}
            feature={feature.feature}
            setup={setup}
            width={width}
            theme={theme}
            resizable
            onSettled={(settled) => {
              noteSettled(settled)
              setResult(settled)
            }}
          />
        </div>
        <aside className="lb-inspector">
          <section>
            <h2>Status</h2>
            {!result ? (
              <p>Drawing…</p>
            ) : result.status.kind === "failed" ? (
              <p>
                <i className="lb-dot" data-tone="bad" />
                Failed after {result.status.ms} ms
              </p>
            ) : (
              <p>
                <i className="lb-dot" data-tone="good" />
                Drawn in {result.status.ms} ms
                {result.checks.length > 0 ? ", checks passed" : ""}
              </p>
            )}
          </section>
          {state.tags.length > 0 ? (
            <section>
              <h2>Tags</h2>
              <div className="lb-tags">
                {state.tags.map((tag) => (
                  <button key={tag} type="button" className="lb-tag" onClick={() => go({ route: { view: "tag", tag } })}>
                    {tag}
                  </button>
                ))}
              </div>
            </section>
          ) : null}
          {result && result.checks.length > 0 ? (
            <section>
              <h2>Checks this state runs</h2>
              <ul className="lb-checks">
                {result.checks.map((check) => (
                  <li key={check.said} data-holds={check.holds}>
                    {check.said}
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
          {result ? (
            <section>
              <h2>Components used</h2>
              <div className="lb-tags">
                {result.components.length === 0 ? <span className="lb-muted">None of the app's own</span> : null}
                {result.components.map((used) => (
                  <code key={used.name + used.file} className="lb-component" title={used.file}>
                    {used.name}
                    {result.components.filter((other) => other.name === used.name).length > 1 ? (
                      <span className="lb-muted"> · {used.file.split("/").slice(-2, -1)[0] ?? used.file}</span>
                    ) : null}
                  </code>
                ))}
              </div>
            </section>
          ) : null}
          <section>
            <h2>Link to this view</h2>
            <div className="lb-copy">
              <code>{link.replace(location.origin, "")}</code>
              <button
                type="button"
                className="lb-chip"
                onClick={() =>
                  void navigator.clipboard?.writeText(link).then(() => {
                    setCopied(true)
                    setTimeout(() => setCopied(false), 1200)
                  })
                }
              >
                {copied ? "Copied" : "Copy"}
              </button>
            </div>
          </section>
          <section>
            <h2>Source</h2>
            <code className="lb-file">{feature.file.replace(/^\//, "")}</code>
          </section>
        </aside>
      </div>
    </div>
  )
}

/** Every matching state at every chosen width on one plain page, for `lightbox shoot` to capture as one image. */
function Sheet({
  features,
  setup,
  route,
  widths,
  theme,
}: {
  features: readonly Loaded[]
  setup: Setup
  route: Extract<Route, { view: "sheet" }>
  widths?: readonly number[]
  theme: string
}) {
  const rows = useMemo(
    () =>
      features.flatMap((feature) =>
        feature.states
          .filter(
            (state) =>
              (!route.feature || feature.id === route.feature) &&
              (!route.tag || state.tags.includes(route.tag)) &&
              (!route.state || state.id === route.state),
          )
          .map((state) => ({ feature, state })),
      ),
    [features, route],
  )
  const framesOf = (row: Row) => (widths ? [...widths] : [...row.state.widths])
  const total = rows.reduce((sum, row) => sum + framesOf(row).length, 0)
  useState(() => {
    settledFrames.clear()
    expected = total
  })
  const title = route.tag ? `#${route.tag}` : route.feature ? (rows[0]?.feature.feature.title ?? route.feature) : "All states"
  return (
    <div className="lb-sheet" data-lightbox-sheet>
      <header className="lb-sheet-head">
        <strong>{title}</strong>
        <span>
          {rows.length} states · {theme}
        </span>
      </header>
      {rows.map((row) => (
        <section key={row.state.id} className="lb-row">
          <div className="lb-row-head">
            <span className="lb-row-name">{row.state.name}</span>
            {route.feature ? null : <span className="lb-muted">{row.feature.feature.title}</span>}
            {row.state.tags.map((tag) => (
              <span key={tag} className="lb-tag">
                {tag}
              </span>
            ))}
          </div>
          <div className="lb-frames">
            {framesOf(row).map((width) => (
              <Frame
                key={width}
                state={row.state}
                feature={row.feature.feature}
                setup={setup}
                width={width}
                theme={theme}
                onSettled={noteSettled}
              />
            ))}
          </div>
        </section>
      ))}
      {rows.length === 0 ? <p className="lb-muted">No state matches.</p> : null}
    </div>
  )
}
