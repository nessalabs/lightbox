import { useEffect, useRef, useState } from "react"
import { createRoot } from "react-dom/client"
import type { Setup } from "../index"
import { Frame, type Settled } from "./frame"
import { layerChange, readLayers, type Layer, type Layers } from "./layers"
import { defaultWidths, type Loaded, type LoadedState } from "./model"
import type { Shown } from "./route"

type Go = (next: Partial<Shown>) => void

/** The state's siblings in its flow or matrix, so the live view can step through them. */
function siblings(feature: Loaded, state: LoadedState): readonly LoadedState[] {
  if (!state.part) return []
  return feature.states.filter((each) => each.part?.entry === state.part!.entry)
}

/** One state, live: the real component at a width you drag, with its checks, components and layers. */
export function Live({ feature, state, setup, theme, go }: { feature: Loaded; state: LoadedState; setup: Setup; theme: string; go: Go }) {
  const [width, setWidth] = useState(state.widths[Math.min(1, state.widths.length - 1)] ?? defaultWidths[1])
  const [round, setRound] = useState(0)
  const [result, setResult] = useState<Settled>()
  const [layers, setLayers] = useState<Layers>()
  const [before, setBefore] = useState<Layers>()
  const [lit, setLit] = useState<number>()
  const [exploded, setExploded] = useState(false)
  const [copied, setCopied] = useState(false)
  const [comparing, setComparing] = useState(false)
  const stopComparing = useRef<(() => void) | null>(null)
  useEffect(() => () => stopComparing.current?.(), [])
  const root = useRef<HTMLElement | null>(null)
  const stage = useRef<HTMLDivElement>(null)
  const family = siblings(feature, state)
  const at = family.indexOf(state)
  const step = state.part?.kind === "step" ? state.part : undefined
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (document.activeElement?.tagName === "INPUT") return
      if (event.key === "ArrowRight" && at >= 0 && family[at + 1]) go({ route: { view: "state", state: family[at + 1].id } })
      else if (event.key === "ArrowLeft" && at > 0) go({ route: { view: "state", state: family[at - 1].id } })
      else {
        const index = Number(event.key) - 1
        if (state.widths[index]) setWidth(state.widths[index])
      }
    }
    addEventListener("keydown", key)
    return () => removeEventListener("keydown", key)
  }, [state.widths, family, at, go])
  const reading = useRef(0)
  useEffect(() => () => void (reading.current = -1), [])
  const read = () => {
    const at = root.current
    if (!at || reading.current < 0) return
    const ticket = ++reading.current
    void readLayers(at, setup.layers).then((read) => {
      if (reading.current === ticket && root.current === at) setLayers(read)
    })
  }
  const link = `${location.origin}${location.pathname}?state=${state.id}&theme=${theme}`
  const parentName = feature.feature.title.split("/").at(-1)
  const change = layers && before ? layerChange(before.layers, layers.layers) : undefined
  return (
    <div className="lb-live">
      <div className="lb-live-bar">
        <button type="button" className="lb-link" onClick={() => go({ route: { view: "feature", feature: feature.id } })}>
          ← {parentName}
        </button>
        <span className="lb-muted">
          {feature.feature.title.split("/").join(" / ")} /{state.part ? ` ${state.part.entryName} /` : ""}
        </span>
        <strong>{step ? `${step.index + 1}. ${state.name}` : state.name}</strong>
        <div className="lb-chips">
          {family.length > 1 ? (
            <>
              <button type="button" className="lb-chip" disabled={at <= 0} onClick={() => go({ route: { view: "state", state: family[at - 1].id } })} aria-label="Previous">
                ←
              </button>
              <span className="lb-muted">
                {at + 1} of {family.length}
              </span>
              <button type="button" className="lb-chip" disabled={at >= family.length - 1} onClick={() => go({ route: { view: "state", state: family[at + 1].id } })} aria-label="Next">
                →
              </button>
            </>
          ) : null}
          <span>Snap to</span>
          {state.widths.map((each) => (
            <button key={each} type="button" className="lb-chip" aria-pressed={each === width} onClick={() => setWidth(each)}>
              {each}
            </button>
          ))}
          <button
            type="button"
            className="lb-chip"
            onClick={() => {
              setLayers(undefined)
              setRound((n) => n + 1)
            }}
          >
            Redraw
          </button>
        </div>
      </div>
      <div className="lb-live-body">
        <div className="lb-live-stage" ref={stage}>
          <p className="lb-muted">
            {step ? `Drawn fresh and taken through steps 1 to ${step.index + 1}. ← and → walk the flow. ` : ""}Drag the edge to resize, or press 1, 2, 3 for the snap widths.
          </p>
          <div className="lb-live-holder">
            <Frame
              key={round}
              state={state}
              feature={feature.feature}
              setup={setup}
              width={width}
              theme={theme}
              resizable
              layers
              onRoot={(element) => (root.current = element)}
              onSettled={(settled) => {
                setResult(settled)
                setLayers(settled.layers)
              }}
            />
            {lit !== undefined && layers ? <Outline layer={layers.layers[lit]} root={root.current} stage={stage.current} /> : null}
          </div>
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
                Drawn in {result.status.ms} ms{result.checks.length > 0 ? ", checks passed" : ""}
              </p>
            )}
          </section>
          {step && at > 0 ? (
            <section>
              <h2>Since step {at}</h2>
              {change ? (
                <p className="lb-change">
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
                  className="lb-chip"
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
            </section>
          ) : null}
          <section>
            <div className="lb-section-head">
              <h2>Layers</h2>
              <button type="button" className="lb-chip" aria-pressed={exploded} disabled={!layers} onClick={() => setExploded((was) => !was)}>
                Exploded
              </button>
              <button type="button" className="lb-chip" disabled={!result} onClick={read}>
                Read again
              </button>
            </div>
            {!layers ? (
              <p className="lb-muted">Read once the state settles.</p>
            ) : (
              <>
                {layers.issues.length > 0 ? (
                  <ul className="lb-issues">
                    {layers.issues.map((issue, index) => (
                      <li key={index} data-kind={issue.kind}>
                        {issue.said}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="lb-muted">Nothing shows through, spills or ties. Read in {layers.ms} ms.</p>
                )}
                {exploded ? <Exploded layers={layers.layers} lit={lit} light={setLit} /> : null}
                <ol className="lb-layers" onPointerLeave={() => setLit(undefined)}>
                  {[...layers.layers].reverse().map((layer) => (
                    <li
                      key={layer.index}
                      data-lit={lit === layer.index || undefined}
                      style={{ paddingLeft: 6 + layer.depth * 12 }}
                      onPointerEnter={() => setLit(layer.index)}
                    >
                      <span className="lb-layer-kind">{layer.kind}</span>
                      <span className="lb-layer-name">{layer.name}</span>
                      <span className="lb-muted">
                        {layer.box.width}×{layer.box.height}
                        {layer.opaque ? "" : " · clear"}
                      </span>
                    </li>
                  ))}
                </ol>
              </>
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
                {result.checks.map((check, index) => (
                  <li key={index} data-holds={check.holds}>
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
                {result.components.length === 0 ? <span className="lb-muted">{state.page ? "Inside the page's own document" : "None of the app's own"}</span> : null}
                {result.components.map((used) => (
                  <code key={used.name + used.file} className="lb-component" title={used.file}>
                    {used.name}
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

function Outline({ layer, root, stage }: { layer?: Layer; root: HTMLElement | null; stage: HTMLElement | null }) {
  if (!layer || !root || !stage) return null
  const frame = root.ownerDocument === document ? null : root.ownerDocument.defaultView?.frameElement
  const origin = (frame ?? root).getBoundingClientRect()
  const holder = stage.querySelector(".lb-live-holder")?.getBoundingClientRect()
  if (!holder) return null
  const inner = frame ? root.getBoundingClientRect() : { x: 0, y: 0 }
  return (
    <div
      className="lb-outline"
      style={{
        transform: `translate(${origin.x - holder.x + (frame ? inner.x : 0) + layer.box.x}px, ${origin.y - holder.y + (frame ? inner.y : 0) + layer.box.y}px)`,
        width: layer.box.width,
        height: layer.box.height,
      }}
    >
      <span>{layer.name}</span>
    </div>
  )
}

/** The layers pulled apart in depth, bottom to top: boxes only, so it costs nothing to draw. */
function Exploded({ layers, lit, light }: { layers: readonly Layer[]; lit?: number; light: (index?: number) => void }) {
  const page = layers[0]?.box ?? { width: 1, height: 1 }
  const scale = Math.min(220 / page.width, 160 / page.height)
  return (
    <div className="lb-exploded" style={{ height: page.height * scale + layers.length * 14 + 60 }} onPointerLeave={() => light(undefined)}>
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
              transform: `translate3d(${layer.box.x * scale}px, ${layer.box.y * scale}px, ${layer.index * 22}px)`,
            }}
            onPointerEnter={() => light(layer.index)}
            title={layer.name}
          />
        ))}
      </div>
    </div>
  )
}
