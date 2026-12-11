import { useMemo, useState } from "react"
import type { Setup } from "../index"
import { EntryIcon } from "./chrome"
import type { Declared } from "./components"
import { coverage, slug, type Loaded } from "./model"
import type { Shown } from "./route"

/**
 * What is mapped against what should be: each feature the inventory names,
 * with its drawn entries and its gaps, plus, on request, the app's components
 * no drawn state renders.
 */
export function CoverageView({ features, setup, go }: { features: readonly Loaded[]; setup: Setup; go: (next: Partial<Shown>) => void }) {
  const covered = useMemo(() => coverage(features, setup.inventory), [features, setup.inventory])
  const [declared, setDeclared] = useState<Declared[]>()
  const [only, setOnly] = useState<"all" | "gaps">("gaps")
  const percent = covered.expected === 0 ? 100 : Math.floor((covered.mapped / covered.expected) * 100)
  const rows = only === "gaps" ? covered.rows.filter((row) => row.missing.length > 0) : covered.rows
  const groups = new Map<string, typeof rows>()
  for (const row of rows) {
    const group = row.title.split("/").slice(0, -1).join(" / ") || "Other"
    groups.set(group, [...(groups.get(group) ?? []), row])
  }
  const byId = new Map(features.map((feature) => [feature.id, feature]))
  return (
    <div className="lb-coverage">
      <div className="lb-head">
        <div className="lb-head-words">
          <div className="lb-path">Coverage</div>
          <h1>
            {covered.mapped} of {covered.expected} mapped
          </h1>
          <p className="lb-about">
            Each feature's states and flows, against the inventory in the setup. A name is mapped once a states file draws an entry by that name.
          </p>
        </div>
        <div className="lb-head-status">
          <span className="lb-meter lb-meter-wide" aria-hidden="true">
            <i style={{ transform: `scaleX(${percent / 100})` }} />
          </span>
          <strong>{percent}%</strong>
          <div className="lb-segmented" role="radiogroup" aria-label="Show">
            <button type="button" role="radio" aria-checked={only === "gaps"} onClick={() => setOnly("gaps")}>
              Gaps
            </button>
            <button type="button" role="radio" aria-checked={only === "all"} onClick={() => setOnly("all")}>
              All
            </button>
          </div>
        </div>
      </div>
      <div className="lb-coverage-body">
        {[...groups].map(([group, list]) => (
          <section key={group} className="lb-coverage-group">
            <h2>{group}</h2>
            {list.map((row) => {
              const feature = byId.get(row.id)
              const total = row.expected.length + row.extra.length
              return (
                <div key={row.id} className="lb-coverage-row">
                  <button
                    type="button"
                    className="lb-link lb-coverage-title"
                    disabled={!feature}
                    onClick={() => feature && go({ route: { view: "feature", feature: feature.id } })}
                  >
                    {row.title.split("/").at(-1)}
                  </button>
                  <span className="lb-muted lb-coverage-count">
                    {row.mapped.length}/{total}
                  </span>
                  <div className="lb-coverage-names">
                    {row.mapped.map((name) => (
                      <span key={`m-${name}`} className="lb-name" data-mapped>
                        <EntryIcon kind={row.kinds[slug(name)] ?? "state"} />
                        {name}
                      </span>
                    ))}
                    {row.missing.map((name) => (
                      <span key={`x-${name}`} className="lb-name" title={row.notes[slug(name)]}>
                        <EntryIcon kind="todo" />
                        {name}
                      </span>
                    ))}
                  </div>
                </div>
              )
            })}
          </section>
        ))}
        {rows.length === 0 ? <p className="lb-muted">No gaps. Every name in the inventory is drawn.</p> : null}
        <section className="lb-coverage-group">
          <h2>Components</h2>
          {declared ? (
            <p className="lb-muted">
              {declared.length} components in the app's source. Which of them no state draws is counted by{" "}
              <code>lightbox coverage --components</code>, which draws every state once.
            </p>
          ) : (
            <button type="button" className="lb-chip" onClick={() => void window.__lightbox?.components().then(setDeclared)}>
              Count the app's components
            </button>
          )}
        </section>
      </div>
    </div>
  )
}
