---
type: Issue
title: Editor icons are Lucide SVGs instead of text characters
description: Replace the editor plugin's text-character icons with Lucide SVGs drawn in the theme's colors.
status: open
timestamp: 2026-12-16T23:04:26Z
---

## 0040. Editor icons are Lucide SVGs instead of text characters

## What / Why

The editor plugin draws its icons as text characters, and the owner finds them poor (screenshot of the Changes view's fetch, pull and push buttons, 2026-12-16): `⟳ ⇣ ⇡` (plugins/editor/src/list/main.ts:53-55), `⏎` for wrap (plugins/editor/src/changes/pane.ts:220), `▸ ▾` for folding (plugins/editor/src/list/sections/files.ts:18, list/sections/kit.ts:18, search/main.ts:344 and :383), `↓ ↑` for behind and ahead (plugins/editor/src/list/branches.ts:59). The file tree already draws SVGs from its mod folder (plugins/editor/mods/editor-files/chevron-right.svg, chevron-down.svg, drawn by src/files/main.ts).

### Scope

- Every text-character icon in `plugins/editor` becomes a Lucide SVG (ISC), shipped in the mod folder that draws it with Lucide's license beside it, tinted by the theme as the file tree's chevrons are.
- Not in scope: the `workspaces` mod's status dots (`●`, `·`) and the dirty-file dot, which are status marks, not icons; the chat plugin (issue 0038 ships its own Lucide icons).

### Decision

- 2026-12-16 (owner) the icon set is Lucide. Not taken: Font Awesome Free; VS Code's Codicons.
- 2026-12-16 (session, cheap) icon choice per place: fetch `refresh-cw`, pull `arrow-down-to-line`, push `arrow-up-from-line`, wrap `wrap-text`, folding `chevron-right` and `chevron-down`, behind and ahead `arrow-down` and `arrow-up` beside their counts; the search toggles keep their text labels (`Aa`, `ab`, `.*`), as VS Code's do.

### Acceptance

- A1: No text-character icon is left in `plugins/editor/src` outside the status marks named in Scope (a grep for the characters listed in What / Why finds none).
- A2: Each icon is a Lucide SVG in the mod folder that draws it, with Lucide's ISC license file beside it, drawn in the theme's colors in light and dark themes.
- A3: The npm package carries the SVGs and the license files.

### Plan

- S1: the icons, the license files, the package's file list and its test | files: plugins/editor/src/, plugins/editor/mods/*/ (SVGs and license), plugins/editor/bin/install-files, bin/package.test.js | after: none
