---
type: Issue
title: A new space on a remote core starts in a folder picked on that machine
description: The sidebar's New space from folder item works on a remote core too, with a folder chooser that lists that machine's folders.
status: closed
timestamp: 2026-12-17T11:17:39Z
---

## 0044. A new space on a remote core starts in a folder picked on that machine

The sidebar's "+" already makes a space on the active workspace's core, an SSH machine included, but only in that machine's home: "New space from folder…" is hidden there because the system folder picker browses only this computer (`mods/workspaces/spaces.js` `newSpaceInFolder`, `mods/workspaces/lib.js` `newSpaceIsLocal`). The owner asked on 2026-12-17 to make a space on a remote machine in a folder of that machine.

### Scope

- "New space from folder…" is offered for every core of the active workspace, local or remote.
- On a remote core it opens a folder chooser of our own: it lists the folders of that machine through `exec(…, { on: machine })`, starting at the machine's home, and makes the space with `space.new { machine, folder }`.
- The chooser hides folders whose name starts with a dot, with a "Show hidden" toggle, and marks folders that hold a `.git` with an icon.
- On this computer the system picker stays as it is.
- Out: choosing a machine other than the active workspace's core (the "+" keeps its 0002 rule), creating or renaming folders, file previews, recent folders per machine (a later slice).

### Decision

- 2026-12-17 owner: a remote folder chooser, listed through `exec` on the machine. Not taken: a "New space on machine…" item that picks any connected machine (it would bend issue 0002's rule that a space on a machine no workspace names shows nowhere); both together; treating it as a bug only.
- 2026-12-17 (session, from the owner's `hc machine ls --json` on the computer that runs the window) the rule `target == "sh -c"` for "this computer", here and in `plugins/editor/src/kernel/machines.ts`, holds from the window's side and does not change. The window's computer lists its own workspace cores as `target: "sh -c"`, `via: true`, `host` its own name, and the cores on dev-home as SSH machines (`target: "dev-home"`, `via: false`, `session` the core's name, for example `dev-home-planet-argon` with `session: "planet-argon"`). The dev-home view of those cores (`target: "sh -c"`, `host: "dev-home"`) is the same core seen from its own machine: both sides give it the same `id`. So a space on a dev-home workspace core is a remote core for the window, and the chooser lists its folders through `exec(…, { on: machine })`.
- 2026-12-17 owner: the remote chooser hides folders whose name starts with a dot behind a "Show hidden" toggle, marks folders holding a `.git` with an icon (checked in the same `exec` as the listing), and opens at the machine's home with no recent folders in the first version. Not taken: listing hidden folders always; hiding them with no toggle; no git mark; recent folders per machine in the first version (a later slice).
- 2026-12-17 (session, from spike S0, findings at /tmp/claude-1000/space-spike/findings.md) on Herdr app 0.1.21 and herdr-core 0.1.23, `run("space.new", { machine, folder })` on an SSH machine makes the space there with its first terminal in that folder, a folder name with spaces, quotes, `$` or a newline included; it returns `null` and reports no failure to the mod: a missing folder, a file, or `~/x` (no tilde expansion) makes no space and leaves only a WARN in the app log, and a relative folder resolves from the machine's home. So the chooser lists with one `exec("sh", ["-c", SCRIPT, "sh", folder, hidden], { on, timeout })`, the folder always `$1`, the script expanding `~` and answering NUL-separated records (the resolved folder first, then each child folder with a git mark) or exit 3 for a path that is not a folder, and it creates only with the absolute folder that listing resolved. `exec`'s `timeout` is in milliseconds (default 30 s) and a timeout rejects the promise. Over SSH with 50 ms added, a listing takes 120 ms (home, 30 folders) to 170 ms (5,000 children), p95 122 and 172 ms, n=20.

### Acceptance

- A1 — In a workspace whose core is an SSH machine, "+" offers "New space from folder…"; it lists that machine's folders from its home, moves into a folder and back up, and takes a typed absolute or `~` path.
- A2 — "Create space" makes the space on that machine in the chosen folder: its first terminal's `pwd` there is the chosen folder.
- A3 — A path that is not a folder on that machine, a machine that does not answer within its timeout, and a folder name with spaces, quotes, `$` or a newline each give a clear message or a correct listing, never a space in the wrong folder and never a shell injection.
- A4 — On a core that is this computer, the system folder picker opens as before.

### Plan

Approach: a pure listing kernel in `mods/workspaces/lib.js` (the `exec` arguments and the parse of its output, with the path passed as an argument, never spliced into the script) and a chooser popup in `mods/workspaces/menu.js`, opened by the Spaces block the way the folder picker is today. Proved in Docker against a scratch session with an SSH container, as `test/agents` does.

- S0: proof that `space.new { machine, folder }` on an SSH machine makes the space in that folder (the window-side machine list is read: see Decision) | files: none (a spike) | after: none
- S1: the folder chooser on a remote core (A1–A4) | files: mods/workspaces/lib.js, mods/workspaces/folder-chooser.js, mods/workspaces/main.js, mods/workspaces/menu.js, mods/workspaces/menu-items.js, mods/workspaces/spaces.js, mods/workspaces/lib.test.js | after: S0
