---
type: Issue
title: The branch has a line of its own on an agent's card
description: The branch was cut to a few letters beside the space and the machine; it now has the whole width of the card, and no line when there is none.
status: closed
timestamp: 2026-12-26T16:10:30Z
---

## 0097. The branch has a line of its own on an agent's card

An agent's card put its space, machine and branch on one line. The machine and the branch each had a small fixed room, so the owner saw the branch cut to "fix/ek…", and asked for no branch at all, or for a third line that says it.

### Scope

- In: the agents' cards of the list of every space, in both card styles.
- Out: the cards of the project in focus, whose last line already is the checkout alone, and the branch of an agent shown as a chat, which Herdr does not give.

### Acceptance

- A1: the branch has a line of its own under the space and the machine, as wide as the card, and is cut only past that.
- A2: a card with no branch has no empty line.
- A3: the space's name has the room the branch took.

### Decision

- The branch gets a line of its own, only when there is one (owner, 2026-12-26).

### Plan

- S1: the branch on its own line in both card styles | files: src/plugins/workspaces/, test/agents/, README.md | after: none | proof: `src/plugins/workspaces/tests/ui/agents/program.test.ts`, and in Herdr 0.1.21 `sh test/agents/run.sh sidebar`
