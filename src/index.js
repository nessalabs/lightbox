import { createElement } from "react"

export const defineFeature = (feature) => feature
export const defineSetup = (setup) => setup
export const defineInventory = (inventory) => inventory

export function flow(start, steps, options = {}) {
  return { ...options, lightbox: "flow", start, steps: Object.entries(steps) }
}

export function matrix(axes, render, options = {}) {
  return { ...options, lightbox: "matrix", axes: Object.entries(axes), render }
}

export function todo(note, options = {}) {
  return { ...options, lightbox: "todo", note }
}

export function page(url, options = {}) {
  const height = options.height ?? 720
  const render = (cell) => {
    const src = typeof url === "function" ? url(cell ?? {}) : url
    return createElement("iframe", {
      src,
      title: src,
      "data-lightbox-page": src,
      "data-lightbox-ready": options.ready,
      style: { display: "block", width: "100%", height, border: 0, background: "transparent" },
    })
  }
  render.lightboxPage = { url, height }
  return render
}
