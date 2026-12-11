import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react"
import { createPortal } from "react-dom"
import { createRoot } from "react-dom/client"
import type { Setup } from "../index"
import { Frame, componentBoxes, componentInstances, ownerOf, type Settled, type UsedComponent } from "./frame"
import { between, readBreakpoints, type Breakpoint } from "./breakpoints"
import { gaps, grow, negate, px, type Rect, type Sides } from "./inspect"
import { Menu, MenuItem, MenuLabel } from "./menu"
import { layerChange, readLayers, type Layer, type Layers } from "./layers"
import { defaultWidths, type Loaded, type LoadedState } from "./model"
import type { Shown } from "./route"
import { fitScale, opened, tabs, typing, zoomLevels, type Tab, type Workspace, type WorkspaceEvent } from "./workspace"

const stagePad = 40

/**
 * Dragging the panel's top edge. Like the frame's edge, the grip captures the
 * pointer so a release anywhere ends it, and the panel never grows past the
 * window less room for the bars and some canvas.
 */
function dragPanel(event: ReactPointerEvent<HTMLDivElement>, from: number, act: (event: WorkspaceEvent) => void) {
  if (event.button !== 0) return
  event.preventDefault()
  const grip = event.currentTarget
  const pointer = event.pointerId
  const startY = event.clientY
  grip.setPointerCapture(pointer)
  document.documentElement.dataset.lightboxDragging = "row"
  const move = (moved: PointerEvent) => {
    if (moved.pointerId !== pointer) return
    act({ kind: "panel-height", height: Math.min(innerHeight - 220, from - (moved.clientY - startY)) })
  }
  const end = (ended: PointerEvent) => {
    if (ended.pointerId !== pointer) return
    grip.removeEventListener("pointermove", move)
    grip.removeEventListener("pointerup", end)
    grip.removeEventListener("pointercancel", end)
    grip.removeEventListener("lostpointercapture", end)
    if (grip.hasPointerCapture(pointer)) grip.releasePointerCapture(pointer)
    delete document.documentElement.dataset.lightboxDragging
  }
  grip.addEventListener("pointermove", move)
  grip.addEventListener("pointerup", end)
  grip.addEventListener("pointercancel", end)
  grip.addEventListener("lostpointercapture", end)
}

const speeds = [1, 0.5, 0.25, 0.1] as const

/** Which breakpoint range a width sits in, as the breakpoints menu's label. */
function rangeLabel(breakpoints: readonly Breakpoint[], width: number): string {
  const { from, to } = between(breakpoints, width)
  return from && to ? `${from.width}–${to.width - 1}` : from ? `≥ ${from.width}` : to ? `< ${to.width}` : "Breakpoints"
}
type Speed = (typeof speeds)[number]

/** The motion running inside a state: every animation and transition under its root, in whichever document the state lives. */
function motionUnder(root: HTMLElement): Animation[] {
  return root.ownerDocument.getAnimations().filter((animation) => {
    const target = (animation.effect as KeyframeEffect | null)?.target
    return !!target && (root.ownerDocument !== document || root.contains(target))
  })
}

const tabNames: Record<Tab, string> = { layers: "Layers", components: "Components", checks: "Checks", details: "Details" }

type Go = (next: Partial<Shown>) => void

/** The state's siblings in its flow or matrix, so the live view can step through them. */
function siblings(feature: Loaded, state: LoadedState): readonly LoadedState[] {
  if (!state.part) return []
  return feature.states.filter((each) => each.part?.entry === state.part!.entry)
}

/** One state, live: the real component on a canvas you zoom, with its checks, components and layers in an inspector beside it. */
export function Live({
  feature,
  state,
  setup,
  theme,
  go,
  workspace,
  act,
}: {
  feature: Loaded
  state: LoadedState
  setup: Setup
  theme: string
  go: Go
  workspace: Workspace
  act: (event: WorkspaceEvent) => void
}) {
  const [width, setWidth] = useState(state.widths[Math.min(1, state.widths.length - 1)] ?? defaultWidths[1])
  const [round, setRound] = useState(0)
  const [result, setResult] = useState<Settled>()
  const [layers, setLayers] = useState<Layers>()
  const [before, setBefore] = useState<Layers>()
  const [lit, setLit] = useState<number>()
  const [inspecting, setInspecting] = useState(false)
  const [hovered, setHovered] = useState<Element>()
  const [selected, setSelected] = useState<Element>()
  /** The element isolated: the state shows only it, and Inspect, Layers and Components only look inside it. */
  const [scope, setScope] = useState<Element>()
  const [picked, setPicked] = useState<UsedComponent>()
  const [peeked, setPeeked] = useState<UsedComponent>()
  const same = (a?: UsedComponent, b?: UsedComponent) => !!a && !!b && a.name === b.name && a.file === b.file
  const marked = peeked ?? picked
  const [onScreenOnly, setOnScreenOnly] = useState(true)
  useEffect(() => {
    setPicked(undefined)
    setPeeked(undefined)
    setHovered(undefined)
    setSelected(undefined)
    setScope(undefined)
  }, [state.id, round])
  const [copied, setCopied] = useState(false)
  const [filter, setFilter] = useState("")
  const [speed, setSpeed] = useState<Speed>(1)
  const inspectingRef = useRef(inspecting)
  inspectingRef.current = inspecting
  const selectedRef = useRef(selected)
  selectedRef.current = selected
  const toggleInspect = () => {
    setInspecting((was) => !was)
    setHovered(undefined)
    setSelected(undefined)
    setScope(undefined)
  }
  const scopeRef = useRef(scope)
  scopeRef.current = scope
  // Isolate the selection; again on the isolated element itself, show everything.
  const isolate = () => {
    const picked = selectedRef.current
    if (picked && picked !== scopeRef.current) setScope(picked)
    else setScope(undefined)
  }
  // Isolating hides everything in the state but the selected element, in
  // place: it keeps its real size, styles and data, and the rest of the page
  // only stops painting (visibility), so nothing moves.
  useEffect(() => {
    const at = root.current
    if (!scope || !at || !scope.isConnected) return
    const page = at.ownerDocument
    if (!page.getElementById("lb-isolate-style")) {
      const style = page.createElement("style")
      style.id = "lb-isolate-style"
      style.textContent =
        // Hide only the way down to the element and what branches off it; the
        // element itself is made visible and its insides keep their own rules
        // (a measuring copy the app hides stays hidden).
        "[data-lb-isolating] [data-lb-path], [data-lb-path] > :not([data-lb-path], [data-lb-solo]) { visibility: hidden !important; }" +
        "[data-lb-isolating] [data-lb-solo] { visibility: visible !important; }" +
        "[data-lb-isolating] { background: transparent !important; }"
      page.head.append(style)
    }
    const holder = page === document ? at : page.documentElement
    holder.setAttribute("data-lb-isolating", "")
    scope.setAttribute("data-lb-solo", "")
    const path: Element[] = []
    for (let up = scope.parentElement; up && up !== holder; up = up.parentElement) path.push(up)
    if (holder !== page.documentElement) path.push(holder)
    else if (page.body) path.push(page.body)
    for (const each of path) each.setAttribute("data-lb-path", "")
    // Fit now means fitting the isolated element (see `fitted`).
    act({ kind: "zoom", zoom: "fit" })
    return () => {
      holder.removeAttribute("data-lb-isolating")
      scope.removeAttribute("data-lb-solo")
      for (const each of path) each.removeAttribute("data-lb-path")
      act({ kind: "zoom", zoom: "fit" })
    }
    // Only a new scope zooms; the zoom it sets must not undo it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scope])
  const replay = () => {
    setLayers(undefined)
    setResult(undefined)
    setRound((n) => n + 1)
  }
  const [comparing, setComparing] = useState(false)
  const [content, setContent] = useState({ width: 0, height: 0 })
  const [shownWidth, setShownWidth] = useState(width)
  const [room, setRoom] = useState({ width: 0, height: 0 })
  const stopComparing = useRef<(() => void) | null>(null)
  useEffect(() => () => stopComparing.current?.(), [])
  const root = useRef<HTMLElement | null>(null)
  const stage = useRef<HTMLDivElement>(null)
  const board = useRef<HTMLDivElement>(null)
  const family = siblings(feature, state)
  const at = family.indexOf(state)
  const stepPart = state.part?.kind === "step" ? state.part : undefined
  const [held, setHeld] = useState<number>()
  // Isolated, Fit sizes to the element (up to 200%, so a small one is readable) instead of the whole state.
  const [scopeSize, setScopeSize] = useState<{ width: number; height: number }>()
  useEffect(() => {
    setScopeSize(undefined)
    if (!(scope instanceof (scope?.ownerDocument.defaultView ?? window).HTMLElement)) return
    const element = scope as HTMLElement
    const measure = () => setScopeSize({ width: element.offsetWidth, height: element.offsetHeight })
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [scope])
  const fitted =
    workspace.zoom !== "fit"
      ? workspace.zoom
      : scope && scopeSize
        ? Math.max(0.05, Math.min(2, room.width / Math.max(1, scopeSize.width), room.height / Math.max(1, scopeSize.height)))
        : fitScale(content, room)
  // While the frame's edge is dragged the zoom holds still, so the edge stays under the pointer; fit catches up on release.
  const scale = held ?? fitted
  // Keep the isolated element in the middle of the stage whenever it or the zoom changes.
  useEffect(() => {
    if (!scope) return
    const frame = requestAnimationFrame(() => {
      const shell = stage.current
      if (!shell || !scope.isConnected) return
      const page = scope.ownerDocument
      const now = scope.getBoundingClientRect()
      const outer = page === document ? { x: 0, y: 0 } : (page.defaultView?.frameElement?.getBoundingClientRect() ?? { x: 0, y: 0 })
      const zoom = page === document ? 1 : scale
      const middle = { x: outer.x + (now.x + now.width / 2) * zoom, y: outer.y + (now.y + now.height / 2) * zoom }
      const view = shell.getBoundingClientRect()
      shell.scrollBy({ left: middle.x - (view.x + view.width / 2), top: middle.y - (view.y + view.height / 2) })
    })
    return () => cancelAnimationFrame(frame)
  }, [scope, scale])
  useEffect(() => {
    const element = stage.current
    if (!element) return
    const observer = new ResizeObserver(() => setRoom({ width: element.clientWidth - 2 * stagePad, height: element.clientHeight - 2 * stagePad - 24 - 28 }))
    observer.observe(element)
    return () => observer.disconnect()
  }, [])
  useEffect(() => {
    const element = board.current
    if (!element) return
    const observer = new ResizeObserver(() => {
      setContent({ width: element.offsetWidth, height: element.offsetHeight })
      const canvas = element.querySelector<HTMLElement>("[data-lightbox-canvas]")
      if (canvas) setShownWidth(canvas.offsetWidth)
    })
    observer.observe(element)
    return () => observer.disconnect()
  }, [])
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey || typing()) return
      if (event.key === "ArrowRight" && at >= 0 && family[at + 1]) go({ route: { view: "state", state: family[at + 1].id } })
      else if (event.key === "ArrowLeft" && at > 0) go({ route: { view: "state", state: family[at - 1].id } })
      else if (event.key === "=" || event.key === "+") act({ kind: "zoom-in", from: scale })
      else if (event.key === "-") act({ kind: "zoom-out", from: scale })
      else if (event.key === "r" || event.key === "R") replay()
      else if (event.key === "i" || event.key === "I") toggleInspect()
      else if ((event.key === "ArrowUp" || event.key === "ArrowDown") && inspectingRef.current && selectedRef.current) {
        event.preventDefault()
        const at = selectedRef.current
        const next = event.key === "ArrowUp" ? at.parentElement : at.firstElementChild
        const within = scopeRef.current ?? root.current
        if (next && within?.contains(next)) setSelected(next)
      } else if ((event.key === "o" || event.key === "O") && inspectingRef.current && selectedRef.current) {
        isolate()
      } else if (event.key === "Escape" && inspectingRef.current) {
        if (scopeRef.current) setScope(undefined)
        else if (selectedRef.current) setSelected(undefined)
        else toggleInspect()
      }
      else if (event.shiftKey && event.code === "Digit1") act({ kind: "zoom", zoom: "fit" })
      else if (event.shiftKey && event.code === "Digit0") act({ kind: "zoom", zoom: 1 })
      else if (!event.shiftKey) {
        const index = Number(event.key) - 1
        if (state.widths[index]) setWidth(state.widths[index])
      }
    }
    addEventListener("keydown", key)
    return () => removeEventListener("keydown", key)
  }, [state.widths, family, at, go, act, scale])
  useEffect(() => {
    let frame = 0
    const apply = () => {
      const at = root.current
      if (at) for (const animation of motionUnder(at)) if (animation.playbackRate !== speed) animation.playbackRate = speed
      if (speed !== 1) frame = requestAnimationFrame(apply)
    }
    apply()
    return () => cancelAnimationFrame(frame)
  }, [speed, round])
  const reading = useRef(0)
  // Set again on mount: a strict-mode remount runs the cleanup once first.
  useEffect(() => {
    reading.current = 0
    return () => void (reading.current = -1)
  }, [])
  const read = () => {
    const at = (scopeRef.current as HTMLElement | undefined) ?? root.current
    if (!at || reading.current < 0) return
    const ticket = ++reading.current
    void readLayers(at, setup.layers).then((read) => {
      if (reading.current !== ticket || ((scopeRef.current as HTMLElement | undefined) ?? root.current) !== at) return
      const own = at === root.current ? undefined : (ownerOf(at)?.name ?? `<${at.tagName.toLowerCase()}>`)
      setLayers(own ? { ...read, layers: read.layers.map((layer, index) => (index === 0 ? { ...layer, name: own } : layer)) } : read)
    })
  }
  const link = `${location.origin}${location.pathname}?state=${state.id}&theme=${theme}`
  const path = feature.feature.title.split("/")
  const change = layers && before ? layerChange(before.layers, layers.layers) : undefined
  const file = feature.file.replace(/^\//, "")
  // How many times each component is drawn on screen. Counted when the
  // Components tab shows, and again a moment later and whenever the pointer
  // comes back to the list, since a page can keep laying out after it settles.
  // In a scope, only what is drawn inside it counts, and components with nothing inside it are left out.
  const [drawnCounts, setDrawnCounts] = useState<Map<string, number>>()
  const [insideScope, setInsideScope] = useState<Set<string>>()
  const recount = () => {
    const at = root.current
    if (!result || !at || !at.isConnected) {
      setInsideScope(undefined)
      return setDrawnCounts(undefined)
    }
    const within = scopeRef.current
    setDrawnCounts(new Map(result.components.map((used) => [used.name + used.file, componentBoxes(at, used, within).length])))
    setInsideScope(
      within
        ? new Set(
            result.components
              .filter((used) => componentInstances(at, used).some((elements) => elements.length > 0 && elements.every((element) => within.contains(element))))
              .map((used) => used.name + used.file),
          )
        : undefined,
    )
  }
  useEffect(() => {
    if (!result) return
    read()
    recount()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scope])
  useEffect(() => {
    setDrawnCounts(undefined)
    if (!result || !workspace.panel || workspace.tab !== "components") return
    const frame = requestAnimationFrame(recount)
    const later = setTimeout(recount, 700)
    return () => {
      cancelAnimationFrame(frame)
      clearTimeout(later)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [result, workspace.panel, workspace.tab])
  const listed = result ? result.components.filter((used) => !insideScope || insideScope.has(used.name + used.file)) : []
  // The app's breakpoints, read from the state's own document once it is drawn.
  const [breakpoints, setBreakpoints] = useState<Breakpoint[]>()
  useEffect(() => {
    const at = root.current
    setBreakpoints(result && at?.isConnected ? readBreakpoints(at.ownerDocument) : undefined)
  }, [result])
  const media = breakpoints?.filter((each) => each.kind === "media") ?? []
  const containers = breakpoints?.filter((each) => each.kind === "container").length ?? 0
  const countOf = (used: UsedComponent) => drawnCounts?.get(used.name + used.file)
  return (
    <div className="lb-live">
      <div className="lb-live-bar">
        <button type="button" className="lb-icon-button" aria-label={`Back to ${path.at(-1)}`} title={`Back to ${path.at(-1)}`} onClick={() => go({ route: { view: "feature", feature: feature.id } })}>
          <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" aria-hidden="true">
            <path d="M10 3.5 5.5 8l4.5 4.5" />
          </svg>
        </button>
        <nav className="lb-crumbs" aria-label="Where this state is">
          <button type="button" onClick={() => go({ route: { view: "feature", feature: feature.id } })}>
            {path.join(" / ")}
          </button>
          {state.part ? <span>{state.part.entryName}</span> : null}
          <strong>{stepPart ? `${stepPart.index + 1}. ${state.name}` : state.name}</strong>
        </nav>
        <span className="lb-live-status" title={result?.status.kind === "failed" ? result.status.message : undefined}>
          <i className="lb-dot" data-tone={!result ? "wait" : result.status.kind === "failed" ? "bad" : "good"} />
          {!result ? "Drawing" : result.status.kind === "failed" ? "Failed" : `${result.status.ms} ms`}
        </span>
        <div className="lb-live-tools">
          {family.length > 1 ? (
            <div className="lb-stepper" role="group" aria-label="Siblings">
              <button type="button" className="lb-icon-button" disabled={at <= 0} onClick={() => go({ route: { view: "state", state: family[at - 1].id } })} aria-label="Previous" title="Previous (←)">
                <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
                  <path d="M10 3.5 5.5 8l4.5 4.5" />
                </svg>
              </button>
              <span>
                {at + 1} / {family.length}
              </span>
              <button type="button" className="lb-icon-button" disabled={at >= family.length - 1} onClick={() => go({ route: { view: "state", state: family[at + 1].id } })} aria-label="Next" title="Next (→)">
                <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
                  <path d="M6 3.5 10.5 8 6 12.5" />
                </svg>
              </button>
            </div>
          ) : null}
          <div className="lb-pills" role="group" aria-label="Width">
            {state.widths.map((each, index) => (
              <button key={each} type="button" className="lb-pill" aria-pressed={each === width} title={`${each} px (${index + 1})`} onClick={() => setWidth(each)}>
                {each}
              </button>
            ))}
          </div>
          {media.length > 0 ? (
            <Menu label={rangeLabel(media, shownWidth)} title="The app's breakpoints: the widths where its media queries change. Pick one to draw the state there.">
              <MenuLabel>Breakpoints in the app's CSS</MenuLabel>
              {media.map((each) => (
                <MenuItem key={each.width} kind="radio" checked={shownWidth === each.width} onPick={() => setWidth(each.width)}>
                  <span className="lb-breakpoint" title={each.said}>
                    {each.width} px
                  </span>
                </MenuItem>
              ))}
              {!state.page ? <MenuLabel>Media queries follow the window, so only whole-page states change at these widths.</MenuLabel> : null}
              {containers > 0 ? (
                <MenuLabel>
                  Also {containers} container query width{containers > 1 ? "s" : ""}, which follow each container's own width.
                </MenuLabel>
              ) : null}
            </Menu>
          ) : null}
          {scope ? (
            <button type="button" className="lb-scope-chip" title="Show everything again (Esc)" onClick={() => setScope(undefined)}>
              Inside <b>{ownerOf(scope)?.name ?? `<${scope.tagName.toLowerCase()}>`}</b>
              <svg width="10" height="10" viewBox="0 0 10 10" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
                <path d="M2 2l6 6M8 2l-6 6" />
              </svg>
            </button>
          ) : null}
          <button
            type="button"
            className="lb-icon-button lb-inspect-toggle"
            aria-pressed={inspecting}
            aria-label="Inspect"
            title="Inspect: hover to see margin and padding, click to select, hover another to measure; ↑ selects the parent (I)"
            onClick={toggleInspect}
          >
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" aria-hidden="true">
              <path d="M3 2.5l9 4.2-3.8 1.4L6.8 12z" strokeLinejoin="round" />
              <path d="M2 14h3M2 14v-3M14 2h-3M14 2v3" opacity="0.6" />
            </svg>
          </button>
          <Menu label={speed === 1 ? "Speed" : `${speed}×`} title="Slow the state's motion down to watch it">
            <MenuLabel>Animation speed</MenuLabel>
            {speeds.map((each) => (
              <MenuItem key={each} kind="radio" checked={each === speed} onPick={() => setSpeed(each)}>
                {each === 1 ? "Normal" : `${each}×`}
              </MenuItem>
            ))}
          </Menu>
          <button
            type="button"
            className="lb-replay"
            title="Replay: draw the state again from the start and watch it move (R)"
            onClick={replay}
          >
            <svg width="12" height="12" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
              <path d="M4.5 2.8v10.4a.6.6 0 0 0 .9.5l8.2-5.2a.6.6 0 0 0 0-1L5.4 2.3a.6.6 0 0 0-.9.5Z" />
            </svg>
            Replay
          </button>
        </div>
      </div>
      <div className="lb-live-body">
        <div className="lb-stage-wrap">
        <div className="lb-stage" ref={stage}>
          <div className="lb-board" style={{ width: content.width * scale || undefined, height: content.height * scale + 28 || undefined }}>
            <div className="lb-board-label">
              <span>{state.name}</span>
              <span>{shownWidth} px</span>
              {result?.status.kind === "failed" ? <span className="lb-failed">failed</span> : null}
            </div>
            <div className="lb-board-scaled" ref={board} style={{ transform: `scale(${scale})` }}>
              <Frame
                key={round}
                state={state}
                feature={feature.feature}
                setup={setup}
                width={width}
                theme={theme}
                resizable
                layers
                caption={null}
                zoom={scale}
                onResizing={(resizing) => setHeld(resizing ? scale : undefined)}
                onRoot={(element) => (root.current = element)}
                onSettled={(settled) => {
                  setResult(settled)
                  setLayers(settled.layers)
                }}
              />
              {lit !== undefined && layers ? <Outline layer={layers.layers[lit]} root={(scope as HTMLElement | undefined) ?? root.current} board={board.current} scale={scale} /> : null}
              {marked && lit === undefined ? <Marks used={marked} root={root.current} board={board.current} scale={scale} /> : null}
              {inspecting ? (
                <Inspector
                  root={root.current}
                  board={board.current}
                  scale={scale}
                  hovered={hovered}
                  selected={selected}
                  scope={scope}
                  isolate={isolate}
                  hover={setHovered}
                  select={(element, keep) => setSelected(keep ? (element ?? selected) : element && element === selected ? undefined : element)}
                />
              ) : null}
            </div>
          </div>
        </div>
          <div className="lb-zoom" role="group" aria-label="Zoom">
            <button type="button" className="lb-icon-button" aria-label="Zoom out" title="Zoom out (−)" disabled={scale <= zoomLevels[0] + 1e-6} onClick={() => act({ kind: "zoom-out", from: scale })}>
              <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
                <path d="M3.5 8h9" />
              </svg>
            </button>
            <span className="lb-zoom-value">{Math.round(scale * 100)}%</span>
            <button type="button" className="lb-icon-button" aria-label="Zoom in" title="Zoom in (+)" disabled={scale >= zoomLevels.at(-1)! - 1e-6} onClick={() => act({ kind: "zoom-in", from: scale })}>
              <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
                <path d="M3.5 8h9M8 3.5v9" />
              </svg>
            </button>
            <i />
            <button type="button" className="lb-pill" aria-pressed={workspace.zoom === "fit"} title="Fit (⇧1)" onClick={() => act({ kind: "zoom", zoom: "fit" })}>
              Fit
            </button>
            <button type="button" className="lb-pill" aria-pressed={workspace.zoom === 1} title="Actual size (⇧0)" onClick={() => act({ kind: "zoom", zoom: 1 })}>
              100%
            </button>
          </div>
        </div>
        {(
          <section className="lb-panel" aria-label="Details" data-open={workspace.panel || undefined} style={workspace.panel ? { height: workspace.height } : undefined}>
            {workspace.panel ? (
              <div
                className="lb-panel-grip"
                role="separator"
                aria-orientation="horizontal"
                aria-label="Drag to resize the panel"
                title="Drag to resize, double-click to reset"
                onPointerDown={(event) => dragPanel(event, workspace.height, act)}
                onDoubleClick={() => act({ kind: "panel-height", height: opened.height })}
              />
            ) : null}
            <div className="lb-panel-tabs" role="tablist">
              {tabs.map((tab) => (
                <button key={tab} type="button" role="tab" aria-selected={workspace.panel && workspace.tab === tab} onClick={() => act(workspace.panel && workspace.tab === tab ? { kind: "toggle-panel" } : { kind: "tab", tab })}>
                  {tabNames[tab]}
                  {tab === "layers" && layers ? <span className="lb-count">{layers.layers.length}</span> : null}
                  {tab === "layers" && layers && layers.issues.length > 0 ? <i className="lb-dot" data-tone="bad" /> : null}
                  {tab === "components" && result ? <span className="lb-count">{listed.length}</span> : null}
                  {tab === "checks" && result ? <span className="lb-count">{result.checks.length}</span> : null}
                </button>
              ))}
              <button type="button" className="lb-icon-button lb-panel-close" aria-expanded={workspace.panel} aria-label={workspace.panel ? "Hide panel" : "Show panel"} title={workspace.panel ? "Hide panel (⌘J)" : "Show panel (⌘J)"} onClick={() => act({ kind: "toggle-panel" })}>
                <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
                  <path d={workspace.panel ? "M4 6l4 4 4-4" : "M4 10l4-4 4 4"} />
                </svg>
              </button>
            </div>
            {workspace.panel ? <div className="lb-panel-body" role="tabpanel">
              {workspace.tab === "layers" ? (
                !layers ? (
                  <p className="lb-muted lb-panel-empty">Layers are read once the state settles.</p>
                ) : (
                  <div className="lb-panel-split">
                    <div className="lb-panel-list">
                      <div className="lb-section-head">
                        {layers.issues.length > 0 ? (
                          <span className="lb-failed">
                            {layers.issues.length} issue{layers.issues.length > 1 ? "s" : ""}
                          </span>
                        ) : (
                          <span className="lb-muted">Nothing shows through, spills or ties. Read in {layers.ms} ms.</span>
                        )}
                        <button type="button" className="lb-icon-button lb-icon-small" aria-label="Read layers again" title="Read layers again" disabled={!result} onClick={read}>
                          <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
                            <path d="M13 8a5 5 0 1 1-1.6-3.7" />
                            <path d="M13 2.5v3h-3" />
                          </svg>
                        </button>
                      </div>
                      {layers.issues.length > 0 ? (
                        <ul className="lb-issues">
                          {layers.issues.map((issue, index) => (
                            <li key={index} data-kind={issue.kind}>
                              {issue.said}
                            </li>
                          ))}
                        </ul>
                      ) : null}
                      {stepPart && at > 0 ? (
                        <div className="lb-since">
                          {change ? (
                            <p className="lb-change">
                              <span className="lb-muted">Since step {at}:</span>
                              {change.opened.length === 0 && change.closed.length === 0 ? "Same layers." : null}
                              {change.opened.map((name, index) => (
                                <span key={`o${index}`} data-tone="good">
                                  + {name}
                                </span>
                              ))}
                              {change.closed.map((name, index) => (
                                <span key={`c${index}`} data-tone="muted">
                                  − {name}
                                </span>
                              ))}
                            </p>
                          ) : (
                            <button
                              type="button"
                              className="lb-button"
                              disabled={comparing}
                              onClick={() => {
                                setComparing(true)
                                stopComparing.current = readBefore(family[at - 1], feature, setup, theme, width, (layers) => {
                                  stopComparing.current = null
                                  setComparing(false)
                                  setBefore(layers)
                                })
                              }}
                            >
                              {comparing ? `Drawing step ${at}…` : `Compare layers with step ${at}`}
                            </button>
                          )}
                        </div>
                      ) : null}
                      <ol className="lb-layers" onPointerLeave={() => setLit(undefined)}>
                        {[...layers.layers].reverse().map((layer) => (
                          <li
                            key={layer.index}
                            data-lit={lit === layer.index || undefined}
                            style={{ paddingLeft: 8 + layer.depth * 12 }}
                            onPointerEnter={() => setLit(layer.index)}
                          >
                            <span className="lb-layer-name">{layer.name}</span>
                            <span className="lb-layer-kind">{layer.kind}</span>
                            <span className="lb-layer-size">
                              {layer.box.width}×{layer.box.height}
                              {layer.opaque ? "" : " · clear"}
                            </span>
                          </li>
                        ))}
                      </ol>
                    </div>
                    <Exploded layers={layers.layers} lit={lit} light={setLit} />
                  </div>
                )
              ) : workspace.tab === "components" ? (
                !result ? (
                  <p className="lb-muted lb-panel-empty">Drawing…</p>
                ) : result.components.length === 0 ? (
                  <p className="lb-muted lb-panel-empty">None of the app's own components.</p>
                ) : (
                  <>
                  <div className="lb-components-bar">
                    <input
                      className="lb-filter"
                      value={filter}
                      placeholder={`Filter ${listed.length} components`}
                      aria-label="Filter components"
                      onChange={(event) => setFilter(event.target.value)}
                    />
                    {drawnCounts ? (
                      <div className="lb-pills" role="radiogroup" aria-label="Which components">
                        <button type="button" role="radio" className="lb-pill" aria-checked={onScreenOnly} aria-pressed={onScreenOnly} title="Only components that draw something visible" onClick={() => setOnScreenOnly(true)}>
                          On screen {listed.filter((used) => (countOf(used) ?? 0) > 0).length}
                        </button>
                        <button type="button" role="radio" className="lb-pill" aria-checked={!onScreenOnly} aria-pressed={!onScreenOnly} title="Every component in the tree, drawn or not" onClick={() => setOnScreenOnly(false)}>
                          All {listed.length}
                        </button>
                      </div>
                    ) : null}
                  </div>
                  <ul className="lb-components" onPointerEnter={recount}>
                    {listed
                      .filter((used) => !onScreenOnly || !drawnCounts || (countOf(used) ?? 0) > 0)
                      .filter((used) => !filter || `${used.name} ${used.file}`.toLowerCase().includes(filter.trim().toLowerCase()))
                      .map((used) => (
                      <li key={used.name + used.file}>
                        <button
                          type="button"
                          className="lb-component"
                          aria-pressed={same(picked, used)}
                          title={same(picked, used) ? "Click to stop marking it" : "Click to mark it on the canvas"}
                          onPointerEnter={() => setPeeked(used)}
                          onPointerLeave={() => setPeeked(undefined)}
                          onClick={() => setPicked(same(picked, used) ? undefined : used)}
                        >
                          <span className="lb-component-name">
                            <code>{used.name}</code>
                            {countOf(used) ? <span className="lb-count">×{countOf(used)}</span> : countOf(used) === 0 ? <span className="lb-count">not drawn</span> : null}
                          </span>
                          <span className="lb-muted">{used.file.replace(/^\//, "")}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                  </>
                )
              ) : workspace.tab === "checks" ? (
                !result ? (
                  <p className="lb-muted lb-panel-empty">Drawing…</p>
                ) : result.checks.length === 0 ? (
                  <p className="lb-muted lb-panel-empty">This state runs no checks.</p>
                ) : (
                  <ul className="lb-checks">
                    {result.checks.map((check, index) => (
                      <li key={index} data-holds={check.holds}>
                        {check.said}
                      </li>
                    ))}
                  </ul>
                )
              ) : (
                <dl className="lb-details">
                  <dt>Status</dt>
                  <dd>
                    {!result ? "Drawing…" : result.status.kind === "failed" ? `Failed after ${result.status.ms} ms` : `Drawn in ${result.status.ms} ms`}
                    {stepPart ? `, taken through steps 1 to ${stepPart.index + 1}` : ""}
                  </dd>
                  {result?.status.kind === "failed" ? (
                    <>
                      <dt>Error</dt>
                      <dd>
                        <pre className="lb-error">{result.status.message}</pre>
                      </dd>
                    </>
                  ) : null}
                  {state.tags.length > 0 ? (
                    <>
                      <dt>Tags</dt>
                      <dd className="lb-tags">
                        {state.tags.map((tag) => (
                          <button key={tag} type="button" className="lb-tag" onClick={() => go({ route: { view: "tag", tag } })}>
                            {tag}
                          </button>
                        ))}
                      </dd>
                    </>
                  ) : null}
                  <dt>Source</dt>
                  <dd>
                    <code className="lb-file">{file}</code>
                  </dd>
                  <dt>Link</dt>
                  <dd>
                    <button
                      type="button"
                      className="lb-button"
                      title={link.replace(location.origin, "")}
                      onClick={() =>
                        void navigator.clipboard?.writeText(link).then(() => {
                          setCopied(true)
                          setTimeout(() => setCopied(false), 1200)
                        })
                      }
                    >
                      {copied ? "Link copied" : "Copy link to this view"}
                    </button>
                  </dd>
                </dl>
              )}
            </div> : null}
          </section>
        )}
      </div>
    </div>
  )
}

/**
 * The step before, drawn once out of view to read its layers, then let go.
 * Only on request, since a page step boots a whole page. Hidden with opacity,
 * not visibility, which would hide every layer from the reading. Returns a stop
 * that lets it go early.
 */
function readBefore(state: LoadedState, feature: Loaded, setup: Setup, theme: string, width: number, done: (layers?: Layers) => void): () => void {
  const host = document.createElement("div")
  host.style.cssText = "position:fixed;left:-20000px;top:0;opacity:0;pointer-events:none;contain:layout paint"
  document.body.append(host)
  const mounted = createRoot(host)
  let open = true
  const stop = () => {
    if (!open) return
    open = false
    queueMicrotask(() => {
      mounted.unmount()
      host.remove()
    })
  }
  mounted.render(
    <Frame
      state={state}
      feature={feature.feature}
      setup={setup}
      width={width}
      theme={theme}
      layers
      caption={null}
      onSettled={(settled) => {
        if (!open) return
        stop()
        done(settled.layers)
      }}
    />,
  )
  return stop
}

function Outline({ layer, root, board, scale }: { layer?: Layer; root: HTMLElement | null; board: HTMLElement | null; scale: number }) {
  if (!layer || !root || !board) return null
  const frame = root.ownerDocument === document ? null : root.ownerDocument.defaultView?.frameElement
  const origin = (frame ?? root).getBoundingClientRect()
  const holder = board.getBoundingClientRect()
  const inner = frame ? root.getBoundingClientRect() : { x: 0, y: 0 }
  return (
    <div
      className="lb-outline"
      style={{
        transform: `translate(${(origin.x - holder.x) / scale + inner.x + layer.box.x}px, ${(origin.y - holder.y) / scale + inner.y + layer.box.y}px)`,
        width: layer.box.width,
        height: layer.box.height,
      }}
    >
      <span style={{ transform: `scale(${1 / scale})`, transformOrigin: "0 100%" }}>{layer.name}</span>
    </div>
  )
}

/**
 * Every place one component is drawn, outlined on the board. Boxes come from
 * the state's own document; a whole page's are offset by its iframe and are
 * already in the page's unscaled pixels.
 */
function Marks({ used, root, board, scale }: { used: UsedComponent; root: HTMLElement | null; board: HTMLElement | null; scale: number }) {
  if (!root || !board) return null
  const frame = root.ownerDocument === document ? null : root.ownerDocument.defaultView?.frameElement
  const holder = board.getBoundingClientRect()
  const outer = frame?.getBoundingClientRect()
  const boxes = componentBoxes(root, used).map((box) =>
    outer
      ? { x: (outer.x - holder.x) / scale + box.x, y: (outer.y - holder.y) / scale + box.y, width: box.width, height: box.height }
      : { x: (box.x - holder.x) / scale, y: (box.y - holder.y) / scale, width: box.width / scale, height: box.height / scale },
  )
  if (boxes.length === 0)
    return (
      <div className="lb-marks-none" style={{ transform: `scale(${1 / scale})`, transformOrigin: "0 0" }}>
        {used.name} draws nothing visible here
      </div>
    )
  return (
    <>
      {boxes.map((box, index) => (
        <div
          key={index}
          className="lb-outline lb-outline-component"
          style={{ transform: `translate(${box.x}px, ${box.y}px)`, width: box.width, height: box.height }}
        >
          {index === 0 ? (
            <span style={{ transform: `scale(${1 / scale})`, transformOrigin: "0 100%" }}>
              {used.name}
              {boxes.length > 1 ? ` ×${boxes.length}` : ""}
            </span>
          ) : null}
        </div>
      ))}
    </>
  )
}

/** An element's box in the board's unscaled pixels: a whole page's are already unscaled and only move by its iframe; the rest shrink back by the zoom. */
function onBoard(rect: DOMRect, root: HTMLElement, board: HTMLElement, scale: number): Rect {
  const frame = root.ownerDocument === document ? null : root.ownerDocument.defaultView?.frameElement
  const holder = board.getBoundingClientRect()
  if (frame) {
    const outer = frame.getBoundingClientRect()
    return { x: (outer.x - holder.x) / scale + rect.x, y: (outer.y - holder.y) / scale + rect.y, width: rect.width, height: rect.height }
  }
  return { x: (rect.x - holder.x) / scale, y: (rect.y - holder.y) / scale, width: rect.width / scale, height: rect.height / scale }
}

function sidesOf(style: CSSStyleDeclaration, what: "margin" | "padding" | "border"): Sides {
  const read = (side: string) => parseFloat(style.getPropertyValue(what === "border" ? `border-${side}-width` : `${what}-${side}`)) || 0
  return { top: read("top"), right: read("right"), bottom: read("bottom"), left: read("left") }
}

const sidesText = (sides: Sides) =>
  sides.top === sides.bottom && sides.left === sides.right
    ? sides.top === sides.left
      ? px(sides.top)
      : `${px(sides.top)} ${px(sides.left)}`
    : `${px(sides.top)} ${px(sides.right)} ${px(sides.bottom)} ${px(sides.left)}`

/** What the Inspect tool shows about one element. */
function describe(element: Element) {
  const style = element.ownerDocument.defaultView!.getComputedStyle(element)
  const owner = ownerOf(element)
  const tag = element.tagName.toLowerCase()
  return { style, owner, tag, margin: sidesOf(style, "margin"), padding: sidesOf(style, "padding"), border: sidesOf(style, "border") }
}

/**
 * The Inspect tool: a clear sheet over the state that takes the pointer, so
 * the state itself is only looked at. Hovering shows an element's margin
 * (orange), padding (green) and content (blue); a click selects it, and
 * hovering another then measures the space between the two.
 */
function Inspector({
  root,
  board,
  scale,
  hovered,
  selected,
  hover,
  select,
  scope,
  isolate,
}: {
  root: HTMLElement | null
  board: HTMLElement | null
  scale: number
  hovered?: Element
  selected?: Element
  hover: (element?: Element) => void
  /** `keep`: move the selection there even when it is the selected one (⌘-click), never clearing it. */
  select: (element: Element | undefined, keep: boolean) => void
  scope?: Element
  isolate: () => void
}) {
  const sheet = useRef<HTMLDivElement>(null)
  const under = (x: number, y: number): Element | undefined => {
    if (!root) return undefined
    const page = root.ownerDocument
    const frame = page === document ? null : page.defaultView?.frameElement
    let found: Element | null = null
    if (frame) {
      const outer = frame.getBoundingClientRect()
      found = page.elementFromPoint((x - outer.x) / scale, (y - outer.y) / scale)
    } else if (sheet.current) {
      sheet.current.style.pointerEvents = "none"
      found = document.elementFromPoint(x, y)
      sheet.current.style.pointerEvents = ""
      if (found && !root.contains(found)) found = null
    }
    return found && (!scope || scope.contains(found)) ? found : undefined
  }
  const counter = { transform: `scale(${1 / scale})` }
  const live = (element?: Element) => (element && element.isConnected && root && board ? element : undefined)
  const shownHover = live(hovered)
  const shownSelected = live(selected)
  const boxOf = (element: Element) => onBoard(element.getBoundingClientRect(), root!, board!, scale)
  const anatomy = (element: Element) => {
    const { margin, padding, border, owner, tag } = describe(element)
    const box = boxOf(element)
    const clamp = (sides: Sides): Sides => ({ top: Math.max(0, sides.top), right: Math.max(0, sides.right), bottom: Math.max(0, sides.bottom), left: Math.max(0, sides.left) })
    const marginBox = grow(box, clamp(margin))
    const paddingBox = grow(box, negate(border))
    const contentBox = grow(paddingBox, negate(padding))
    const band = (rect: Rect, sides: Sides, className: string) => (
      <div
        className={className}
        style={{
          transform: `translate(${rect.x}px, ${rect.y}px)`,
          width: rect.width,
          height: rect.height,
          borderWidth: `${sides.top}px ${sides.right}px ${sides.bottom}px ${sides.left}px`,
        }}
      />
    )
    return { box, owner, tag, marginBox, margin: clamp(margin), padding, paddingBox, contentBox, band }
  }
  const hoverParts = shownHover && shownHover !== shownSelected ? anatomy(shownHover) : undefined
  const selectedParts = shownSelected ? anatomy(shownSelected) : undefined
  const measured = selectedParts && hoverParts ? gaps(selectedParts.box, hoverParts.box) : []
  const card = selectedParts ?? hoverParts
  const cardOf = card && (shownSelected ?? shownHover) ? describe((shownSelected ?? shownHover)!) : undefined
  return (
    <>
      <div
        ref={sheet}
        className="lb-inspect-sheet"
        tabIndex={-1}
        onPointerDown={() => sheet.current?.focus({ preventScroll: true })}
        onPointerMove={(event) => {
          const element = under(event.clientX, event.clientY)
          if (element !== hovered) hover(element)
        }}
        onPointerLeave={() => hover(undefined)}
        onClick={(event) => {
          select(under(event.clientX, event.clientY), event.metaKey || event.ctrlKey)
        }}
      />
      {hoverParts ? (
        <>
          {hoverParts.band(hoverParts.marginBox, hoverParts.margin, "lb-inspect-margin")}
          {hoverParts.band(hoverParts.paddingBox, hoverParts.padding, "lb-inspect-padding")}
          <div className="lb-inspect-content" style={{ transform: `translate(${hoverParts.contentBox.x}px, ${hoverParts.contentBox.y}px)`, width: hoverParts.contentBox.width, height: hoverParts.contentBox.height }} />
          <div className="lb-inspect-box" style={{ transform: `translate(${hoverParts.box.x}px, ${hoverParts.box.y}px)`, width: hoverParts.box.width, height: hoverParts.box.height }}>
            <span style={{ ...counter, transformOrigin: "0 100%" }}>
              {hoverParts.owner ? <b>{hoverParts.owner.name}</b> : null} {hoverParts.tag} {px(hoverParts.box.width)}×{px(hoverParts.box.height)}
            </span>
          </div>
        </>
      ) : null}
      {selectedParts ? (
        <div className="lb-inspect-box lb-inspect-selected" style={{ transform: `translate(${selectedParts.box.x}px, ${selectedParts.box.y}px)`, width: selectedParts.box.width, height: selectedParts.box.height }}>
          <span style={{ ...counter, transformOrigin: "0 100%" }}>
            {selectedParts.owner ? <b>{selectedParts.owner.name}</b> : null} {selectedParts.tag} {px(selectedParts.box.width)}×{px(selectedParts.box.height)}
          </span>
        </div>
      ) : null}
      {measured.map((gap, index) => (
        <div
          key={index}
          className="lb-inspect-gap"
          data-axis={gap.y1 === gap.y2 ? "x" : "y"}
          style={{
            transform: `translate(${Math.min(gap.x1, gap.x2)}px, ${Math.min(gap.y1, gap.y2)}px)`,
            width: gap.y1 === gap.y2 ? gap.length : 0,
            height: gap.x1 === gap.x2 ? gap.length : 0,
          }}
        >
          <span style={counter}>{px(gap.length)}</span>
        </div>
      ))}
      {card && cardOf && board?.closest(".lb-stage-wrap") ? createPortal(
        <div className="lb-inspect-card" title="Hover another to measure · ⌘-click to select it · ↑ ↓ parent or child · Esc clears">
          <div className="lb-inspect-card-head">
            <div className="lb-inspect-card-name" title={cardOf.owner?.file.replace(/^\//, "")}>
              <b>{cardOf.owner?.name ?? `<${cardOf.tag}>`}</b>
              {cardOf.owner ? <span>{cardOf.owner.file.split("/").pop()}</span> : null}
            </div>
            {shownSelected ? (
              <button
                type="button"
                className="lb-inspect-isolate"
                aria-pressed={!!scope && shownSelected === scope}
                onClick={isolate}
                title={scope && shownSelected === scope ? "Show everything again (O or Esc)" : "Work inside this alone: Inspect, Layers and Components only look inside it (O)"}
              >
                {scope && shownSelected === scope ? "Exit" : "Isolate"}
              </button>
            ) : null}
          </div>
          <dl>
            <dt>Size</dt>
            <dd>
              {px(card.box.width)} × {px(card.box.height)}
            </dd>
            {sidesText(cardOf.margin) !== "0" ? (
              <>
                <dt>
                  <i className="lb-swatch" data-kind="margin" />
                  Margin
                </dt>
                <dd>{sidesText(cardOf.margin)}</dd>
              </>
            ) : null}
            {sidesText(cardOf.padding) !== "0" ? (
              <>
                <dt>
                  <i className="lb-swatch" data-kind="padding" />
                  Padding
                </dt>
                <dd>{sidesText(cardOf.padding)}</dd>
              </>
            ) : null}
            {(cardOf.style.display.includes("flex") || cardOf.style.display.includes("grid")) && cardOf.style.gap !== "normal" && parseFloat(cardOf.style.gap) > 0 ? (
              <>
                <dt>Gap</dt>
                <dd>{cardOf.style.gap.replace(/px/g, "")}</dd>
              </>
            ) : null}
            <dt>Font</dt>
            <dd>
              {cardOf.style.fontSize.replace("px", "")} · {cardOf.style.fontWeight}
            </dd>
          </dl>
        </div>,
        board.closest(".lb-stage-wrap")!,
      ) : null}
    </>
  )
}

/** The layers pulled apart in depth, bottom to top: boxes only, so it costs nothing to draw. */
function Exploded({ layers, lit, light }: { layers: readonly Layer[]; lit?: number; light: (index?: number) => void }) {
  const page = layers[0]?.box ?? { width: 1, height: 1 }
  const scale = Math.min(240 / page.width, 120 / page.height)
  return (
    <div className="lb-exploded" onPointerLeave={() => light(undefined)}>
      <div className="lb-exploded-scene" style={{ width: page.width * scale, height: page.height * scale }}>
        {layers.map((layer) => (
          <div
            key={layer.index}
            className="lb-exploded-layer"
            data-kind={layer.kind}
            data-lit={lit === layer.index || undefined}
            data-clear={!layer.opaque || undefined}
            style={{
              width: Math.max(2, layer.box.width * scale),
              height: Math.max(2, layer.box.height * scale),
              transform: `translate3d(${layer.box.x * scale}px, ${layer.box.y * scale}px, ${layer.index * 18}px)`,
            }}
            onPointerEnter={() => light(layer.index)}
            title={layer.name}
          />
        ))}
      </div>
    </div>
  )
}
