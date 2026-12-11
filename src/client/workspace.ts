/**
 * The workspace around the canvas, as a reducer: which side panels are open
 * and how the live canvas is zoomed. One owner (the App) holds it; every
 * button and key goes through `step`, and it is kept across visits in
 * localStorage through `save` and `restore`.
 *
 *   panels: each of left (features) and right (inspector) is open or closed.
 *     toggle-left / toggle-right flip one; toggle-both closes both when either
 *     is open, else opens both, the way a design tool hides its UI.
 *   zoom: "fit" (scale to the room, never above 100%) or one of `zoomLevels`.
 *     zoom-in / zoom-out move from the scale on screen to the next level, so
 *     stepping out of "fit" lands on a real level, never between two.
 *
 * The rules are checked over every event sequence in test/workspace.test.mjs.
 */
export type Zoom = "fit" | number

export interface Workspace {
  readonly left: boolean
  readonly right: boolean
  readonly zoom: Zoom
}

export type WorkspaceEvent =
  | { readonly kind: "toggle-left" }
  | { readonly kind: "toggle-right" }
  | { readonly kind: "toggle-both" }
  | { readonly kind: "zoom"; readonly zoom: Zoom }
  | { readonly kind: "zoom-in"; readonly from: number }
  | { readonly kind: "zoom-out"; readonly from: number }

export const zoomLevels: readonly number[] = [0.25, 0.5, 0.75, 1, 1.5, 2]

export const opened: Workspace = { left: true, right: true, zoom: "fit" }

const isLevel = (zoom: unknown): zoom is number => typeof zoom === "number" && zoomLevels.includes(zoom)

export function step(was: Workspace, event: WorkspaceEvent): Workspace {
  switch (event.kind) {
    case "toggle-left":
      return { ...was, left: !was.left }
    case "toggle-right":
      return { ...was, right: !was.right }
    case "toggle-both": {
      const show = !was.left && !was.right
      return { ...was, left: show, right: show }
    }
    case "zoom":
      return event.zoom === "fit" || isLevel(event.zoom) ? (event.zoom === was.zoom ? was : { ...was, zoom: event.zoom }) : was
    case "zoom-in": {
      const level = zoomLevels.find((each) => each > event.from + 1e-6)
      return level === undefined || level === was.zoom ? was : { ...was, zoom: level }
    }
    case "zoom-out": {
      const level = [...zoomLevels].reverse().find((each) => each < event.from - 1e-6)
      return level === undefined || level === was.zoom ? was : { ...was, zoom: level }
    }
  }
}

/** The scale "fit" means: the content whole inside the room, never enlarged. */
export function fitScale(content: { width: number; height: number }, room: { width: number; height: number }): number {
  if (content.width <= 0 || content.height <= 0 || room.width <= 0 || room.height <= 0) return 1
  return Math.max(0.05, Math.min(1, room.width / content.width, room.height / content.height))
}

export const save = (workspace: Workspace): string => JSON.stringify(workspace)

/** Whatever was stored, a valid workspace: anything unreadable falls back to `opened`, field by field. */
export function restore(raw: string | null | undefined): Workspace {
  let read: unknown
  try {
    read = raw ? JSON.parse(raw) : undefined
  } catch {
    read = undefined
  }
  const stored = (read && typeof read === "object" ? read : {}) as Record<string, unknown>
  return {
    left: typeof stored.left === "boolean" ? stored.left : opened.left,
    right: typeof stored.right === "boolean" ? stored.right : opened.right,
    zoom: stored.zoom === "fit" || isLevel(stored.zoom) ? stored.zoom : opened.zoom,
  }
}

/** A key goes to what has focus when it is a field or editable text, never to the workspace. */
export function typing(): boolean {
  const focused = document.activeElement as HTMLElement | null
  return !!focused && (/^(INPUT|TEXTAREA|SELECT)$/.test(focused.tagName) || focused.isContentEditable)
}
