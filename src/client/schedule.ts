import { useEffect, useState, type RefObject } from "react"

/**
 * How many whole pages may be alive at once. A page frame boots the app's
 * whole window in its own document, tens of megabytes each, so the gallery
 * holds a few and the rest wait their turn. The CLI's sheets set it with
 * `?pages=N`.
 */
let capacity = Math.max(1, Number(new URLSearchParams(location.search).get("pages")) || 3)
let alive = 0
const queue: (() => void)[] = []

export function setPageCapacity(next: number) {
  capacity = Math.max(1, next)
  drain()
}

function drain() {
  while (alive < capacity && queue.length > 0) {
    alive++
    queue.shift()!()
  }
}

/** Resolves with a release once a page slot is free. Release exactly once. */
export function pageSlot(): Promise<() => void> {
  return new Promise((resolve) => {
    queue.push(() => {
      let freed = false
      resolve(() => {
        if (freed) return
        freed = true
        alive--
        drain()
      })
    })
    drain()
  })
}

const near = "600px 0px"
const far = "2400px 0px"

/**
 * Whether an element is near the viewport. Off (always true) unless `lazy`.
 * Once near, a frame stays drawn; one marked `release` is let go again once
 * it is far away, so scrolling a long page of whole-page frames frees them.
 */
export function useNear(ref: RefObject<Element | null>, lazy: boolean, release: boolean): boolean {
  const [shown, setShown] = useState(!lazy)
  useEffect(() => {
    if (!lazy || !ref.current) return
    const element = ref.current
    const root = element.closest("[data-lightbox-scroller]")
    const arrive = new IntersectionObserver(([entry]) => entry.isIntersecting && setShown(true), { root, rootMargin: near })
    const leave = release
      ? new IntersectionObserver(([entry]) => !entry.isIntersecting && setShown(false), { root, rootMargin: far })
      : null
    arrive.observe(element)
    leave?.observe(element)
    return () => {
      arrive.disconnect()
      leave?.disconnect()
    }
  }, [lazy, release, ref])
  return shown
}
