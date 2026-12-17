---
type: Issue
title: A new space on a remote core starts in a folder picked on that machine
description: The sidebar's New space from folder item works on a remote core too, with a folder chooser that lists that machine's folders.
status: open
timestamp: 2026-12-17T11:17:39Z
---

## 0044. A new space on a remote core starts in a folder picked on that machine

The sidebar's "+" already makes a space on the active workspace's core, an SSH machine included, but only in that machine's home: "New space from folder…" is hidden there because the system folder picker browses only this computer (`mods/workspaces/spaces.js` `newSpaceInFolder`, `mods/workspaces/lib.js` `newSpaceIsLocal`). The owner asked on 2026-12-17 to make a space on a remote machine in a folder of that machine.

### Scope

- "New space from folder…" is offered for every core of the active workspace, local or remote.
- On a remote core it opens a folder chooser of our own: it lists the folders of that machine through `exec(…, { on: machine })`, starting at the machine's home, and makes the space with `space.new { machine, folder }`.
- On this computer the system picker stays as it is.
- Out: choosing a machine other than the active workspace's core (the "+" keeps its 0002 rule), creating or renaming folders, file previews.

Not yet specified (asked before the slice that needs it):

- Whether hidden folders are listed, and whether git repositories get a mark.
- Recent folders per machine.

### Decision

- 2026-12-17 owner: a remote folder chooser, listed through `exec` on the machine. Not taken: a "New space on machine…" item that picks any connected machine (it would bend issue 0002's rule that a space on a machine no workspace names shows nowhere); both together; treating it as a bug only.
- Whether a core is this computer is decided today by `target == "sh -c"` alone, here and in `plugins/editor/src/kernel/machines.ts`. `hc machine ls --json` on dev-home lists the workspace cores as `target: "sh -c"`, `host: "dev-home"`, `via: true` (seen 2026-12-17). Whether those fields mark a core that runs on another computer, from the window's side, is an open question that S0 answers from the owner's window before the locality rule changes.

### Acceptance

- A1 — In a workspace whose core is an SSH machine, "+" offers "New space from folder…"; it lists that machine's folders from its home, moves into a folder and back up, and takes a typed absolute or `~` path.
- A2 — "Create space" makes the space on that machine in the chosen folder: its first terminal's `pwd` there is the chosen folder.
- A3 — A path that is not a folder on that machine, a machine that does not answer within its timeout, and a folder name with spaces, quotes, `$` or a newline each give a clear message or a correct listing, never a space in the wrong folder and never a shell injection.
- A4 — On a core that is this computer, the system folder picker opens as before.

### Plan

Approach: a pure listing kernel in `mods/workspaces/lib.js` (the `exec` arguments and the parse of its output, with the path passed as an argument, never spliced into the script) and a chooser popup in `mods/workspaces/menu.js`, opened by the Spaces block the way the folder picker is today. Proved in Docker against a scratch session with an SSH container, as `test/agents` does.

- S0: proof that `space.new { machine, folder }` on an SSH machine makes the space in that folder, and the owner's `hc machine ls --json` read from the window's side | files: none (a spike) | after: none
- S1: the folder chooser on a remote core (A1–A4) | files: mods/workspaces/lib.js, mods/workspaces/menu.js, mods/workspaces/menu-items.js, mods/workspaces/spaces.js, mods/workspaces/lib.test.js | after: S0
