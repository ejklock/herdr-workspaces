---
type: Issue
title: A terminal on another machine turned into its chat keeps its card and turns back and forth
description: The chat toggle on another machine leaves a parked terminal under Unplaced, drops its agent card and can stop answering every press; each cause is proved and fixed, and the toggle logs its steps.
status: open
timestamp: 2026-12-21T19:34:38Z
---

## 0062. A terminal on another machine turned into its chat keeps its card and turns back and forth

## A terminal on another machine turned into its chat keeps its card and turns back and forth

The owner turned an idle Claude Code session on another machine (`dev-home`) into its chat: its terminal showed under the sidebar's "Unplaced", its card left the Agents list until the pane turned back into the terminal, and after several turns the toggle no longer turned the pane into the chat. The chat toggle parks the terminal behind a chat pane ([issue 0038](0038-chat-view-beside-a-running-agent-read-from-its-transcript.md)); the sidebar adds the parked agent back from the toggle's shared pairs ([issue 0041](0041-agent-cards-in-the-sidebar-as-t3code-shows-them.md) S5), but the Unplaced rows do not know them.

### Scope

- The sidebar's Unplaced rows leave out a terminal parked behind a listed chat pane, on any machine.
- The agent of a terminal parked behind its chat pane keeps its card in the Agents list and its count in the status bar, idle or working, on this computer or another machine.
- The chat toggle turns a terminal on another machine into its chat and back, as many times as it is pressed; a toggle that never finishes no longer blocks every later press.
- The chat toggle writes each toggle's steps, their time and where it stopped to `<app home>/logs/agents.log`.
- Not yet specified: the causes of the lost card and of the toggle that stops; each is proved before its fix.

### Decision

- 2026-12-21 (session, from a diagnosis) The Unplaced part is reproduced: the release harness's `shots/sidebar-parked.png` (herdr mode, d3b34c8) shows the parked Claude Code under "Unplaced (1)" while its card stays; the check passed because it looks only at the card. Cause: `unplacedTerminals` (`src/plugins/workspaces/src/kernel/rows.ts`) lists every live terminal no space holds and does not read the toggle's shared [chat pane, terminal] pairs, while a parked terminal sits in no tab. The lost card and the stuck toggle are not reproduced yet; hypotheses: the parked idle terminal reports no agent status in `terminals()`, so `chatAgent` drops it; on another machine the shared pair's address and the `terminals()` address differ; a toggle step on another machine does not show in `panes()` within its wait.

- 2026-12-21 (owner) After the owner reported that no session turned into its chat or back any more, the diagnosis goes through a local log, not Sentry: the chat toggle writes each toggle to `<app home>/logs/agents.log` (the file the chat view already writes through the kernel's `LogWriter`), and a press 30 s after a toggle that has not finished starts anyway and logs that the earlier one never finished. Not taken: Sentry (data leaves each machine that installs the public package, which needs consent and a privacy policy, and a mod reaches the network only through `exec`); both, with Sentry as an opt-in later. Third hypothesis (inference from `src/plugins/agents/src/chat/main.ts:163`): one `swapping` flag guards every toggle of the window, and each wait is bounded at 5 s, so the flag stays set only if the toggle's task stops without reaching its `finally`; every later press is then ignored in silence. Until a fix ships, restarting the Herdr app clears it.

- 2026-12-21 (owner's machine, macOS) Restarting the Herdr app made the toggle work again, so the stuck state lived in the app, not in the `dev-home` core (`hc server status`: up, 41 live terminals). `~/.config/herdr-app/logs/agents.log` held 200 lines, all `chat-view: 2 command(s) reached the host during a render; they run after it`: 199 within 19:30:05Z and one at 19:30:06Z, nothing after (the file keeps its last 200 lines). The mods under `~/.config/herdr-app/mods/` (`.installed-from`: `herdr-workspaces`) were written at 19:25Z, five minutes before. Inferences, not proven: the burst is `refuseDuringRender` (`src/core/view-program/src/loop.ts:292`) re-armed by a 0 ms timer while `rendering` stays true, a one-second stall rather than a lasting loop; the mods replaced under a running app left the toggle or the chat view in a state only a restart cleared.

- 2026-12-21 (owner) S1 and S2 go now, in parallel. The owner does not remember what wrote the mods at 19:25Z, so S3's probe follows both leads in one heavy run: mods installed over a running app with a chat pane open, and an idle Claude Code on a second core turned into its chat and back five times. Not taken: S1 alone; waiting for S3 first.

- 2026-12-21 (owner) "It stays where it is" means the card: in the Agents list the session's card keeps its place and its space, idle or working, a click opens the chat, and nothing shows under Unplaced. S1 (f86ef87) covers the Unplaced half; the idle card on another machine is S3's to prove. Not taken: keeping the terminal in its tab (Herdr cannot put a mod inside an existing pane, so the toggle parks it); a row for the chat session under the space's card (spaces list no terminals today).

- 2026-12-21 (session, cheap, from the review of f86ef87, approved) S1 is done at the rule level: one `chatPaneOf` serves the Agents list and the Unplaced rows, every boundary case kills its mutant, the Herdr reads stay in `src/adapters/spaces.ts`. Round 2 adds the two tests whose mutants survived: a pair that arrives after the spaces program started (the real case: the sidebar runs when the person turns a pane into its chat) hides the row, through the `chat-panes` reading and `chatPanesRead`; and `spacesReads.panes()` carries `mod` and `spacesReads.chatPanes()` reads the shared pairs (without `mod` the fix is inert in production with the suite green). Noted for S3/S4: `chatAgent` still needs a live terminal with an agent status, so an idle parked terminal without one would now show nowhere, neither card nor Unplaced row.

- 2026-12-21 (session, cheap, from the review of 207db3a, changes requested) The toggle writes to its own `<app home>/logs/chat-toggle.log`, not `agents.log`. `LogWriter` keeps a file's last 200 lines and drops a write made stale twice; on the owner's machine the chat view's burst filled all 200 lines within one second, so toggle lines written around the incident would be pushed out (the reviewer's two-writer model kept 0 of 6). This bends only the file name of the bullet above; the log stays local. The 30 s limit counts from the toggle's last progress (its start, or a step that landed or failed), not from its start: one turn-back with both keep repairs legitimately runs about 46 s, and an override over a live toggle would interleave two step streams. A clock found earlier than the last progress resets it to now, so a clock set back cannot block presses for hours. The lock becomes a small pure holder (claim, progress, release by id) tested by table. Cost to reverse: one file name and one module.

- 2026-12-21 (session, cheap, from the review of 9178451, approved) S2 is done: the toggle writes `logs/chat-toggle.log`, the pure `ToggleLock` (`src/plugins/agents/src/chat/toggle-lock.ts`) counts 30 s from the last landed or failed step and clamps a clock set back, and 13 of 14 planted lock mutants turn a test red (the survivor is equivalent); every log-line mutant does too. Accepted gap: `main.ts`'s three call sites (claim, `progress` on both branches of `lands`, `release(id)` in `finally`) have no unit test, since no suite loads a file that imports the host; S3's probe checks instead that no toggle is overridden and that each toggle logs its end before the next press. Pre-existing: `watch` forgets no closed chat pane while the lock is held, so a toggle that never ends keeps closed panes listed until a later press overrides it.

### Acceptance

- A1 — On this computer and on a second core, a terminal turned into its chat shows in no Unplaced row, keeps its agent card idle and working, and turns into its chat and back five times in a row; proved by a harness mode.

### Plan

Fix the reproduced part first, with its failing test; log the toggle and free its lock so the owner's machine shows where it stops; prove each other cause in the harness before its fix.

- S1 (done, f86ef87, 024e292): the Unplaced rows leave out a terminal parked behind a listed chat pane | files: src/plugins/workspaces/src/kernel/rows.ts, src/plugins/workspaces/src/ui/spaces/listing.ts, src/plugins/workspaces/src/ui/spaces/model.ts, src/plugins/workspaces/tests/** | after: none
- S2 (done, 207db3a, 9178451): the chat toggle logs each toggle's steps to `chat-toggle.log`, and a press 30 s after an unfinished toggle starts anyway | files: src/plugins/agents/src/chat/**, src/plugins/agents/tests/chat/** | after: none
- S3: a harness probe installs the mods over a running app with a chat pane open, then on a second core records, for an idle Claude Code turned into its chat and back five times, the shared pairs, the `terminals()` row of the parked terminal, `agents()`, the Unplaced rows and each toggle step | files: test/agents/** | after: S2
- S4: the causes S2's log and S3 prove are fixed, each with its failing test | files: from S3 | after: S3
