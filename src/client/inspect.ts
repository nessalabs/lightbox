/**
 * The geometry behind the Inspect tool, kept pure so it can be checked over
 * many boxes: an element's box model, and the distances between two boxes.
 *
 * Boxes are in one coordinate space (the board's unscaled pixels); the tool
 * converts before and after.
 */
export interface Rect {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

export interface Sides {
  readonly top: number
  readonly right: number
  readonly bottom: number
  readonly left: number
}

/** One measured distance: a line from (x1, y1) to (x2, y2), horizontal or vertical, `length` px long. */
export interface Gap {
  readonly x1: number
  readonly y1: number
  readonly x2: number
  readonly y2: number
  readonly length: number
}

const right = (rect: Rect) => rect.x + rect.width
const bottom = (rect: Rect) => rect.y + rect.height

/** Whether `outer` holds all of `inner` (edges may touch). */
export function holds(outer: Rect, inner: Rect): boolean {
  return outer.x <= inner.x && outer.y <= inner.y && right(outer) >= right(inner) && bottom(outer) >= bottom(inner)
}

/** The box `sides` outside `rect` (a margin box) or, with negative sides, inside it (a content box). */
export function grow(rect: Rect, sides: Sides): Rect {
  return {
    x: rect.x - sides.left,
    y: rect.y - sides.top,
    width: Math.max(0, rect.width + sides.left + sides.right),
    height: Math.max(0, rect.height + sides.top + sides.bottom),
  }
}

export const negate = (sides: Sides): Sides => ({ top: -sides.top, right: -sides.right, bottom: -sides.bottom, left: -sides.left })

/**
 * The distances from `selected` to `hovered`, the way a measuring tool shows
 * them. When one holds the other, the four distances from the inner box's
 * edges to the outer box's edges. Otherwise the gap across each axis on which
 * they do not overlap, drawn through the middle of where they do overlap on
 * the other axis, or through the selected box's middle when they do not.
 * Zero-length gaps are left out.
 */
export function gaps(selected: Rect, hovered: Rect): Gap[] {
  const found: Gap[] = []
  const add = (x1: number, y1: number, x2: number, y2: number) => {
    const length = Math.abs(x2 - x1) + Math.abs(y2 - y1)
    if (length > 0.5) found.push({ x1, y1, x2, y2, length })
  }
  const inside = holds(hovered, selected) ? { inner: selected, outer: hovered } : holds(selected, hovered) ? { inner: hovered, outer: selected } : undefined
  if (inside) {
    const { inner, outer } = inside
    const midY = inner.y + inner.height / 2
    const midX = inner.x + inner.width / 2
    add(outer.x, midY, inner.x, midY)
    add(right(inner), midY, right(outer), midY)
    add(midX, outer.y, midX, inner.y)
    add(midX, bottom(inner), midX, bottom(outer))
    return found
  }
  const overlapY = [Math.max(selected.y, hovered.y), Math.min(bottom(selected), bottom(hovered))] as const
  const overlapX = [Math.max(selected.x, hovered.x), Math.min(right(selected), right(hovered))] as const
  const lineY = overlapY[1] > overlapY[0] ? (overlapY[0] + overlapY[1]) / 2 : selected.y + selected.height / 2
  const lineX = overlapX[1] > overlapX[0] ? (overlapX[0] + overlapX[1]) / 2 : selected.x + selected.width / 2
  if (right(selected) <= hovered.x) add(right(selected), lineY, hovered.x, lineY)
  else if (right(hovered) <= selected.x) add(right(hovered), lineY, selected.x, lineY)
  if (bottom(selected) <= hovered.y) add(lineX, bottom(selected), lineX, hovered.y)
  else if (bottom(hovered) <= selected.y) add(lineX, bottom(hovered), lineX, selected.y)
  return found
}

/** A px value as people read it: whole when it is, one decimal otherwise. */
export const px = (value: number): string => (Math.abs(value - Math.round(value)) < 0.05 ? String(Math.round(value)) : value.toFixed(1))
