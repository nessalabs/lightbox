import type { FindOptions, PlayContext, Target } from "../index"

const defaultTimeout = 5000
const pressable =
  'button, a[href], summary, [role="button"], [role="link"], [role="menuitem"], [role="menuitemradio"], [role="menuitemcheckbox"], [role="tab"], [role="option"], [role="radio"], [role="checkbox"], [role="switch"], [role="treeitem"]'

const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))
const frame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))

const textOf = (element: Element) => (element.textContent ?? "").replace(/\s+/g, " ").trim()
const nameOf = (element: Element) => element.getAttribute("aria-label")?.trim() || textOf(element)
const fits = (said: string, wanted: string | RegExp) =>
  typeof wanted === "string" ? said === wanted : wanted.test(said)

function visible(element: Element): boolean {
  const box = element.getBoundingClientRect()
  return box.width > 0 && box.height > 0
}

/** The innermost visible element whose text or label is `wanted`. */
function byText(root: HTMLElement, wanted: string | RegExp, among = "*"): HTMLElement | null {
  let best: HTMLElement | null = null
  for (const element of root.querySelectorAll<HTMLElement>(among)) {
    if (!fits(nameOf(element), wanted) || !visible(element)) continue
    if (!best || best.contains(element)) best = element
  }
  return best
}

function locate(root: HTMLElement, target: Target): HTMLElement | null {
  if (typeof target === "string") {
    const found = root.querySelector<HTMLElement>(target)
    return found && visible(found) ? found : null
  }
  if (target instanceof root.ownerDocument.defaultView!.HTMLElement || target instanceof HTMLElement) return target as HTMLElement
  return byText(root, (target as { text: string | RegExp }).text)
}

const described = (target: Target) =>
  typeof target === "string" ? target : "text" in (target as object) ? `text ${String((target as { text: unknown }).text)}` : "element"

function keyEvent(key: string) {
  const parts = key.split("+")
  const name = parts.pop()!
  const held = new Set(parts.map((part) => part.toLowerCase()))
  return {
    key: name,
    code: /^[0-9]$/.test(name) ? `Digit${name}` : /^[a-z]$/i.test(name) ? `Key${name.toUpperCase()}` : name,
    metaKey: held.has("meta") || held.has("cmd"),
    ctrlKey: held.has("control") || held.has("ctrl"),
    altKey: held.has("alt") || held.has("option"),
    shiftKey: held.has("shift"),
    bubbles: true,
    cancelable: true,
  }
}

/**
 * The helpers a state's `play` and a flow's steps get. Each looks under
 * `root()`, read at every call, so it follows a page frame's body when the
 * page replaces it, and creates events with the element's own window, so a
 * page frame hears them as its own.
 */
export function interactions(
  base: Pick<PlayContext, "canvas" | "width" | "theme" | "check">,
  root: () => HTMLElement,
): PlayContext {
  async function find(target: Target, options: FindOptions = {}): Promise<HTMLElement> {
    const deadline = performance.now() + (options.timeout ?? defaultTimeout)
    for (;;) {
      const found = locate(root(), target)
      if (found) return found
      if (performance.now() > deadline) throw new Error(`Never found ${described(target)}`)
      await pause(16)
    }
  }
  async function gone(target: Target, options: FindOptions = {}): Promise<void> {
    const deadline = performance.now() + (options.timeout ?? defaultTimeout)
    while (locate(root(), target)) {
      if (performance.now() > deadline) throw new Error(`Still there: ${described(target)}`)
      await pause(16)
    }
  }
  const view = (element: Element) => element.ownerDocument.defaultView ?? window
  async function click(target: Target) {
    const element = await find(target)
    const win = view(element)
    const box = element.getBoundingClientRect()
    const at = { bubbles: true, cancelable: true, composed: true, clientX: box.x + box.width / 2, clientY: box.y + box.height / 2, button: 0 }
    element.dispatchEvent(new win.PointerEvent("pointerdown", { ...at, pointerId: 1, isPrimary: true, pointerType: "mouse" }))
    element.dispatchEvent(new win.MouseEvent("mousedown", at))
    if (element.matches("input, textarea, [contenteditable], button, a, [tabindex]")) element.focus()
    element.dispatchEvent(new win.PointerEvent("pointerup", { ...at, pointerId: 1, isPrimary: true, pointerType: "mouse" }))
    element.dispatchEvent(new win.MouseEvent("mouseup", at))
    element.dispatchEvent(new win.MouseEvent("click", at))
    await frame()
  }
  async function press(label: string | RegExp) {
    const deadline = performance.now() + defaultTimeout
    for (;;) {
      const found = byText(root(), label, pressable)
      if (found) return click(found)
      if (performance.now() > deadline) throw new Error(`Nothing to press named ${String(label)}`)
      await pause(16)
    }
  }
  async function hover(target: Target) {
    const element = await find(target)
    const win = view(element)
    const box = element.getBoundingClientRect()
    const at = { bubbles: true, clientX: box.x + box.width / 2, clientY: box.y + box.height / 2 }
    element.dispatchEvent(new win.PointerEvent("pointerover", { ...at, pointerType: "mouse" }))
    element.dispatchEvent(new win.PointerEvent("pointerenter", { ...at, bubbles: false, pointerType: "mouse" }))
    element.dispatchEvent(new win.MouseEvent("mouseover", at))
    element.dispatchEvent(new win.PointerEvent("pointermove", { ...at, pointerType: "mouse" }))
    await frame()
  }
  async function type(target: Target, text: string) {
    const element = await find(target)
    const win = view(element) as Window & typeof globalThis
    element.focus()
    if (element instanceof win.HTMLInputElement || element instanceof win.HTMLTextAreaElement) {
      const proto = element instanceof win.HTMLInputElement ? win.HTMLInputElement.prototype : win.HTMLTextAreaElement.prototype
      Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(element, element.value + text)
      element.dispatchEvent(new win.Event("input", { bubbles: true }))
    } else if (element.isContentEditable) {
      element.ownerDocument.execCommand("insertText", false, text)
    } else throw new Error(`Cannot type into ${described(target)}`)
    await frame()
  }
  async function key(name: string, target?: Target) {
    const active = root().ownerDocument.activeElement as HTMLElement | null
    const element = target ? await find(target) : active && root().contains(active) ? active : root()
    const win = view(element)
    element.dispatchEvent(new win.KeyboardEvent("keydown", keyEvent(name)))
    element.dispatchEvent(new win.KeyboardEvent("keyup", keyEvent(name)))
    await frame()
  }
  return {
    ...base,
    get root() {
      return root()
    },
    find,
    has: (target) => locate(root(), target) !== null,
    gone,
    click,
    press,
    hover,
    type,
    key,
    wait: pause,
  }
}
