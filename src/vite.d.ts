import type { Plugin } from "vite"

export interface LightboxOptions {
  /** Globs of state files, from the Vite root. Default: ["/src/**\/*.states.tsx"]. */
  readonly include?: string | readonly string[]
  /** A module, from the Vite root, whose default export is a `Setup`; imported before any state. */
  readonly setup?: string
  /**
   * Globs of the app's component source, from the Vite root, counted by
   * component coverage: which components no state draws. "!" globs leave files
   * out. Read only when coverage is asked for. Default: none.
   */
  readonly components?: string | readonly string[]
  /** Where the gallery is served. Default: "/__lightbox/". */
  readonly base?: string
}

export declare function lightbox(options?: LightboxOptions): Plugin
export default lightbox
