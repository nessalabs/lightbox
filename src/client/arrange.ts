/**
 * Where frames were dragged to on a feature's page: an offset from each
 * frame's place in the flow, by frame key (`state@width`). One owner (the
 * page), changed only by `arrange`, kept between visits by `save`/`restore`.
 *
 * A drag moves the frame on screen without touching this; only its end is an
 * event, so a page of many frames re-renders once per drag, not per pointer move.
 */
export interface Offset {
  readonly x: number
  readonly y: number
}

export type Arrangement = Readonly<Record<string, Offset>>

export type ArrangeEvent =
  | { readonly kind: "moved"; readonly key: string; readonly by: Offset }
  | { readonly kind: "put-back"; readonly key: string }
  | { readonly kind: "reset" }

/** Offsets are whole pixels within this distance of the flow; anything else is clamped. */
export const reach = 20000

const clean = (value: number) => (Number.isFinite(value) ? Math.max(-reach, Math.min(reach, Math.round(value))) : 0)

export function arrange(was: Arrangement, event: ArrangeEvent): Arrangement {
  switch (event.kind) {
    case "moved": {
      if (!event.key) return was
      const at = was[event.key] ?? { x: 0, y: 0 }
      const next = { x: clean(at.x + clean(event.by.x)), y: clean(at.y + clean(event.by.y)) }
      if (next.x === at.x && next.y === at.y) return was
      const { [event.key]: _, ...rest } = was
      return next.x === 0 && next.y === 0 ? rest : { ...rest, [event.key]: next }
    }
    case "put-back": {
      if (!(event.key in was)) return was
      const { [event.key]: _, ...rest } = was
      return rest
    }
    case "reset":
      return Object.keys(was).length === 0 ? was : {}
  }
}

export const save = (arrangement: Arrangement): string => JSON.stringify(arrangement)

/** Whatever was stored, a valid arrangement: unreadable entries are dropped, numbers cleaned. */
export function restore(raw: string | null | undefined): Arrangement {
  let read: unknown
  try {
    read = raw ? JSON.parse(raw) : {}
  } catch {
    return {}
  }
  if (!read || typeof read !== "object" || Array.isArray(read)) return {}
  const kept: Record<string, Offset> = {}
  for (const [key, value] of Object.entries(read as Record<string, unknown>)) {
    if (!key || !value || typeof value !== "object") continue
    const { x, y } = value as { x?: unknown; y?: unknown }
    if (typeof x !== "number" || typeof y !== "number") continue
    const offset = { x: clean(x), y: clean(y) }
    if (offset.x !== 0 || offset.y !== 0) kept[key] = offset
  }
  return kept
}
