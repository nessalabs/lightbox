import { fileURLToPath } from "node:url"

const entryId = "virtual:lightbox/entry"
const resolvedEntry = "\0" + entryId
const client = fileURLToPath(new URL("./client/main.tsx", import.meta.url))

/**
 * Serves the gallery from the app's own Vite server, so states are drawn
 * with the app's aliases, CSS and plugins, and start as fast as the app does.
 *
 * @param {import("./vite").LightboxOptions} [options]
 * @returns {import("vite").Plugin}
 */
export function lightbox(options = {}) {
  const include = [options.include ?? "/src/**/*.states.tsx"].flat()
  const base = normalizeBase(options.base ?? "/__lightbox/")
  const page = pageHtml()
  let root = process.cwd()
  return {
    name: "lightbox",
    apply: "serve",
    configResolved(config) {
      root = config.root
    },
    transform(code, id) {
      if (this.environment?.config?.consumer === "server") return undefined
      const file = id.split("?")[0]
      if (!/\.(tsx|jsx)$/.test(file) || file.includes("/node_modules/") || !file.startsWith(root)) return undefined
      if (/\.states\.(tsx|jsx)$/.test(file)) {
        const order = [...code.matchAll(/^export\s+(?:const|function|let)\s+([A-Za-z_$][\w$]*)/gm)].map((match) => match[1])
        return { code: `${code}\nexport const __lightboxOrder = ${JSON.stringify(order)}\n`, map: null }
      }
      const names = componentNames(code)
      if (names.length === 0) return undefined
      const path = JSON.stringify(file.slice(root.length + 1))
      const marks = names
        .map((name) => `try{__lightboxOwn.set(${name},[${JSON.stringify(name)},${path}])}catch{}`)
        .join("")
      return {
        code: `${code}\nif(typeof window!=="undefined"){const __lightboxOwn=(window.__lightboxOwn??=new Map());${marks}}\n`,
        map: null,
      }
    },
    config() {
      return {
        resolve: { dedupe: ["react", "react-dom"] },
        optimizeDeps: { exclude: ["@nessalabs/lightbox"] },
      }
    },
    resolveId(id) {
      if (id === entryId) return resolvedEntry
      return undefined
    },
    load(id) {
      if (id !== resolvedEntry) return undefined
      const setup = options.setup
        ? `import setup from ${JSON.stringify(options.setup)}`
        : "const setup = {}"
      return [
        setup,
        `import { mount } from ${JSON.stringify(client)}`,
        `const files = import.meta.glob(${JSON.stringify(include)})`,
        "mount({ files, setup })",
      ].join("\n")
    },
    configureServer(server) {
      server.middlewares.use(async (request, response, next) => {
        const path = (request.url ?? "").split("?")[0]
        if (path !== base && path !== base.slice(0, -1)) return next()
        if (path !== base) {
          response.statusCode = 302
          response.setHeader("Location", base + (request.url ?? "").slice(path.length))
          return response.end()
        }
        try {
          const html = await server.transformIndexHtml(request.url ?? base, page)
          response.setHeader("Content-Type", "text/html")
          response.end(html)
        } catch (error) {
          next(error)
        }
      })
    },
  }
}

/**
 * The components a module declares at its top level: `function Name`, and
 * `const Name =` a function, `memo(…)` or `forwardRef(…)`. The gallery maps a
 * rendered component back to its name and file through these, so it names the
 * app's own components and not a library's.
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

/** The page the gallery runs in; also written to disk by `lightbox build`. */
export function pageHtml() {
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>Lightbox</title>
  </head>
  <body>
    <div id="lightbox-root"></div>
    <script type="module" src="/@id/__x00__${entryId}"></script>
  </body>
</html>
`
}

function normalizeBase(base) {
  const start = base.startsWith("/") ? base : "/" + base
  return start.endsWith("/") ? start : start + "/"
}

export default lightbox
