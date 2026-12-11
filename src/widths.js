/**
 * The widths `lightbox shoot --width` asks for: a list of single widths,
 * ranges and the app's breakpoints, comma separated.
 *
 *   320,480         those two
 *   200..600/10     every 10 px from 200 to 600 (the step defaults to 10)
 *   breakpoints     each media query breakpoint and the pixel before it,
 *                   so both sides of every change are drawn
 *
 * Returns the widths sorted, each once, or an error naming the bad part.
 */
export const mostWidths = 400

export function parseWidths(spec, breakpoints = []) {
  const widths = new Set()
  for (const raw of String(spec).split(",")) {
    const part = raw.trim()
    if (!part) continue
    if (part === "breakpoints") {
      for (const at of breakpoints) for (const width of [at - 1, at]) if (width > 0) widths.add(width)
      continue
    }
    const range = /^(\d+)\.\.(\d+)(?:\/(\d+))?$/.exec(part)
    if (range) {
      const [from, to, step] = [Number(range[1]), Number(range[2]), Number(range[3] ?? 10)]
      if (from < 1 || to < from || step < 1) return { error: `${part}: a range runs from a width of at least 1 up to a larger one, by a step of at least 1` }
      for (let width = from; width <= to; width += step) widths.add(width)
      continue
    }
    if (/^\d+$/.test(part) && Number(part) > 0) {
      widths.add(Number(part))
      continue
    }
    return { error: `${part}: not a width, a range like 200..600/10, or "breakpoints"` }
  }
  if (widths.size > mostWidths) return { error: `${widths.size} widths asked for; at most ${mostWidths} at once` }
  return { widths: [...widths].sort((a, b) => a - b) }
}

/** Widths in runs whose frames, side by side, fit one page of at most `room` px. */
export function batches(widths, room = 6000, gap = 24) {
  const runs = []
  let run = []
  let used = 0
  for (const width of widths) {
    if (run.length && used + width + gap > room) {
      runs.push(run)
      run = []
      used = 0
    }
    run.push(width)
    used += width + gap
  }
  if (run.length) runs.push(run)
  return runs
}
