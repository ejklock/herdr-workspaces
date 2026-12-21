---
type: Issue
title: The chat view becomes programs
description: The chat view's one class becomes a root program with child programs, and the chat toggle becomes a program.
status: open
timestamp: 2026-12-20T20:30:48Z
---

## 0054. The chat view becomes programs

The chat view, one class of 1,601 lines with about 75 fields and seven timers, becomes a root program with child programs, and the chat toggle becomes a program. Implements [ADR 0012](../adr/0012-views-are-programs-with-a-pure-update-run-by-one-loop-per-mod.md); continues [issue 0038](0038-chat-view-beside-a-running-agent-read-from-its-transcript.md).

### Scope

- A root program `conversation` fed by the session as a keyed source, with child programs `composer`, `request`, `pill`, `elapsed` and `sub-agent`.
- Merges into deep modules: one `kernel/options.ts` for the four files that each read one layout option; one `adapters/registry.ts` returning one adapter object per harness for the five lookups of `chat-view/adapters.ts` and `adapters/chat-programs.ts`.
- The agents plugin imports the look and the shared kernel from `src/core/` and drops its copies.
- The `chat` mod as a program over the pure decisions of `pane-swap.ts`.
- Kept: the ports under `src/plugins/agents/src/port/`, the harness adapters, the Rust helper, the send that never times out, every behavior the harness proves. `usage` and `pane-header` stay as they are: a mod with no view state is not made a program.

### Decision

- 2026-12-20 (session, cheap) the chat view's slices run one per wave: each edits the root program and what is left of `main.ts`. Not taken: stub child programs created up front so the children could run in parallel (the first slice would move every field at once).
- 2026-12-20 (session, cheap) images become a source keyed by the shown terminal; Effect enters it only if the time-to-picture measurement passes issue 0038's four conditions.
- 2026-12-21 (session, cheap) Pi stays registered in the chat registry until Pi's own chat slice, though only the registry tests call `PiConversation` today; it costs about 9.5 KB minified in the chat-view bundle (review of 130478e).

- 2026-12-21 (session, cheap, from a Plan agent's design) S2's bridge: the old class becomes a plain `ChatScreen` lent to the root program through its handles, and a thin `ChatView` in `src/plugins/agents/src/chat-view/main.ts` mounts the program (the entry stays a re-export, since the cruiser keeps the kit out of entries). The session is made once by `linkSession` in `src/plugins/agents/src/adapters/session.ts` and reaches the program only as the source `session`; its bookkeeping (arrivals, keeping the place) runs before the message is sent, as today. `observe` leaves the render: a `seen` reading queues an `observe` command whose answer is `sessionRead`, so "finding" shows one frame later, while the content is still faded out. Opening the chosen sub-agent moves from the draw to the session's change. Two host calls stay in the old draw until their slices: images (S7) and the host copy, kept outside the loop until S8. A5's reading is a node bench of 60 renders of a 2000-turn transcript through the testing stand-ins, five runs before and after; the change passes at no more than 1.10 times the before median.

- 2026-12-21 (session, from the S2 hand-back, 2e9e4a9) A5's reading at S2: before, the median of five medians was 87.261 ms for 60 renders of a 2000-turn transcript; after, 91.638 ms (1.05 times; an earlier set gave 1.013, and runs spread about 8%), under the 1.10 limit. The chat-view bundle grew from 548,163 to 570,545 bytes with the loop inside it.

### Acceptance

- A1: The chat behaves as before: `composer-proof.sh`, `send-proof.sh`, `requests-proof.sh`, `subagent-proof.sh`, `pane-proof.sh`, `image-proof.sh` and `bg-proof.sh` pass.
- A2: Every program's `update` has table tests that import neither the kit nor Herdr.
- A3: A tick of an elapsed text or of the pill redraws only its own entity.
- A4: `src/plugins/agents/src/chat-view/main.ts` is gone and the cruiser's baseline has no entry under `src/plugins/agents`.
- A5: A long transcript draws a frame no slower than before the move (the reading taken at S2 and at S8).

### Plan

Approach: strangle the class from the outside in. The root program first wraps the existing draw code; each later slice lifts one region into a child program and deletes its fields from the class.

- S1: wave W5, after issue 0053 S2 and S3. The chat reads its options from one module and its harness from one registry; the plugin imports the look and the shared kernel from the core (A1). Proof: the plugin's tests and typecheck. | files: src/plugins/agents/src/kernel/options.ts, src/plugins/agents/src/adapters/registry.ts, src/agents/claude-code/src/index.ts, src/agents/pi/src/index.ts, the importers under src/plugins/agents/src/**, src/plugins/agents/src/look/**, src/plugins/agents/src/chat-view/{host,tool-calls,conversation-look,chat-width,adapters}.ts, src/plugins/agents/src/adapters/chat-programs.ts, src/plugins/agents/tests/** | after: issue 0058 S1
- S1b: the registry test proves every chat key has a harness whose `chat` is set, so a key added to `CHAT_PROGRAM_KEYS` and to `CHAT_SUPPORT` but left out of the harness list fails a test (review of 130478e). Proof: the plugin's tests and typecheck. | files: src/plugins/agents/tests/adapters/registry.test.ts, src/plugins/agents/src/adapters/registry.ts | after: S1
- S2: wave W6. The chat view's root is a program fed by the session as a source; the existing draw code is called from its view (A1, A5). Proof: the plugin's tests and typecheck. | files: src/plugins/agents/src/ui/conversation/**, src/plugins/agents/src/adapters/session.ts, src/plugins/agents/src/chat-view/main.ts, src/plugins/agents/tests/ui/conversation/**, src/plugins/agents/package.json, package-lock.json | after: S1
- S2b: the chat's loop warnings and failed commands go to a log file in the app home, as the sidebar's do (issue 0050's Decision of 2026-12-21), instead of a Herdr toast, and `tsconfig.test.json` gets the kit's types so the conversation tests drop their triple-slash references; tests pin the two moved behaviours of `ChatScreen`: a pinned sub-agent pane opens its sub-agent on the session's first change, and `seen().shown` is undefined until the chat is laid out; the observe-order test's always-true drawing check becomes one that can fail (review of 2e9e4a9). Proof: the plugin's tests and typecheck. | files: src/plugins/agents/src/adapters/**, src/plugins/agents/src/chat-view/main.ts, src/plugins/agents/tests/ui/conversation/**, src/plugins/agents/tests/adapters/**, src/plugins/agents/tsconfig.test.json | after: S2
- S3: wave W7. The composer is a child program; a send is never timed out (A1, A2). Proof: the plugin's tests and typecheck. | files: src/plugins/agents/src/ui/composer/**, src/plugins/agents/src/ui/conversation/**, src/plugins/agents/src/chat-view/{main,composer,completion-menu,completions,input-history,attachments,queue,prompt-line,escape-key}.ts, src/plugins/agents/tests/ui/composer/** | after: S2
- S4: wave W8. The request card is a child program (A1, A2). Proof: the plugin's tests and typecheck. | files: src/plugins/agents/src/ui/request/**, src/plugins/agents/src/ui/conversation/**, src/plugins/agents/src/chat-view/{main,requests,request-card,draw-request,draw-request-row}.ts, src/plugins/agents/tests/ui/request/** | after: S3
- S5: wave W9. The running pill and the elapsed texts are child programs on the loop's keyed slots, each redrawing alone (A3). Proof: the plugin's tests and typecheck. | files: src/plugins/agents/src/ui/{pill,elapsed}/**, src/plugins/agents/src/ui/conversation/**, src/plugins/agents/src/chat-view/{main,running-pill,draw-pill,clock-view,clock-slots}.ts, src/plugins/agents/tests/ui/{pill,elapsed}/** | after: S4
- S6: wave W10. The sub-agent pane is a child program (A1, A2). Proof: the plugin's tests and typecheck. | files: src/plugins/agents/src/ui/sub-agent/**, src/plugins/agents/src/ui/conversation/**, src/plugins/agents/src/chat-view/{main,pinned,subagents,subagent-keys,subagent-lines,subagent-place,draw-subagents}.ts, src/plugins/agents/tests/ui/sub-agent/** | after: S5
- S7: wave W11. Images come from a source keyed by the shown terminal (A1). Proof: the plugin's tests and typecheck; the time-to-picture measurement before any Effect. | files: src/plugins/agents/src/adapters/images.ts, src/plugins/agents/src/ui/conversation/**, src/plugins/agents/src/chat-view/{main,images,image-size}.ts, src/plugins/agents/tests/** | after: S6
- S8: wave W12. The chat view is its programs only (A4, A5). Its A1 and A5 readings include idle CPU with several chat panes in hidden tabs, since the shared loop's watchdog re-notifies a copy that is never drawn, backing off to every 2 s (review of 2e9e4a9). Proof: the plugin's tests and typecheck; the full harness, run by the session. | files: src/plugins/agents/src/mods/chat-view/main.ts, src/plugins/agents/src/chat-view/** | after: S7
- S9: wave W13. The chat toggle is a program over the pane-swap decisions (A1, A2). Proof: the plugin's tests and typecheck. | files: src/plugins/agents/src/ui/chat-toggle/**, src/plugins/agents/src/mods/chat/main.ts, src/plugins/agents/src/chat/**, src/plugins/agents/tests/ui/chat-toggle/** | after: S8