import type { Setup } from "../index"
import { EntryRow } from "./entries"
import { Frame } from "./frame"
import type { Entry, Loaded, LoadedState } from "./model"
import type { Route } from "./route"

const statesOf = (entry: Entry): readonly LoadedState[] =>
  entry.kind === "state" ? [entry.state] : entry.kind === "flow" ? entry.steps : entry.kind === "matrix" ? entry.cells : []

/**
 * Every matching entry on one plain page, for `lightbox shoot` to capture as
 * one image. Nothing is lazy: every frame draws and registers itself, and
 * `settled()` waits for them all. `?state=` (repeatable) draws those frames
 * alone; `?entry=` one flow or matrix.
 */
export function Sheet({
  features,
  setup,
  route,
  widths,
  theme,
  layers,
}: {
  features: readonly Loaded[]
  setup: Setup
  route: Extract<Route, { view: "sheet" }>
  widths?: readonly number[]
  theme: string
  layers: boolean
}) {
  const picked = route.states ?? (route.state ? [route.state] : [])
  const alone = features.flatMap((feature) => feature.states.filter((state) => picked.includes(state.id)).map((state) => ({ feature, state })))
  const rows = features.flatMap((feature) =>
    feature.entries
      .filter(
        (entry) =>
          (!route.feature || feature.id === route.feature) &&
          (!route.entry || entry.id === route.entry) &&
          (!route.nopages || !statesOf(entry).some((state) => state.page)) &&
          (!route.tag || statesOf(entry).some((state) => state.tags.includes(route.tag!))),
      )
      .map((entry) => ({ feature, entry })),
  )
  const title = route.tag ? `#${route.tag}` : route.feature ? (rows[0]?.feature.feature.title ?? route.feature) : "All states"
  const shared = { setup, theme, widths, layers, go: () => {}, lazy: false, note: () => {} }
  if (picked.length > 0)
    return (
      <div className="lb-sheet lb-sheet-alone" data-lightbox-sheet>
        {alone.flatMap(({ feature, state }) =>
          (widths ?? state.widths).map((width) => (
            <Frame key={`${state.id}@${width}`} state={state} feature={feature.feature} setup={setup} width={width} theme={theme} layers={layers} caption={null} />
          )),
        )}
      </div>
    )
  return (
    <div className="lb-sheet" data-lightbox-sheet>
      <header className="lb-sheet-head">
        <strong>{title}</strong>
        <span>
          {rows.length} entries · {theme}
        </span>
      </header>
      {rows.map(({ feature, entry }) => (
        <EntryRow key={entry.id} entry={entry} feature={feature} shared={shared} from={route.feature ? undefined : feature.feature.title} />
      ))}
      {rows.length === 0 ? <p className="lb-muted">Nothing matches.</p> : null}
    </div>
  )
}
