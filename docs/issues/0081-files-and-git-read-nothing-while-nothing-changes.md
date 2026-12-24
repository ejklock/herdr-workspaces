---
type: Issue
title: Files and Git read nothing while nothing changes
description: The file tree, the changes list and the diff pane read again only what may have changed and only while somebody can see them, and the tree lists all its open folders with one program.
status: closed
timestamp: 2026-12-24T19:51:01Z
---

## 0081. Files and Git read nothing while nothing changes

With nobody touching the window, the Files and Git lists still opened programs all the time: 54 a minute with the Git tab shown, and 90 with the Files tab shown and three folders open, since the Git list behind it went on reading. A hidden window cost the same.

### Scope

- In: when the file tree, the changes list and the diff pane read the folder and git again, and how many programs a read opens.
- Out: what a read shows, and the lists of spaces and agents, whose clocks are an item of their own.

### Decision

- 2026-12-24 (owner) everything is made as fast as it can be, with low use of resources, and each change says its Big-O and is measured.

### Acceptance

- A1: while the folder watch tells of every change, the lists read by the clock every 30 s; without such a watch, every 10 s as before.
- A2: a change made in a terminal (a file saved, a commit, a branch) shows in the list as fast as before.
- A3: while the window is hidden, or shows another view or tab in the view's place, a view opens no program; one read shows what changed as soon as it is back.
- A4: a refresh of the file tree lists the root and every open folder with one program.
- A5: a folder in no repository costs the changes list one program a turn.

### Plan

- S1: the changes list, the file tree and the diff pane read only what may have changed and only while they are seen | files: src/plugins/editor/src/, src/plugins/editor/tests/, src/plugins/editor/tests-heavy/files/, src/plugins/editor/README.md | after: none | proof: on 2026-12-24 the 2,252 editor tests and the listing by the real shell and git (`tests-heavy/files/listing.test.ts`) pass; in Herdr 0.1.21, against the version before, over a minute: Git tab 54 to 18 programs, Files tab with three folders open 90 to 6, Git tab on a folder in no repository 66 to 6, and over 35 s with the window hidden 64 to 0; a change and a commit made in a terminal show in 0.6 s in both; a diff in a tab behind another reads nothing for three changes and is right when its tab is back
