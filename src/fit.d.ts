/** Whether a drawn state still fits: see fit.js. */
export interface Piece {
  readonly id: number
  /** What kind of thing it is: its component and class, the same for every row of a list. */
  readonly label: string
  /** The start of its own text, shown as an example. */
  readonly text?: string
  readonly x: number
  readonly y: number
  readonly w: number
  readonly h: number
  readonly within: readonly number[]
  readonly layer?: number
}

export type FindingKind = "overlap" | "squeezed" | "cut" | "spill"

export interface Finding {
  readonly kind: FindingKind
  readonly a: string
  readonly b?: string
  readonly severity: number
  /** How many times it happens in the frame. */
  readonly count?: number
  readonly said: string
}

export interface Sample {
  readonly width: number
  readonly findings: readonly Finding[]
}

export interface Range {
  readonly key: string
  readonly kind: FindingKind
  readonly from: number
  readonly to: number
  readonly worst: { readonly width: number; readonly finding: Finding }
  readonly widths: number
}

export declare function covered(a: Piece, b: Piece): { a: number; b: number; w: number; h: number } | undefined
export declare function overlaps(pieces: readonly Piece[]): Finding[]
export declare function named(piece: Piece): string
export declare function keyOf(finding: Finding): string
export declare function ranges(samples: readonly Sample[]): Range[]
export declare function describe(range: Range): string
