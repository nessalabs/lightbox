import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from "react"
import type { Setup } from "../index"
import { EntryIcon } from "./chrome"
import { Frame, type Settled } from "./frame"
import { arrange, restore, save, type Arrangement, type ArrangeEvent, type Offset } from "./arrange"
import { layerChange, type Layers } from "./layers"
import type { Entry, Loaded, LoadedState } from "./model"
import type { Shown } from "./route"

type Go = (next: Partial<Shown>) => void

interface Shared {
  readonly setup: Setup
  readonly theme: string
  readonly widths?: readonly number[]
  readonly layers: boolean
  readonly go: Go
  /** Frames draw near the viewport only: true in the gallery, false on a sheet the CLI captures. */
  readonly lazy: boolean
  readonly note: (settled: Settled) => void
  /** Where frames were dragged to, and how to move them; absent on a sheet the CLI captures. */
  readonly arranged?: { readonly at: Arrangement; readonly act: (event: ArrangeEvent) => void }
}

/** A page's arrangement, kept in the browser under `name` between visits. */
function useArrangement(name: string) {
  const storage = `lightbox:arrange:${name}`
  const [at, setAt] = useState<Arrangement>(() => restore(localStorage.getItem(storage)))
  useEffect(() => setAt(restore(localStorage.getItem(storage))), [storage])
  const act = (event: ArrangeEvent) =>
    setAt((was) => {
      const next = arrange(was, event)
      if (next !== was) {
        if (Object.keys(next).length === 0) localStorage.removeItem(storage)
        else localStorage.setItem(storage, save(next))
      }
      return next
    })
  return { at, act }
}

const none: Offset = { x: 0, y: 0 }

/**
 * One frame you can drag by its caption and open with the button that shows
 * on hover (or a double-click on the caption). The drag moves the element
 * directly, a frame at a time; only where it ends goes to the arrangement.
 */
function Movable({ id, state, shared, children }: { id: string; state: LoadedState; shared: Shared; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null)
  const arranged = shared.arranged
  const at = arranged?.at[id] ?? none
  const open = () => shared.go({ route: { view: "state", state: state.id } })
  if (!arranged) return <>{children}</>
  const start = (event: ReactPointerEvent<HTMLDivElement>) => {
    const target = event.target as Element
    if (event.button !== 0 || !target.closest(".lb-frame-caption") || target.closest("button, a")) return
    const element = box.current
    if (!element) return
    event.preventDefault()
    const from = { x: event.clientX, y: event.clientY }
    let by = { x: 0, y: 0 }
    let moving = false
    let frame = 0
    element.setPointerCapture(event.pointerId)
    const move = (next: PointerEvent) => {
      by = { x: next.clientX - from.x, y: next.clientY - from.y }
      if (!moving) {
        if (Math.hypot(by.x, by.y) < 4) return
        moving = true
        element.dataset.moving = ""
        document.documentElement.dataset.lightboxDragging = "move"
      }
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => (element.style.translate = `${at.x + by.x}px ${at.y + by.y}px`))
    }
    const end = () => {
      element.removeEventListener("pointermove", move)
      element.removeEventListener("pointerup", end)
      element.removeEventListener("pointercancel", end)
      element.removeEventListener("lostpointercapture", end)
      cancelAnimationFrame(frame)
      if (!moving) return
      delete element.dataset.moving
      delete document.documentElement.dataset.lightboxDragging
      arranged.act({ kind: "moved", key: id, by })
    }
    element.addEventListener("pointermove", move)
    element.addEventListener("pointerup", end)
    element.addEventListener("pointercancel", end)
    element.addEventListener("lostpointercapture", end)
  }
  return (
    <div
      ref={box}
      className="lb-movable"
      data-moved={at !== none || undefined}
      style={at === none ? undefined : { translate: `${at.x}px ${at.y}px` }}
      onPointerDown={start}
      onDoubleClick={(event) => {
        if ((event.target as Element).closest(".lb-frame-caption")) open()
      }}
    >
      {children}
      <div className="lb-movable-actions">
        {at !== none ? (
          <button type="button" title="Put it back in place" onClick={() => arranged.act({ kind: "put-back", key: id })}>
            Put back
          </button>
        ) : null}
        <button type="button" className="lb-movable-open" title="Open it live (or double-click its caption)" onClick={open}>
          Open
          <svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth="1.4" aria-hidden="true">
            <path d="M3.5 1.5H8.5V6.5M8.5 1.5L1.5 8.5" />
          </svg>
        </button>
      </div>
    </div>
  )
}

const shownWidths = (state: LoadedState, widths?: readonly number[]) => {
  const kept = state.widths.filter((width) => !widths || widths.includes(width))
  return kept.length > 0 ? kept : [state.widths[0]]
}

function useTally() {
  const [tally, setTally] = useState({ drawn: 0, failed: 0 })
  const seen = useRef(new Set<string>())
  const begun = useRef(performance.now())
  const [last, setLast] = useState<number>()
  const note = (settled: Settled) => {
    const key = `${settled.id}@${settled.width}`
    if (seen.current.has(key)) return
    seen.current.add(key)
    setLast(Math.round(performance.now() - begun.current))
    setTally((was) => (settled.status.kind === "failed" ? { ...was, failed: was.failed + 1 } : { ...was, drawn: was.drawn + 1 }))
  }
  return { tally, last, note }
}

function Head({
  path,
  title,
  about,
  file,
  tally,
  arranged,
}: {
  path?: string
  title: string
  about?: string
  file?: string
  tally: { drawn: number; failed: number }
  arranged?: Shared["arranged"]
}) {
  const moved = arranged ? Object.keys(arranged.at).length : 0
  return (
    <div className="lb-head">
      <div className="lb-head-words">
        <div className="lb-head-title">
          {path ? <span className="lb-path">{path}</span> : null}
          <h1 title={file?.replace(/^\//, "")}>{title}</h1>
        </div>
        {about ? (
          <p className="lb-about" title={about}>
            {about}
          </p>
        ) : null}
      </div>
      <div className="lb-head-status">
        {tally.failed > 0 ? (
          <span>
            <i className="lb-dot" data-tone="bad" />
            {tally.failed} failed
          </span>
        ) : null}
        {moved > 0 ? (
          <button type="button" className="lb-link" title="Put every moved frame back in place" onClick={() => arranged?.act({ kind: "reset" })}>
            Reset layout
          </button>
        ) : null}
      </div>
    </div>
  )
}

/** A feature's page: every entry it declares, in order. */
export function Entries({
  feature,
  setup,
  theme,
  widths,
  layers,
  loadMs,
  go,
}: {
  feature: Loaded
  setup: Setup
  theme: string
  widths?: readonly number[]
  layers: boolean
  loadMs: number
  go: Go
}) {
  const { tally, note } = useTally()
  const arranged = useArrangement(`feature:${feature.id}`)
  const shared: Shared = { setup, theme, widths, layers, go, lazy: true, note, arranged }
  return (
    <>
      <Head
        path={feature.feature.title.split("/").slice(0, -1).join(" / ")}
        title={feature.feature.title.split("/").at(-1)!}
        about={feature.feature.about}
        file={feature.file}
        tally={tally}
        arranged={arranged}
      />
      <div className="lb-rows">
        {feature.entries.map((entry) => (
          <EntryRow key={entry.id} entry={entry} feature={feature} shared={shared} />
        ))}
      </div>
    </>
  )
}

export function TagRows({
  tag,
  features,
  setup,
  theme,
  widths,
  layers,
  go,
}: {
  tag: string
  features: readonly Loaded[]
  setup: Setup
  theme: string
  widths?: readonly number[]
  layers: boolean
  go: Go
}) {
  const { tally, note } = useTally()
  const arranged = useArrangement(`tag:${tag}`)
  const shared: Shared = { setup, theme, widths, layers, go, lazy: true, note, arranged }
  const rows = features.flatMap((feature) =>
    feature.entries
      .filter((entry) => entry.kind !== "todo" && (entry.kind === "state" ? entry.state.tags : entry.tags).includes(tag))
      .map((entry) => ({ feature, entry })),
  )
  return (
    <>
      <Head path="Tag" title={`#${tag}`} tally={tally} arranged={arranged} />
      <div className="lb-rows">
        {rows.map(({ feature, entry }) => (
          <EntryRow key={entry.id} entry={entry} feature={feature} shared={shared} from={feature.feature.title} />
        ))}
      </div>
    </>
  )
}

export function EntryRow({ entry, feature, shared, from }: { entry: Entry; feature: Loaded; shared: Shared; from?: string }) {
  switch (entry.kind) {
    case "state":
      return <StateRow entry={entry} feature={feature} shared={shared} from={from} />
    case "flow":
      return <FlowRow entry={entry} feature={feature} shared={shared} from={from} />
    case "matrix":
      return <MatrixRow entry={entry} feature={feature} shared={shared} from={from} />
    case "todo":
      return (
        <section className="lb-row lb-row-todo">
          <div className="lb-row-head">
            <EntryIcon kind="todo" />
            <span className="lb-row-name">{entry.name}</span>
            <span className="lb-muted">Not drawn yet{entry.note ? `: ${entry.note}` : ""}</span>
          </div>
        </section>
      )
  }
}

function RowHead({ entry, shared, from, first, extra }: { entry: Entry; shared: Shared; from?: string; first?: LoadedState; extra?: ReactNode }) {
  const tags = entry.kind === "state" ? entry.state.tags : entry.kind === "todo" ? [] : entry.tags
  return (
    <div className="lb-row-head">
      <EntryIcon kind={entry.kind} />
      <span className="lb-row-name">{entry.name}</span>
      {from ? <span className="lb-muted">{from}</span> : null}
      {extra}
      {tags.map((tag) =>
        shared.lazy ? (
          <button key={tag} type="button" className="lb-tag" onClick={() => shared.go({ route: { view: "tag", tag } })}>
            {tag}
          </button>
        ) : (
          <span key={tag} className="lb-tag">
            {tag}
          </span>
        ),
      )}
      {first && shared.lazy ? (
        <button type="button" className="lb-link" onClick={() => shared.go({ route: { view: "state", state: first.id } })}>
          {entry.kind === "flow" ? "Walk through" : "Open live"}
        </button>
      ) : null}
    </div>
  )
}

function LayerNote({ layers }: { layers?: Layers }) {
  if (!layers) return null
  return (
    <span className="lb-layer-note" data-bad={layers.issues.length > 0 || undefined} title={layers.issues.map((issue) => issue.said).join("\n")}>
      {layers.layers.length} layers{layers.issues.length ? ` · ${layers.issues.length} issue${layers.issues.length > 1 ? "s" : ""}` : ""}
    </span>
  )
}

function useLayersBy() {
  const [byKey, setByKey] = useState<Record<string, Layers>>({})
  return {
    byKey,
    keep: (settled: Settled) => {
      const layers = settled.layers
      if (layers) setByKey((was) => ({ ...was, [`${settled.id}@${settled.width}`]: layers }))
    },
  }
}

function StateRow({ entry, feature, shared, from }: { entry: Extract<Entry, { kind: "state" }>; feature: Loaded; shared: Shared; from?: string }) {
  const { byKey, keep } = useLayersBy()
  return (
    <section className="lb-row">
      <RowHead entry={entry} shared={shared} from={from} first={entry.state} />
      <div className="lb-frames">
        {shownWidths(entry.state, shared.widths).map((width) => (
          <Movable key={width} id={`${entry.state.id}@${width}`} state={entry.state} shared={shared}>
          <Frame
            state={entry.state}
            feature={feature.feature}
            setup={shared.setup}
            width={width}
            theme={shared.theme}
            lazy={shared.lazy}
            layers={shared.layers}
            caption={
              <>
                {width} px <LayerNote layers={byKey[`${entry.state.id}@${width}`]} />
              </>
            }
            onSettled={(settled) => {
              keep(settled)
              shared.note(settled)
            }}
          />
          </Movable>
        ))}
      </div>
    </section>
  )
}

/** A flow as a strip: each step its own frame, numbered, with what opened and closed since the step before. */
function FlowRow({ entry, feature, shared, from }: { entry: Extract<Entry, { kind: "flow" }>; feature: Loaded; shared: Shared; from?: string }) {
  const { byKey, keep } = useLayersBy()
  if (entry.steps.length === 0)
    return (
      <section className="lb-row lb-row-todo">
        <RowHead entry={entry} shared={shared} from={from} extra={<span className="lb-muted">No steps yet</span>} />
      </section>
    )
  const width = shownWidths(entry.steps[0], shared.widths)[0]
  return (
    <section className="lb-row lb-row-flow">
      <RowHead
        entry={entry}
        shared={shared}
        from={from}
        first={entry.steps[0]}
        extra={<span className="lb-muted">{entry.steps.length} steps{entry.steps[0].page ? " · whole page" : ""}</span>}
      />
      <ol className="lb-steps">
        {entry.steps.map((step, index) => {
          const now = byKey[`${step.id}@${width}`]
          const before = index > 0 ? byKey[`${entry.steps[index - 1].id}@${width}`] : undefined
          const change = now && before ? layerChange(before.layers, now.layers) : undefined
          return (
            <li key={step.id} className="lb-step">
              <Movable id={`${step.id}@${width}`} state={step} shared={shared}>
              <Frame
                state={step}
                feature={feature.feature}
                setup={shared.setup}
                width={width}
                theme={shared.theme}
                lazy={shared.lazy}
                layers={shared.layers}
                scale={shared.lazy ? 0.4 : undefined}
                caption={
                  <>
                    <span className="lb-step-number">{index + 1}</span>
                    {shared.lazy ? (
                      <button type="button" className="lb-step-name" onClick={() => shared.go({ route: { view: "state", state: step.id } })}>
                        {step.name}
                      </button>
                    ) : (
                      <span className="lb-step-name">{step.name}</span>
                    )}
                    <LayerNote layers={now} />
                    {change && (change.opened.length || change.closed.length) ? (
                      <span className="lb-layer-change">
                        {change.opened.map((name) => `+ ${name}`).concat(change.closed.map((name) => `− ${name}`)).join("  ")}
                      </span>
                    ) : null}
                  </>
                }
                onSettled={(settled) => {
                  keep(settled)
                  shared.note(settled)
                }}
              />
              </Movable>
            </li>
          )
        })}
      </ol>
    </section>
  )
}

/** A matrix as a grid: the last axis across, every combination of the others down. */
function MatrixRow({ entry, feature, shared, from }: { entry: Extract<Entry, { kind: "matrix" }>; feature: Loaded; shared: Shared; from?: string }) {
  const across = entry.axes.at(-1)
  const columns = across ? across.values.length : 1
  if (entry.cells.length === 0) return null
  const width = shownWidths(entry.cells[0], shared.widths)[0]
  const down = entry.axes.slice(0, -1)
  return (
    <section className="lb-row lb-row-matrix">
      <RowHead entry={entry} shared={shared} from={from} first={entry.cells[0]} extra={entry.axes.length > 1 ? <span className="lb-muted">{entry.axes.map((axis) => axis.name).join(" × ")}</span> : undefined} />
      {down.length === 0 ? (
        <div className="lb-frames">
          {entry.cells.map((cell) => {
            const part = cell.part?.kind === "cell" ? cell.part.values : {}
            return (
              <Movable key={cell.id} id={`${cell.id}@${width}`} state={cell} shared={shared}>
              <Frame
                state={cell}
                feature={feature.feature}
                setup={shared.setup}
                width={width}
                theme={shared.theme}
                lazy={shared.lazy}
                layers={shared.layers}
                caption={across ? `${across.name}: ${part[across.name]}` : null}
                scale={cell.page && shared.lazy ? 0.4 : undefined}
                onSettled={shared.note}
              />
              </Movable>
            )
          })}
        </div>
      ) : (
      <div className="lb-matrix" style={{ gridTemplateColumns: `auto repeat(${columns}, max-content)` }}>
        <span />
        {(across?.values ?? [""]).map((value) => (
          <span key={value} className="lb-matrix-axis">
            {across ? `${across.name}: ${value}` : ""}
          </span>
        ))}
        {entry.cells.map((cell, index) => {
          const part = cell.part?.kind === "cell" ? cell.part.values : {}
          const rowStart = index % columns === 0
          return [
            rowStart ? (
              <span key={`${cell.id}-label`} className="lb-matrix-axis lb-matrix-down">
                {down.map((axis) => `${axis.name}: ${part[axis.name]}`).join(" · ")}
              </span>
            ) : null,
            <Movable key={cell.id} id={`${cell.id}@${width}`} state={cell} shared={shared}>
            <Frame
              state={cell}
              feature={feature.feature}
              setup={shared.setup}
              width={width}
              theme={shared.theme}
              lazy={shared.lazy}
              layers={shared.layers}
              caption={null}
              scale={cell.page && shared.lazy ? 0.4 : undefined}
              onSettled={shared.note}
            />
            </Movable>,
          ]
        })}
      </div>
      )}
    </section>
  )
}
