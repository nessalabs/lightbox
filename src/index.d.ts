import type { ReactNode } from "react"

/**
 * What to act on: a CSS selector, or the innermost visible element whose text
 * or label is `text`, among those matching `among` when given.
 */
export type Target = string | { readonly text: string | RegExp; readonly among?: string } | HTMLElement

/** Waits for an element; fails the state when it never comes. */
export interface FindOptions {
  /** Default 5000 ms. */
  readonly timeout?: number
}

/**
 * What a state may do after it is drawn: find, click, type, and check.
 * Every helper waits for its target, so a step reads like what a person does.
 * Throwing fails the state.
 */
export interface PlayContext {
  /** The frame the state is drawn in. */
  readonly canvas: HTMLElement
  /** Where helpers look: the canvas, or the body of a `page()` frame. */
  readonly root: HTMLElement
  /** The frame's width in pixels. */
  readonly width: number
  /** The theme the state is drawn in. */
  readonly theme: string
  /** Records a check, shown beside the state and in the CLI report. One that does not hold fails the state. */
  readonly check: (said: string, holds: boolean) => void
  /** The first element matching `target`, once there is one. */
  readonly find: (target: Target, options?: FindOptions) => Promise<HTMLElement>
  /** Whether `target` is there now, without waiting. */
  readonly has: (target: Target) => boolean
  /** Waits until `target` is gone. */
  readonly gone: (target: Target, options?: FindOptions) => Promise<void>
  /** Clicks `target` the way a pointer does: down, up, click. */
  readonly click: (target: Target) => Promise<void>
  /** Clicks the button, link, tab, menu item or option named `label` (its text or aria-label). */
  readonly press: (label: string | RegExp) => Promise<void>
  /** Puts the pointer over `target`. */
  readonly hover: (target: Target) => Promise<void>
  /** Types into an input, textarea or editable element, as React hears typing. */
  readonly type: (target: Target, text: string) => Promise<void>
  /** Presses a key on `target` or the focused element: "Enter", "Escape", "Mod+k", "Mod+Shift+,". `Mod` is ⌘ on a Mac and Control elsewhere. The event's key is the last part as written, so "Shift+," sends "," and not "<". */
  readonly key: (key: string, target?: Target) => Promise<void>
  /** Waits; prefer `find` or `gone`, which wait for what matters. */
  readonly wait: (ms: number) => Promise<void>
}

/** One state of a feature: a named export of a `*.states.tsx` file. */
export interface State {
  /** Shown in the sidebar; the export's name, spaced, when left out. */
  readonly name?: string
  /** Draws the state. Called once per frame, so each frame gets its own fixture. */
  readonly render: () => ReactNode
  /** Runs after the state is drawn, before it is reviewed or shot. */
  readonly play?: (context: PlayContext) => void | Promise<void>
  /** Free-form labels. Any tag shaped like a spec rule ("APPROVAL-003" or "APPROVAL-003/scenario") also goes to --junit. */
  readonly tags?: readonly string[]
  /** Widths to draw this state at, overriding the feature's. */
  readonly widths?: readonly number[]
  /** How long drawing, and each flow step, may take before the frame fails, in ms. Default 10000, or 30000 for a page. */
  readonly timeout?: number
}

/** One step of a flow: what a person does to reach the next state. */
export type Step = (context: PlayContext) => void | Promise<void>

export interface FlowOptions {
  readonly name?: string
  readonly tags?: readonly string[]
  /** Widths each step is drawn at. Default: the feature's widest. */
  readonly widths?: readonly number[]
}

/**
 * A flow: steps a person takes from one start, in order. Each step is drawn
 * as its own frame, started fresh and taken through every step up to it, so
 * any step can be opened live on its own.
 */
export interface Flow extends FlowOptions {
  readonly lightbox: "flow"
  readonly start: () => ReactNode
  readonly steps: readonly (readonly [string, Step])[]
}

type Cell<Axes extends Record<string, readonly unknown[]>> = { readonly [K in keyof Axes]: Axes[K][number] }

export interface MatrixOptions<Axes extends Record<string, readonly unknown[]> = Record<string, readonly unknown[]>> {
  readonly name?: string
  readonly tags?: readonly string[]
  /** Widths each cell is drawn at. Default: the feature's narrowest. */
  readonly widths?: readonly number[]
  /** Runs after each cell is drawn, with that cell's values: how a whole page reaches each cell. */
  readonly play?: (context: PlayContext, cell: Cell<Axes>) => void | Promise<void>
}

/** Every combination of some props, one cell each: the component's whole state space at a glance. */
export interface Matrix extends MatrixOptions<any> {
  readonly lightbox: "matrix"
  readonly axes: readonly (readonly [string, readonly unknown[]])[]
  readonly render: (cell: Record<string, unknown>) => ReactNode
}

/** A state or flow known to exist but not drawn yet: shown as a gap and counted by coverage. */
export interface Todo {
  readonly lightbox: "todo"
  readonly name?: string
  readonly note?: string
}

/** The default export of a `*.states.tsx` file. */
export interface Feature {
  /** Groups with "/", as in "Transcript/Approval card". */
  readonly title: string
  /** Widths to draw every state at. Defaults to the setup's widths. */
  readonly widths?: readonly number[]
  /** Wraps every state of this feature, inside the setup's own wrapper. */
  readonly wrap?: (state: ReactNode) => ReactNode
  /** Tags every state of this feature carries. */
  readonly tags?: readonly string[]
  /** One line on what the feature is, shown under its title. */
  readonly about?: string
  /** How long each of its frames, flow steps and matrix cells included, may take to draw, in ms, unless a state says otherwise. */
  readonly timeout?: number
}

/** A theme the gallery can switch to. `apply` must set the whole theme, undoing any other. */
export interface Theme {
  readonly name: string
  readonly apply: (document: Document) => void
}

/**
 * Every feature the app has, by title, and the states and flows each one
 * should show, by name. Coverage compares this with what the state files draw.
 */
export type Inventory = Readonly<Record<string, readonly string[]>>

/** The default export of the setup module, shared by every feature. */
export interface Setup {
  readonly themes?: readonly Theme[]
  /** Default widths; [360, 560, 880] when left out. */
  readonly widths?: readonly number[]
  /** Wraps every state: providers, the app's surface, its background. */
  readonly wrap?: (state: ReactNode, context: { readonly theme: string; readonly width: number }) => ReactNode
  /** Component names left out of "components used", beside the built-in rule that drops `*Provider`. */
  readonly ignoreComponents?: readonly (string | RegExp)[]
  /** What there should be, for the coverage view and `lightbox coverage`. */
  readonly inventory?: Inventory
  /** How the app marks its own layers, beside dialogs, menus, popovers and fixed overlays. */
  readonly layers?: LayerRules
}

export interface LayerRules {
  /** Elements the app marks as layers of its own, such as "[data-surface]". */
  readonly selector?: string
  /** A layer's name, when its element gives a better one than its label or class. */
  readonly name?: (element: Element) => string | undefined
}

export interface PageOptions {
  /** The frame's height in pixels. Default 720. */
  readonly height?: number
  /** A selector the page shows once it is ready to be played. */
  readonly ready?: string
}

/** A flow through steps, from `start`, each step named by its key: `{ "Typed": ..., "Sent": ... }`. */
export declare function flow(start: () => ReactNode, steps: Readonly<Record<string, Step>>, options?: FlowOptions): Flow
/** Every combination of `axes`, drawn by `render`. A `page(...)` as `render` draws each cell on the whole page, reached by `play`. */
export declare function matrix<Axes extends Record<string, readonly unknown[]>>(
  axes: Axes,
  render: (cell: Cell<Axes>) => ReactNode,
  options?: MatrixOptions<Axes>,
): Matrix
/**
 * A whole page of the app, such as "/desktop.html", in a frame; helpers then
 * act inside it. As a matrix's render, `url` may be a function of the cell,
 * as in `page(({ view }) => \`/settings.html?view=\${view}\`)`.
 */
export declare function page(url: string, options?: PageOptions): () => ReactNode
export declare function page<Cell extends Record<string, unknown>>(
  url: (cell: Cell) => string,
  options?: PageOptions,
): (cell: Cell) => ReactNode
/** A state or flow still to draw. */
export declare function todo(note?: string, options?: { readonly name?: string }): Todo
export declare function defineFeature(feature: Feature): Feature
export declare function defineSetup(setup: Setup): Setup
export declare function defineInventory(inventory: Inventory): Inventory
