import { componentNames } from "../names.js"

export interface Declared {
  readonly name: string
  readonly file: string
}

/** Every component the app's source declares, read once, on demand: the denominator of component coverage. */
export async function componentInventory(sources: Record<string, () => Promise<string>>): Promise<Declared[]> {
  const read = await Promise.all(
    Object.entries(sources).map(async ([file, load]) => componentNames(await load()).map((name) => ({ name, file: file.replace(/^\//, "") }))),
  )
  return read.flat().sort((a, b) => a.file.localeCompare(b.file) || a.name.localeCompare(b.name))
}
