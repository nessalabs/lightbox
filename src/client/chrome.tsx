import { useEffect, useMemo, useRef, useState, type ReactNode } from "react"
import type { Inventory } from "../index"
import { coverage, type Entry, type Loaded } from "./model"
import type { Shown } from "./route"
import type { Workspace, WorkspaceEvent } from "./workspace"

export function PanelIcon({ side }: { side: "left" | "bottom" }) {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" aria-hidden="true">
      <rect x="1.75" y="2.75" width="12.5" height="10.5" rx="2" />
      <path d={side === "left" ? "M6 2.75v10.5" : "M1.75 9.5h12.5"} />
    </svg>
  )
}

export function PanelToggle({ side, open, act }: { side: "left" | "bottom"; open: boolean; act: (event: WorkspaceEvent) => void }) {
  const what = side === "left" ? "features" : "details panel"
  return (
    <button
      type="button"
      className="lb-icon-button"
      aria-pressed={open}
      aria-label={`${open ? "Hide" : "Show"} ${what}`}
      title={`${open ? "Hide" : "Show"} ${what} (${side === "left" ? "[" : "]"})`}
      onClick={() => act({ kind: side === "left" ? "toggle-left" : "toggle-panel" })}
    >
      <PanelIcon side={side} />
    </button>
  )
}

export function TopBar({
  shown,
  go,
  themes,
  theme,
  allWidths,
  workspace,
  act,
}: {
  shown: Shown
  go: (next: Partial<Shown>) => void
  workspace: Workspace
  act: (event: WorkspaceEvent) => void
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
  const view = shown.route.view
  return (
    <header className="lb-top">
      <PanelToggle side="left" open={workspace.left} act={act} />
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
          placeholder="Find a feature, state, flow or tag"
          onChange={(event) => go({ query: event.target.value })}
          aria-label="Find a feature, state, flow or tag"
        />
        <kbd>/</kbd>
      </label>
      <div className="lb-top-end">
        {view === "feature" || view === "tag" ? (
          <div className="lb-chips" role="group" aria-label="Widths">
            <span>Widths</span>
            <div className="lb-pills">
              {allWidths.map((width) => (
                <button key={width} type="button" aria-pressed={on.has(width)} className="lb-pill" onClick={() => toggle(width)}>
                  {width}
                </button>
              ))}
            </div>
            <button
              type="button"
              className="lb-pill lb-pill-alone"
              aria-pressed={shown.layers}
              title="Read each frame's layers as it draws: what sits over what, and what shows through"
              onClick={() => go({ layers: !shown.layers })}
            >
              Layers
            </button>
          </div>
        ) : null}
        {themes.length > 1 ? (
          <div className="lb-segmented" role="radiogroup" aria-label="Theme">
            {themes.map((name) => (
              <button key={name} type="button" role="radio" aria-checked={name === theme} onClick={() => go({ theme: name })}>
                {name.charAt(0).toUpperCase() + name.slice(1)}
              </button>
            ))}
          </div>
        ) : null}
        {view === "state" ? <PanelToggle side="bottom" open={workspace.panel} act={act} /> : null}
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

export function EntryIcon({ kind }: { kind: Entry["kind"] }) {
  const common = { width: 12, height: 12, viewBox: "0 0 12 12", fill: "none", stroke: "currentColor", strokeWidth: 1.3, "aria-hidden": true } as const
  switch (kind) {
    case "flow":
      return (
        <svg {...common}>
          <circle cx="2.5" cy="6" r="1.5" />
          <circle cx="9.5" cy="6" r="1.5" />
          <path d="M4 6h4" />
        </svg>
      )
    case "matrix":
      return (
        <svg {...common}>
          <rect x="1.5" y="1.5" width="3.5" height="3.5" rx=".8" />
          <rect x="7" y="1.5" width="3.5" height="3.5" rx=".8" />
          <rect x="1.5" y="7" width="3.5" height="3.5" rx=".8" />
          <rect x="7" y="7" width="3.5" height="3.5" rx=".8" />
        </svg>
      )
    case "todo":
      return (
        <svg {...common} strokeDasharray="2 1.6">
          <rect x="1.5" y="1.5" width="9" height="9" rx="2" />
        </svg>
      )
    case "state":
      return (
        <svg {...common}>
          <rect x="1.5" y="1.5" width="9" height="9" rx="2" />
        </svg>
      )
  }
}

const entryCount = (entry: Entry) => (entry.kind === "flow" ? entry.steps.length : entry.kind === "matrix" ? entry.cells.length : undefined)

export function Sidebar({
  features,
  shown,
  go,
  current,
  inventory,
}: {
  features: readonly Loaded[]
  shown: Shown
  go: (next: Partial<Shown>) => void
  current?: string
  inventory?: Inventory
}) {
  const [byTag, setByTag] = useState(shown.route.view === "tag")
  const query = shown.query.trim().toLowerCase()
  const matches = (feature: Loaded) =>
    !query ||
    feature.feature.title.toLowerCase().includes(query) ||
    feature.entries.some((entry) => entry.name.toLowerCase().includes(query)) ||
    feature.states.some((state) => state.name.toLowerCase().includes(query) || state.tags.some((tag) => tag.toLowerCase().includes(query)))
  const shownFeatures = features.filter(matches)
  const tags = [...new Set(shownFeatures.flatMap((feature) => feature.states.flatMap((state) => state.tags)))].sort()
  const covered = useMemo(() => coverage(features, inventory), [features, inventory])
  const percent = covered.expected === 0 ? 100 : Math.floor((covered.mapped / covered.expected) * 100)
  const openState = shown.route.view === "state" ? shown.route.state : undefined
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
              aria-current={open && shown.route.view === "feature" ? "page" : undefined}
              aria-expanded={open}
              style={{ paddingLeft: 8 + depth * 12 }}
              onClick={() => go({ route: { view: "feature", feature: feature.id } })}
            >
              <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.3" aria-hidden="true">
                <rect x="1.5" y="2.5" width="11" height="9" rx="2" />
                <path d="M1.5 5.5h11" />
              </svg>
              <span>{feature.feature.title.split("/").at(-1)}</span>
              <span className="lb-count">{feature.entries.length}</span>
            </button>
            {open ? (
              <div className="lb-states" style={{ paddingLeft: 26 + depth * 12 }}>
                {feature.entries.map((entry) => {
                  const first = entry.kind === "state" ? entry.state : entry.kind === "flow" ? entry.steps[0] : entry.kind === "matrix" ? entry.cells[0] : undefined
                  const inside =
                    openState !== undefined &&
                    (entry.kind === "state" ? entry.state.id === openState : entry.kind === "flow" ? entry.steps.some((step) => step.id === openState) : entry.kind === "matrix" ? entry.cells.some((cell) => cell.id === openState) : false)
                  const children = entry.kind === "flow" ? entry.steps : entry.kind === "matrix" ? entry.cells : []
                  return (
                    <div key={entry.id} className="lb-entry">
                      <button
                        type="button"
                        className="lb-state-link"
                        data-kind={entry.kind}
                        data-inside={(inside && children.length > 0) || undefined}
                        aria-current={inside && children.length === 0 ? "page" : undefined}
                        disabled={!first}
                        onClick={() => first && go({ route: { view: "state", state: first.id } })}
                      >
                        <EntryIcon kind={entry.kind} />
                        <span>{entry.name}</span>
                        {entryCount(entry) !== undefined ? <span className="lb-count">{entryCount(entry)}</span> : null}
                      </button>
                      {children.length > 0 ? (
                        <div className="lb-entry-states">
                          {children.map((child, index) => (
                            <button
                              key={child.id}
                              type="button"
                              className="lb-state-link lb-child-link"
                              aria-current={child.id === openState ? "page" : undefined}
                              title={child.name}
                              onClick={() => go({ route: { view: "state", state: child.id } })}
                            >
                              {entry.kind === "flow" ? <span className="lb-child-number">{index + 1}</span> : <i className="lb-child-dot" />}
                              <span>{child.name}</span>
                            </button>
                          ))}
                        </div>
                      ) : null}
                    </div>
                  )
                })}
              </div>
            ) : null}
          </div>
        )
      })}
    </div>
  )
  return (
    <nav className="lb-side" aria-label="Features">
      <button
        type="button"
        className="lb-coverage-link"
        aria-current={shown.route.view === "coverage" ? "page" : undefined}
        onClick={() => go({ route: { view: "coverage" } })}
      >
        <span>Coverage</span>
        <span className="lb-meter" aria-hidden="true">
          <i style={{ transform: `scaleX(${percent / 100})` }} />
        </span>
        <span className="lb-count">{percent}%</span>
      </button>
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
              <span className="lb-count">{shownFeatures.reduce((sum, feature) => sum + feature.states.filter((state) => state.tags.includes(tag)).length, 0)}</span>
            </button>
          ))}
        </div>
      ) : (
        renderNode(tree(shownFeatures), 0)
      )}
    </nav>
  )
}
