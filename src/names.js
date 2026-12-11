/**
 * The components a module declares at its top level: `function Name`, and
 * `const Name =` a function, `memo(…)` or `forwardRef(…)`. The gallery maps a
 * rendered component back to its name and file through these, so it names the
 * app's own components and not a library's; coverage counts them.
 *
 * @param {string} code
 * @returns {string[]}
 */
export function componentNames(code) {
  const names = new Set()
  for (const match of code.matchAll(/^(?:export\s+)?(?:default\s+)?(?:async\s+)?function\s+([A-Z][A-Za-z0-9_]*)/gm))
    names.add(match[1])
  for (const match of code.matchAll(
    /^(?:export\s+)?const\s+([A-Z][A-Za-z0-9_]*)\s*(?::[^=]+)?=\s*(?:memo|forwardRef|React\.memo|React\.forwardRef|\(|function)/gm,
  ))
    names.add(match[1])
  return [...names]
}
