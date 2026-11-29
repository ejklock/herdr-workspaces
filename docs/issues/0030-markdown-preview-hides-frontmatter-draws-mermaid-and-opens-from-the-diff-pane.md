---
type: Issue
title: Markdown preview hides frontmatter, draws Mermaid and opens from the diff pane
description: Hides the frontmatter in the Markdown preview, draws Mermaid blocks with a local mmdc and adds a Preview button to the diff pane.
status: open
timestamp: 2026-11-29T15:04:54Z
---

## 0030. Markdown preview hides frontmatter, draws Mermaid and opens from the diff pane

## What / Why

On 2026-11-29 the owner asked that the Markdown preview stop showing the frontmatter and draw Mermaid diagrams, that HTML files render too, and whether the diff pane should offer a render.

`plugins/editor/src/editor/main.ts › render` passes the raw file text to `TextView.markdown`, so a leading `---` block shows as text, and the widget draws no Mermaid. `TextView.html` exists in `plugins/editor/types/gpui-kit.d.ts` but "CSS in HTML is not supported" and it runs no script. No web view element was found in the typings (`web_view` appears only as an accessibility role) nor in the shipped mods on this machine (`~/.config/herdr-app/mods` holds only `auto-tabs`).

### Scope

- The Markdown preview hides a leading YAML frontmatter block.
- A fenced `mermaid` block is drawn as an SVG made by a local `mmdc`, cached and rendered off the UI thread; without `mmdc` the block shows as code with an install note.
- The diff pane gets a Preview button for `.md` (and `.html` once decided) that opens the current file rendered in the editor beside the diff.
- An HTML file opens in the `browser-panel` mod through its `agent-browser` session.

### Decision

- Frontmatter is hidden, not shown as a metadata table. Owner, 2026-11-29.
- Mermaid through the local `mmdc` (`@mermaid-js/mermaid-cli`) when present, SVG cached under the app's `editor-preview` folder and shown with `image()`; otherwise the code block and an install note. Owner, 2026-11-29. Not taken: a bundled renderer (hundreds of MB); Kroki online (the diagram leaves the machine); frontmatter only.
- The diff pane offers a Preview button that opens the changed file rendered, not a rendered diff. Owner, 2026-11-29. Not taken: a rich rendered diff (own diff HTML generator, no CSS to color it); nothing in the diff.
- An HTML file opens in the community `browser-panel` mod (`mike-bronner/herdr-extensions`, MIT), which shows the focused terminal's `agent-browser` session `herdr-<terminal id>`; the editor sends the page to that session. Owner, 2026-11-29, knowing it keeps a Chrome running and depends on a third-party mod. Not taken: an on-demand PNG snapshot by headless Chrome (static, RAM only while rendering); `TextView.html` (no CSS) plus the system browser; HTML left out. Unverified at decision time: whether `agent-browser open` accepts a `file://` URL, and that the mod exposes no documented interface for other mods (its README names only the session).
- The browser arm uses Chrome now, through `browser-panel`'s `agent-browser` session, behind a `PagePreview` port, with a probe of Obscura (Rust, V8, CDP, Apache-2.0, about 30 MB claimed; github.com/h4ckf0r0day/obscura) as a second adapter. Owner, 2026-11-29. Not taken: Obscura alone, with no Chrome fallback; Lightpanda (16 MB measured, but agent-browser.dev/engines/lightpanda lists no `--allow-file-access` and screenshots depend on its CDP support, so it likely paints no frame and opens no `file://`; AGPL-3.0).

### Acceptance

- A Markdown file with a leading frontmatter block previews without it; a `---` rule later in the file still renders.
- A `mermaid` block previews as a diagram when `mmdc` is installed and as code with an install note when not; reopening the file reuses the cached SVG.
- The diff pane's Preview button opens the changed Markdown file rendered in the editor.
- The plugin suite and `se-gates check` pass; the screen is checked by the owner in Herdr on macOS.
