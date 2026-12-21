---
type: Issue
title: A paste with no text in the chat reaches an agent on another machine
description: "A paste of an image or files in the chat reaches an agent on another machine: the chat reads this computer's clipboard and attaches what it holds."
status: open
timestamp: 2026-12-21T14:09:19Z
---

## 0061. A paste with no text in the chat reaches an agent on another machine

A paste that holds no text (an image, a screenshot, files copied in the file manager) in the chat's field reaches an agent whose terminal runs on another machine: the chat reads the clipboard on this computer and attaches what it holds as files, which the send copies beside the terminal with `hc put`, as it does for dropped files.

### Scope

- Today a paste with no text sends Ctrl+V to the agent's terminal (`pasteWithoutText` in `src/plugins/agents/src/chat-view/composer.ts`), so Claude Code reads the clipboard of the machine it runs on; for a terminal on another machine that clipboard does not hold what the person copied, and nothing happens.
- For a terminal on another machine, a paste with no text reads this computer's clipboard instead: an image is written to a file under the app's folder and attached as a chip; files copied in the file manager are attached by their paths; the send copies each beside the terminal with `hc put` (the attach path that already serves dropped and picked files).
- A terminal on this machine keeps today's Ctrl+V, which lets Claude Code attach the image itself.
- The clipboard is read with the system's own tools through `exec` on this computer: on macOS `osascript` (the clipboard as PNG, and the copied files as POSIX paths); on Linux `wl-paste` or `xclip`. A clipboard with nothing to attach shows a notice on the card for a few seconds.

#### Not yet specified

- Nothing open: where the image is kept and what a terminal on this machine does are settled in Decision.

### Decision



- 2026-12-21 (owner, from testing the preview of b586052) the failing paste was in a chat whose agent runs on another machine, and nothing happened at all on Cmd+V; not taken: an agent on this Mac, both.
- 2026-12-21 (owner) the playback is confirmed: for a terminal on another machine a paste with no text reads this computer's clipboard and attaches it as chips; a terminal on this machine keeps Ctrl+V; two slices, the clipboard read with the chips, then the Docker proof with a second core as the other machine; not taken: chips for a terminal on this machine too, another design.
- 2026-12-21 (session, cheap) the pasted image is written under the app's folder (`<app home>/tmp/chat-paste/`, one file per paste, named by time) and removed once its chip is removed or its send settles.
- 2026-12-21 (session, cheap, from the review of 88f8844, changes requested) S1 round 2: a Finder copy puts file reference URLs (`file:///.file/id=…`) on the pasteboard, so the macOS listing resolves each URL to its path (`NSURL` `filePathURL.path`) and the TypeScript side refuses a `/.file/id=` path with a notice, testable on Linux; a pasted picture is also removed when its terminal closes (`forgetClosed`), and once at start the chat view removes leftover `paste-*.png` files under `<app home>/tmp/chat-paste/`, as the image cache already does; macOS also takes a TIFF picture, which `the clipboard as «class PNGf»` converts; a failure that is not a missing tool no longer says the tool is not installed. The macOS scripts are proved only on a Mac, by the owner with the preview.
- 2026-12-21 (session, cheap, from the review of 144d2ed, approved) S1 is done on Linux; its macOS scripts are proved only by the owner on a Mac with the preview. S2 also takes the review's follow-ups: a Finder copy of a file that no longer exists (deleted, or its volume ejected) shows the "could not be located" notice instead of attaching Finder's icon (the listing prints the raw URL when `filePathURL` is nil); the unlocated notice no longer joins an unrelated notice still showing.

- 2026-12-21 (session, cheap, from the review of d15442d, approved) S2 is done: the harness's `paste` mode proved its 8 facts with the agent on a second core. Two follow-ups wait for the next slice that touches their files: the macOS fake in `src/plugins/agents/tests/adapters/clipboard.test.ts` returns a value for every pasteboard type and never nil, so a script that asks for the wrong type or drops its `isNil()` checks still passes (the stub should answer nil unless the type is `public.file-url`, with one item that holds no file URL); and the probe's screen count turns a failed `hc read` into 0. Open for the owner: on Linux, a file manager's copy that holds only `text/uri-list` raises no field event in Herdr 0.1.21, so A2 is proved only for a clipboard that also holds a picture.

### Acceptance

- A1: With an agent on another machine, pasting an image in the chat's field shows a chip for it, and the next send delivers the image to the agent (its transcript's message holds an image part, or the path Claude Code attaches).
- A2: With an agent on another machine, pasting files copied in the file manager shows a chip per file, and the send copies them beside the terminal.
- A3: With an agent on this machine, a paste with no text still sends Ctrl+V.
- A4: A clipboard that holds nothing to attach, or a tool that is missing, shows why on the card and attaches nothing.

### Plan


- S1: for a terminal on another machine, a paste with no text reads this computer's clipboard (macOS `osascript`: the image as PNG, the copied files as POSIX paths; Linux `wl-paste` or `xclip`) through `exec` and attaches it as chips; a terminal on this machine keeps Ctrl+V; nothing to attach or a missing tool shows why on the card. Proof: the plugin's tests and typecheck. | files: src/plugins/agents/src/**, src/plugins/agents/tests/** | after: none
- S2: the Docker proof: an agent on a second herdr-core reached as another machine, an image on the app's X clipboard pasted in the chat's field, a chip shown, and the agent's transcript holding the image after the send. The review follow-ups of 144d2ed (Decision) join it. Proof: the new harness mode and the plugin's tests. | files: test/agents/** (a new mode; no existing check changes) | after: S1
