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

- Whether an image pasted for a terminal on this machine should also become a chip (one behavior for both), or keep Ctrl+V.
- Where the image file is kept and when it is removed.

### Decision

- 2026-12-21 (owner, from testing the preview of b586052) the failing paste was in a chat whose agent runs on another machine, and nothing happened at all on Cmd+V; not taken: an agent on this Mac, both.

### Acceptance

- A1: With an agent on another machine, pasting an image in the chat's field shows a chip for it, and the next send delivers the image to the agent (its transcript's message holds an image part, or the path Claude Code attaches).
- A2: With an agent on another machine, pasting files copied in the file manager shows a chip per file, and the send copies them beside the terminal.
- A3: With an agent on this machine, a paste with no text still sends Ctrl+V.
- A4: A clipboard that holds nothing to attach, or a tool that is missing, shows why on the card and attaches nothing.
