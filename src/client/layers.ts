/**
 * The layers a drawn state is built from, bottom to top: the page, then every
 * surface painted over another (a panel, a dialog, a menu, a popover, a
 * fixed overlay). Read on demand only, since it reads every element's
 * computed style once.
 */
export interface Box {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

export interface Layer {
  readonly index: number
  readonly name: string
  readonly kind: LayerKind
  /** How many layers it sits inside. */
  readonly depth: number
  /** Relative to the root's top left. */
  readonly box: Box
  /** Whether something in it covers its whole box with an opaque fill. */
  readonly opaque: boolean
  /** Takes no pointer: a backdrop, a grain, a glow. Never reported as covering or as covered. */
  readonly decorative: boolean
}

export type LayerKind = "page" | "declared" | "dialog" | "menu" | "popover" | "tooltip" | "fixed" | "raised"

export interface LayerIssue {
  readonly kind: "see-through" | "spills" | "tie"
  readonly layer: string
  readonly said: string
}

export interface Layers {
  readonly layers: readonly Layer[]
  readonly issues: readonly LayerIssue[]
  readonly ms: number
  /** Layers the browser did not measure in time (a page far out of view), measured unclipped instead. */
  readonly unmeasured?: number
}

export interface LayerRules {
  /** Elements the app marks as layers of its own, such as "[data-surface]". */
  readonly selector?: string
  /** A layer's name, when its element gives a better one than the default. */
  readonly name?: (element: Element) => string | undefined
}

/** Roles that make a layer only when they float: a listbox in the page's flow is content, one in a popup is a layer. */
const semantic: readonly [string, LayerKind, "always" | "floating"][] = [
  ["[data-lightbox-layer]", "declared", "always"],
  ['dialog[open], [role="dialog"], [role="alertdialog"]', "dialog", "always"],
  ["[popover]", "popover", "always"],
  ['[role="menu"], [role="listbox"]', "menu", "floating"],
  ['[role="tooltip"]', "tooltip", "floating"],
]

interface Found {
  readonly element: Element
  readonly kind: LayerKind
  readonly order: readonly number[]
  readonly top: boolean
  readonly dom: number
}

const alpha = (color: string) => {
  if (color === "transparent") return 0
  const match = /rgba?\(([^)]+)\)/.exec(color)
  if (!match) return 1
  const parts = match[1].split(/[\s,/]+/).filter(Boolean)
  return parts.length > 3 ? Number.parseFloat(parts[3]) : 1
}

function meet(a: Box, b: Box): Box {
  const x = Math.max(a.x, b.x)
  const y = Math.max(a.y, b.y)
  return { x, y, width: Math.max(0, Math.min(a.x + a.width, b.x + b.width) - x), height: Math.max(0, Math.min(a.y + a.height, b.y + b.height) - y) }
}

/** Whether `inner` lies inside `outer`, give or take the pixel each loses to rounding. */
function within(inner: Box, outer: Box): boolean {
  return (
    inner.x >= outer.x - 1 &&
    inner.y >= outer.y - 1 &&
    inner.x + inner.width <= outer.x + outer.width + 1 &&
    inner.y + inner.height <= outer.y + outer.height + 1
  )
}

function overlap(a: Box, b: Box): number {
  const width = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)
  const height = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y)
  return width > 0 && height > 0 ? width * height : 0
}

function fills(style: CSSStyleDeclaration): boolean {
  return (
    alpha(style.backgroundColor) >= 0.99 ||
    (style.backgroundImage !== "none" && style.backgroundImage !== "") ||
    (style.backdropFilter !== "none" && style.backdropFilter !== "") ||
    ((style as unknown as Record<string, string>).webkitBackdropFilter ?? "none") !== "none"
  )
}

/** An element, or something inside it no more than three levels down, paints over at least 90% of its box. */
function opaque(element: Element, box: DOMRectReadOnly, styleOf: (element: Element) => CSSStyleDeclaration): boolean {
  const area = box.width * box.height
  if (area === 0) return true
  let level: Element[] = [element]
  for (let depth = 0; depth < 4 && level.length > 0; depth++) {
    for (const each of level) {
      const own = each.getBoundingClientRect()
      if (overlap(own, box) >= area * 0.9 && fills(styleOf(each))) return true
    }
    level = level.flatMap((each) => [...each.children]).slice(0, 64)
  }
  return false
}

function nameOf(element: Element, kind: LayerKind, rules: LayerRules): string {
  const declared = element.getAttribute("data-lightbox-layer")
  if (declared) return declared
  const named = rules.name?.(element)
  if (named) return named
  const label = element.getAttribute("aria-label")
  if (label) return label
  const labelledBy = element.getAttribute("aria-labelledby")
  const labelText = labelledBy ? element.ownerDocument.getElementById(labelledBy)?.textContent?.trim() : undefined
  if (labelText) return labelText
  const role = element.getAttribute("role")
  const className = typeof element.className === "string" ? element.className.split(/\s+/).find(Boolean) : undefined
  return [kind === "raised" || kind === "fixed" ? undefined : role ?? kind, className ?? element.tagName.toLowerCase()]
    .filter(Boolean)
    .join(" ")
}

/**
 * Where each element shows, as the browser clips it: an IntersectionObserver
 * rooted at `root` with a margin so wide that the root itself cuts nothing,
 * so each rectangle is the element's box cut by every ancestor that really
 * clips it (containing blocks, transforms and containment included), and
 * nothing else. An element clipped away entirely comes back empty. When the
 * browser does not answer in time (a page frame far out of view is not laid
 * out), an element's own box stands in.
 */
interface Shown {
  readonly boxes: Map<Element, DOMRectReadOnly>
  /** Elements the browser did not measure in time, given their own box. */
  readonly unmeasured: number
}

function shownBoxes(root: HTMLElement, elements: readonly Element[]): Promise<Shown> {
  const shown = new Map<Element, DOMRectReadOnly>()
  if (elements.length === 0) return Promise.resolve({ boxes: shown, unmeasured: 0 })
  const document = root.ownerDocument
  const view = document.defaultView ?? window
  const whole = root === document.body || root === document.documentElement
  return new Promise((resolve) => {
    let timer: ReturnType<typeof setTimeout> | undefined
    const finish = () => {
      clearTimeout(timer)
      observer.disconnect()
      let unmeasured = 0
      for (const element of elements)
        if (!shown.has(element)) {
          unmeasured++
          shown.set(element, element.getBoundingClientRect())
        }
      resolve({ boxes: shown, unmeasured })
    }
    const observer = new view.IntersectionObserver(
      (entries) => {
        for (const entry of entries) shown.set(entry.target, entry.isIntersecting ? entry.intersectionRect : new DOMRect(0, 0, 0, 0))
        if (shown.size >= elements.length) finish()
      },
      { root: whole ? document : root, rootMargin: "100000px" },
    )
    for (const element of elements) observer.observe(element)
    timer = setTimeout(finish, 1000)
  })
}

/** Reads the layers under `root`. Every element's style is read once; nothing is written. */
export async function readLayers(root: HTMLElement, rules: LayerRules = {}): Promise<Layers> {
  const started = performance.now()
  const view = root.ownerDocument.defaultView ?? window
  const styles = new Map<Element, CSSStyleDeclaration>()
  const styleOf = (element: Element) => {
    let style = styles.get(element)
    if (!style) styles.set(element, (style = view.getComputedStyle(element)))
    return style
  }
  const firstBox = root.getBoundingClientRect()
  const rootArea = Math.max(1, firstBox.width * firstBox.height)
  const all = [...root.querySelectorAll("*")]
  const position = new Map(all.map((element, index) => [element, index]))
  const kinds = new Map<Element, LayerKind>()
  const floats = (element: Element) => {
    for (let at: Element | null = element, hops = 0; at && at !== root && hops < 4; at = at.parentElement, hops++) {
      const position = styleOf(at).position
      if (position === "fixed" || position === "absolute") return true
    }
    return element.matches(":popover-open, :modal")
  }
  for (const [selector, kind, when] of semantic)
    for (const element of root.querySelectorAll(selector))
      if (!kinds.has(element) && (when === "always" || floats(element))) kinds.set(element, kind)
  if (rules.selector) for (const element of root.querySelectorAll(rules.selector)) if (!kinds.has(element)) kinds.set(element, "declared")
  for (const element of all) {
    if (kinds.has(element)) continue
    const style = styleOf(element)
    if (style.position === "fixed") kinds.set(element, "fixed")
    else if ((style.position === "absolute" || style.position === "sticky") && style.zIndex !== "auto" && Number(style.zIndex) > 0) {
      const box = element.getBoundingClientRect()
      if (box.width * box.height >= rootArea * 0.02) kinds.set(element, "raised")
    }
  }
  const zOf = (element: Element) => {
    const style = styleOf(element)
    return style.position !== "static" && style.zIndex !== "auto" ? Number(style.zIndex) : undefined
  }
  const transparent = (element: Element) => {
    for (let at: Element | null = element; at && at !== root; at = at.parentElement) if (styleOf(at).opacity === "0") return true
    return false
  }
  const topLayer = (element: Element) => element.matches(":modal, :popover-open")
  const listed = [...kinds.keys()].filter((element) => styleOf(element).display !== "none" && !topLayer(element))
  const { boxes, unmeasured } = await shownBoxes(root, listed)
  const rootBox = root.getBoundingClientRect()
  for (const element of kinds.keys()) if (topLayer(element)) boxes.set(element, element.getBoundingClientRect())
  const clipped = (element: Element) => boxes.get(element) ?? element.getBoundingClientRect()
  const found: Found[] = []
  for (const [element, kind] of kinds) {
    if (!boxes.has(element)) continue
    const box = clipped(element)
    if (box.width < 1 || box.height < 1 || styleOf(element).visibility === "hidden" || styleOf(element).display === "none" || transparent(element)) continue
    const order: number[] = []
    for (let at: Element | null = element; at && at !== root; at = at.parentElement) {
      const z = zOf(at)
      if (z !== undefined) order.unshift(z)
    }
    const top = element.matches(":modal") || (element.hasAttribute("popover") && element.matches(":popover-open"))
    found.push({ element, kind, order, top, dom: position.get(element) ?? 0 })
  }
  const compare = (a: Found, b: Found) => {
    if (a.top !== b.top) return a.top ? 1 : -1
    if (a.element.contains(b.element)) return -1
    if (b.element.contains(a.element)) return 1
    for (let i = 0; i < Math.max(a.order.length, b.order.length); i++) {
      const left = a.order[i] ?? 0
      const right = b.order[i] ?? 0
      if (left !== right) return left - right
    }
    return a.dom - b.dom
  }
  found.sort(compare)
  const relative = (box: DOMRectReadOnly): Box => ({
    x: Math.round(box.x - rootBox.x),
    y: Math.round(box.y - rootBox.y),
    width: Math.round(box.width),
    height: Math.round(box.height),
  })
  const pageLayer: Layer = { index: 0, name: "Page", kind: "page", depth: 0, box: relative(rootBox), opaque: true, decorative: false }
  const layers: Layer[] = [pageLayer]
  const elements: Element[] = [root]
  for (const each of found) {
    const box = clipped(each.element)
    const depth = elements.filter((outer, index) => index > 0 && outer.contains(each.element)).length + 1
    layers.push({
      index: layers.length,
      name: nameOf(each.element, each.kind, rules),
      kind: each.kind,
      depth,
      box: relative(box),
      opaque: opaque(each.element, box, styleOf),
      decorative: styleOf(each.element).pointerEvents === "none",
    })
    elements.push(each.element)
  }
  const issues: LayerIssue[] = []
  for (let i = 1; i < layers.length; i++) {
    const layer = layers[i]
    const box = layer.box
    const over = Math.max(-box.x, -box.y, box.x + box.width - pageLayer.box.width, box.y + box.height - pageLayer.box.height)
    const shown = overlap(box, pageLayer.box) > 0
    if (layer.decorative) continue
    if (layer.kind !== "fixed" && shown && over > 1)
      issues.push({ kind: "spills", layer: layer.name, said: `${layer.name} reaches ${Math.round(over)} px past the edge` })
    if (!layer.opaque && !layer.decorative && layer.kind !== "tooltip" && layer.kind !== "raised") {
      const backings = layers.slice(1, i).filter((below) => below.opaque && elements[below.index].contains(elements[i]))
      const under = layers
        .slice(1, i)
        .find(
          (below) =>
            !below.decorative &&
            overlap(below.box, box) > 0 &&
            !backings.some((backing) => backing.index > below.index && within(meet(below.box, box), backing.box)) &&
            !elements[i].contains(elements[below.index]) &&
            !elements[below.index].contains(elements[i]),
        )
      if (under) issues.push({ kind: "see-through", layer: layer.name, said: `${layer.name} lets ${under.name} show through` })
    }
    for (let j = 1; j < i; j++) {
      const other = found[j - 1]
      const self = found[i - 1]
      if (layers[j].decorative || other.top !== self.top || other.element.contains(self.element) || self.element.contains(other.element)) continue
      const same = other.order.length > 0 && other.order.length === self.order.length && other.order.every((z, k) => z === self.order[k])
      if (same && overlap(layers[j].box, box) > 0)
        issues.push({ kind: "tie", layer: layer.name, said: `${layer.name} and ${layers[j].name} share z-index ${self.order.join(".")}; document order decides which is on top` })
    }
  }
  return { layers, issues, ms: Math.round(performance.now() - started), ...(unmeasured ? { unmeasured } : {}) }
}

/** What changed between two readings, by layer name: what opened and what closed. */
export function layerChange(before: readonly Layer[], after: readonly Layer[]): { readonly opened: string[]; readonly closed: string[] } {
  const count = (layers: readonly Layer[]) => {
    const counts = new Map<string, number>()
    for (const layer of layers) counts.set(layer.name, (counts.get(layer.name) ?? 0) + 1)
    return counts
  }
  const was = count(before)
  const now = count(after)
  const opened = [...now].flatMap(([name, n]) => Array(Math.max(0, n - (was.get(name) ?? 0))).fill(name) as string[])
  const closed = [...was].flatMap(([name, n]) => Array(Math.max(0, n - (now.get(name) ?? 0))).fill(name) as string[])
  return { opened, closed }
}
