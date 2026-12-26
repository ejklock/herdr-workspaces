---
type: Issue
title: The focus has a button in the title of the spaces
description: The way into the focus showed only under the pointer; it now has a button of its own beside the +, and the footer no longer repeats the exit.
status: closed
timestamp: 2026-12-26T16:18:34Z
---

## 0098. The focus has a button in the title of the spaces

The focus on one space was entered from an icon that shows only with the pointer over a card, or from the menu of a right click. The owner looked for it and found neither. In focus, the footer's "All spaces" said again what the exit in the header does.

### Scope

- In: a button in the title of the spaces' list; the footer of the sidebar in focus.
- Out: the narrow rail, whose title has no room for a second button, and the icon on each card, which stays for the other spaces.

### Acceptance

- A1: beside the "+" of Spaces, the focus icon is there with the pointer anywhere, and a click puts the shown space in focus.
- A2: there is no such button when the list does not hold the shown space.
- A3: in focus the footer has no "All spaces"; the exit is in the header, also in the narrow rail.
- A4: Settings is in the footer at all times, and the notice of another space's agent takes the place of "Add machine".

### Decision

- The button stands in the title beside the "+", not on the shown space's card, whose folder and branch have no room to give (owner, 2026-12-26).
- "All spaces" leaves the footer (owner, 2026-12-26).

### Plan

- S1: the button in the title, and the footer without "All spaces" | files: src/plugins/workspaces/, test/agents/, README.md | after: none | proof: `src/plugins/workspaces/tests/ui/spaces/program.test.ts`, `src/plugins/workspaces/tests/ui/chrome/focus.test.ts`, and in Herdr 0.1.21 `sh test/agents/run.sh sidebar`
