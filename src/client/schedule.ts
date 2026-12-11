import { useEffect, useState, type RefObject } from "react"

interface Pool {
  take(): Promise<() => void>
  setCapacity(next: number): void
}

/** Hands out at most `capacity` slots; the rest wait, first come first served. */
function pool(initial: number): Pool {
  let capacity = Math.max(1, initial)
  let alive = 0
  const queue: (() => void)[] = []
  const drain = () => {
    while (alive < capacity && queue.length > 0) {
      alive++
      queue.shift()!()
    }
  }
  return {
    take: () =>
      new Promise((resolve) => {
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
      }),
    setCapacity(next) {
      capacity = Math.max(1, next)
      drain()
    },
  }
}

const query = new URLSearchParams(location.search)

/**
 * Whole pages alive at once. A page frame boots the app's whole window in its
 * own document, tens of megabytes each, so the gallery holds a few and the
 * rest wait their turn. The CLI's sheets set it with `?pages=N`.
 */
const pages = pool(Number(query.get("pages")) || 8)

/**
 * Frames being drawn at once, pages aside. A frame holds a slot from its
 * first render until it settles, so a sheet of heavy states (a whole window
 * each) draws a few at a time, and each one's deadline starts when it does.
 */
const drawing = pool(Number(query.get("drawing")) || 6)

/** Resolves with a release once a page slot is free. Release exactly once. */
export const pageSlot = () => pages.take()
/** Resolves with a release once a drawing slot is free. Release exactly once. */
export const drawSlot = () => drawing.take()
export const setPageCapacity = (next: number) => pages.setCapacity(next)

const near = "600px 0px"
const far = "2400px 0px"
/** A whole page takes a slot only once on screen and gives it back soon after it leaves, so the slots go to the pages you are looking at. */
const pageNear = "0px 0px"
const pageFar = "40px 0px"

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
    const arrive = new IntersectionObserver(([entry]) => entry.isIntersecting && setShown(true), { root, rootMargin: release ? pageNear : near })
    const leave = release
      ? new IntersectionObserver(([entry]) => !entry.isIntersecting && setShown(false), { root, rootMargin: pageFar })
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
