/**
 * Whether a drawn state still fits: pieces of content drawn over each other,
 * text squeezed or cut, content spilling out of the box that holds it. Pure
 * geometry here, over boxes `client/fit-dom.ts` reads from a frame; the CLI runs it
 * at every width it shoots and folds the results into width ranges.
 *
 * A piece is { id, label, text?, x, y, w, h, within, layer }: `label` names
 * what kind of thing it is (its component and class), the same for every
 * row of a list, so a problem repeated down a list is one finding; `within` lists the ids
 * of pieces it sits inside, `layer` the thing lifted out of the flow it is
 * drawn in (0 for the flow). A finding is { kind, a, b?, severity, said }.
 * Types: fit.d.ts.
 */

/** Edges that merely touch, or overlap by a sub-pixel rounding, are not an overlap. */
const touching = 1

/** How much of each box the other covers, in percent, or nothing when they only touch. */
export function covered(a, b) {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)
  const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y)
  if (w <= touching || h <= touching) return undefined
  return { a: round((100 * (w * h)) / (a.w * a.h)), b: round((100 * (w * h)) / (b.w * b.h)), w, h }
}

const round = (value) => Math.round(value * 10) / 10

/**
 * Every pair of pieces in one layer drawn over each other, neither inside the other.
 * A sweep along x: pieces sorted by their left edge, each compared only with
 * those that start before it ends. Pairs come out in a stable order (by the
 * first label, then the second) so runs at different widths line up.
 */
export function overlaps(pieces) {
  const shown = pieces.filter((piece) => piece.w > 0 && piece.h > 0).sort((a, b) => a.x - b.x || a.id - b.id)
  const groups = new Map()
  for (let i = 0; i < shown.length; i++) {
    const a = shown[i]
    for (let j = i + 1; j < shown.length; j++) {
      const b = shown[j]
      if (b.x >= a.x + a.w - touching) break
      if ((a.layer ?? 0) !== (b.layer ?? 0) || a.within.includes(b.id) || b.within.includes(a.id)) continue
      const share = covered(a, b)
      if (!share) continue
      const [first, second, firstShare, secondShare] = a.label <= b.label ? [a, b, share.a, share.b] : [b, a, share.b, share.a]
      const key = `${first.label}\u0000${second.label}`
      const group = groups.get(key)
      const severity = Math.max(firstShare, secondShare)
      if (!group) groups.set(key, { first, second, severity, count: 1 })
      else {
        group.count++
        if (severity > group.severity) Object.assign(group, { first, second, severity })
      }
    }
  }
  return [...groups.values()]
    .map(({ first, second, severity, count }) => ({
      kind: "overlap",
      a: first.label,
      b: second.label,
      severity,
      count,
      said: `${named(first)} and ${named(second)} are drawn over each other${count > 1 ? ` in ${count} places` : ""}, up to ${severity}% covered`,
    }))
    .sort((x, y) => (x.a + "\u0000" + x.b).localeCompare(y.a + "\u0000" + y.b))
}

/** A piece as a person reads it: what it is, and the start of its text as an example. */
export const named = (piece) => (piece.text ? `${piece.label} (“${piece.text}”)` : piece.label)

/** A finding's identity across widths: what it is about, not how bad it is there. */
export const keyOf = (finding) => `${finding.kind}\u0000${finding.a}\u0000${finding.b ?? ""}`

/**
 * Fold samples taken at many widths into ranges: a finding seen at every
 * checked width from `from` to `to` (no checked width in between without it)
 * is one range. The worst width is the most severe, the narrowest on a tie.
 */
export function ranges(samples) {
  const sorted = [...samples].sort((a, b) => a.width - b.width)
  const open = new Map()
  const done = []
  const close = (key) => {
    const run = open.get(key)
    done.push({ key, kind: run.worst.finding.kind, ...run })
    open.delete(key)
  }
  for (const sample of sorted) {
    const here = new Map()
    for (const finding of sample.findings) {
      const key = keyOf(finding)
      const was = here.get(key)
      if (!was || finding.severity > was.severity) here.set(key, finding)
    }
    for (const key of [...open.keys()]) if (!here.has(key)) close(key)
    for (const [key, finding] of here) {
      const run = open.get(key)
      if (!run) open.set(key, { from: sample.width, to: sample.width, worst: { width: sample.width, finding }, widths: 1 })
      else {
        run.to = sample.width
        run.widths++
        if (finding.severity > run.worst.finding.severity) run.worst = { width: sample.width, finding }
      }
    }
  }
  for (const key of [...open.keys()]) close(key)
  return done.sort((a, b) => b.worst.finding.severity - a.worst.finding.severity || a.from - b.from || a.key.localeCompare(b.key))
}

/** A range as one line: what, where, and where it is worst. */
export function describe(range) {
  const at = range.from === range.to ? `at ${range.from} px` : `from ${range.from} to ${range.to} px`
  const worst = range.from === range.to ? "" : `, worst at ${range.worst.width} px`
  return `${range.worst.finding.said} ${at}${worst}`
}
