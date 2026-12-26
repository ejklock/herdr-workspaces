---
type: Issue
title: A chat whose link was lost finds its agent again
description: An app whose files lost which agent a chat stands for left the agent unplaced; the link is now read again from the layout Herdr's core holds.
status: closed
timestamp: 2026-12-26T17:08:36Z
---

## 0100. A chat whose link was lost finds its agent again

A chat pane is tied to its agent by a pair the app keeps in its own files (`shared.json` and the mod's storage). On 2026-12-26 those files lost the pairs on the owner's Mac: every agent shown as a chat came under "Unplaced" and its chat pane had no way back to the terminal. The pairs were written again by hand, with a script.

Herdr's core holds the same tie in the layout it saves: each chat pane is there with the terminal it was opened for.

### Scope

- A listed chat pane that no pair names is tied to its agent again from the layout the core of its machine holds, with nothing for the person to do.
- Out: a pane of a sub-agent, and a chat pane whose agent already has a pane or another chat pane.

### Decision

- 2026-12-26 (owner) The tie between a chat and its agent must be found again from Herdr's core when the app's files lose it.

### Acceptance

- A1: with an agent shown as a chat, the app quits, `chat.panes` and the mod's stored pairs are removed, and the app starts: the agent is under its own space again and the chat turns back into its terminal.
- A2: a sub-agent's pane and a chat pane whose agent has a pane of its own are never tied.
- A3: a layout that cannot be read ties nothing, is logged once, and is asked for again a minute later.
- A4: with every chat pane tied, no program is run.

### Plan

- S1: a chat pane with no pair is tied from the core's layout | files: src/plugins/agents/src/chat/layout-links.ts, src/plugins/agents/src/ui/chat-toggle/, src/plugins/agents/src/adapters/, src/plugins/agents/src/chat/main.ts | after: none | proof: `npm test --workspace src/plugins/agents` (`tests/chat/layout-links.test.ts`, `tests/chat/toggle-links.test.ts`)
- S2: the sidebar harness removes the pairs and proves A1 | files: test/agents/sidebar-proof.sh | after: S1 | proof: in Herdr 0.1.21 `sh test/agents/run.sh sidebar`
