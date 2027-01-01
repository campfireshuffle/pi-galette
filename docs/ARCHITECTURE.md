# Architecture

## Rules

1. **Keep Pi's order.** Thinking, agent text and tool calls interleave. Nothing
   is regrouped by type or moved.
2. **Agent text is always visible.** Progress notes and final answers are both
   ordinary assistant text, so both stay.
3. **Wrap, don't touch.** Pi's components render exactly as they do today.
   pi-galette only chooses between showing them and showing one-line rows, and
   draws a rail beside them. It never restyles, strips or reformats their
   output, in either state. The one exception is a folded title: it is cut to
   the row, and a self-render tool's box fill is left out.
4. **Keep the surface area small.** Public API first. Two guarded patches and
   three private reads, all in `src/pi-private.ts`. Rendering falls back to
   native Pi; mouse handling doesn't (see below).

## How Pi renders a transcript

Pi adds components to its chat container in event order:

```text
UserMessageComponent
AssistantMessageComponent   text and thinking blocks, in content order
ToolExecutionComponent      one per tool call; its result updates the same row
ToolExecutionComponent
AssistantMessageComponent
...
```

- Each `ToolExecutionComponent` has its own click-to-expand and its own leading
  spacer line.
- Thinking is assistant content. Pi's `hideThinkingBlock` setting draws it as
  `Thinking...`, and clicking reveals that run of thinking.
- Pi has no separate "progress" type. A progress note is assistant text.

## Runs

A run is one or more consecutive step components:

- tool components,
- assistant components that show nothing but folded thinking, and
- the folded thinking of a message that also has text. Such a message is split
  into parts, each a slice of Pi's own render of it: its thinking is a step
  that joins the run before it, and its text stays visible below, in Pi's order.

Any visible assistant text, user message or other component ends the run.

```text
chat container (Pi's, untouched)      what renders
ToolExecution  read           ─┐
ToolExecution  rg              ├─→  Run ─┬─ folded: one row per step
Assistant      thinking only   │         └─ open:   the native components
ToolExecution  read           ─┘                    behind a left rail
Assistant      text           ──→  rendered as is
```

### Folded

One click target, one line per step (clicks need Pi's fullscreen mode):

```text
▸ ✓ read src/upload.ts                          0.1s
  ✓ $ rg -n "retry" src                         0.2s
  ∴ Thinking...
```

- **Expander:** first row only.
- **Status:** from the context Pi renders the call header with: done, failed
  or still running. Failure comes first: a step whose row Pi draws with a red
  `✗`, such as a Codemode script with a failed nested call, is failed even
  while it still runs.
- **Title:** the first line of Pi's native header (`renderCall`) that has
  visible text, rendered on one line (at most 512 columns), with its colors.
  Pi's `truncateToWidth` cuts it at the row with an ellipsis. A tool that
  draws its own box (`edit`) keeps its text colors but not the box's
  background fill. When an extension loaded before pi-galette wraps the
  header through `next()` and changes its first line, the title is that line
  as Pi draws it in the row's width, decoration included. When that line
  lacks the header's title (the decoration sits on a box's padding line), or
  any title would paint a background (a box's fill, as on a decorated
  `edit`), the step draws Pi's own lines behind the rail instead of a row.
- **Meta:** the duration Pi reports, or `failed`, right-aligned. When the row
  is narrow, the title is cut, then dropped, before the meta is cut.
- **Zone markers:** Pi's shell-integration marks (OSC 133) on the lines a row
  hides move, in Pi's order, to the start of that row. They are zero-width, so
  Pi's prompt jump (Ctrl+Shift+↑/↓ in fullscreen) still finds every zone.

A tool whose renderers have no `renderCall` (or no renderers at all) never
reaches the pass-through below. Its row is read from Pi's own render instead:
the first header line without the box fill, and no duration. Its state is
claimed only when Pi draws it: a red `✗`, or a background the theme paints
for that state alone (pending, success and error fills all distinct and
non-empty). Otherwise, as under Pi's `system` theme on a terminal that
reports no background, or for a self-render tool, galette has no state to
show: the step draws Pi's own lines behind the rail instead of a row, while
the run's other steps stay folded.

### Open

The native components, verbatim, rendered two columns narrower behind a thin
dim rail on the left (`│ `). The rail's first line is `▾ `, the fold target;
it sits beside Pi's first line, not on a line of its own. There is no top,
right or bottom edge, and the rail keeps its color on failure: Pi's own red
background shows it. Status backgrounds, `Took` lines, previews and Pi's own
click-to-expand all stay. A line that Pi starts with zone markers (OSC 133)
keeps them at its start, before the rail, so Pi's prompt jump
(Ctrl+Shift+↑/↓ in fullscreen) finds every answer in an open run too.

```text
▾
│ read src/upload.ts
│
│ export async function upload(file: Blob) {
│ …
│ Took 0.1s
```

## Where it hooks in

A tool renderer sees one tool and can't see its neighbors, so
`registerToolRenderer` alone can't build runs. pi-galette needs one
transcript-level projection: at render time, consecutive step components are
presented through a run, and the chat container's own children are left as
they are.

```text
Pi ── registerToolRenderer ──▶ Header delegate (title, status, duration)
Pi ── setToolsExpanded ──────▶ open state; hands over the chat container
chat.render (own property) ──▶ project: runs, rules, parts ──▶ Pi's Container.render
```

- **Call headers** (public): a pass-through `registerToolRenderer` wraps each
  tool's `renderCall`, from the moment pi-galette loads. Pi builds a resumed,
  forked or continued session's history before `session_start`, so the
  wrapper never waits for it; while pi-galette isn't installed the delegate
  draws the renderer's own bytes and changes nothing. The component it returns
  draws through a `Header` delegate that keeps the render context Pi passes
  (`isPartial`, `isError`, `durationMs`). Pi calls `renderCall` again whenever a tool's state changes.
  The one-line title is rendered once per change: it is cached until Pi calls
  `renderCall` again, invalidates the header, or the theme or install changes.
- **Render cost:** a steady frame does about what Pi does: each step is
  rendered once, and what pi-galette builds from Pi's lines is kept until they
  change. A step's folded row is kept while Pi draws the same lines (compared
  line by line) with the same header context. A message with folded thinking
  and text is kept at the last two widths it was drawn at (an open run shows
  its thinking 2 columns narrower than the text) until Pi rebuilds its blocks
  on new content, invalidate or a theme change. An open run's railed lines
  are kept while Pi returns the same lines.
- **Expand state** (public): `ctx.ui.getToolsExpanded`.
- **Patch 1, `InteractiveMode.prototype.setToolsExpanded`:** calls Pi's own
  method, then opens or folds every run, so Pi's expand-tools key (Ctrl+O)
  works in fullscreen and regular mode. It also reads which container is Pi's
  chat (`chatContainer`): at install pi-galette calls `setToolsExpanded` with
  Pi's current state, a no-op for Pi. There is no public event for either.
- **Patch 2, the chat container's `render`:** an own property on that one
  container instance. `Container.prototype` is never touched.
- **Private reads:** `chatContainer`, and an assistant component's
  `hideThinkingBlock` and `contentContainer` (its blocks, in Pi's order).

Each private use is listed in `private-allowlist.json`. `npm run
check:private` fails if a use isn't listed or tagged, if one appears outside
`src/pi-private.ts`, or if the working tree's list has an entry missing from
any baseline that exists: HEAD, HEAD~1 when HEAD is on main, the merge base
with `main`, and the merge base with `origin/main` (one from before the list
existed is skipped). It checks them all rather than choosing one. With no
baseline besides HEAD's own commit, as in a depth-1 clone, it fails and names
the refs it tried. Outside that file it reads the code with the
TypeScript checker and fails on:

- a dot or bracket read, or destructuring, of a member Pi declares private or
  protected;
- any type assertion but `as const`, `any`, and `@ts-ignore`,
  `@ts-expect-error` or `@ts-nocheck`;
- a value given a type with members its own type lacks (`object`, then
  `{ field?: T }`);
- dynamic access, which reaches a member the types don't name: every `in`
  test (so `unknown` narrowed by `"field" in x` is caught at the `in`),
  `for...in` loop and type predicate (`x is T`, `asserts x is T`); a read,
  destructuring or typing of an `any` value, such as `JSON.parse`'s result;
  and a read through an index signature under the name of a member Pi
  declares private or protected (`{ ...mode }` into a `Record`);
- `Reflect` and `Object`'s property reflection (`keys`, `hasOwn`,
  `getOwnPropertyDescriptor`, ...);
- assignments to methods or prototypes.

`test/private.test.ts` adds each form to a copy of `src` and
expects the check to fail.

| Module | Job |
|---|---|
| `src/index.ts` | wiring: the tool renderer, `session_start`, `session_shutdown` |
| `src/pi-private.ts` | every private Pi use and its shape check |
| `src/project.ts` | the `Header` pass-through, message parts, steps and runs |
| `src/view.ts` | folded rows, the open run's rail, open state and the mouse |
| `src/install.ts` | the guard, both patches, the chat handshake, dispose and the fallback |

### The guard

When a TUI session starts, pi-galette checks Pi before it installs anything.
If a check fails, it installs nothing, shows one notice, and Pi renders
natively until the next session start.

It checks that:

- the Pi classes and helpers it uses are exported,
- `InteractiveMode.prototype.setToolsExpanded` is a writable method and no
  other copy is active,
- every private member it reads has the expected type, on a fresh
  thinking-only assistant component: `hideThinkingBlock` is a boolean and
  `contentContainer` is a `Container` holding Pi's thinking region, and
- the session's mode has a `chatContainer` that is a `Container`: the
  install ends with the no-op `setToolsExpanded` call, and if that call
  doesn't hand over a `Container`, pi-galette uninstalls, shows the notice
  "Pi's InteractiveMode.chatContainer differs", and Pi renders natively.

It doesn't compare code or versions, so a Pi release that keeps these shapes
keeps pi-galette working. `npm run check:matrix` runs the suite on Pi 1.6.0
and the three newest releases on npm, and checks that pi-galette is active on
each. `test/interactive.test.ts` loads `src/index.ts` with Pi's own resource
loader into a real `InteractiveMode` (dist and the CLI bundle), so the matrix
sees Pi's real `chatContainer`; its mutant renames that field in a copy of Pi
and expects the notice.

### After the guard

A `try`/`catch` around the projected render covers the rest. If projecting or
rendering the transcript throws, pi-galette uninstalls itself, warns, and
renders that frame with Pi's own render. Pi then renders natively until the
next session starts (a new session, a resume or `/reload`), when pi-galette
installs again. Splitting a message into parts checks that its blocks add up
to Pi's own render and throws if they don't. A change that doesn't throw
and keeps the checked shapes isn't caught and can show a wrong row.

Mouse handling has no fallback. Pi sends clicks to the runs it last drew. If a
run's `handleMouse` throws, the error reaches Pi.

## Not built yet

- Cancellation, retries, approvals, Codemode's nested calls, images and
  branches, checked by hand.

## Lessons

What building pi-galette taught us, for anyone changing it or writing a
similar Pi extension.

### Design

- **Wrap Pi's output, never change it.** Every attempt to clean up Pi's bytes
  (stripping fills, re-parsing box lines) caused bugs. When a step can't fold
  to a clean line, show Pi's own lines instead.
- **Mirror what Pi shows.** Status, colors and labels come from Pi. When
  pi-galette can't read a state for sure, it doesn't guess.
- **Follow the user's Pi settings.** `hideThinkingBlock` decides whether
  thinking folds; overriding settings surprises people.
- **Keep the private surface in one file, and only let it shrink.**
  `src/pi-private.ts` and `check:private` did more for resilience than
  anything else: private reads went from 14 to 5.

### Pi internals (1.6 to 1.8)

- The chat transcript is one container of components in event order. Tool
  results update their existing row in place.
- On resume and fork, Pi builds the history before `session_start`.
  Renderer wrappers must be in place from load.
- `registerToolRenderer` resolvers chain in load order, the first loaded
  outermost. Read what Pi draws, not your inner component.
- Self-render tools such as `edit` return a new lines array on every render,
  which defeats naive caches. Key caches on content changes.
- Pi's system theme, on a terminal that doesn't report its background, draws
  tool panels without fills. Never infer status from colors.
- Keep Pi's OSC 133 markers at line starts, or Pi's prompt jumping breaks.

### Testing

- **Byte-identical tests** against real Pi components, on both the `dist` and
  bundled builds; the `pi` CLI runs the bundle.
- **A version matrix** that picks the floor and the newest releases from npm
  by itself, so nobody edits a list.
- **Real `pi` under tmux**, with a fake streaming provider and crafted session
  files: no credentials, and every run is the same.
- **Using it as a person would**, in a real terminal: driving input through
  tmux, including mouse escape sequences, and comparing screenshots with
  native Pi.

### Pitfalls

- Test harnesses can depend on the environment: Node's test reporter format
  differed between machines. Pin it.
- Timing-based checks are flaky. Prefer structural ones, such as cache hit
  counts.
- Terminal repaint artifacts can look like bugs. Replay the raw bytes before
  believing what's on screen.
- The third patch to one unit is the signal to redesign it, preferably by
  deleting code.
