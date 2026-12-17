---
type: Issue
title: Image preview in the editor for a file on another computer
description: The editor shows an image that lives on another computer by reading its bytes there and caching them in the app home.
status: open
timestamp: 2026-12-17T02:29:06Z
---

## 0042. Image preview in the editor for a file on another computer

## Image preview in the editor for a file on another computer

An editor pane that opens an image on a machine reached over ssh shows "Image preview needs a file on this computer" (`plugins/editor/src/editor/main.ts:200`), because the host draws images only from the app's own folder and the local copy (`cp` into `editor-preview`) cannot reach another computer. The preview should read the image's bytes on that machine and cache them in the app home, as it already copies a local image.

### Scope

- Included: the editor pane's image preview for a file on a machine whose `target` is not `sh -c` (another computer); a workspace's core on this computer already counts as local (`plugins/editor/src/kernel/machines.ts:18`) and keeps working as today.
- Kept: such a file's text stays read-only ("File on another machine · read-only", `plugins/editor/src/editor/document.ts:184`), and Replace keeps refusing on another computer.
- Not yet specified: the largest image fetched, and how the bytes travel through `exec` (base64 on stdout, or a copy command of the machine).

### Decision

- 2026-12-16 (owner) the editor's image preview works for a file on another computer; editing, saving and Replace there stay as they are. Not taken: image preview, editing and Replace together; no change.
- 2026-12-16 (owner) the search panel on another machine is left as it is for now: it already runs `rg` on the space's machine (`plugins/editor/src/search/run.ts:246`), and `hc exec --on <machine>` found ripgrep 15.1.0, perl and `/tmp` on the owner's three workspace cores. Not taken: proving it in Docker against a scratch core now; reproducing a failure the owner saw.

### Acceptance

- A1: Opening a PNG, JPEG, GIF or SVG that lives on a machine reached over ssh shows the image in the editor pane, as a local image shows.
- A2: A file that cannot be read on that machine, or is larger than the limit, shows a notice saying why, instead of a blank pane.
