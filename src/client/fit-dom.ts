/**
 * Reads a drawn frame for `fit.ts`, and stresses it. Content is what a
 * person reads or presses: an element with its own text, an image, an icon,
 * a field. Pieces are compared only with others in their own layer: a
 * popover, a badge or a fixed bar is drawn over the page on purpose. What is
 * hidden from people (aria-hidden, inert) is left out.
 */
import { overlaps, type Finding, type Piece } from "../fit.js"
import { ownerOf } from "./frame"

const replaced = new Set(["IMG", "SVG", "VIDEO", "CANVAS", "INPUT", "TEXTAREA", "SELECT", "PROGRESS", "METER"])

const ownText = (element: Element) => {
  let text = ""
  for (const node of element.childNodes) if (node.nodeType === Node.TEXT_NODE) text += node.textContent ?? ""
  return text.replace(/\s+/g, " ").trim()
}

/** An HTML element from any document: `instanceof HTMLElement` is false for one inside an iframe. */
const isHtml = (element: Element): element is HTMLElement => element.namespaceURI === "http://www.w3.org/1999/xhtml"

const short = (text: string) => (text.length > 28 ? `${text.slice(0, 27)}…` : text)

/** What kind of thing an element is, the same for every row of a list: its component and its first class (or tag). */
function labelOf(element: Element): string {
  const owner = ownerOf(element)?.name
  const kind =
    typeof element.className === "string" && element.className.trim() ? `.${element.className.trim().split(/\s+/)[0]}` : `<${element.tagName.toLowerCase()}>`
  return `${owner ? `${owner} ` : ""}${kind}`
}

const exampleOf = (element: Element, text: string) => short(text || element.getAttribute("aria-label") || "") || undefined

interface Walked {
  readonly element: Element
  readonly style: CSSStyleDeclaration
  readonly x: number
  readonly y: number
  readonly w: number
  readonly h: number
  /** The part not hidden by a scrolling or clipping box around it; empty when none of it shows. */
  readonly seen: Box
}

interface Box {
  readonly x: number
  readonly y: number
  readonly w: number
  readonly h: number
}

const meet = (a: Box, b: Box): Box => {
  const x = Math.max(a.x, b.x)
  const y = Math.max(a.y, b.y)
  return { x, y, w: Math.max(0, Math.min(a.x + a.w, b.x + b.w) - x), h: Math.max(0, Math.min(a.y + a.h, b.y + b.h) - y) }
}

const clips = (style: CSSStyleDeclaration) => style.overflowX !== "visible" || style.overflowY !== "visible"

/** Every element under the root that people can see, iframes included, in the root's px. */
function walk(root: Element, visit: (walked: Walked, within: readonly Element[], layer: Element | undefined) => boolean) {
  const top = root.getBoundingClientRect()
  const scale = isHtml(root) && root.offsetWidth ? top.width / root.offsetWidth : 1
  const go = (element: Element, dx: number, dy: number, within: Element[], layer: Element | undefined, room: Box | undefined) => {
    const view = element.ownerDocument.defaultView
    if (!view) return
    const style = view.getComputedStyle(element)
    if (style.display === "none" || element.getAttribute("aria-hidden") === "true" || element.hasAttribute("inert")) return
    const lifted = element !== root && (style.position === "absolute" || style.position === "fixed") ? element : layer
    const box = element.getBoundingClientRect()
    const drawn = { x: (box.x + dx - top.x) / scale, y: (box.y + dy - top.y) / scale, w: box.width / scale, h: box.height / scale }
    const shown = style.position === "fixed" ? undefined : room
    const walked = { element, style, ...drawn, seen: shown ? meet(drawn, shown) : drawn }
    const inner = element !== root && clips(style) ? walked.seen : shown
    const inside = style.visibility === "hidden" ? true : visit(walked, within, lifted)
    if (!inside) return
    if (element.tagName === "IFRAME") {
      const frame = element as HTMLIFrameElement
      const body = frame.contentDocument?.body
      if (body) go(body, box.x + dx + frame.clientLeft, box.y + dy + frame.clientTop, [...within, element], lifted, walked.seen)
      return
    }
    if (element.namespaceURI === "http://www.w3.org/2000/svg") return
    for (const child of element.children) go(child, dx, dy, [...within, element], lifted, inner)
  }
  go(root, 0, 0, [], undefined, undefined)
}

/** What may be wrong with how a frame fits, read once. */
export function measureFit(root: Element): Finding[] {
  const pieces: Piece[] = []
  const ids = new Map<Element, number>()
  const findings: Finding[] = []
  const clippers: { element: Element; x: number; y: number; w: number; h: number; label: string; ellipsis: boolean }[] = []
  const layers = new Map<Element, number>()
  const scrollers = new Set<Element>()
  walk(root, (walked, within, layer) => {
    const { element, style } = walked
    const text = ownText(element)
    const content = text.length > 0 || replaced.has(element.tagName.toUpperCase())
    if (style.overflowX === "auto" || style.overflowX === "scroll") scrollers.add(element)
    if ((style.overflowX === "hidden" || style.overflowX === "clip") && element !== root && element.tagName !== "IFRAME")
      clippers.push({ element, x: walked.x, y: walked.y, w: walked.w, h: walked.h, label: labelOf(element), ellipsis: style.textOverflow === "ellipsis" })
    if (!content || style.visibility === "hidden" || Number(style.opacity) === 0) return true
    if (walked.w <= 1 && walked.h <= 1) return true
    const { seen } = walked
    const label = labelOf(element)
    const example = exampleOf(element, text)
    const named = example ? `${label} (“${example}”)` : label
    const id = pieces.length
    ids.set(element, id)
    if (layer && !layers.has(layer)) layers.set(layer, layers.size + 1)
    pieces.push({
      id,
      label,
      text: example,
      x: seen.x,
      y: seen.y,
      w: seen.w,
      h: seen.h,
      within: within.map((each) => ids.get(each)).filter((each): each is number => each !== undefined),
      layer: layer ? layers.get(layer) : 0,
    })
    if (text && isHtml(element)) {
      const hidden = element.scrollWidth - element.clientWidth
      if (walked.w < 4 || (hidden > 1 && element.clientWidth < 24 && element.scrollWidth >= 2 * element.clientWidth)) {
        findings.push({ kind: "squeezed", a: label, severity: 100, said: `${named} is squeezed to ${Math.round(walked.w)} px wide` })
      } else if (hidden > 1 && style.textOverflow !== "ellipsis" && (style.overflowX === "hidden" || style.overflowX === "clip")) {
        const share = Math.round((100 * hidden) / element.scrollWidth)
        findings.push({ kind: "cut", a: label, severity: share, said: `${named} has ${Math.round(hidden)} px of its text cut off with no ellipsis` })
      }
    }
    for (const clip of clippers) {
      if (clip.element === element || !within.includes(clip.element)) continue
      if (within.slice(within.indexOf(clip.element) + 1).some((each) => scrollers.has(each))) continue
      const over = Math.max(clip.x - walked.x, walked.x + walked.w - (clip.x + clip.w))
      if (over > 2 && walked.w > 0 && walked.h > 0) {
        if (clip.w < 24)
          findings.push({ kind: "squeezed", a: label, severity: 100, said: `${named} is squeezed: what holds it is ${Math.round(clip.w)} px wide` })
        else if (!clip.ellipsis) {
          const share = Math.min(100, Math.round((100 * over) / walked.w))
          findings.push({
            kind: "cut",
            a: label,
            b: clip.label,
            severity: share,
            said: `${named} runs ${Math.round(over)} px past ${clip.label}, which hides it`,
          })
        }
        break
      }
    }
    return true
  })
  const spill = isHtml(root) ? measureSpill(root) : 0
  if (spill > 1)
    findings.push({
      kind: "spill",
      a: "the frame",
      severity: Math.min(100, Math.round(spill)),
      said: `content is ${Math.round(spill)} px wider than the frame, so it scrolls sideways`,
    })
  return [...overlaps(pieces), ...findings]
}

/** How far the frame's content runs past its right edge. A whole page reports its own document's overflow. */
function measureSpill(root: HTMLElement): number {
  const frame = root.querySelector("iframe")
  const page = frame?.contentDocument?.documentElement
  if (page) return page.scrollWidth - page.clientWidth
  return root.scrollWidth - root.clientWidth
}

export type Stress = "text" | "long" | "rows"

export const stresses: readonly Stress[] = ["text", "long", "rows"]

/**
 * Push a drawn frame past what its data usually is, in place: `text` makes
 * every font half again as large, `long` writes each label three times over,
 * `rows` fills each list of like rows stacked down the page out to 60. Read and shoot it right after:
 * the app may put things back on its next render.
 */
export function applyStress(root: Element, stress: Stress) {
  const all: Element[] = []
  walk(root, ({ element }) => {
    all.push(element)
    return true
  })
  if (stress === "text") {
    const sizes = all
      .map((element) => [element, element.ownerDocument.defaultView!.getComputedStyle(element)] as const)
      .map(([element, style]) => [element, Number.parseFloat(style.fontSize), style.lineHeight] as const)
    for (const [element, size, line] of sizes) {
      if (!("style" in element) || !Number.isFinite(size)) continue
      const styled = element as HTMLElement
      styled.style.fontSize = `${size * 1.5}px`
      if (line.endsWith("px")) styled.style.lineHeight = `${Number.parseFloat(line) * 1.5}px`
    }
  } else if (stress === "long") {
    for (const element of all)
      for (const node of element.childNodes)
        if (node.nodeType === Node.TEXT_NODE && (node.textContent ?? "").trim().length >= 3)
          node.textContent = `${node.textContent} ${node.textContent} ${node.textContent}`
  } else {
    for (const element of all) {
      const kids = Array.from(element.children)
      if (kids.length < 3 || kids.length >= 60) continue
      const shape = (kid: Element) => `${kid.tagName} ${typeof kid.className === "string" ? kid.className : ""}`
      const last = kids.at(-1)!
      if (kids.slice(-3).some((kid) => shape(kid) !== shape(last))) continue
      const view = element.ownerDocument.defaultView!
      if (view.getComputedStyle(last).position === "absolute") continue
      const [above, below] = [kids.at(-2)!.getBoundingClientRect(), last.getBoundingClientRect()]
      if (Math.abs(above.x - below.x) > 1 || below.y <= above.y) continue
      for (let count = kids.length; count < 60; count++) element.appendChild(last.cloneNode(true))
    }
  }
}
