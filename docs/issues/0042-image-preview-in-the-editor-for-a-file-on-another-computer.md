---
type: Issue
title: Image preview in the editor for a file on another computer
description: The editor shows an image that lives on another computer by reading its bytes there and caching them in the app home.
status: closed
timestamp: 2026-12-17T02:29:06Z
---

## 0042. Image preview in the editor for a file on another computer

## Image preview in the editor for a file on another computer

An editor pane that opens an image on a machine reached over ssh shows "Image preview needs a file on this computer" (`plugins/editor/src/editor/main.ts:200`), because the host draws images only from the app's own folder and the local copy (`cp` into `editor-preview`) cannot reach another computer. The preview should read the image's bytes on that machine and cache them in the app home, as it already copies a local image.

### Scope

- Included: the editor pane's image preview for a file on a machine whose `target` is not `sh -c` (another computer); a workspace's core on this computer already counts as local (`plugins/editor/src/kernel/machines.ts:18`) and keeps working as today.
- Kept: such a file's text stays read-only ("File on another machine · read-only", `plugins/editor/src/editor/document.ts:184`), and Replace keeps refusing on another computer.

### Decision


- 2026-12-16 (owner) the editor's image preview works for a file on another computer; editing, saving and Replace there stay as they are. Not taken: image preview, editing and Replace together; no change.
- 2026-12-16 (owner) the search panel on another machine is left as it is for now: it already runs `rg` on the space's machine (`plugins/editor/src/search/run.ts:246`), and `hc exec --on <machine>` found ripgrep 15.1.0, perl and `/tmp` on the owner's three workspace cores. Not taken: proving it in Docker against a scratch core now; reproducing a failure the owner saw.
- 2026-12-16 (session, cheap) the bytes come through one `exec(…, {on: machine})` printing the file as base64 on stdout, decoded with `Buffer.from(…, "base64")` and written with `fs/promises.writeFile` under the app home, then renamed over the final name as the local copy does; `exec` keeps 8 MiB of output (herdr.d.ts:10), so the limit is 6,000,000 bytes of image (8,000,000 of base64), checked with the file's size before the copy. Not taken: `scp` or `hc` copy commands (no file copy in `hc`'s help); a chunked read.
- 2026-12-17 (session, cheap) the editor arm may import the host's `buffer`, as the search arm already does (`plugins/editor/tests/imports.test.ts` › `BUFFER_ARMS`), so the image's base64 is decoded by `Buffer.from` after a strict base64 check instead of by a decoder of our own. Not taken: a hand-written decoder in `remote-image.ts`.

- 2026-12-19 (owner) after seeing the shots of the PNG, the SVG and both notices, review and merge this preview as it is. Not taken: drop it; change the limit or the notices first.
- 2026-12-19 (session, cheap, from the review) three follow-ups, none reachable by a real caller, done after the merge: the size line accepts only digits (`remote-image.ts:53-55` takes "", "0x3" and "1e3" through `Number`), with tests for "", "\n" and a banner line; the staged copy's removal after a failure and its per-open name (`main.ts:221,226`) get a test through a function that receives `exec`; a remote path that is not a regular file fails at once with a `[ -f "$1" ]` guard instead of waiting out the 120 s timeout.

### Acceptance

- A1: Opening a PNG, JPEG, GIF or SVG that lives on a machine reached over ssh shows the image in the editor pane, as a local image shows.
- A2: A file that cannot be read on that machine, or is larger than the limit, shows a notice saying why, instead of a blank pane.
