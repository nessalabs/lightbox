export type Route =
  | { readonly view: "feature"; readonly feature?: string }
  | { readonly view: "tag"; readonly tag: string }
  | { readonly view: "state"; readonly state: string }
  | { readonly view: "coverage" }
  | { readonly view: "sheet"; readonly feature?: string; readonly tag?: string; readonly state?: string; readonly states?: readonly string[]; readonly entry?: string; readonly nopages?: boolean }

export interface Shown {
  readonly route: Route
  readonly widths?: readonly number[]
  readonly theme?: string
  readonly query: string
  /** Read each frame's layers as it settles, and show them. */
  readonly layers: boolean
}

export function readLocation(): Shown {
  const params = new URLSearchParams(location.search)
  const widths = [...new Set(params.get("w")?.split(",").map(Number).filter((n) => n > 0))]
  const theme = params.get("theme") ?? undefined
  const query = params.get("q") ?? ""
  const feature = params.get("feature") ?? undefined
  const tag = params.get("tag") ?? undefined
  const state = params.get("state") ?? undefined
  const entry = params.get("entry") ?? undefined
  const route: Route = params.has("sheet")
    ? { view: "sheet", feature, tag, state, states: params.getAll("state"), entry, nopages: params.has("nopages") }
    : params.has("coverage")
      ? { view: "coverage" }
      : state
        ? { view: "state", state }
        : tag
          ? { view: "tag", tag }
          : { view: "feature", feature }
  return { route, widths: widths?.length ? widths : undefined, theme, query, layers: params.has("layers") }
}

export function hrefFor(shown: Shown): string {
  const params = new URLSearchParams()
  const route = shown.route
  if (route.view === "sheet") params.set("sheet", "")
  if (route.view === "coverage") params.set("coverage", "")
  if ("feature" in route && route.feature) params.set("feature", route.feature)
  if ("tag" in route && route.tag) params.set("tag", route.tag)
  if ("state" in route && route.state) params.set("state", route.state)
  if ("entry" in route && route.entry) params.set("entry", route.entry)
  if (route.view === "sheet" && route.nopages) params.set("nopages", "")
  if (shown.widths) params.set("w", shown.widths.join(","))
  if (shown.theme) params.set("theme", shown.theme)
  if (shown.query) params.set("q", shown.query)
  if (shown.layers) params.set("layers", "")
  const search = params.toString().replace(/=(&|$)/g, "$1")
  return location.pathname + (search ? `?${search}` : "")
}
