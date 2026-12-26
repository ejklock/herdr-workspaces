---
type: Issue
title: A space keeps its name when its agent is shown as a chat
description: The sidebar names a space after the agent behind its chat, not after the folder the space was once opened from.
status: closed
timestamp: 2026-12-26T15:49:48Z
---

## 0096. A space keeps its name when its agent is shown as a chat

A space nobody named takes from Herdr the name of the repository, or else the folder, its first terminal is in. Turning the agent into its chat parks that terminal, and Herdr falls back to the folder the space was opened from, which is often another project's. The owner saw the card of `herdr-workspaces` say `se-guard` as soon as its agent was shown as a chat, and the other chats the same way.

### Scope

- In: every list of the sidebar that names a space: the spaces' cards, the agents' cards, the project in focus, the projects list and the status bar; and the folder and branch on the space's card.
- Out: the names Herdr draws itself, such as the window's title, and the folder a new terminal of such a space starts in.

### Acceptance

- A1: a space nobody named keeps its name when its agent turns into its chat, also when the agent works in a folder inside its repository.
- A2: a space a person named keeps the name they gave it.
- A3: an agent once put in another project's space does not carry that space's name.
- A4: the space's card keeps the agent's folder and its branch.

### Plan

- S1: the sidebar names a space after the agent behind its chat | files: src/plugins/workspaces/, test/agents/ | after: none | proof: `src/plugins/workspaces/tests/kernel/chat-places.test.ts`, `src/plugins/workspaces/tests/adapters/space-list.test.ts`, and in Herdr 0.1.21 `sh test/agents/run.sh sidebar`
