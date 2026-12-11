# Lightbox

Every state and flow of a feature on one live page, for React + Vite apps,
and a CLI that shoots them all for agents.

Lightbox is a thin alternative to Storybook. It runs inside your app's own
Vite dev server, so states are drawn with the app's real aliases, CSS and
plugins, and it starts as fast as the app does. There is no separate manager
UI, addon bundle or builder, and nothing of it reaches a production build.

- **Gallery.** Features are grouped by their title (`"Chat/Composer"` sits
  under Chat). Each feature shows its states, its flows step by step, and its
  state matrices, at each width, in any theme the app has.
- **Live.** Each state is the real component, not a picture: click it, type,
  drag its edge to resize, walk a flow with ← and →. It sits on a canvas you
  zoom like a design tool (Fit, 100%, `-` and `=`, ⇧1 fits, ⇧0 is actual
  size), with a details panel below it: Layers (with an exploded view),
  Components, Checks and Details. **Replay** (`R`) draws the state again from
  the start so you can watch it move, at 1×, 0.5×, 0.25× or 0.1× speed (CSS
  animations, transitions and Web Animations; motion a script drives frame by
  frame keeps its own pace). Every view has a URL.
- **Workspace.** The features sidebar lists every state, step and cell of the
  open feature; click one to see it full size. The Lightbox logo (or
  `[`) hides and shows the sidebar; the bottom panel folds to its tabs (the
  chevron at its right end, ⌘J or `]`) and resizes from its top edge; `\` hides or shows both. The chrome follows the app's dark or light
  theme, and the panels and zoom are kept between visits.
- **Feature pages.** Drag any frame by its caption to move it around the
  page; where you leave it is kept in this browser (per feature or tag),
  "Put back" returns one, "Reset layout" in the header returns them all.
  Hover a frame and press **Open** (or double-click its caption) to open
  it live. A drag moves only that frame, a frame at a time, and nothing
  re-renders until you let go, so pages with many frames stay smooth.
- **Breakpoints.** The live bar reads the app's own stylesheets (never
  Lightbox's) for the widths its media queries test, shows which range the
  current width is in (say `768–1023`), and draws the state at any of them
  from that menu. Media queries follow the window, so they change whole
  pages; container query widths are counted but not offered, since they
  follow each container's own width.
- **Live bar.** Kept to what you reach for: where you are, one Width menu
  (the state's widths, `1`–`9`, and the app's breakpoints, with the range
  you are in beside the width), Inspect, More and Replay. More holds the
  animation speed (a chip shows while it is slowed; click it for normal).
  `←` `→` still step between a
  state's siblings; a failed draw still shows in the bar.
- **Fit check** (`lightbox shoot --check`). Reads each frame as drawn and
  reports, as text, what does not fit: content drawn over other content in
  its own layer (a popover or badge over the page is not a problem), text
  squeezed to nothing or cut off with no ellipsis, content running past what
  clips it, and a frame that scrolls sideways. A problem repeated down a list
  is one line ("in 8 places"), and a problem seen over many widths is one
  line with the run of widths it holds for and the worst one, plus that
  width's image. Pair it with many widths: `--width 200..1600/10` (every
  10 px) or `--width breakpoints` (each of the app's media query breakpoints
  and the pixel before it). `--stress text,long,rows` (or `all`) shoots each
  state again with fonts half again as large, every label three times over,
  and lists filled out to 60 rows, and checks those too. The text goes to
  stdout and `fit.txt`; every finding is in `report.json`.
- **Inspect** (`I`, or the arrow button in the live bar). Hover anything in
  a state to see its margin (orange), padding (green), content box (blue),
  size and the component that drew it; click to select it, then hover
  another to measure the space between them. `↑` and `↓` move the selection
  to the parent or first child, `Esc` clears it. **Isolate** (`O`, or the
  card's button) makes the selected element the one you work in: the rest
  of the state hides, the view zooms to it, and Inspect, Layers and
  Components only look inside it (with its real size, styles and data).
  `Esc` or the "Inside …" chip in the live bar leaves it. While inspecting, the state
  only shows: clicks go to the tool, not the app.
- **Components.** The app's own components a state renders, whole pages
  included, each with its file. Hover one to outline everywhere it is drawn;
  click it to keep the outline. By default the list shows only the ones on
  screen, each with how many times it is drawn; All shows every one in the
  tree.
- **Layers.** What a state is built from, bottom to top, with an exploded view
  (hover one to outline it on the canvas), and what is wrong with it: a cover that lets what it hides show through, a
  panel that spills past the edge, two surfaces tied on z-index. Each flow step
  says which layers opened and closed since the step before.
- **Coverage.** An inventory names every feature's states and flows; the
  gallery and `lightbox coverage` show what is drawn and what is still a gap.
- **Agents.** `lightbox shoot` draws everything headlessly into one image per
  feature (and per whole-page flow), with a JSON report of what drew, what
  failed, the checks each state ran, its components and its layers.

## Set up

```sh
pnpm add -D github:nessalabs/lightbox
```

```ts
// vite.config.ts
import { lightbox } from "@nessalabs/lightbox/vite"

export default defineConfig({
  plugins: [
    react(),
    lightbox({
      setup: "/src/lightbox.setup.tsx",
      // Optional: the app's component source, for component coverage.
      components: ["/src/**/*.tsx", "!/src/**/*.states.tsx", "!/src/**/*.test.tsx"],
    }),
  ],
})
```

The setup module (optional) imports the app's global CSS and fonts, names its
themes and default widths, wraps every state in the providers or surface it
needs, says how the app marks its layers, and holds the inventory:

```tsx
import type { Setup } from "@nessalabs/lightbox"
import { inventory } from "./lightbox.inventory"
import "./styles.css"

export default {
  themes: [
    { name: "dark", apply: (document) => document.documentElement.classList.toggle("dark", true) },
    { name: "light", apply: (document) => document.documentElement.classList.toggle("dark", false) },
  ],
  widths: [320, 480, 720],
  wrap: (state) => <div className="surface">{state}</div>,
  layers: { selector: ".sidebar, .chat-pane, .artifact-panel" },
  inventory,
} satisfies Setup
```

Run the dev server and open `/__lightbox/`.

## Write states

A `*.states.tsx` file beside the component. The default export names the
feature; each named export is one entry, in the order written.

```tsx
import { flow, matrix, page, todo, type Feature, type State } from "@nessalabs/lightbox"

export default { title: "Chat/Composer", about: "Where a message is written and sent." } satisfies Feature

// A state: a function, or an object with render, play and tags.
export const Empty = () => <Composer />

export const SendFailed: State = {
  tags: ["error"],
  render: () => <Composer draft="Hello" failure="offline" />,
  play: async ({ find, check }) => check("Says the message was not sent", (await find(".send-failed")) !== null),
}

// A flow: a start and the steps a person takes, each step its own frame.
export const SendAMessage = flow(() => <Composer />, {
  Empty: () => {},
  Typed: ({ type }) => type("textarea", "Ship it"),
  Sent: ({ press }) => press("Send"),
})

// A matrix: every combination of some props.
export const Sizes = matrix({ size: ["sm", "md", "lg"], busy: [false, true] }, (props) => <SendButton {...props} />)

// A gap: known to exist, not drawn yet. Shown and counted by coverage.
export const Offline = todo("needs a gateway that drops")
```

- `render` is called once per frame, so each frame builds its own fixture.
- A frame fails when drawing, or a flow step, takes over 10 s (30 s for a
  page); a heavy state, or a whole feature (its flows and matrices included),
  sets its own `timeout`.
- `play` and every flow step get helpers that wait for what they act on:
  `find`, `has`, `gone`, `click`, `press` (a button, link, tab, menu item or
  option by its text or label), `hover`, `type`, `key("Mod+k")` (`Mod` is ⌘ on a Mac, Control elsewhere), `wait`, and
  `check(said, holds)`, which fails the state when it does not hold. A target
  is a selector, an element, or `{ text, among }`: the element whose text or
  label is `text`, among those matching the selector `among`.
- A flow step's frame is drawn fresh and taken through every step up to it, so
  any step opens live on its own, and one step failing says which.
- `tags` are free-form: `error`, `empty`, `loading`, or a spec rule such as
  `APPROVAL-003/long-script`, which `--junit` reports.

### Whole pages

`page(url)` draws a whole page of the app in a frame, for flows that cross
features: open a chat, open its artifact, answer a question.

```tsx
export const OpenAnArtifact = flow(page("/index.html", { height: 800, ready: ".app" }), {
  Opened: () => {},
  "Picked a chat": ({ press }) => press("Release notes"),
  "Artifact open": ({ press }) => press("Open artifact"),
})

// Many places on one page, each reached on its own: a matrix whose render is
// a page, and whose play gets each cell's values.
export const Sections = matrix({ section: ["Appearance", "Workspace"] }, page("/index.html"), {
  play: ({ press }, { section }) => press(section),
})
```

Pages share the gallery's origin, so what one stores in `localStorage` the
next one reads in the gallery; the CLI shoots each whole-page entry in a
browser context of its own, so its images start clean.

A page boots the whole app, tens of megabytes, so Lightbox keeps few alive:
the gallery holds at most eight at once (`?pages=N`), draws them only once on
screen and lets them go soon after they scroll off, so the slots go to the
pages you are looking at, and draws a whole-page flow's
steps as thumbnails. The CLI shoots a whole-page flow from one run, step by
step, so the page boots once, not once per step.

## Layers

Turn on **Layers** in the top bar, or open a state live, to read its layers:
the page, then every surface painted over another. A layer is an element the
app marks (`setup.layers.selector`, or `data-lightbox-layer="Name"`), a
dialog, a popover, a floating menu, listbox or tooltip, a fixed overlay, or a
large positioned element raised by z-index. Reading looks at every element's
style once and asks the browser for the layers' boxes, about 16 ms on a whole
app window, and only when asked.

It reports:

- **shows through**: a layer with no opaque fill over another layer's content;
- **spills**: a layer partly in view that reaches past the edge;
- **tie**: two overlapping layers with the same z-index, ordered only by the
  document.

Elements that take no pointer (a grain, a glow) are decorative and never
reported. A layer is measured where it shows, and the browser does the
measuring: an IntersectionObserver gives each layer's box cut by whatever
really clips it (containing blocks, transforms and containment included), so
Lightbox does not rebuild CSS's clipping rules itself. A layer clipped away, or
transparent or hidden, is left out. A dialog or popover in the top layer is
clipped only by the window, so its own box is used. A frame that fails still
reports the layers it reached; one that times out does not. When the browser
does not answer in time (a page far out of view), the reading says how many
layers it measured unclipped. Where
a see-through layer sits inside an opaque one, what that opaque layer covers
does not count as showing through.

A frame is read where its motion lands: after `play` and each step, Lightbox
waits for the transitions under it that end, and the CLI asks pages for reduced
motion unless `--motion` is given.

## Coverage

The inventory is the list of what there should be: each feature by title, and
the names of its states and flows. An entry is mapped when a states file
draws an entry, a matrix cell or a flow step by that name (export name or
`name`, ignoring case and spaces); a `todo()` is a gap. A feature the inventory leaves out counts what its file
declares.

```ts
export const inventory = {
  "Chat/Composer": ["Empty", "Send a message", "Send failed", "Offline"],
  "Settings/Accounts": ["Signed out", "Signed in", "Sign-in expired"],
} satisfies Inventory
```

## CLI

```sh
lightbox list     [--feature <f>]... [--tag <t>] [--components] [--json]
lightbox shoot    [--feature <f>]... [--tag <t>] [--state <id>]... [--width 320,480]
                  [--theme dark,light] [--out .lightbox] [--each] [--layers] [--junit <file>]
                  [--check] [--stress text,long,rows]
lightbox coverage [--components] [--json] [--min <percent>]
```

- `shoot` writes `<out>/<feature>.<theme>.png` with every state, flow step
  and matrix cell, `<out>/<flow>.<theme>.png` for each whole-page flow, and one
  image for each other whole-page state or cell.
  `--each` also writes one image per frame. `report.json` holds each frame's
  status, time, checks, components and, with `--layers`, its layers and their
  issues. The exit code is 1 when any frame failed.
- `coverage` prints each feature's mapped and missing names; `--components`
  also lists the app's components no state draws; `--min 80` fails below 80%.
- `--url http://localhost:5173/__lightbox/` reuses a running dev server;
  otherwise Lightbox starts Vite in the current folder and stops it after.
- `--junit <file>` writes one JUnit case per state tagged like a rule.

Playwright is resolved from the app's own dependencies. Set
`LIGHTBOX_CHROMIUM` to a browser binary to use one Playwright did not install.

## How it works

The Vite plugin serves `/__lightbox/` from the dev server and adds a virtual
module that globs the state files. In development it also marks each
top-level component of the app's own `.tsx` files with its name and file, so
the gallery can name the components a state rendered by walking React's tree.

Each frame's life is one reducer (`src/client/run.ts`): drawing, playing,
then drawn or failed, exactly once. Every run of a frame is a new version, so
a late result from a run that was replaced (React starting an effect twice, a
redraw) is dropped. `test/run.test.mjs` checks every event sequence. A frame
fails when drawing, or any one flow step, takes over 10 s (30 s on a page),
rather than holding a run open. Each mount of a frame settles its own handle;
`window.__lightbox.settled(deadline)` resolves once no open frame is pending,
reporting any still pending at the deadline as failed, and the CLI checks the
result against every state it asked for, so one that never drew fails too. A
states file that fails to load, or the gallery itself crashing, fails the run;
an uncaught error inside the app is printed but fails only the frames it broke.
