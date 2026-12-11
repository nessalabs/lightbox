import { useEffect, useRef, useState, type ReactNode } from "react"

/** A small popover behind one button: closes on a click outside or Escape. */
export function Menu({ label, title, children, plain }: { label: ReactNode; title: string; children: ReactNode; plain?: boolean }) {
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const outside = (event: PointerEvent) => {
      if (!box.current?.contains(event.target as Node)) setOpen(false)
    }
    const key = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false)
    }
    addEventListener("pointerdown", outside)
    addEventListener("keydown", key)
    return () => {
      removeEventListener("pointerdown", outside)
      removeEventListener("keydown", key)
    }
  }, [open])
  return (
    <div className="lb-menu" ref={box}>
      <button
        type="button"
        className={plain ? "lb-menu-button lb-icon-button" : "lb-menu-button"}
        aria-expanded={open}
        aria-haspopup="true"
        aria-label={plain ? title : undefined}
        title={title}
        onClick={() => setOpen((was) => !was)}
      >
        {label}
        {plain ? null : (
          <svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth="1.4" aria-hidden="true">
            <path d="M2.5 4 5 6.5 7.5 4" />
          </svg>
        )}
      </button>
      {open ? (
        <div className="lb-menu-pop" role="menu">
          {children}
        </div>
      ) : null}
    </div>
  )
}

export function MenuItem({ checked, onPick, children, kind = "checkbox" }: { checked: boolean; onPick: () => void; children: ReactNode; kind?: "checkbox" | "radio" }) {
  return (
    <button type="button" role={kind === "radio" ? "menuitemradio" : "menuitemcheckbox"} aria-checked={checked} className="lb-menu-item" onClick={onPick}>
      <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
        {checked ? <path d="M2.5 6.2 5 8.5l4.5-5" /> : null}
      </svg>
      {children}
    </button>
  )
}

export function MenuLabel({ children }: { children: ReactNode }) {
  return <div className="lb-menu-label">{children}</div>
}
