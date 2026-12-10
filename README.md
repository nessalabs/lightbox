# Lightbox

Every state of a feature on one live page, for React + Vite apps, and a CLI
that shoots them all for agents.

Lightbox is a thin alternative to Storybook. It runs inside your app's own
Vite dev server, so states are drawn with the app's real aliases, CSS and
plugins, and it starts as fast as the app does. There is no separate manager
UI, addon bundle or builder.

- **Gallery.** Features are grouped by their title, Storybook style
  (`"Transcript/Approval card"` sits under Transcript). Every state is drawn
  side by side at each width, in any theme the app has.
- **Live.** Each state is the real component, not a picture: click it, type,
  drag its edge to resize. Every view has its own URL.
- **Agents.** `lightbox shoot` draws states headlessly and writes one image per
  feature or tag holding every state at every width, plus a JSON report of
  what drew, what failed, the checks each state ran, and the app components
  each state rendered.

## Set up

```sh
pnpm add -D github:nessalabs/lightbox
```

```ts
// vite.config.ts
import { lightbox } from "@nessalabs/lightbox/vite"

export default defineConfig({
  plugins: [react(), lightbox({ setup: "/src/lightbox.setup.tsx" })],
})
```

The setup module (optional) imports the app's global CSS and fonts, names its
themes and default widths, and wraps every state in the providers or surface
it needs:

```tsx
import type { Setup } from "@nessalabs/lightbox"
import "./styles.css"

export default {
  themes: [
    { name: "dark", apply: (document) => document.documentElement.classList.toggle("dark", true) },
    { name: "light", apply: (document) => document.documentElement.classList.toggle("dark", false) },
  ],
  widths: [320, 480, 720],
  wrap: (state) => <div className="surface">{state}</div>,
} satisfies Setup
```

Run the dev server and open `/__lightbox/`.

## Write states

A `*.states.tsx` file beside the component. The default export names the
feature; each named export is one state, in the order written.

```tsx
import type { Feature, State } from "@nessalabs/lightbox"

export default {
  title: "Transcript/Approval card",
  widths: [320, 480, 720],
  tags: ["approval"],
} satisfies Feature

export const PlainCommand: State = {
  render: () => <ApprovalCard approval={plain} />,
}

export const LongScriptFolded: State = {
  tags: ["gist", "APPROVAL-003/long-script"],
  render: () => <ApprovalCard approval={longScript} />,
  play: async ({ canvas, check }) => {
    const more = canvas.querySelector(".show-all")
    check("Folds a long script behind Show All", more !== null)
  },
}
```

- `render` is called once per frame, so each frame builds its own fixture.
- `play` runs after the state is drawn. `check(said, holds)` records a check
  and fails the state when it does not hold. Throwing fails it too.
- `tags` are free-form. Use them to cut across features: every state tagged
  `deadline`, every state for one spec rule.

## CLI

```sh
lightbox list [--feature <f>]... [--tag <t>] [--components] [--json]
lightbox shoot [--feature <f>]... [--tag <t>] [--state <id>]... [--width 320,480]
               [--theme dark,light] [--out .lightbox] [--each] [--junit <file>]
```

- `list` prints features, states and tags. `--components` draws each state
  once and names the app's own components it rendered, with their files (a
  library's components are left out).
- `shoot` writes `<out>/<feature>.<theme>.png`, one image with every state at
  every width; `--tag` puts every state with that tag on one image instead.
  `--each` also writes one image per frame, `<out>/<feature>/<state>@<width>.<theme>.png`.
  `report.json` holds each frame's status, time, checks and components.
  The exit code is 1 when any frame failed.
- `--width 390` asks for every state at one width only.
- `--url http://localhost:5173/__lightbox/` reuses a running dev server;
  otherwise Lightbox starts Vite in the current folder and stops it after.
- `--junit <file>` writes one JUnit case per state tagged like a rule
  (`APPROVAL-003` or `APPROVAL-003/scenario`), named
  `[APPROVAL-003|test|scenario] Feature / State`, for spec-test's
  `receipt junit` or any CI. Lightbox does not need spec-test.

Playwright is resolved from the app's own dependencies. Set
`LIGHTBOX_CHROMIUM` to a browser binary to use one Playwright did not install.

## How it works

The Vite plugin serves `/__lightbox/` from the dev server and adds a virtual
module that globs the state files. In development it also marks each
top-level component of the app's own `.tsx` files with its name and file, so
the gallery can name the components a state rendered by walking React's tree.
A frame is settled when it has drawn, fonts are in, and `play` has finished;
`window.__lightbox.settled()` resolves when every frame on the page has, which
is what the CLI waits on before it captures.
