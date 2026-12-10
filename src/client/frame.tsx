import { Component, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from "react"
import type { Feature, Setup } from "../index"
import type { LoadedState } from "./model"

export interface Check {
  readonly said: string
  readonly holds: boolean
}

export type FrameStatus =
  | { readonly kind: "drawing" }
  | { readonly kind: "drawn"; readonly ms: number }
  | { readonly kind: "failed"; readonly ms: number; readonly message: string }

export interface Settled {
  readonly id: string
  readonly width: number
  readonly theme: string
  readonly status: FrameStatus
  readonly checks: readonly Check[]
  readonly components: readonly UsedComponent[]
}

class Boundary extends Component<
  { onError: (error: unknown) => void; children: ReactNode },
  { failed: boolean }
> {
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
    const step = (left: number) =>
      left === 0 ? resolve() : requestAnimationFrame(() => step(left - 1))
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
}

export interface UsedComponent {
  readonly name: string
  readonly file: string
}

declare global {
  interface Window {
    __lightboxOwn?: Map<unknown, [string, string]>
  }
}

function fiberOf(element: Element): Fiber | undefined {
  const key = Object.keys(element).find((name) => name.startsWith("__reactFiber$"))
  return key ? (element as unknown as Record<string, Fiber>)[key] : undefined
}

function ownOf(type: unknown): [string, string] | undefined {
  const own = window.__lightboxOwn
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
  if (!top) return []
  const found: UsedComponent[] = []
  const seen = new Set<string>()
  const skipped = (name: string) => /Provider$/.test(name) || ignore.some((rule) => (typeof rule === "string" ? rule === name : rule.test(name)))
  const walk = (node: Fiber | null) => {
    for (let at = node; at; at = at.sibling) {
      const own = ownOf(at.elementType) ?? ownOf(at.type)
      if (own && !seen.has(own[0] + own[1]) && !skipped(own[0])) {
        seen.add(own[0] + own[1])
        found.push({ name: own[0], file: own[1] })
      }
      walk(at.child)
    }
  }
  walk(top.child)
  return found
}

/**
 * One state drawn at one width: its own mount, so each frame gets its own
 * fixture. Settles once it is drawn, fonts are in and `play` has finished,
 * and says so on `data-lightbox-status` for scripts and through `onSettled`.
 */
export function Frame({
  state,
  feature,
  setup,
  width,
  theme,
  resizable,
  caption = true,
  onSettled,
}: {
  state: LoadedState
  feature: Feature
  setup: Setup
  width: number
  theme: string
  resizable?: boolean
  caption?: boolean
  onSettled?: (settled: Settled) => void
}) {
  const canvas = useRef<HTMLDivElement>(null)
  const [status, setStatus] = useState<FrameStatus>({ kind: "drawing" })
  const [shownWidth, setShownWidth] = useState(width)
  const [liveWidth, setLiveWidth] = useState(width)
  const settledRef = useRef(false)
  const started = useRef(performance.now())
  const checks = useRef<Check[]>([])

  const settle = (next: FrameStatus) => {
    if (settledRef.current) return
    settledRef.current = true
    setStatus(next)
    const components = canvas.current ? componentsUnder(canvas.current, setup.ignoreComponents) : []
    onSettled?.({ id: state.id, width, theme, status: next, checks: checks.current, components })
  }
  const elapsed = () => Math.round(performance.now() - started.current)

  useEffect(() => {
    let cancelled = false
    void (async () => {
      try {
        await document.fonts.ready
        await frames(2)
        if (cancelled || settledRef.current) return
        const element = canvas.current
        if (!element) return
        await state.state.play?.({
          canvas: element,
          width,
          theme,
          check: (said, holds) => {
            checks.current = [...checks.current, { said, holds }]
            if (!holds) throw new Error(`Check failed: ${said}`)
          },
        })
        await frames(2)
        if (!cancelled) settle({ kind: "drawn", ms: elapsed() })
      } catch (error) {
        if (!cancelled) settle({ kind: "failed", ms: elapsed(), message: messageOf(error) })
      }
    })()
    return () => {
      cancelled = true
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

  const drag = (event: ReactPointerEvent<HTMLDivElement>) => {
    const startX = event.clientX
    const from = liveWidth
    const move = (moved: PointerEvent) => setLiveWidth(Math.max(200, Math.round(from + moved.clientX - startX)))
    const up = () => {
      window.removeEventListener("pointermove", move)
      window.removeEventListener("pointerup", up)
    }
    window.addEventListener("pointermove", move)
    window.addEventListener("pointerup", up)
  }

  useEffect(() => setLiveWidth(width), [width])

  let drawn: ReactNode = (
    <Boundary onError={(error) => settle({ kind: "failed", ms: elapsed(), message: messageOf(error) })}>
        {state.state.render()}
    </Boundary>
  )
  if (feature.wrap) drawn = feature.wrap(drawn)
  if (setup.wrap) drawn = setup.wrap(drawn, { theme, width })

  return (
    <figure
      className="lb-frame"
      data-lightbox-frame={state.id}
      data-lightbox-width={width}
      data-lightbox-status={status.kind}
    >
      {caption ? (
        <figcaption className="lb-frame-caption">
          <span>{resizable ? `${shownWidth} px` : `${width} px`}</span>
          {status.kind === "failed" ? <span className="lb-failed">failed</span> : null}
        </figcaption>
      ) : null}
      <div className="lb-canvas-row">
        <div
          ref={canvas}
          className="lb-canvas"
          data-lightbox-canvas
          style={{ width: resizable ? liveWidth : width }}
        >
          {drawn}
        </div>
        {resizable ? (
          <div className="lb-handle" role="separator" aria-label="Drag to resize" onPointerDown={drag}>
            <span />
          </div>
        ) : null}
      </div>
      {status.kind === "failed" ? <pre className="lb-error">{status.message}</pre> : null}
    </figure>
  )
}
