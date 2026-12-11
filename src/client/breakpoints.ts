/**
 * The widths where an app's CSS changes: every width a `@media` or
 * `@container` condition tests, in px. Pure parsing here; reading the
 * stylesheets is `readBreakpoints`.
 */
export type BreakpointKind = "media" | "container"

export interface Breakpoint {
  /** The first width the condition's side holds at, in px: `min-width: 640px` and `width >= 40rem` give 640; `max-width: 767px` gives 768. */
  readonly width: number
  readonly kind: BreakpointKind
  /** The condition as written, for a tooltip. */
  readonly said: string
}

const length = (value: string, unit: string, rem: number): number | undefined => {
  const number = Number.parseFloat(value)
  if (!Number.isFinite(number)) return undefined
  const px = unit === "px" ? number : unit === "rem" || unit === "em" ? number * rem : undefined
  return px === undefined ? undefined : Math.round(px * 100) / 100
}

/**
 * The widths one condition text tests. A width that starts a range (`>=`,
 * `min-`) is itself; one that ends it (`<=`, `max-`) is the next pixel, so a
 * breakpoint always names the first width on its far side. `>` and `<` are
 * exact edges.
 */
export function widthsIn(condition: string, rem = 16): number[] {
  const found: number[] = []
  const put = (value: number | undefined) => {
    if (value !== undefined && value > 0) found.push(Math.round(value))
  }
  const unit = String.raw`(-?[\d.]+)(px|rem|em)`
  for (const match of condition.matchAll(new RegExp(String.raw`(min|max)-(?:inline-size|width)\s*:\s*${unit}`, "gi"))) {
    const at = length(match[2], match[3].toLowerCase(), rem)
    put(match[1].toLowerCase() === "min" ? at : at === undefined ? undefined : at + (Number.isInteger(at) ? 1 : 0))
  }
  // Range syntax, either way round: `width >= 40rem`, `40rem <= width < 64rem`.
  for (const match of condition.matchAll(new RegExp(String.raw`(?:width|inline-size)\s*(>=|<=|>|<)\s*${unit}`, "gi"))) {
    const at = length(match[2], match[3].toLowerCase(), rem)
    put(at === undefined ? undefined : match[1] === "<=" ? at + 1 : match[1] === ">" ? at + 1 : at)
  }
  for (const match of condition.matchAll(new RegExp(String.raw`${unit}\s*(>=|<=|>|<)\s*(?:width|inline-size)`, "gi"))) {
    const at = length(match[1], match[2].toLowerCase(), rem)
    put(at === undefined ? undefined : match[3] === ">=" ? at + 1 : match[3] === "<" ? at + 1 : at)
  }
  return [...new Set(found)]
}

/** Every distinct breakpoint, narrowest first; one width tested by both kinds is listed once per kind. */
export function collect(conditions: readonly { readonly kind: BreakpointKind; readonly said: string }[], rem = 16): Breakpoint[] {
  const seen = new Map<string, Breakpoint>()
  for (const { kind, said } of conditions)
    for (const width of widthsIn(said, rem)) {
      const key = `${kind}:${width}`
      if (!seen.has(key)) seen.set(key, { width, kind, said })
    }
  return [...seen.values()].sort((a, b) => a.width - b.width || a.kind.localeCompare(b.kind))
}

/** Which side of each breakpoint a width is on: the widest breakpoint at or under it, and the next one up. */
export function between(breakpoints: readonly Breakpoint[], width: number): { readonly from?: Breakpoint; readonly to?: Breakpoint } {
  let from: Breakpoint | undefined
  let to: Breakpoint | undefined
  for (const each of breakpoints) {
    if (each.width <= width) from = each
    else if (!to || each.width < to.width) to = each
  }
  return { from, to }
}

/** Stylesheets Lightbox brings itself, which are not the app's. */
const ours = /[@+]nessalabs[/+]lightbox|\/lightbox\/src\/client\//

/** Every width breakpoint in a document's own stylesheets (the app's, never Lightbox's). Sheets it may not read are skipped. */
export function readBreakpoints(page: Document): Breakpoint[] {
  const view = page.defaultView
  if (!view) return []
  const conditions: { kind: BreakpointKind; said: string }[] = []
  const walk = (rules: CSSRuleList) => {
    for (const rule of rules) {
      if (rule instanceof view.CSSMediaRule) conditions.push({ kind: "media", said: rule.conditionText })
      else if ("CSSContainerRule" in view && rule instanceof (view as unknown as { CSSContainerRule: typeof CSSRule }).CSSContainerRule)
        conditions.push({ kind: "container", said: (rule as CSSRule & { conditionText: string }).conditionText })
      if ("cssRules" in rule && (rule as CSSGroupingRule).cssRules) walk((rule as CSSGroupingRule).cssRules)
    }
  }
  for (const sheet of page.styleSheets) {
    const owner = sheet.ownerNode as Element | null
    const from = sheet.href ?? owner?.getAttribute?.("data-vite-dev-id") ?? ""
    if (ours.test(from)) continue
    try {
      walk(sheet.cssRules)
    } catch {
      // A stylesheet from another origin: its rules are not readable.
    }
  }
  const rem = Number.parseFloat(view.getComputedStyle(page.documentElement).fontSize) || 16
  return collect(conditions, rem)
}
