---
type: Issue
title: The Search view is easier to read
description: The fields hardly showed in the dark theme; they are filled boxes now, with their switches inside and the accent on the one with the keyboard.
status: closed
timestamp: 2026-12-26T16:22:39Z
---

## 0099. The Search view is easier to read

The Search view drew its fields as an outline on the panel's own background. In the owner's dark theme the outline had a contrast of 1.3 to 1, so the fields hardly showed, and nothing told which one had the keyboard. The replace controls opened from an arrow with no name. Its title was not the bar the Files and Changes views have.

### Scope

- In: the title, the four fields, their switches and the way into the replace controls.
- Out: the results, and what a search does.

### Acceptance

- A1: each field is a filled box, and the one with the keyboard has a border in the accent color.
- A2: match case, whole word, regular expression and preserve case are inside the field they change.
- A3: the title bar is as high as the one of Files and Changes, and names the folder searched.
- A4: the replace controls open from a button that says "Replace", and none of them passes the edge of the panel.

### Plan

- S1: the panel's form redrawn | files: src/plugins/editor/, test/agents/editor-proof.sh | after: none | proof: `src/plugins/editor/tests/ui/search/pane.test.ts`, and in Herdr 0.1.21 `sh test/agents/run.sh editor`
