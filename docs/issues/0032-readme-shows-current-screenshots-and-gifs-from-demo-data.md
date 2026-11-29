---
type: Issue
title: README shows current screenshots and GIFs from demo data
description: Redo preview.png and add a README gallery of screenshots and GIFs of the shipped features, captured from a scratch app home with fictitious data.
status: closed
timestamp: 2026-11-29T20:16:13Z
---

## 0032. README shows current screenshots and GIFs from demo data

## What / Why

`preview.png` (README.md:5, RECIPE.md:5) predates the visual changes of issues 0019 to 0028: the compact selector row, the Files and Changes views, the split diff, the branch graph, Markdown and image previews. The owner wants the screenshots redone and, where possible, GIFs of the shipped features, all from fictitious data.

### Scope

`preview.png`, a new `docs/media/` folder, a gallery section in README.md. No code change.

### Decision

The owner chose on 2026-11-29:

- Screenshots: a new `preview.png` plus a gallery, one image per shipped feature in `docs/media/`, linked from a README section. Not taken: only `preview.png`.
- GIFs: automatic first, driving a scratch window with `herdr-app do` and capturing frames with `herdr-app shot`; steps that need a click fall back to the owner driving. Not taken: the owner driving every GIF; the owner recording with Cmd+Shift+5.
- All data is fictitious: a scratch `HERDR_APP_HOME`, scratch herdr-core sessions and demo git repositories under `/tmp/demo`; the owner's windows and cores are never touched.
- The implementation is done in the main session, not dispatched (owner, 2026-11-29: "faça você direto").
- Cheap choice: a GIF is one keyframe per step held 1.8 s, not a continuous capture, since the app changes state at once; 1200 px wide, own palette. Gallery PNGs are scaled to 1920 px; `preview.png` stays at 2880x1800.
- Cheap choice: stand-in agents report their status over OSC 7501 (`state=…:app=claude-code:msg=<base64>`) with short titles, because a long title overlaps the agents row's right side (found here, tracked apart).

### Acceptance

- [x] `preview.png` shows the current look from demo data (2880x1800, `herdr-app shot` of a scratch window).
- [x] Each image in `docs/media/` shows one shipped feature from demo data, and README links it: `views.gif`, `agents.gif`, `changes-diff.png`, `new-file.png`, `files-editor.png`, `markdown.png`, `image.png`.
- [x] No image shows a real workspace, path, host or account name: the demo terminals use a neutral `ZDOTDIR`, and only `settings.json`, `keys.json`, `seen.json`, `themes/`, `layouts/.state/` and `mods/auto-tabs/` were copied from the owner's home, never `shared.json`.
- [ ] Captures that need a click, which `herdr-app` has no command for: the workspace popup and its create/edit dialog, the space and group right-click menus, the "+" menu, a folder opened in the Files tree. Left to the owner driving the demo window.
