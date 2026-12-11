export declare const mostWidths: number
export declare function parseWidths(spec: string, breakpoints?: readonly number[]): { widths: number[]; error?: undefined } | { error: string; widths?: undefined }
export declare function batches(widths: readonly number[], room?: number, gap?: number): number[][]
