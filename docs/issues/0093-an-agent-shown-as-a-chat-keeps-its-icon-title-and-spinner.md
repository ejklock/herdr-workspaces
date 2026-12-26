---
type: Issue
title: An agent shown as a chat keeps its icon, title and spinner
description: While an agent is shown as a chat, its tab keeps the agent's icon, title and spinner, and the pane's header and the chat name the agent.
status: closed
timestamp: 2026-12-26T09:33:23Z
---

## 0093. An agent shown as a chat keeps its icon, title and spinner

The chat toggle parks the agent's terminal and puts a pane of a mod in its place. Herdr gives a mod's pane no program, title or status, so the tab lost the agent's icon, its title and its spinner, and the pane's header said "chat-view" with no icon. It comes on top of [issue 0038](0038-chat-view-beside-a-running-agent-read-from-its-transcript.md).

### Scope

- In: the tab, the pane's header and the chat's own header line of an agent shown as a chat.
- Out: the `auto-tabs` mod, which a person may have and this repository does not ship; a chat button in the tab bar.

### Acceptance

- A1: the tab of an agent shown as a chat has the icon and the title it has with the terminal on screen.
- A2: it shows the spinner while the agent works, and the dot when the agent waits for the person or finished a turn nobody looked at; a turn that ends in a chat on screen in the active window counts as looked at, for every client of the core.
- A3: the pane's header says the agent's name, icon and status, and the chat's header line draws the agent's icon; the robot is left for a program Herdr has no icon for.
- A4: without the agents plugin the tab bar is Herdr's own `tabs`, and `auto-tabs` in the app home still wins.
- A5: with no chat open the tab bar and the headers read no list of terminals.

### Plan

- S1: the tab, the pane's header and the chat's header say which agent a chat is of | files: src/plugins/agents/, src/core/kernel/, bin/install, test/ | after: none | proof: `sh test/agents/run.sh herdr`, 65 of 65 in real Herdr on Linux: the icon in the tab and the headers in both themes, a spinner that turns and stops, and the turn marked as looked at
