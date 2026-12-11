/**
 * One frame's life, as a reducer: every async result a frame hears goes
 * through `next`, so a late answer from a run that no longer owns the frame
 * changes nothing, and a frame settles exactly once.
 *
 *   drawing ──ready──▶ playing ──played──▶ drawn
 *      │                  │
 *      └──────error───────┴──────error───▶ failed
 *
 * `gone` (the frame was unmounted) absorbs everything after it. `drawn` and
 * `failed` are final. A run of the frame's effect that follows a `gone` is a
 * new version (`restart`): React may start an effect again after cleaning it
 * up, and the old run's late results carry the old version and are dropped. The properties are checked
 * exhaustively over every event sequence in test/run.test.mjs.
 */
export type Phase =
  | { readonly kind: "drawing" }
  | { readonly kind: "playing"; readonly step: number }
  | { readonly kind: "drawn"; readonly ms: number }
  | { readonly kind: "failed"; readonly ms: number; readonly message: string }

export type RunEvent = { readonly version: number } & (
  | { readonly kind: "ready" }
  | { readonly kind: "stepped"; readonly step: number }
  | { readonly kind: "played"; readonly ms: number }
  | { readonly kind: "error"; readonly ms: number; readonly message: string }
  | { readonly kind: "gone" }
)

export interface Run {
  readonly phase: Phase
  readonly gone: boolean
  readonly version: number
}

export const started: Run = { phase: { kind: "drawing" }, gone: false, version: 0 }

/** A new run of the same frame: drawing again, under the next version. */
export const restart = (run: Run): Run => ({ phase: { kind: "drawing" }, gone: false, version: run.version + 1 })

export const isFinal = (phase: Phase): phase is Extract<Phase, { kind: "drawn" | "failed" }> =>
  phase.kind === "drawn" || phase.kind === "failed"

export function next(run: Run, event: RunEvent): Run {
  if (event.version !== run.version || run.gone) return run
  if (event.kind === "gone") return { ...run, gone: true }
  const phase = run.phase
  if (isFinal(phase)) return run
  switch (event.kind) {
    case "ready":
      return phase.kind === "drawing" ? { ...run, phase: { kind: "playing", step: 0 } } : run
    case "stepped":
      return phase.kind === "playing" && event.step === phase.step + 1 ? { ...run, phase: { kind: "playing", step: event.step } } : run
    case "played":
      return phase.kind === "playing" ? { ...run, phase: { kind: "drawn", ms: event.ms } } : run
    case "error":
      return { ...run, phase: { kind: "failed", ms: event.ms, message: event.message } }
  }
}

/** Whether this event settled the frame: the one moment a frame reports its result. */
export const settledBy = (before: Run, after: Run): boolean => !isFinal(before.phase) && isFinal(after.phase) && !after.gone
