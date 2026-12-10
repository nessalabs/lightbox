import type { Feature, Setup, State } from "../index"

export interface Loaded {
  readonly id: string
  readonly file: string
  readonly feature: Feature
  readonly states: readonly LoadedState[]
}

export interface LoadedState {
  readonly id: string
  readonly exportName: string
  readonly name: string
  readonly state: State
  readonly tags: readonly string[]
  readonly widths: readonly number[]
}

/** One entry of the gallery's index, as a script reads it from `window.__proofsheet.list()`. */
export interface Listed {
  readonly id: string
  readonly feature: string
  readonly name: string
  readonly file: string
  readonly group: readonly string[]
  readonly tags: readonly string[]
  readonly widths: readonly number[]
}

export const defaultWidths = [360, 560, 880] as const

export function slug(text: string): string {
  return text
    .replace(/([a-z0-9])([A-Z])/g, "$1-$2")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
}

/** "LongScriptFolded" reads as "Long script folded". */
export function spoken(exportName: string): string {
  const words = exportName
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/_/g, " ")
    .trim()
    .toLowerCase()
  return words.charAt(0).toUpperCase() + words.slice(1)
}

function isState(value: unknown): value is State {
  return typeof value === "object" && value !== null && typeof (value as State).render === "function"
}

/** Reads one states file's exports into a feature and its states, in export order. */
export function loadFile(
  file: string,
  exports: Record<string, unknown>,
  setup: Setup,
): Loaded | Error {
  const feature = exports.default as Feature | undefined
  if (!feature || typeof feature.title !== "string")
    return new Error(`${file} has no default export with a title`)
  const id = slug(feature.title)
  const widths = feature.widths ?? setup.widths ?? defaultWidths
  const states: LoadedState[] = []
  const order = Array.isArray(exports.__lightboxOrder) ? (exports.__lightboxOrder as string[]) : []
  const names = [...order.filter((name) => name in exports), ...Object.keys(exports).filter((name) => !order.includes(name))]
  for (const exportName of names) {
    const value = exports[exportName]
    if (exportName === "default" || exportName === "__lightboxOrder") continue
    const state: State | undefined =
      typeof value === "function" ? { render: value as () => never } : isState(value) ? value : undefined
    if (!state) continue
    states.push({
      id: `${id}--${slug(exportName)}`,
      exportName,
      name: state.name ?? spoken(exportName),
      state,
      tags: [...new Set([...(feature.tags ?? []), ...(state.tags ?? [])])],
      widths: state.widths ?? widths,
    })
  }
  return { id, file, feature, states }
}

export function listed(features: readonly Loaded[]): Listed[] {
  return features.flatMap((feature) =>
    feature.states.map((state) => ({
      id: state.id,
      feature: feature.feature.title,
      name: state.name,
      file: feature.file,
      group: feature.feature.title.split("/").slice(0, -1),
      tags: state.tags,
      widths: state.widths,
    })),
  )
}
