import type { ReactNode } from "react"

/** What a state may do after it is drawn: click, type, and check. Throwing fails the state. */
export interface PlayContext {
  /** The frame the state is drawn in. */
  readonly canvas: HTMLElement
  /** The frame's width in pixels. */
  readonly width: number
  /** The theme the state is drawn in. */
  readonly theme: string
  /** Records a check that passed, shown beside the state and in the CLI report. */
  readonly check: (said: string, holds: boolean) => void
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
}

/** A theme the gallery can switch to. `apply` must set the whole theme, undoing any other. */
export interface Theme {
  readonly name: string
  readonly apply: (document: Document) => void
}

/** The default export of the setup module, shared by every feature. */
export interface Setup {
  readonly themes?: readonly Theme[]
  /** Default widths; [360, 560, 880] when left out. */
  readonly widths?: readonly number[]
  /** Wraps every state: providers, the app's surface, its background. */
  readonly wrap?: (state: ReactNode, context: { readonly theme: string; readonly width: number }) => ReactNode
  /** Component names left out of "components used", beside the built-in rule that drops `*Provider`. */
  readonly ignoreComponents?: readonly (string | RegExp)[]
}

export declare function defineFeature(feature: Feature): Feature
export declare function defineSetup(setup: Setup): Setup
