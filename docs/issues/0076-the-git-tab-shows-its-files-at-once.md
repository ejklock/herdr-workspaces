---
type: Issue
title: The Git tab shows its files at once
description: The Git tab ran its commands one after another and started from nothing at each move to another space; it now runs them in two waves, counts only the changed files and draws a space shown before at once.
status: closed
timestamp: 2026-12-24T13:30:59Z
---

## 0076. The Git tab shows its files at once

The Git tab ran up to 15 commands one after another and drew nothing until the last one ended. A move to another space started from nothing, and waited for the read of the space left behind.

### Scope

- In: the time from showing the Git tab, or another space in it, to its files on screen.
- Out: how often the list reads again while it is shown (every 10 s and at each change of the folder).

### Decision

- 2026-12-24 (owner) the Git tab takes long to load and needs the best performance it can have.

### Acceptance

- A1: a load waits for the machine twice, however many commands it runs.
- A2: a load reads the text of the changed files only.
- A3: a repository shown before draws at once, and what changed since follows.
- A4: a move to another space reads it at once, and the late answer of the space left behind changes nothing.
- A5: what a load finds is the same as before.

### Plan

- S1: the load runs its commands in two waves and counts only the listed files | files: src/plugins/editor/src/list/, src/plugins/editor/src/kernel/git.ts | after: none | proof: "load in waves" and "the working-tree count command"; the same answer as the old load on six repositories, hostile file names, a subfolder and a repository with no commit included
- S2: the list keeps the last eight repositories it read and never waits for the place it left | files: src/plugins/editor/src/ui/changes-list/ | after: S1 | proof: `tests/ui/changes-list/kept.test.ts`; in Herdr 0.1.21, a space shown before draws its files in the first shot after the move
