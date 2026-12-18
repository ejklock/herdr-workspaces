# herdr-agents: the agents' chat and usage for the Herdr desktop app

The agents plugin holds the `chat` and `chat-view` mods, which the repository's README describes, and the `usage` mod, which this file describes.

The `usage` mod reads the usage snapshot of each terminal another mod shows, on the machine that terminal runs on, and publishes the snapshots to every mod through Herdr's `shared` state. An adapter inside each agent (Claude Code, Pi, OpenCode or any other harness) writes the snapshot; the mod never asks the agent itself, so a new agent joins by writing the same file.

## The snapshot

An adapter writes one file per Herdr terminal on the agent's own machine, replacing it atomically (write a temporary file in the same folder, then rename it):

```text
${XDG_STATE_HOME:-$HOME/.local/state}/herdr-usage/${HC_SESSION:-default}/<HC_TERMINAL_ID>.json
```

`<HC_TERMINAL_ID>` is the id the agent's own herdr-core gives its terminal (such as `t3`), and `HC_SESSION` the name of that core's session, both from the agent's environment; a core that sets no `HC_SESSION` writes under `default`. Each core numbers its terminals from `t1`, and a core attached through `sh -c` shares this computer's home, so the session folder keeps two cores' `t1` apart. Herdr shows a terminal of another core as `<machine>/<id>` (`box/t3`); the file is still named `t3.json`, in that core's session folder on its machine. The mod's read runs through the terminal's own core, which carries the same `HC_SESSION`. An id with a slash, a space, or a leading dot or dash is never read.

Version 1, as JSON:

```json
{
  "version": 1,
  "agent": "claude-code",
  "terminal": "t3",
  "at": "2026-12-16T10:00:00.000Z",
  "model": "claude-opus-4",
  "context": { "used": 50000, "size": 200000 },
  "tokens": { "input": 1200, "output": 340, "cacheRead": 98000, "cacheWrite": 4100 },
  "costUsd": 1.25,
  "windows": [
    { "id": "five_hour", "label": "5h", "usedPercent": 42.5, "resetsAt": "2026-12-16T15:00:00.000Z", "minutes": 300 },
    { "id": "seven_day", "label": "7d", "usedPercent": 10, "resetsAt": null, "minutes": 10080 }
  ]
}
```

| Field | Type | Meaning |
| --- | --- | --- |
| `version` | `1` | The schema version. A file of any other version is read as no snapshot. |
| `agent` | non-empty string | The agent that wrote it (`claude-code`, `pi`, `opencode`, `codex`, ...). Any name is accepted. |
| `terminal` | non-empty string | The terminal id the file is named after. |
| `at` | ISO 8601 time with a zone | When the agent measured. |
| `model` | string or null | The model in use. |
| `context` | `{used, size}` or null | Tokens in the context window and the window's size. A size of 0 reads as null. |
| `tokens` | `{input, output, cacheRead, cacheWrite}` or null | The session's token tally. |
| `costUsd` | number or null | The session's cost in US dollars. |
| `windows` | list | Each rate-limit window the agent reports: `id` (non-empty), `label`, `usedPercent` (0 or more; above 100 when the limit is exceeded), `resetsAt` (ISO time or null) and `minutes` (the window's length, or null). |

A part the agent does not report is null; an absent `model`, `context`, `tokens` or `costUsd` reads as null and an absent `windows` as no windows. Every count is a finite number of 0 or more. A file is read as no snapshot when its text is longer than 262,144 characters (256 KiB of ASCII; the mod carries at most one byte more), is not JSON, has another version, or breaks a field above (a negative or non-finite count, a time that is not ISO 8601); a window without its id, label or used percent, or with a bad reset time or length, is left out and the other windows are kept. Fields the schema does not name are ignored.

A change that an older reader cannot read bumps `version`; the reader keeps reading the versions it knows.

## The shared keys

- `usage.want`: set by a consumer, such as the chat, to the terminals whose usage it shows: a list of `{ "terminal": "<Herdr's terminal id>", "machine": "<machine name>" | null }`, null for this computer. An entry without a terminal, or with a machine that is not a name, is ignored.
- `usage.byTerminal`: set by the `usage` mod to an object keyed by Herdr's terminal id (`t3`, `box/t3`), each holding that terminal's snapshot as above. A wanted terminal whose read failed is absent. With nothing wanted it is `{}`.

The mod reads every wanted terminal about every 2 seconds, one `exec` of `sh -c` per terminal on its machine, and sets `usage.byTerminal` only when the snapshots changed, since every mod redraws on each set. It runs nothing while nothing is wanted.

## Reader helper on the agent's machine

The reader helper (`helper/`) runs where the agent's files are. On this computer, and for a core that shares its files, the runner in `src/helper/runner.ts` runs the binary the installer put at `<app home>/helpers/reader-helper/<version>/<target>/reader-helper`, after reading that version's `manifest.json`; with no manifest it answers "the reader helper is not installed; run the installer".

On another machine the first call is one `exec` that asks the machine's system and CPU, looks for the binary at `$HOME/.cache/herdr-workspaces/reader-helper/<version>-<first 16 hex digits of its sha256>/reader-helper`, checks its sha256 (`sha256sum`, or `shasum -a 256` where it is missing, as on macOS) against the manifest's and runs it. It counts a copy as missing when the folder or the file is not the user's, when the folder is open to the group or others, or when `$HOME/.cache`, a folder below it or the file is a symlink. When the copy is missing or differs, the plugin sends the binary for that machine with `hc put` beside the terminal, and one `exec` copies the landed file to a temporary dot-name inside that folder (made for the user alone, mode 0700), checks the sha256 of that copy, makes it 0755, renames it into place, removes the landed file and runs it; the same symlinks, and a folder of another user, are refused. A signal that interrupts the install ends it as a failure, never as a run. Later calls are one `exec` each with no hash check, and a call that finds the copy gone checks again. The terminals of one machine share what was checked, so a machine is sent the binary once however many of its terminals ask together; an install that failed for a reason that stays (no hash tool, a symlink in the way, a folder of another user) is answered with the same message, without sending again, until the runners are made anew, and a binary whose hash differed is sent again on the next call. Every argument reaches the binary as its own positional parameter; the scripts are constants and hold no value from a file, a machine or the caller.

A machine whose system or CPU has no binary (the release builds Linux and macOS, x86_64 and aarch64 or arm64) shows "can't read conversations on this machine", and nothing is sent to it.

## Binding a terminal to its Claude Code session

`TerminalBinder` (`src/bind/bind.ts`) answers which session and which transcript file the Claude Code in a terminal is writing, with nothing installed into Claude Code. `bindTerminal(terminal)` takes the terminal's id, its machine and whether that is this computer (the helper runner's target), its `foreground` process (`pid`, `name`, `argv`, as `hc get <terminal> --json` gives them; `hc ls --json` lists a short form without it) and its `turn`.

- `isClaudeCode` (`src/adapters/claude-code/recognize.ts`) decides from the foreground's `argv`: a program started as `claude` (by that name or by a path ending in `/claude`), or Node running the entry file of the `@anthropic-ai/claude-code` npm package. A shell, another Node script, `claude-helper` or no foreground is not Claude Code, and the helper is not asked.
- For Claude Code it runs `reader-helper bind <pid>` through the helper runner of the terminal's machine. The helper finds Claude Code's config folder from that process's own environment (`CLAUDE_CONFIG_DIR`, else `HOME` plus `/.claude`), reads `sessions/<pid>.json` by name, checks its `procStart` against the process's start time and its session id as a UUID, and finds `<id>.jsonl` under `projects/` (the helper's README holds the rules). The answer is `{ kind: "bound", agent: "claude-code", sessionId, transcript }`, or `{ kind: "cant-tell", reason }` for a foreground that is not Claude Code, a pid the helper does not accept, a machine with no helper, a helper that exits non-zero or cannot tell, and an answer that is not exactly a session id and an absolute `<id>.jsonl` path.
- The helper is asked once per terminal for a foreground pid and a `turn`, and again when either changes. `turn` goes up each time the terminal's status leaves `working`, so a conversation cleared with `/clear` (a new session in the same process) and a session whose transcript is not written yet are found at the next turn. Calls made while an ask is running share it. A binding, and the helper's own "can't tell", are kept until the pid or the turn changes. A failure that may pass (no helper installed, an unreachable machine, a machine with no binary, a helper that exits non-zero, an answer that is no binding) is kept for 10 seconds only (`TerminalBinder` takes the clock as its second argument), so a caller that polls asks a failing machine at most once in that time; a changed pid or turn asks at once. `forget(terminal)` drops what is kept for a terminal, for a caller whose terminal closed.
- `isClaudeCode` and `bindTerminal` take whatever Herdr reported: a foreground that is undefined, has no `argv` or has an `argv` that is not a list of text is not Claude Code, and `bindTerminal` never rejects.
- Binding answers on Linux (it reads `/proc`) and on macOS (it asks `ps` and `sysctl`); the helper's README holds what each reads and the premise the macOS start time rests on.

## Following a transcript

`createTranscriptFollower(runners, target, transcript, options)` (`src/follow/follow.ts`) follows one bound Claude Code transcript on the machine it lives on, through the helper's `follow` command and the helper runner of the terminal's `target`. `transcript` is the absolute path the binding answered, `<config root>/projects/<folder>/<id>.jsonl`; the root passed to the helper is its `projects` folder (`projectsRootOf`). A relative path, one with a `..` or `.` segment, an empty segment or a control character, or one that is not a `.jsonl` file in a folder directly under a `projects` folder, and a `window` or `earlierWindow` option that is not a whole number from 1 to 999999999999999, answers `refused` (with its `reason`) from every call and runs nothing. A `..` inside a folder name (`a..b`) is no segment of its own and is accepted. Every value (the root, the path, each number and position) reaches the helper as its own argument. Nothing here imports Herdr; the chat view (below) drives it.

A line is `{ start, end, text }`: its byte range in the file (`end` is the byte after its newline) and its text without the newline, as the helper delivers it, with each image and each string over 64 KiB replaced by a reference, and bookkeeping lines left out except for a stub of each one that has a `uuid`. Offsets come only from the helper's `L`, `F` and `S` records (`src/follow/records.ts` parses them), never from a string's length. Every call answers a value and never rejects; `failed` and `unsupported` carry a message and may pass, so the caller may call again (each call waits out the backoff first); `closed` (the follower was closed) and `refused` last, so a caller stops calling on either.

- `open()` reads the latest `window` bytes (1 MiB) as whole lines. When no line starts in them the window doubles, up to the file's size, so a last line of any length is reached: the helper counts its output budget in the bytes it delivers, with images and oversized parts elided, so a wider window costs only reads on the agent's machine. A window the helper's output budget (`budget`, 6 MiB of line text) cut short is read on at once until the file's end.
- `next()` is one long-poll exec: the helper waits up to `waitSeconds` (15) for the file to grow, looking every 20 ms, and returns only whole lines, so a line arrives within a look step of its newline and half a line arrives with it. The exec's timeout is 10 s above the wait. It answers the new lines and continues from where they end; a budget stop is followed at once, without waiting, and its lines are answered together. It answers `idle` when the wait found nothing (never sooner than `minimumWaitMs`, 100 ms, so a helper that returns at once cannot make a busy loop), and keeps waiting when the new bytes held only bookkeeping lines with no `uuid` (a stub is a line, delivered as one). Calls made while one waits share its exec, so a follower never has two waiting; an `open()` that overtakes a wait drops that wait's answer. Called while the transcript is not open (`open()` has not answered lines), it reads the latest window as a reset, so a caller that loops on `next()` after a failed `open()` is paused by the backoff, never answered at once.
- A file cut shorter than the offset, or replaced by another file of any length, makes `next()` read the latest window again and answer `{ kind: "lines", lines, reset: true }`, with an empty list for an emptied file: the caller drops what it showed. A reopen that failed is made again by the next call.
- `earlier()` reads the `earlierWindow` bytes (512 KiB) before the first line shown, doubling, up to the line start it looks back from, until a line starts in them, so it walks past a line of any length; it answers `beginning` once the first line of the file is shown, with no exec. A page that a reset or a new `open()` overtook while it was read is not returned: it answers `failed`, naming the reset, and so does an `earlier()` called after a shrink was seen and before the file is read again. The reads that finish a page the helper's budget cut short count as paging back.
- A `failed` or `unsupported` answer (a helper missing or exiting non-zero, an answer that does not parse) makes the next exec of the same kind wait first, `backoffMs` (250 ms) doubling with each failure in a row up to `maximumBackoffMs` (10 s), and an answer resets it. Following (`open()`, `next()`) and paging back (`earlier()`) count their failures apart, so a failed page-back never delays the live follow. `clock` replaces the time and the pause.
- `close()` answers a waiting call with `closed` at once, without waiting for its exec to end, and runs nothing after it.

`tests/follow/real-helper.test.ts` runs the follower against the helper built from `helper/` with `cargo build --release` (into a folder under the system's temporary folder that a rerun reuses), on scratch files and a scratch app home; it is skipped, with the reason printed, when `cargo` is missing.

## The conversation

`src/port/conversation.ts` is the port a chat view draws from, whatever the agent: it names no agent, and each agent's adapter implements `ConversationSource` over the lines the follower delivers. A view drives it with the follower's answers: `reset(lines)` for `open()` and for a `reset: true` answer of `next()`, `append(lines)` for `next()`, `prepend(lines)` for `earlier()`, and draws `turns()`. None of them throws; a line the adapter cannot read is left out and the rest kept. `turns()` called again with no line added in between returns the same array, so a view can skip drawing.

- A turn is a person's message and everything after it up to their next one: `{ id, items, startedAt, endedAt, finished }`, with times in milliseconds (null when no line gives a readable one). `finished` is true once the agent's last message ended with `stop_reason` `end_turn`, an interrupt notice came after it, or the person's next message began. The first turn of a window that begins in the middle of a turn has no person item until an earlier page brings it in.
- The items are `person` (text and image references), `agent-text` (Markdown), `tool-call` (`callId`, `name`, `input` and its `result`: text, `isError` and image references, or null until the transcript holds it) and `notice` (`compaction` or `interrupted`, with the text the agent wrote).
- Text is a `Body`: runs of text with, in their places, the parts the helper left out as `{ kind: "elided", line, start, end, bytes }`, which a view draws as a placeholder naming the size, never as the helper's reference JSON. An image is `{ kind: "image", line, start, end, mediaType, bytes }`, the helper's own range, so a later read can fetch its bytes (`image` command). In a tool call's `input` a string the helper left out is an elided part in its place.

Claude Code's adapter (`src/adapters/claude-code/transcript.ts`, `ClaudeCodeConversation`) is the only file that knows Claude Code's line shapes, and it only maps the lines it is given. Its rules:

- The conversation is the branch of the `uuid` and `parentUuid` tree that ends at the latest user or assistant line of the main conversation. The lines of an abandoned branch (after a rewind or an edited message) are left out. A `compact_boundary` shows one `compaction` notice, and the history above it continues from its `logicalParentUuid` when that line was written before it; otherwise from the last line its `compactMetadata` preserved (`preservedMessages`, else the head of `preservedSegment`), else from the newest line before it that leads to a message not drawn yet. The lines a compaction preserved are relinked under its summary, so the walk from the lines after it runs through them. When the logical parent is not loaded and nothing preserved says where the history goes, it waits for an earlier page. A line whose parent is not loaded starts the chain until an earlier page brings that parent in; a turn the page edge splits is whole again after `prepend`. A line held already, by its place in the file or by its `uuid`, is skipped.
- Claude Code writes one assistant line per content block, all with the message's `id`, and each result of parallel tool calls as a line hanging off its own call. The lines of a message the chain holds a line of, and the result of each of its calls that the chain does not pass, belong to the conversation too. Two lines with the same message `id` and `apiBlockIndex` draw once: the one the chain passes through, else the newest. A `system` line with `retractedMessageUuids` takes those lines back (a refused answer that a fallback model replaced), and they are not drawn. A `tool_use` is paired with the `tool_result` of the same `tool_use_id`, whenever it arrives; the result's text comes from a string or from its text blocks.
- Left out as not part of the conversation: thinking blocks; `isSidechain` lines (sub-agents) and lines with a `teamName` (teammates), which never end the chain either; `progress`, `attachment` and `system` lines other than the boundary (they only link the chain); user lines with `isMeta`, `isCompactSummary` or `isVisibleInTranscriptOnly`, with a `sourceToolUseID` (a message a tool call produced, such as a loaded skill) or with an `origin.kind` other than `human`; and user text under a `system-reminder`, `local-command-caveat`, `local-command-stdout`, `local-command-stderr`, `bash-input`, `bash-stdout`, `bash-stderr`, `task-notification` or another of the model-only tags (`HIDDEN_TAGS`). A typed command (`<command-name>`) shows as the person typed it, `/name arguments`. An interrupt marker (`[Request interrupted by user…`) is an `interrupted` notice.
- `append` and `prepend` read only the lines they are given; drawing walks what is held and never reads a line again.
- The helper keeps each bookkeeping line it drops that has a `uuid` as a stub of only `type`, `uuid`, `parentUuid` and `logicalParentUuid` (`helper/README.md`); the chain walks through a stub, which draws nothing.

The chain, compaction and hidden-line rules are ported from the chain resolver and record reader of Heeler (Apache-2.0, <https://github.com/ZingerLittleBee/Heeler>), as behavior and not as code.

`tests/port/conversation.test.ts` runs one contract suite over every adapter; `tests/adapters/claude-code/transcript.test.ts` runs the adapter on a transcript Claude Code 2.1.351 wrote in the Docker harness and on hand-written fixtures (`tests/adapters/claude-code/fixtures/README.md` names the source of each), and between the real helper and the adapter (skipped, with the reason printed, when `cargo` is missing).

## The chat view's conversation

The chat view (`src/chat-view/`) draws the conversation of the focused terminal. Only `adapters.ts` names an agent: it chooses the adapter by the program Herdr recognized (`claude`: `TerminalBinder`, `createTranscriptFollower` and `ClaudeCodeConversation`), and a terminal of any other program keeps "No conversation linked". The row model and the controller take the port's types only.

- `shown.ts` names the terminal to show (the focused pane's terminal, else the focused agent's), its machine from the address prefix, its `turn` and the program key. For a terminal of another core it waits for the list of this computer's machines (`hc machine ls --json`) before it asks anything.
- `session.ts` (`ChatSession`) asks `hc get <terminal> --json` only when the program is `claude`, and again only when the terminal or its `turn` changes. It binds with `TerminalBinder`, opens one follower, feeds `open()` to `reset`, and loops `next()` into `append` (or `reset` when the follower says the file shrank). A new session id after `/clear` closes the old follower. It closes the follower when the chat hides, when another terminal is shown and when the terminal closes (and `binder.forget` for a closed terminal). `loadEarlier()` runs only when asked, never twice at once, and a `beginning` answer stops further asks. It reports: `finding`; `cant-tell` ("Can't tell which conversation this is", with the binder's reason and "Choosing a conversation by hand comes later."); `unsupported` (the helper's "can't read conversations on this machine"); `failed` ("The conversation could not be read", shown only after the failure has lasted 3 s, while a loaded conversation stays with a one-line notice); and `stopped` (a `refused` or `closed` answer, never retried). A failed call waits 250 ms, doubling to 10 s, before the next; an idle answer is never faster than 100 ms; a `cant-tell` or a failed `hc get` is asked again after 10 s, with the foreground it already has when it has one. The clock (`now` and `sleep`) is injected, so the tests prove that no loop runs without a wait.
- `rows.ts` (`ConversationRows`) turns `turns()` into rows, giving the same object for the same array, and `Disclosure` keeps each row's open or closed choice by row id: a person bubble with image chips (`image/png, 2 KB`); an agent text row (Markdown); a tool group (`3 tools`, the names) that opens to each call's input (JSON, a value over 200 characters cut with "… N more characters") and result (text cut at 4000 characters, an error flag, image chips), a call with no result shown as running; elided parts as "[N KB left out]"; a notice as one muted line; and, for a finished turn, a closed "Worked for 59 s" row (`1 min 1 s`, `1 h 2 min`) holding everything before the last agent text, so the text stays visible. An unfinished turn is all open.
- `draw.ts` draws the rows with gpui-kit; `scroll.ts` (`ScrollFollow`) decides, from the scroll area's offset, viewport and content, whether it stays pinned to the newest row, shows the jump button, or asks for earlier turns at the top; `arrivals.ts` (`Arrivals`) tells which turns are new and fade in, not the first ones shown. Herdr's `ScrollHandle` scrolls to a child but has no offset setter, so after earlier turns load the area scrolls to the turn the person was at, which then sits at the edge of the view instead of exactly where it was.
- The mod's chat view installs the folders it imports: `bin/install-files` copies `chat-view`, `look`, `adapters/claude-code`, `bind`, `follow`, `helper`, `port` and `reader` beside it.

`test/agents/run.sh herdr` (see `test/agents/README.md`) proves it end to end in Docker: the chat beside a real Claude Code, with a shot of it.

## The chat toggle

The `chat` mod's toggle in the tab bar (`src/chat/main.ts`) is a `Button` from `gpui-base` named "Toggle chat" by `accessibility_label`, so a screen reader announces it and an AT-SPI test finds exactly one `button` with that name and presses it. Herdr applies `accessibility_label` only to `Button`, `Link` and `Checkbox`; on a plain `div` the label is dropped and the toggle has no accessibility node. Being a `Button`, it takes keyboard focus and activates on Enter and Space as well as on a click. Its tooltip is "Toggle chat" followed by the keys bound to `chat.toggle`, and a highlight behind the icon eases between idle, showing and hovered. `test/agents/run.sh herdr` finds it by name in the accessibility tree and presses it, then drives the `chat.toggle` command to hide and show the chat again.

## Credits

- Heeler (<https://github.com/ZingerLittleBee/Heeler>, Apache-2.0): the rules for which Claude Code lines belong to the conversation, how a compaction joins the chain, and how the lines of one message and the results of parallel calls are recovered, learned from its `ClaudeChainResolver` and `ClaudeTranscriptRecord` and their tests. For the chat view's look and behavior, taken as proportions and behavior and not as code or assets: the person's trailing bubble, the agent's text without a bubble, the one-line tool row with a chevron that turns, the "Worked for" separator and the centered content column (`Sources/Heeler/Chat/Timeline/ChatRowView.swift`, `ChatMarkdownView.swift`); a list that follows its end on every update, and keeps the reader's place when older history arrives above (`ChatTimelineController.swift`, its scroll-anchor comment and content insets); a button that jumps to the latest row, and 0.2 s easing for what opens and closes (`ChatTimelineView.swift`, `ChatTimelineController.swift`).
- t3code (<https://github.com/pingdotgg/t3code>, MIT): grouping the work between a message and its reply into one folded "Worked for" row with a compact, muted header (`apps/web/src/components/chat/MessagesTimeline.tsx`, `MessagesTimeline.logic.ts`); pinning to the end instantly rather than by animation on every new line, and not re-pinning while the person reads history (`MessagesTimeline.tsx`, its "maintain scroll at end" and "disable while reading history" notes); the row anatomy and spacing of a muted header over a card-like output (`TimelineAssistantRows.tsx`, `CommandOutputPanel.tsx`).

## Layout

- `src/port/snapshot.ts`: the snapshot's types, its parser and the shared key names. It imports nothing from Herdr.
- `src/port/conversation.ts` and `src/adapters/claude-code/transcript.ts`: the conversation port and Claude Code's adapter of it. Neither imports Herdr; the chat view drives them.
- `src/reader/read.ts`: the read of one terminal's file through an injected `exec`, the parse of `usage.want`, the read of every wanted terminal, and `UsagePublisher`, which reads the want, reads the terminals and sets `usage.byTerminal` through injected `exec`, `shared` and `setShared`.
- `src/helper/runner.ts`: `createHelperRunners(host).runnerFor(target)`, the helper runner of one terminal (the runners of a machine's terminals share its state), with the three machine-side scripts it sends to `sh -c`; `src/helper/version.ts` holds the helper's version, equal to `helper/Cargo.toml`'s.
- `src/bind/bind.ts` and `src/adapters/claude-code/recognize.ts`: the binding of a terminal to its Claude Code session, and the test of whether a foreground is Claude Code. Neither imports Herdr; the chat view drives them.
- `src/follow/follow.ts` and `src/follow/records.ts`: the transcript follower and the parser of the helper's `follow` records. Neither imports Herdr; the chat view drives them.
- `src/usage/main.ts`: the mod, the only file of the usage mod that imports `herdr` and `gpui-kit`; its timer calls the publisher.
- `src/chat/`, `src/chat-view/` and `src/look/`: the chat mods and the look they share.

`npm run build` writes `build/agents/mods/chat/`, `build/agents/mods/chat-view/` and `build/agents/mods/usage/` at the repository root (compiled JavaScript, plus copies of each mod's tracked `mod.json`, `main.js`, icons and license from `mods/`); `npm test` runs the tests in `tests/` with Node's test runner. `bin/install` at the repository root builds and installs the three mods and their layout blocks; `--without agents` skips them all.
