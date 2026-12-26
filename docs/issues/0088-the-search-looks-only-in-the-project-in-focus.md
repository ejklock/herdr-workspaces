---
type: Issue
title: The search looks only in the project in focus
description: In a space opened from the folder above several projects, Search looked in all of them; it now reads the folder Files shows.
status: closed
timestamp: 2026-12-26T03:53:43Z
---

## 0088. The search looks only in the project in focus

In a space opened from the folder above several projects, the sidebar's Search view searched all of them. Files and Changes already read the folder the focused terminal or chat works in (issue 0075); Search read the one Herdr keeps for the space, which is where its new terminals start. With one project in focus (issue 0068), its results came from the others too.

### Scope

- In: which folder and machine `editor-search` searches.
- Out: what Files and Changes show.

### Decision

- None from the owner yet.

### Acceptance

- A1: in a space opened from the folder above two projects, a search finds only the texts of the one its terminal works in.
- A2: opening a match keeps the results: a file with the focus in the same space changes no folder.

### Plan

- S1: the search reads its folder as the file tree does | files: src/plugins/editor/, test/agents/editor-proof.sh | after: none | proof: `sh test/agents/run.sh editor` 43/43 in real Herdr, the check "the search looks only in the project the terminal works in", which fails with the entry as it was
