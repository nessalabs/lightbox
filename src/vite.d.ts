import type { Plugin } from "vite"

export interface LightboxOptions {
  /** Globs of state files, from the Vite root. Default: ["/src/**\/*.states.tsx"]. */
  readonly include?: string | readonly string[]
  /** A module, from the Vite root, whose default export is a `Setup`; imported before any state. */
  readonly setup?: string
  /** Where the gallery is served. Default: "/__lightbox/". */
  readonly base?: string
}

export declare function lightbox(options?: LightboxOptions): Plugin
export default lightbox
