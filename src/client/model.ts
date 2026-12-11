import type { Feature, Flow, Inventory, Matrix, Setup, State, Todo } from "../index"

export interface Loaded {
  readonly id: string
  readonly file: string
  readonly feature: Feature
  /** What the file declares, in export order: states, flows, matrices and gaps. */
  readonly entries: readonly Entry[]
  /** Every frame-drawing state: plain states, each flow step, each matrix cell. */
  readonly states: readonly LoadedState[]
}

export type Entry =
  | { readonly kind: "state"; readonly id: string; readonly name: string; readonly exportName: string; readonly state: LoadedState }
  | {
      readonly kind: "flow"
      readonly id: string
      readonly name: string
      readonly exportName: string
      readonly tags: readonly string[]
      readonly steps: readonly LoadedState[]
    }
  | {
      readonly kind: "matrix"
      readonly id: string
      readonly name: string
      readonly exportName: string
      readonly tags: readonly string[]
      readonly axes: readonly { readonly name: string; readonly values: readonly string[] }[]
      readonly cells: readonly LoadedState[]
    }
  | { readonly kind: "todo"; readonly id: string; readonly name: string; readonly exportName: string; readonly note?: string }

export interface LoadedState {
  readonly id: string
  readonly exportName: string
  readonly name: string
  readonly state: State
  readonly tags: readonly string[]
  readonly widths: readonly number[]
  /** The flow or matrix this state belongs to, and where in it. */
  readonly part?: Part
  /** A flow step's steps, from the first up to and including its own, taken in order after it is drawn. */
  readonly steps?: Flow["steps"]
  /** Set when the state draws a whole page of the app in a frame. */
  readonly page?: PageMark
}

export interface PageMark {
  readonly url: string | ((cell: Record<string, unknown>) => string)
  readonly height: number
}

export type Part =
  | { readonly kind: "step"; readonly entry: string; readonly entryName: string; readonly index: number; readonly count: number }
  | { readonly kind: "cell"; readonly entry: string; readonly entryName: string; readonly values: Readonly<Record<string, string>> }

/** One entry of the gallery's index, as a script reads it from `window.__lightbox.list()`. */
export interface Listed {
  readonly id: string
  readonly feature: string
  readonly name: string
  readonly file: string
  readonly group: readonly string[]
  readonly tags: readonly string[]
  readonly widths: readonly number[]
  /** "state", or the flow or matrix the frame is a step or cell of. */
  readonly entry: { readonly kind: Entry["kind"]; readonly id: string; readonly name: string }
  readonly step?: number
  /** Whether the state draws a whole page in a frame: heavy, so the CLI shoots these one at a time. */
  readonly page: boolean
  /** How long one of its frames may take to draw, in ms. */
  readonly timeout: number
}

export const defaultWidths = [360, 560, 880] as const

export function slug(text: string): string {
  return text
    .replace(/([a-z0-9])([A-Z])/g, "$1-$2")
    .replace(/([A-Z])([A-Z][a-z])/g, "$1-$2")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
}

/** "LongScriptFolded" reads as "Long script folded". */
export function spoken(exportName: string): string {
  const words = exportName
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/([A-Z])([A-Z][a-z])/g, "$1 $2")
    .replace(/_/g, " ")
    .trim()
    .toLowerCase()
  return words.charAt(0).toUpperCase() + words.slice(1)
}

/** Widths once each, in order: two frames at one width would share one key. */
const distinct = (widths: readonly number[]): readonly number[] => [...new Set(widths)]

const marked = (value: unknown, kind: string): boolean =>
  typeof value === "object" && value !== null && (value as { lightbox?: unknown }).lightbox === kind

function isState(value: unknown): value is State {
  return typeof value === "object" && value !== null && typeof (value as State).render === "function" && !("lightbox" in value)
}

/** How a matrix value reads as a label: strings as they are, everything else as JSON. */
export function label(value: unknown): string {
  if (typeof value === "string") return value
  if (typeof value === "function") return value.name || "function"
  if (value === undefined) return "undefined"
  return JSON.stringify(value) ?? String(value)
}

/** How long a frame of this state may take to draw, and each of its flow steps. */
export function timeoutOf(state: LoadedState, feature: Feature): number {
  return state.state.timeout ?? feature.timeout ?? (state.page ? 30_000 : 10_000)
}

/** A render made by `page()`: drawn as a frame of its own document. */
export function pageOf(render: unknown): PageMark | undefined {
  const mark = (render as { lightboxPage?: PageMark }).lightboxPage
  return mark && (typeof mark.url === "string" || typeof mark.url === "function") ? mark : undefined
}

/** Reads one states file's exports into a feature, its entries and the frames they draw, in export order. */
export function loadFile(file: string, exports: Record<string, unknown>, setup: Setup): Loaded | Error {
  const feature = exports.default as Feature | undefined
  if (!feature || typeof feature.title !== "string") return new Error(`${file} has no default export with a title`)
  const id = slug(feature.title)
  const widths = distinct(feature.widths ?? setup.widths ?? defaultWidths)
  const featureTags = feature.tags ?? []
  const tagsOf = (own: readonly string[] | undefined) => [...new Set([...featureTags, ...(own ?? [])])]
  const entries: Entry[] = []
  const states: LoadedState[] = []
  const order = Array.isArray(exports.__lightboxOrder) ? (exports.__lightboxOrder as string[]) : []
  const names = [...order.filter((name) => name in exports), ...Object.keys(exports).filter((name) => !order.includes(name))]
  const seen = new Set<string>()
  const unique = (wanted: string) => {
    let at = wanted
    for (let n = 2; seen.has(at); n++) at = `${wanted}-${n}`
    seen.add(at)
    return at
  }
  for (const exportName of names) {
    if (exportName === "default" || exportName === "__lightboxOrder") continue
    const value = exports[exportName]
    const entryId = `${id}--${slug(exportName)}`
    if (marked(value, "flow")) {
      const flow = value as Flow
      const name = flow.name ?? spoken(exportName)
      const tags = tagsOf(flow.tags)
      const steps = flow.steps.map(([stepName], index): LoadedState => ({
        id: `${entryId}--${unique(`${entryId}--${slug(stepName) || index + 1}`).slice(entryId.length + 2)}`,
        exportName,
        name: stepName,
        state: { render: flow.start },
        steps: flow.steps.slice(0, index + 1),
        page: pageOf(flow.start),
        tags,
        widths: flow.widths ? distinct(flow.widths) : [Math.max(...widths)],
        part: { kind: "step", entry: entryId, entryName: name, index, count: flow.steps.length },
      }))
      entries.push({ kind: "flow", id: entryId, name, exportName, tags, steps })
      states.push(...steps)
    } else if (marked(value, "matrix")) {
      const matrix = value as Matrix
      const name = matrix.name ?? spoken(exportName)
      const tags = tagsOf(matrix.tags)
      const axes = matrix.axes.map(([axis, values]) => ({ name: axis, values: values.map(label) }))
      const combos = matrix.axes.reduce<Record<string, unknown>[]>(
        (sofar, [axis, values]) => sofar.flatMap((cell) => values.map((value) => ({ ...cell, [axis]: value }))),
        [{}],
      )
      const cells = combos.map((cell): LoadedState => {
        const values = Object.fromEntries(Object.entries(cell).map(([axis, value]) => [axis, label(value)]))
        const cellName = Object.values(values).join(" · ") || name
        return {
          id: `${entryId}--${unique(`${entryId}--${slug(cellName) || "cell"}`).slice(entryId.length + 2)}`,
          exportName,
          name: cellName,
          state: {
            render: () => matrix.render(cell),
            play: matrix.play ? (context) => matrix.play!(context, cell) : undefined,
          },
          page: pageOf(matrix.render),
          tags,
          widths: matrix.widths ? distinct(matrix.widths) : [Math.min(...widths)],
          part: { kind: "cell", entry: entryId, entryName: name, values },
        }
      })
      entries.push({ kind: "matrix", id: entryId, name, exportName, tags, axes, cells })
      states.push(...cells)
    } else if (marked(value, "todo")) {
      const gap = value as Todo
      entries.push({ kind: "todo", id: entryId, name: gap.name ?? spoken(exportName), exportName, note: gap.note })
    } else {
      const state: State | undefined =
        typeof value === "function" ? { render: value as () => never } : isState(value) ? value : undefined
      if (!state) continue
      const loaded: LoadedState = {
        id: entryId,
        exportName,
        name: state.name ?? spoken(exportName),
        state,
        tags: tagsOf(state.tags),
        widths: state.widths ? distinct(state.widths) : widths,
        page: pageOf(state.render),
      }
      entries.push({ kind: "state", id: entryId, name: loaded.name, exportName, state: loaded })
      states.push(loaded)
    }
  }
  return { id, file, feature, entries, states }
}

function entryOf(state: LoadedState): Listed["entry"] {
  if (!state.part) return { kind: "state", id: state.id, name: state.name }
  return { kind: state.part.kind === "step" ? "flow" : "matrix", id: state.part.entry, name: state.part.entryName }
}

export function listed(features: readonly Loaded[]): Listed[] {
  return features.flatMap((feature) =>
    feature.states.map((state) => ({
      id: state.id,
      feature: feature.feature.title,
      name: state.part?.kind === "step" ? `${state.part.entryName} ${state.part.index + 1}. ${state.name}` : state.part ? `${state.part.entryName}: ${state.name}` : state.name,
      file: feature.file,
      group: feature.feature.title.split("/").slice(0, -1),
      tags: state.tags,
      widths: state.widths,
      entry: entryOf(state),
      ...(state.part?.kind === "step" ? { step: state.part.index } : {}),
      page: state.page !== undefined,
      timeout: timeoutOf(state, feature.feature),
    })),
  )
}

export interface CoverageRow {
  readonly title: string
  readonly id: string
  readonly file?: string
  /** What the inventory names for this feature, or what the file declares when the inventory does not name it. */
  readonly expected: readonly string[]
  readonly mapped: readonly string[]
  readonly missing: readonly string[]
  /** Declared but not in the inventory: still drawn and counted as mapped. */
  readonly extra: readonly string[]
  readonly kinds: Readonly<Record<string, Entry["kind"]>>
  /** Notes on gaps declared with `todo()`. */
  readonly notes: Readonly<Record<string, string>>
}

export interface Coverage {
  readonly rows: readonly CoverageRow[]
  readonly expected: number
  readonly mapped: number
}

/**
 * What is drawn against what should be. An entry is mapped when its name or
 * export name matches an inventory name, ignoring case and spacing; a `todo()`
 * entry is never mapped. A feature the inventory leaves out counts what its
 * file declares; one with no file counts all of its names as missing.
 */
export function coverage(features: readonly Loaded[], inventory: Inventory = {}): Coverage {
  const byTitle = new Map(features.map((feature) => [slug(feature.feature.title), feature]))
  const titles = [...new Set([...Object.keys(inventory), ...features.map((feature) => feature.feature.title)])]
  const known = new Map(Object.keys(inventory).map((title) => [slug(title), title]))
  const rows: CoverageRow[] = []
  const done = new Set<string>()
  for (const given of titles) {
    const key = slug(given)
    if (done.has(key)) continue
    done.add(key)
    const title = known.get(key) ?? given
    const feature = byTitle.get(key)
    const entries = feature?.entries ?? []
    const named = (entry: Entry) => [
      slug(entry.name),
      slug(entry.exportName),
      ...(entry.kind === "matrix" ? entry.cells.map((cell) => slug(cell.name)) : []),
      ...(entry.kind === "flow" ? entry.steps.map((step) => slug(step.name)) : []),
    ]
    const drawn = entries.filter((entry) => entry.kind !== "todo")
    const wanted = Object.hasOwn(inventory, title) ? inventory[title] : entries.map((entry) => entry.name)
    const mapped = wanted.filter((name) => drawn.some((entry) => named(entry).includes(slug(name))))
    const missing = wanted.filter((name) => !mapped.includes(name))
    const extra = drawn
      .filter((entry) => !wanted.some((name) => named(entry).includes(slug(name))))
      .map((entry) => entry.name)
    const kinds: Record<string, Entry["kind"]> = {}
    const notes: Record<string, string> = {}
    for (const entry of entries) {
      kinds[slug(entry.name)] = entry.kind
      kinds[slug(entry.exportName)] = entry.kind
      if (entry.kind === "matrix") for (const cell of entry.cells) kinds[slug(cell.name)] ??= "matrix"
      if (entry.kind === "flow") for (const step of entry.steps) kinds[slug(step.name)] ??= "flow"
      if (entry.kind === "todo" && entry.note) {
        notes[slug(entry.name)] = entry.note
        notes[slug(entry.exportName)] = entry.note
      }
    }
    rows.push({ title, id: key, file: feature?.file, expected: wanted, mapped: [...mapped, ...extra], missing, extra, kinds, notes })
  }
  rows.sort((a, b) => a.title.localeCompare(b.title))
  return {
    rows,
    expected: rows.reduce((sum, row) => sum + row.expected.length + row.extra.length, 0),
    mapped: rows.reduce((sum, row) => sum + row.mapped.length, 0),
  }
}
