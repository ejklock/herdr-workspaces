---
type: Issue
title: The workspaces plugin keeps the sidebar and stops holding what other plugins own
description: "The workspaces sidebar plugin keeps the agents list and the sidebar, and hands back what other plugins own: the window's mod mirror, the agent code in its kernel, its hidden shared module, its store split."
status: open
timestamp: 2026-12-22T02:39:46Z
---

## 0063. The workspaces plugin keeps the sidebar and stops holding what other plugins own

### Scope

The owner found the workspaces sidebar plugin (`src/plugins/workspaces`, about 11,500 lines) carrying more than it should ("me parece que ele tem mais responsabilidades do que necessário", 2026-12-21). A Plan agent mapped it and an advisor checked the map against the code. This issue holds what leaves the plugin, what is split inside it, and what stays.

- In: the workspace window's mirror of other plugins' mods; the agent rows and cards' code apart from the shared kernel; the hidden shared module inside `ui/switcher`; the store split; the host interpreter and the text-field base shared with the other plugins.
- Out: moving the agents list to the agents plugin (it stays: it reads Herdr's `agents()` and `report.app` with no harness knowledge, `src/plugins/workspaces/src/kernel/card.ts:199-201`, and works without the optional agents plugin, `README.md:124`); one mod per role (ADR 0002 stays until a reason beyond the bundle appears).
- Not yet specified: where the contract between the agents plugin and the sidebar lives (the rule that a chat-parked terminal still counts as an agent, `kernel/rows.ts:82-190`, used by the agents list, the status bar and the spaces list; next, the usage snapshot on the sidebar's agent cards, ADR 0010:29, issue 0043). Asked before the first slice that touches it.

### Decision

- 2026-12-21 (session, from a Plan agent's map and an advisor's check) the agents list stays in the workspaces plugin: no harness name, no agent-port import, no bind or follow, so the owner's rule (agent integrations are a port with an adapter per harness, ADR 0010:14,18) is not broken. Not taken: moving it into the agents plugin (a new mod and layout block, and installs without the agents plugin lose the list).
- 2026-12-21 (session) the literals shared with the agents plugin (the mod name `chat-view`, the command `chat.toggle`, the block id `chat-toggle`) do not go to `shared-keys.ts`, which holds shared keys only (ADR 0013:20); the four status words are Herdr's terminal vocabulary and stay. Their home is decided with the contract above.
- 2026-12-21 (session) the workspace window stops naming other plugins' mods (`kernel/window.ts:77-94`, which misses `mods/browser` and the reader helper under `helpers/reader-helper/`); a mirror of every installed folder needs an exclusion rule first, since the open removes `my-files`, `my-changes` and `my-diff` one step earlier.
- 2026-12-21 (session) the host interpreter does not move into the view-program package as planned: both hosts import `@herdr-ade/kernel` (rule `loop-knows-no-look-and-no-kernel`), the verbs differ (ten common, three only in workspaces, nine only in the editor) and ADR 0012:28-29 says no interface mirrors the host. Its destination is compared after issue 0055.
- 2026-12-21 (session) the text-field base is re-measured before it is promised: the agents composer sits on `TextareaState`, the others on `InputState`; only the `FieldEvents` shape is common.

### Acceptance

- A1: a workspace opened in its own window has every plugin the main home has, the browser included, and none of the folders the open removes.
- A2: no file under `src/plugins/workspaces/src/kernel/` holds agent-card or agent-row code, and no module outside `ui/switcher` imports from it.
- A3: the plugin's tests, typecheck, `npm run arch` and the gate pass after each slice; nothing on screen changes except A1.

### Plan

- B1 (done, da4edc5, a95e09a, b961f5b): the workspace window mirrors every installed plugin folder and the reader helper, except the folders its open removes; the fixed list goes | files: src/plugins/workspaces/src/kernel/window.ts, src/plugins/workspaces/src/adapters/open-window.ts, src/plugins/workspaces/tests/kernel/window.test.ts | after: none
- C1: agent-card and agent-row code leaves the shared kernel into its own files beside it | files: src/plugins/workspaces/src/kernel/{card,rows,agent-card,agent-rows}.ts, src/plugins/workspaces/tests/kernel/ | after: issue 0062
- C2: `ui/switcher`'s shared parts move out (keys and host commands to `kernel/`, the workspace look and the store follow to one folder), with the popup height placed so no cycle forms | files: src/plugins/workspaces/src/ui/switcher/**, src/plugins/workspaces/src/ui/store-follow/**, src/plugins/workspaces/src/kernel/ | after: none
- D1: `kernel/store.ts` splits into the file, the workspaces and the groups, when a slice already touches it | files: src/plugins/workspaces/src/kernel/store*.ts | after: none
- E1: the host interpreter's destination compared against ADR 0012 and the cruiser rules | files: docs only | after: issue 0055
- F1: the text-field base re-measured across the four plugins | files: docs only | after: issue 0054, issue 0055
