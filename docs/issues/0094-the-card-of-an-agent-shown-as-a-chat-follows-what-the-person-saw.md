---
type: Issue
title: The card of an agent shown as a chat follows what the person saw
description: The sidebar's card of an agent shown as a chat says Done only until the person looks at it, and a failed agent needs the person.
status: closed
timestamp: 2026-12-26T11:51:29Z
---

## 0094. The card of an agent shown as a chat follows what the person saw

The sidebar's card of an agent shown as a chat took the word the agent reported. That word stays "done" after the person looked at the turn, so the card stayed under Done, and an agent that failed had no card at all. The tab and the headers got the right status with [issue 0093](0093-an-agent-shown-as-a-chat-keeps-its-icon-title-and-spinner.md), and the kernel holds the rule.

### Scope

- In: every list and count that adds the agents shown as chats: the sidebar's cards, the project in focus, the projects list and the status bar.
- Out: the status of a sub-agent's row, which has no turn a person looks at.

### Acceptance

- A1: the card of an agent shown as a chat says Done after a turn nobody looked at, and Idle once the chat was looked at, as the card of a terminal does.
- A2: an agent shown as a chat that failed is listed as one that needs the person.

### Plan

- S1: the agents shown as chats take their status from the kernel's rule | files: src/plugins/workspaces/, test/agents/ | after: none | proof: `sh test/agents/run.sh sidebar` 57/57 in real Herdr, the check "the card of an agent shown as a chat says Done until the chat is looked at", which fails without the change
