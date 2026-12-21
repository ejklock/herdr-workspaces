---
type: Issue
title: Markdown preview hides frontmatter, draws Mermaid and opens from the diff pane
description: Hides the frontmatter in the Markdown preview, draws Mermaid blocks with a local mmdc and adds a Preview button to the diff pane.
status: in-progress
timestamp: 2026-11-29T15:04:54Z
---

## 0030. Markdown preview hides frontmatter, draws Mermaid and opens from the diff pane

## What / Why

On 2026-11-29 the owner asked that the Markdown preview stop showing the frontmatter and draw Mermaid diagrams, that HTML files render too, and whether the diff pane should offer a render.

`plugins/editor/src/editor/main.ts › render` passes the raw file text to `TextView.markdown`, so a leading `---` block shows as text, and the widget draws no Mermaid. `TextView.html` exists in `plugins/editor/types/gpui-kit.d.ts` but "CSS in HTML is not supported" and it runs no script. No web view element was found in the typings (`web_view` appears only as an accessibility role) nor in the shipped mods on this machine (`~/.config/herdr-app/mods` holds only `auto-tabs`).

### Scope

- The Markdown preview shows a leading YAML frontmatter block as presented code (monospace, muted box) instead of rendering it.
- A fenced `mermaid` block is drawn as an SVG made by a local `mmdc`, cached and rendered off the UI thread; without `mmdc` the block shows as code with an install note.
- The diff pane's open button, which opens a Markdown file rendered in the editor, is labelled "Open preview" for Markdown.
- An HTML file opens in the `browser-panel` mod through its `agent-browser` session.

### Decision

- A leading YAML frontmatter block is shown above the rendered text as presented code: monospace, one line per key as written, in a muted box, never rendered as markdown (its closing `---` would otherwise turn it into a setext heading). Owner, 2026-11-29, replacing the earlier choice to hide it. Not taken: hiding it; a key/value table (needs a YAML parse).
- Mermaid through the local `mmdc` (`@mermaid-js/mermaid-cli`) when present, SVG cached under the app's `editor-preview` folder and shown with `image()`; otherwise the code block and an install note. Owner, 2026-11-29. Not taken: a bundled renderer (hundreds of MB); Kroki online (the diagram leaves the machine); frontmatter only.
- The diff pane offers a Preview button that opens the changed file rendered, not a rendered diff. Owner, 2026-11-29. Not taken: a rich rendered diff (own diff HTML generator, no CSS to color it); nothing in the diff.
- An HTML file opens in the community `browser-panel` mod (`mike-bronner/herdr-extensions`, MIT), which shows the focused terminal's `agent-browser` session `herdr-<terminal id>`; the editor sends the page to that session. Owner, 2026-11-29, knowing it keeps a Chrome running and depends on a third-party mod. Not taken: an on-demand PNG snapshot by headless Chrome (static, RAM only while rendering); `TextView.html` (no CSS) plus the system browser; HTML left out. Unverified at decision time: whether `agent-browser open` accepts a `file://` URL, and that the mod exposes no documented interface for other mods (its README names only the session).
- The browser arm uses Chrome now, through `browser-panel`'s `agent-browser` session, behind a `PagePreview` port, with a probe of Obscura (Rust, V8, CDP, Apache-2.0, about 30 MB claimed; github.com/h4ckf0r0day/obscura) as a second adapter. Owner, 2026-11-29. Not taken: Obscura alone, with no Chrome fallback; Lightpanda (16 MB measured, but agent-browser.dev/engines/lightpanda lists no `--allow-file-access` and screenshots depend on its CDP support, so it likely paints no frame and opens no `file://`; AGPL-3.0).
- Issue 0030 runs right after issue 0029's S7, before issue 0031's S3. Owner, 2026-11-29. Not taken: after issue 0031's S3; in parallel.
- Mermaid shape: a pure split cuts the Markdown body into text and ```mermaid segments; each text segment renders with `TextView.markdown` and each diagram goes through a `DiagramRenderer` port (`src/plugins/editor/src/editor/mermaid.ts`) that writes `editor-preview/mermaid-<hash>.mmd` under the app home, runs `mmdc` with the theme (`-t dark` or `default`) and a transparent background, and shows the SVG with `image()`; the hash covers the source and the theme, an existing SVG is reused, one diagram renders at a time off the UI thread with "Rendering diagram…" meanwhile; without `mmdc` the code block shows with "Install @mermaid-js/mermaid-cli (mmdc) to draw this diagram", and a render error shows the code block with mmdc's message. Session judgment, 2026-11-29. Not taken: rendering every diagram at once; configuring an mmdc path (revisit if Herdr's PATH on macOS does not find it).
- The diff pane's existing open button (↗) already opens a Markdown file in the editor's Preview, its default view; S3 only labels it "Open preview" for Markdown (and "Open in editor" otherwise) instead of adding a button. Owner, 2026-11-29. Not taken: a dedicated Preview button that also switches an editor already open in Source; skipping S3.
- The release carrying the Mermaid work waits until S3 lands, then goes out through `release.yml`. Owner, 2026-11-29. Not taken: releasing v0.1.18 right after S2.
- Diagrams render with Mermaid's `base` theme and `htmlLabels: false` (passed with `mmdc -c <config>`), its `themeVariables` taken from Herdr's theme colors, and the image carries an accessible label from the diagram's `accTitle`/`accDescr` (else its type). Found on 2026-11-29 from the owner's screenshot: nodes drew empty because mmdc's default HTML labels are `<foreignObject>`, which GPUI's SVG renderer does not draw (checked: 2 foreignObject and 0 text before, 0 and 2 after), and `-t dark` painted near-black nodes unrelated to the theme. Session judgment. Not taken: keeping `-t dark|default`.
- A diagram gets a viewer like GitHub's: zoom in, zoom out and reset buttons, panning by drag or scroll, a full-screen overlay closed with Escape, and a copy-source button, all reachable from the keyboard with visible focus and accessible names. Owner, 2026-11-29.
- The viewer: a toolbar at the diagram's top right with zoom out, zoom in, fit, full screen and copy source (each with an accessible name and tooltip); a clipped viewport of limited height where drag and the wheel pan and Ctrl/Cmd+wheel zooms; with the diagram focused, `+`, `-`, `0` (fit), the arrows (pan), `f` (full screen) and `c` (copy); zoom from 25% to 400% in steps of 1.25×, fit computed from the SVG's own size (`viewBox`); full screen opens the editor mod in a window overlay (role `diagram`) with the same controls, closed with Escape. Zoom and pan live in a pure reducer (`src/plugins/editor/src/editor/viewer.ts`). Session judgment, 2026-11-29, from GPUI's API (no programmatic scroll offset; `on_scroll_wheel`, `on_mouse_move`, `openOverlay` kind `window`). Not taken: a scroll container (cannot be driven from the keyboard); a separate viewer mod.
- In the preview the plain wheel scrolls the page (it is never stopped over a diagram); Ctrl/Cmd+wheel zooms one 1.25× step per ~50 px of accumulated delta; pan is by drag and the arrows. In the full-screen window, where there is no page, the plain wheel pans, and fit uses both axes. Session judgment, 2026-11-29, from review: a wheel that panned blocked scrolling past every diagram, and one step per trackpad event jumped to the zoom limits. Not taken: wheel pans in the preview; a step per wheel event.

### Acceptance

- A Markdown file with a leading frontmatter block previews it as a monospace box with its lines as written, above the rendered text; a `---` rule later in the file still renders as a rule.
- A `mermaid` block previews as a diagram when `mmdc` is installed and as code with an install note when not; reopening the file reuses the cached SVG.
- For a Markdown file the diff pane's open button reads "Open preview" and opens the file rendered in the editor; for other files it reads "Open in editor".
- The plugin suite and `se-gates check` pass; the screen is checked by the owner in Herdr on macOS.

### Plan

- S1: a leading YAML frontmatter block shows as a monospace box above the rendered Markdown | files: plugins/editor/src/editor/preview.ts, plugins/editor/src/editor/main.ts, plugins/editor/tests/editor/preview.test.ts, plugins/editor/README.md | after: none
- S2: fenced mermaid blocks draw as diagrams through a local mmdc behind a DiagramRenderer port, cached, with the code block and an install note as fallback | files: plugins/editor/src/editor/mermaid.ts, plugins/editor/src/editor/preview.ts, plugins/editor/src/editor/main.ts, plugins/editor/tests/editor/, plugins/editor/README.md | after: S1
- S3: the diff pane's open button is labelled "Open preview" for a Markdown file | files: plugins/editor/src/changes/nav.ts, plugins/editor/src/changes/pane.ts, plugins/editor/tests/changes/nav.test.ts | after: S1
- S4: an HTML file opens in the browser-panel mod through its agent-browser session behind a PagePreview port, with an Obscura probe | files: to frame after S2 | after: S2
- S2b: diagram labels draw (no HTML labels), colors follow Herdr's theme, and the image has an accessible label | files: plugins/editor/src/editor/mermaid.ts, plugins/editor/src/editor/main.ts, plugins/editor/tests/editor/mermaid.test.ts, plugins/editor/README.md | after: S2
- S2c: diagram viewer with zoom, pan, reset, full screen and copy source, keyboard-accessible | files: plugins/editor/src/editor/viewer.ts, plugins/editor/src/editor/mermaid.ts, plugins/editor/src/editor/main.ts, plugins/editor/tests/editor/, plugins/editor/README.md | after: S2b