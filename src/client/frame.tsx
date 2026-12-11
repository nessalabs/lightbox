import { Component, useCallback, useEffect, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from "react"
import type { Feature, Setup } from "../index"
import { interactions } from "./interact"
import { readLayers, type Layers } from "./layers"
import { timeoutOf, type LoadedState } from "./model"
import { isFinal, next, restart, settledBy, started, type Phase, type Run, type RunEvent } from "./run"
import { drawSlot, pageSlot, useNear } from "./schedule"
import { close, open, settle, touch, type Handle } from "./settled"

export interface Check {
  readonly said: string
  readonly holds: boolean
}

export type FrameStatus = Phase

export interface Settled {
  readonly id: string
  readonly width: number
  readonly theme: string
  readonly status: Extract<Phase, { kind: "drawn" | "failed" }>
  readonly checks: readonly Check[]
  readonly components: readonly UsedComponent[]
  /** Read only when asked for, with `?layers` or from the live view. */
  readonly layers?: Layers
}

class Boundary extends Component<{ onError: (error: unknown) => void; children: ReactNode }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() {
    return { failed: true }
  }
  componentDidCatch(error: unknown) {
    this.props.onError(error)
  }
  render() {
    return this.state.failed ? null : this.props.children
  }
}

function frames(count: number): Promise<void> {
  return new Promise((resolve) => {
    const step = (left: number) => (left === 0 ? resolve() : requestAnimationFrame(() => step(left - 1)))
    step(count)
  })
}

function messageOf(error: unknown): string {
  return error instanceof Error ? `${error.name}: ${error.message}` : String(error)
}

type Fiber = {
  type: unknown
  elementType: unknown
  child: Fiber | null
  sibling: Fiber | null
  stateNode?: unknown
  return?: Fiber | null
}

export interface UsedComponent {
  readonly name: string
  readonly file: string
}

declare global {
  interface Window {
    __lightboxOwn?: Map<unknown, [string, string]>
    /** Set by the CLI: called after each flow step, and waited on, so it can shoot every step from one run. */
    __lightboxStepped?: (id: string, width: number, step: number, layers?: Layers) => Promise<void>
  }
}

function fiberOf(element: Element): Fiber | undefined {
  const key = Object.keys(element).find((name) => name.startsWith("__reactFiber$"))
  return key ? (element as unknown as Record<string, Fiber>)[key] : undefined
}

function ownOf(type: unknown, own = window.__lightboxOwn): [string, string] | undefined {
  if (!own || type === null || (typeof type !== "function" && typeof type !== "object")) return undefined
  return own.get(type) ?? own.get((type as { type?: unknown }).type) ?? own.get((type as { render?: unknown }).render)
}

/**
 * The app's own components the state's tree renders, outermost first, each
 * named once with its file. A library's components, and the state file's own
 * fixtures, are not the app's and are left out.
 */
export function componentsUnder(canvas: Element, ignore: Setup["ignoreComponents"] = []): UsedComponent[] {
  const top = fiberOf(canvas)
  return top ? walkComponents(top.child, ignore, window.__lightboxOwn) : []
}

/**
 * A whole page's own components: its document has its own React root and its
 * own registry of the app's components, so the walk starts at that root and
 * asks that window's registry.
 */
export function pageComponents(page: Document, ignore: Setup["ignoreComponents"] = []): UsedComponent[] {
  const view = page.defaultView as (Window & { __lightboxOwn?: Map<unknown, [string, string]> }) | null
  if (!view?.__lightboxOwn) return []
  for (const element of [page.body, ...Array.from(page.body.querySelectorAll(":scope > *, :scope > * > *"))]) {
    const key = Object.keys(element).find((name) => name.startsWith("__reactContainer$"))
    const root = key ? (element as unknown as Record<string, Fiber>)[key] : undefined
    if (root) return walkComponents(root.child, ignore, view.__lightboxOwn)
  }
  return []
}

/** The app's own component that drew an element: the nearest one above it in its React tree, named by its own window's registry. */
export function ownerOf(element: Element): UsedComponent | undefined {
  const registry = (element.ownerDocument.defaultView as (Window & { __lightboxOwn?: Map<unknown, [string, string]> }) | null)?.__lightboxOwn
  for (let at = fiberOf(element) ?? null; at; at = at.return ?? null) {
    const own = ownOf(at.elementType, registry) ?? ownOf(at.type, registry)
    if (own) return { name: own[0], file: own[1] }
  }
  return undefined
}

/** Where a state's tree starts and whose registry names its components: the page's own root for a whole page, the canvas otherwise. */
function treeOf(root: HTMLElement): { start: Fiber | null; registry?: Map<unknown, [string, string]> } {
  const page = root.ownerDocument
  if (page === document) return { start: fiberOf(root)?.child ?? null, registry: window.__lightboxOwn }
  const view = page.defaultView as (Window & { __lightboxOwn?: Map<unknown, [string, string]> }) | null
  for (const element of [page.body, ...Array.from(page.body.querySelectorAll(":scope > *, :scope > * > *"))]) {
    const key = Object.keys(element).find((name) => name.startsWith("__reactContainer$"))
    const container = key ? (element as unknown as Record<string, Fiber>)[key] : undefined
    if (container) return { start: container.child, registry: view?.__lightboxOwn }
  }
  return { start: null }
}

/**
 * Where each instance of one component sits on screen, in its own document's
 * viewport: the union of the outermost elements it renders. An instance that
 * draws nothing visible is left out.
 */
/** Every place one component is drawn: for each, the outermost elements it puts on the page. */
export function componentInstances(root: HTMLElement, used: UsedComponent): Element[][] {
  const { start, registry } = treeOf(root)
  const view = root.ownerDocument.defaultView
  const found: Element[][] = []
  const hosts = (fiber: Fiber | null, into: Element[]) => {
    for (let at = fiber; at; at = at.sibling) {
      if (view && at.stateNode instanceof view.Element) into.push(at.stateNode)
      else hosts(at.child, into)
    }
  }
  const walk = (fiber: Fiber | null) => {
    for (let at = fiber; at; at = at.sibling) {
      const own = ownOf(at.elementType, registry) ?? ownOf(at.type, registry)
      if (own && own[0] === used.name && own[1] === used.file) {
        const elements: Element[] = []
        hosts(at.child, elements)
        found.push(elements)
      }
      walk(at.child)
    }
  }
  walk(start)
  return found
}

/** The box around one drawing's elements, or undefined when none of them takes up space. */
export function boxAround(elements: readonly Element[]): DOMRect | undefined {
  const rects = elements.map((element) => element.getBoundingClientRect()).filter((rect) => rect.width > 0 && rect.height > 0)
  if (rects.length === 0) return undefined
  const left = Math.min(...rects.map((rect) => rect.left))
  const top = Math.min(...rects.map((rect) => rect.top))
  const right = Math.max(...rects.map((rect) => rect.right))
  const bottom = Math.max(...rects.map((rect) => rect.bottom))
  return new DOMRect(left, top, right - left, bottom - top)
}

/** The box of every place one component draws something visible; `within`, only those inside that element. */
export function componentBoxes(root: HTMLElement, used: UsedComponent, within?: Element): DOMRect[] {
  return componentInstances(root, used)
    .filter((elements) => !within || (elements.length > 0 && elements.every((element) => within.contains(element))))
    .map(boxAround)
    .filter((box): box is DOMRect => box !== undefined)
}

function walkComponents(start: Fiber | null, ignore: Setup["ignoreComponents"] = [], registry?: Map<unknown, [string, string]>): UsedComponent[] {
  const found: UsedComponent[] = []
  const seen = new Set<string>()
  const skipped = (name: string) => /Provider$/.test(name) || ignore.some((rule) => (typeof rule === "string" ? rule === name : rule.test(name)))
  const walk = (node: Fiber | null) => {
    for (let at = node; at; at = at.sibling) {
      const own = ownOf(at.elementType, registry) ?? ownOf(at.type, registry)
      if (own && !seen.has(own[0] + own[1]) && !skipped(own[0])) {
        seen.add(own[0] + own[1])
        found.push({ name: own[0], file: own[1] })
      }
      walk(at.child)
    }
  }
  walk(start)
  return found
}

const loaded = (frame: HTMLIFrameElement) =>
  new Promise<void>((resolve, reject) => {
    const document = frame.contentDocument
    if (document && document.readyState === "complete" && document.location.href !== "about:blank") return resolve()
    frame.addEventListener("load", () => resolve(), { once: true })
    frame.addEventListener("error", () => reject(new Error(`${frame.src} did not load`)), { once: true })
  })

/** Where a page frame's helpers look once it has loaded and shows what it waits for. */
async function pageRoot(canvas: HTMLElement, setup: Setup, theme: string, timeout: number, alive: () => boolean): Promise<HTMLElement> {
  const frame = canvas.querySelector<HTMLIFrameElement>("iframe[data-lightbox-page]")
  if (!frame) return canvas
  await loaded(frame)
  const document = frame.contentDocument
  if (!document) throw new Error(`${frame.src} is not on this origin, so it cannot be played`)
  setup.themes?.find((each) => each.name === theme)?.apply(document)
  const ready = frame.dataset.lightboxReady
  const deadline = performance.now() + timeout
  while (ready ? !document.querySelector(ready) : document.body.childElementCount === 0) {
    if (!alive()) return canvas
    if (performance.now() > deadline) throw new Error(`${frame.src} never showed ${ready ?? "anything"}`)
    await new Promise((resolve) => setTimeout(resolve, 25))
  }
  if (!ready) await quiet(document, alive)
  await (document.fonts?.ready ?? Promise.resolve())
  return document.body
}

/**
 * Wait until a whole page stops changing for `still` ms: a page shows its
 * loading shell first and its content once its data comes, after a step too,
 * and a frame shot in between is empty. Waits at most `longest` ms; a page
 * that never rests (a clock, a spinner) still draws.
 */
function quiet(page: Document, alive: () => boolean, still = 250, longest = 3000): Promise<void> {
  const deadline = performance.now() + longest
  return new Promise((done) => {
    let timer = setTimeout(finish, still)
    const observer = new MutationObserver(() => {
      clearTimeout(timer)
      timer = setTimeout(finish, performance.now() > deadline || !alive() ? 0 : still)
    })
    observer.observe(page, { subtree: true, childList: true, characterData: true, attributes: true })
    function finish() {
      observer.disconnect()
      done()
    }
  })
}

/** The state with its feature's and the setup's wrappers, all inside the frame's error boundary, so a wrapper that throws fails only its frame. */
function Drawing({ state, feature, setup, theme, width }: { state: LoadedState; feature: Feature; setup: Setup; theme: string; width: number }) {
  let drawn: ReactNode = state.state.render()
  if (feature.wrap) drawn = feature.wrap(drawn)
  if (setup.wrap && !state.page) drawn = setup.wrap(drawn, { theme, width })
  return <>{drawn}</>
}

export interface FrameProps {
  state: LoadedState
  feature: Feature
  setup: Setup
  width: number
  theme: string
  resizable?: boolean
  caption?: ReactNode
  /** Draw only near the viewport; a page frame also lets go of its document once far away. */
  lazy?: boolean
  /** Read the frame's layers once it settles. */
  layers?: boolean
  onSettled?: (settled: Settled) => void
  /** Hands out where the frame's helpers look, for the live view's layer reading. */
  onRoot?: (root: HTMLElement) => void
  /** Draw a whole-page frame smaller, as a thumbnail: it still runs at its real width. */
  scale?: number
  /** The zoom the frame is shown at, so dragging its edge follows the pointer. */
  zoom?: number
  /** Told when a drag of the frame's edge starts and ends. */
  onResizing?: (resizing: boolean) => void
}

/**
 * One state drawn at one width: its own mount, so each frame gets its own
 * fixture. Lazy frames draw once near the viewport; a page frame waits for a
 * page slot, so only a few whole pages are alive at once.
 */
export function Frame(props: FrameProps) {
  const holder = useRef<HTMLDivElement>(null)
  const near = useNear(holder, props.lazy === true, props.state.page !== undefined)
  const isPage = props.state.page !== undefined
  const key = `${props.width}@${props.theme}`
  const [finished, setFinished] = useState<string | null>(null)
  const done = finished === key
  const [slot, setSlot] = useState<(() => void) | null>(null)
  const wantsSlot = near && (isPage || !done)
  useEffect(() => {
    if (!wantsSlot) return
    let release: (() => void) | null = null
    let gone = false
    void (isPage ? pageSlot() : drawSlot()).then((free) => {
      if (gone) free()
      else {
        release = free
        setSlot(() => free)
      }
    })
    return () => {
      gone = true
      release?.()
      setSlot(null)
    }
  }, [wantsSlot, isPage])
  const drawing = near && (slot !== null || (!isPage && done))
  const onSettled = props.onSettled
  const settledHere = useCallback(
    (settled: Settled) => {
      setFinished(key)
      onSettled?.(settled)
    },
    [key, onSettled],
  )
  // While it waits for the viewport or a page slot a frame still owes a
  // result, under a handle of its own; once drawing, the run owns its handle.
  useLayoutEffect(() => {
    if (drawing) return
    const waiting: Handle = { id: props.state.id, width: props.width, theme: props.theme }
    open(waiting)
    return () => close(waiting)
  }, [drawing, props.state.id, props.width, props.theme])
  const height = props.state.page?.height
  const scale = isPage && props.scale && props.scale < 1 ? props.scale : undefined
  return (
    <figure
      ref={holder}
      className="lb-frame"
      data-lightbox-frame={props.state.id}
      data-lightbox-width={props.width}
      data-lightbox-status={drawing ? undefined : "waiting"}
    >
      {drawing ? (
        <Drawn key={key} {...props} onSettled={settledHere} scale={scale} />
      ) : (
        <>
          {props.caption !== null ? <figcaption className="lb-frame-caption">{props.caption ?? `${props.width} px`}</figcaption> : null}
          <div className="lb-canvas lb-canvas-waiting" style={{ width: props.width * (scale ?? 1), height: (height ?? 120) * (scale ?? 1) }}>
            {near && isPage ? <span className="lb-waiting">Loads when a page slot frees up</span> : null}
          </div>
        </>
      )}
    </figure>
  )
}

/**
 * Waits for the transitions and animations under `root` that end to end, at
 * most two seconds, so a frame is shown and read where its motion lands, not
 * halfway there. Ones that never end, such as a spinner, are not waited for.
 */
async function motionDone(root: HTMLElement): Promise<void> {
  const running = root.ownerDocument
    .getAnimations()
    .filter((animation) => {
      const target = (animation.effect as KeyframeEffect | null)?.target
      return (
        animation.playState === "running" &&
        target?.nodeType === 1 &&
        root.contains(target) &&
        Number.isFinite(animation.effect?.getComputedTiming().endTime ?? Infinity)
      )
    })
  if (running.length === 0) return
  let timer: ReturnType<typeof setTimeout> | undefined
  await Promise.race([
    Promise.all(running.map((animation) => animation.finished.catch(() => undefined))),
    new Promise((resolve) => (timer = setTimeout(resolve, 2000))),
  ])
  clearTimeout(timer)
  await frames(1)
}

function Drawn(props: FrameProps) {
  const { state, feature, setup, width, theme, resizable, caption, scale } = props
  /** This mount's own handle: made once per mount, opened before the run's effect, settled only by this mount's run. */
  const [handle] = useState<Handle>(() => ({ id: props.state.id, width: props.width, theme: props.theme }))
  useLayoutEffect(() => {
    open(handle)
    return () => close(handle)
  }, [handle])
  /** The run reads what it reports through this, so a prop that changed since mount (Layers turned on) is the one used. */
  const latest = useRef(props)
  latest.current = props
  const canvas = useRef<HTMLDivElement>(null)
  const run = useRef<Run>(started)
  const [phase, setPhase] = useState<Phase>(started.phase)
  const [shownWidth, setShownWidth] = useState(width)
  const [liveWidth, setLiveWidth] = useState(width)
  const begun = useRef(performance.now())
  const checks = useRef<Check[]>([])
  const rootRef = useRef<HTMLElement | null>(null)
  /** The layers read once the run played, kept for its result. */
  const readLayersRef = useRef<Layers | undefined>(undefined)
  /** A render error belongs to the mount, not to one run of the effect: a run started after it hears it too. */
  const renderError = useRef<string | null>(null)
  /** What this mount last reported, so a crash after it settled can still fail it. */
  const reported = useRef<Settled | null>(null)
  const elapsed = () => Math.round(performance.now() - begun.current)

  type Heard = RunEvent extends infer Each ? (Each extends RunEvent ? Omit<Each, "version"> : never) : never
  /** Hears an event of run `version`, the current run by default; a late one from an older run is dropped by the reducer. */
  const hear = (event: Heard, version = run.current.version) => {
    const before = run.current
    const after = next(before, { ...event, version } as RunEvent)
    if (after === before) return
    run.current = after
    if (!after.gone) setPhase(after.phase)
    if (settledBy(before, after) && isFinal(after.phase)) {
      const element = canvas.current
      const root = rootRef.current ?? element
      const now = latest.current
      const settled: Settled = {
        id: state.id,
        width,
        theme,
        status: after.phase,
        checks: checks.current,
        components: root && root.ownerDocument !== document ? pageComponents(root.ownerDocument, setup.ignoreComponents) : element ? componentsUnder(element, setup.ignoreComponents) : [],
        layers: now.layers && root ? readLayersRef.current : undefined,
      }
      reported.current = settled
      settle(handle, settled)
      now.onSettled?.(settled)
    }
  }

  useEffect(() => {
    if (run.current.gone) run.current = restart(run.current)
    const version = run.current.version
    const mine = () => run.current.version === version && !run.current.gone
    begun.current = performance.now()
    checks.current = []
    const timeout = timeoutOf(state, feature)
    let timer: ReturnType<typeof setTimeout> | undefined
    const arm = (what: string) => {
      touch()
      clearTimeout(timer)
      timer = setTimeout(() => hear({ kind: "error", ms: elapsed(), message: `Timed out: ${what} took over ${timeout / 1000} s` }, version), timeout)
    }
    arm("drawing")
    if (renderError.current) hear({ kind: "error", ms: elapsed(), message: renderError.current }, version)
    const readFor = async (element: HTMLElement | null) => {
      readLayersRef.current = undefined
      if (!latest.current.layers || !element) return
      const read = await readLayers(rootRef.current ?? element, setup.layers)
      if (mine()) readLayersRef.current = read
    }
    void (async () => {
      try {
        await document.fonts.ready
        await frames(2)
        const element = canvas.current
        if (!element || !mine()) return
        const root = await pageRoot(element, setup, theme, timeout, mine)
        if (!mine()) return
        rootRef.current = root
        latest.current.onRoot?.(root)
        hear({ kind: "ready" }, version)
        if (!mine() || isFinal(run.current.phase)) return
        const context = interactions(
          {
            canvas: element,
            width,
            theme,
            check: (said, holds) => {
              checks.current = [...checks.current, { said, holds }]
              if (!holds) throw new Error(`Check failed: ${said}`)
            },
          },
          () => rootRef.current ?? element,
        )
        await state.state.play?.(context)
        await frames(2)
        await motionDone(rootRef.current ?? element)
        if (rootRef.current && rootRef.current.ownerDocument !== document) await quiet(rootRef.current.ownerDocument, mine)
        for (const [index, [name, step]] of (state.steps ?? []).entries()) {
          if (!mine() || isFinal(run.current.phase)) return
          arm(`step ${index + 1} (${name})`)
          await step(context)
          await frames(2)
          await motionDone(rootRef.current ?? element)
          if (rootRef.current && rootRef.current.ownerDocument !== document) await quiet(rootRef.current.ownerDocument, mine)
          if (!mine() || isFinal(run.current.phase)) return
          if (index + 1 < (state.steps ?? []).length) hear({ kind: "stepped", step: index + 1 }, version)
          const stepped = window.__lightboxStepped
          if (stepped) {
            clearTimeout(timer)
            const read = latest.current.layers ? await readLayers(rootRef.current ?? element, setup.layers) : undefined
            if (!mine() || isFinal(run.current.phase)) return
            await stepped(state.id, width, index, read)
            arm(`after step ${index + 1}`)
          }
        }
        await frames(2)
        await readFor(element)
        if (!mine()) return
        hear({ kind: "played", ms: elapsed() }, version)
      } catch (error) {
        if (mine() && !isFinal(run.current.phase)) await readFor(canvas.current).catch(() => undefined)
        hear({ kind: "error", ms: elapsed(), message: messageOf(error) }, version)
      } finally {
        clearTimeout(timer)
      }
    })()
    return () => {
      clearTimeout(timer)
      hear({ kind: "gone" }, version)
    }
    // One run per mount: the parent remounts a frame by key to draw it again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    if (!resizable || !canvas.current) return
    const observer = new ResizeObserver(([entry]) =>
      setShownWidth(Math.round(entry.borderBoxSize?.[0]?.inlineSize ?? entry.contentRect.width)),
    )
    observer.observe(canvas.current)
    return () => observer.disconnect()
  }, [resizable])

  /**
   * Dragging the edge. The handle captures the pointer, so the drag keeps
   * every move and its release even over a whole-page iframe or outside the
   * window, and it ends on release, cancel or a lost capture, whichever
   * comes first. The zoom is the one at the start: the live view holds its
   * zoom still while the edge moves.
   */
  const drag = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return
    event.preventDefault()
    const handle = event.currentTarget
    const pointer = event.pointerId
    const startX = event.clientX
    const from = liveWidth
    const zoom = latest.current.zoom ?? 1
    handle.setPointerCapture(pointer)
    document.documentElement.dataset.lightboxDragging = "col"
    latest.current.onResizing?.(true)
    const move = (moved: PointerEvent) => {
      if (moved.pointerId !== pointer) return
      setLiveWidth(Math.max(200, Math.round(from + (moved.clientX - startX) / zoom)))
    }
    const end = (ended: PointerEvent) => {
      if (ended.pointerId !== pointer) return
      handle.removeEventListener("pointermove", move)
      handle.removeEventListener("pointerup", end)
      handle.removeEventListener("pointercancel", end)
      handle.removeEventListener("lostpointercapture", end)
      if (handle.hasPointerCapture(pointer)) handle.releasePointerCapture(pointer)
      delete document.documentElement.dataset.lightboxDragging
      latest.current.onResizing?.(false)
    }
    handle.addEventListener("pointermove", move)
    handle.addEventListener("pointerup", end)
    handle.addEventListener("pointercancel", end)
    handle.addEventListener("lostpointercapture", end)
  }

  useEffect(() => setLiveWidth(width), [width])

  const drawn = (
    <Boundary
      onError={(error) => {
        renderError.current = messageOf(error)
        const was = run.current
        if (isFinal(was.phase) && !was.gone && was.phase.kind === "drawn" && reported.current) {
          // The state broke after it was drawn (a timer, a late effect): what it
          // reported no longer holds, so the same handle is reported again, failed.
          const failed = { kind: "failed" as const, ms: elapsed(), message: `After drawing: ${renderError.current}` }
          run.current = { ...was, phase: failed }
          setPhase(failed)
          reported.current = { ...reported.current, status: failed }
          settle(handle, reported.current)
          latest.current.onSettled?.(reported.current)
          return
        }
        hear({ kind: "error", ms: elapsed(), message: renderError.current })
      }}
    >
      <Drawing state={state} feature={feature} setup={setup} theme={theme} width={width} />
    </Boundary>
  )

  return (
    <>
      {caption !== null ? (
        <figcaption className="lb-frame-caption">
          <span>{caption ?? (resizable ? `${shownWidth} px` : `${width} px`)}</span>
          {phase.kind === "failed" ? <span className="lb-failed">failed</span> : null}
        </figcaption>
      ) : null}
      <div
        className="lb-canvas-row"
        data-lightbox-status={phase.kind}
        style={scale && state.page ? { width: width * scale, height: state.page.height * scale } : undefined}
      >
        <div
          ref={canvas}
          className="lb-canvas"
          data-lightbox-canvas
          style={{
            width: resizable ? liveWidth : width,
            ...(scale ? { transform: `scale(${scale})`, transformOrigin: "0 0", flex: "none", height: state.page?.height } : {}),
          }}
        >
          {drawn}
        </div>
        {resizable ? (
          <div className="lb-handle" role="separator" aria-label="Drag to resize" onPointerDown={drag}>
            <span />
          </div>
        ) : null}
      </div>
      {phase.kind === "failed" ? <FailNote message={phase.message} /> : null}
    </>
  )
}

/** A failed draw as one short line; click it for the whole message. */
export function FailNote({ message }: { message: string }) {
  const [open, setOpen] = useState(false)
  const line = message.replace(/^Error:\s*/, "").split("\n")[0]
  const more = message.trim() !== line.trim() && message.trim() !== `Error: ${line}`.trim()
  return (
    <button type="button" className="lb-fail-note" data-open={open || undefined} title={open ? "Show less" : message} onClick={() => setOpen((was) => !was)}>
      <i className="lb-dot" data-tone="bad" />
      <span>{open && more ? message : line}</span>
    </button>
  )
}
