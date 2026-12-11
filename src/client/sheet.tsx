import { useState } from "react"
import type { Setup } from "../index"
import { EntryRow } from "./entries"
import { Frame } from "./frame"
import type { Entry, Loaded, LoadedState } from "./model"
import type { Route } from "./route"
import { expectFrames, noteSettled } from "./settled"

const statesOf = (entry: Entry): readonly LoadedState[] =>
  entry.kind === "state" ? [entry.state] : entry.kind === "flow" ? entry.steps : entry.kind === "matrix" ? entry.cells : []

/**
 * Every matching entry on one plain page, for `lightbox shoot` to capture as
 * one image. Nothing is lazy: every frame draws, and `settled()` waits for
 * them all. `?state=` draws one frame alone; `?entry=` one flow or matrix.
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
  const alone = route.state
    ? features.flatMap((feature) => feature.states.filter((state) => state.id === route.state).map((state) => ({ feature, state })))[0]
    : undefined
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
  const framesOf = (state: LoadedState, matrixOrFlow: boolean) =>
    matrixOrFlow ? 1 : (widths ? state.widths.filter((width) => widths.includes(width)) : state.widths).length || 1
  const total = alone
    ? (widths ?? alone.state.widths).length
    : rows.reduce((sum, { entry }) => sum + statesOf(entry).reduce((count, state) => count + framesOf(state, entry.kind !== "state"), 0), 0)
  useState(() => expectFrames(total))
  const title = route.tag ? `#${route.tag}` : route.feature ? (rows[0]?.feature.feature.title ?? route.feature) : "All states"
  const shared = { setup, theme, widths, layers, go: () => {}, lazy: false, note: noteSettled }
  if (alone)
    return (
      <div className="lb-sheet lb-sheet-alone" data-lightbox-sheet>
        {(widths ?? alone.state.widths).map((width) => (
          <Frame key={width} state={alone.state} feature={alone.feature.feature} setup={setup} width={width} theme={theme} layers={layers} caption={null} onSettled={noteSettled} />
        ))}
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
