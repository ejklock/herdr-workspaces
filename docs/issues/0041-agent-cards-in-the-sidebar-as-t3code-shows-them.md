---
type: Issue
title: Agent cards in the sidebar as t3code shows them
description: Draw the sidebar's agents as cards with project badge, task title, status with elapsed time, machine, branch and agent logo.
status: open
timestamp: 2026-12-16T23:56:32Z
---

## 0041. Agent cards in the sidebar as t3code shows them

## What / Why

The sidebar's Agents list draws each agent as one 30px line (mods/workspaces/agents.js:355-405: program icon, name, machine, time since its status changed, status glyph), and the Spaces list one 30px line per space (mods/workspaces/spaces.js:419-455). The owner wants richer cards, as t3code's agent list shows (screenshot, 2026-12-16): a project badge and name, the task title, a status with icon, color and elapsed time ("Working 4m", "Input", "Done", "Approval"), and a footer with the machine, the git branch and the agent's logo.

### Scope

- Agent cards in the sidebar's Agents list and space cards in its Spaces list, in the `workspaces` mod (plain JavaScript, ADR 0002).
- Not yet specified: the space card's lines and size; the monogram badge's colors (theme keys or the spaces' own colors, spaces.js:40-41); the machine icon without a machine kind; how the cards look in light and dark themes, checked on screen.

### Decision

- 2026-12-16 (session) evidence, recorded so the design is not re-derived: t3code's card is `apps/web/src/components/sidebar/SidebarThreadRow.tsx` (pingdotgg/t3code at b0ecff4f): 78px with three lines (project monogram and name; title 14px medium; status and footer), status icons and labels at :710-814, elapsed "12s / 4m / 1h 5m" from a 1 s clock (`packages/client-runtime/src/state/models.ts:498-511`), monogram color hashed from the project name (`apps/web/src/projectIdentity.ts:14-20`). Heeler's card is `Sources/Heeler/Console/AgentCardView.swift:16-134` with a status-ringed avatar (`AgentKindMark.swift:258-326`) and a tinted status capsule (:657-675). Herdr gives each agent its status, title, pane name, space name, pin, program icon, tile and color (herdr.d.ts:163-199); the branch through its pane (`PaneInfo.branch`, :230); the machine through its space (`SpaceInfo.machine`, :142). It gives no time per agent: our mod already stamps each status change and keeps it across restarts in localStorage (agents.js:84-99). Herdr gives no machine kind (laptop, server) and no sub-agent count on `AgentInfo`.
- 2026-12-16 (owner) both lists get cards: the Agents list and the Spaces list. Not taken: agents only (session recommendation); richer one-line rows without cards.
- 2026-12-16 (owner) an agent card is the full three-line card as t3code draws it (about 78px): the space's badge and name with the pin; the task title; the status with icon and time, the machine, the branch and the agent's logo. Not taken: a compact two-line card of about 48px (session recommendation: about eight agents visible instead of five).
- 2026-12-16 (owner) agent cards stay grouped by status as today (Needs you, Done, Working, Idle; agents.js:55-57). Not taken: grouped by space as t3code does.
- 2026-12-18 (owner) in the "Grouped by space" view a space's group has no header, since each card's first line already names its space; the Pinned header and the status sections keep theirs. Cost: a space's group can no longer be folded.
- 2026-12-18 (owner) a working agent's card shows the spinner and its time, without the word "Working"; Needs you, Done and Idle keep icon and word. (session) the status icons are read from this mod's own folder: the card asked for `mods/workspace-chrome/loader-circle.svg` and `circle.svg`, which Herdr's chrome mod does not ship, so Working and Idle drew a blank before their word.

- 2026-12-18 (session, cheap, for S1) the agent card's details:
  - the badge is the space's monogram, the first letters of its first two words that start with a letter or digit, on the space's own color, or on the Spaces list's default (`ansi6`) so both lists agree;
  - the machine shows `monitor` and "default" for this computer, matching the status bar, and `server` with its name for another machine;
  - status looks use the theme keys the group headers use: Needs you `circle-alert` in `blocked`, Working `loader-circle` in `accent`, Done `circle-check` in `done`, Idle `circle` in `muted`;
  - the time reads "12s", "4m" or "1h 5m" and ticks once a second while the window is shown;
  - the title is the tab's detail, else the agent's own title;
  - a missing branch or title leaves its slot empty and keeps the card at 78 px;
  - the machine name and the branch shrink with an ellipsis.
  In the Docker harness only Claude Code reports a status, so only its card is drawn there.
- 2026-12-18 (owner, from four HTML prototypes) agent cards come in two styles, chosen in the Agents section's menu of the Workspaces layout (Herdr's Settings window shows only Herdr's own settings): "Orb and live line" (default: an orb holding the agent's logo spins while it works and breathes while it waits for the person; the second line says what it does now; actions on hover) and "Activity cards" (cards in soft relief: the status in a pill, the current tool in a monospace well, a footer with space, machine and branch, and a bar that runs while it works). Not taken: a status rail on the left; cards grouped under Working / Waiting / Done headers.
- 2026-12-18 (owner) S4: the current tool reaches the live line through a hook installed in the agent, shipped as a Claude Code plugin from this repository (`claude plugin marketplace add` and `claude plugin install` once per machine). The hook pushes the tool into Herdr with `hc label` on the agent's own terminal, and the sidebar reads it from `terminals()`, which Herdr keeps live (herdr.d.ts:253-261): no exec and no polling on the app's side, a remote agent's label arrives through the core already attached. Not taken: the helper reading the end of each working agent's conversation every 2 s (first session recommendation); the hook writing a file that the mod reads every 2 s (one exec per working agent per read, up to 2 s late); only the agent whose chat is open; dropping S4.
- 2026-12-18 (session, cheap) the hook runs with `"async": true` so the agent never waits on it; it is POSIX `sh` with `sed`, no `jq` or Node, and exits 0 at once outside a Herdr terminal or without `hc`. PreToolUse sets the labels `agent-tool` (the tool's name) and `agent-target` (its file path, command, pattern or URL, cut at 80 characters); Stop and SessionEnd remove them. Since async hooks may land out of order, the card shows the tool only while Herdr reports the agent working.

### Acceptance

- A1: Each running agent in the sidebar's Agents list shows as a card with its space's badge and name, its task title, its status with an icon, a color from the theme and the time in that status, and a footer with its machine, its git branch and its agent's logo; a click focuses the agent as today.

### Plan

- S1: agent cards in the Agents list, still grouped by status | files: mods/workspaces/agents.js, mods/workspaces/lib.js, mods/workspaces/lib.test.js, mods/workspaces/ (Lucide SVGs), README.md | after: none
- S2: space cards in the Spaces list, once the owner settles their lines and size | files: mods/workspaces/spaces.js, mods/workspaces/lib.js | after: S1
- S3: agent cards in two styles, "Orb and live line" (default) and "Activity cards", switched from the Agents menu; the live line shows the agent's title | files: mods/workspaces/agents.js, mods/workspaces/lib.js, mods/workspaces/lib.test.js, test/agents/sidebar-proof.sh, test/agents/run.sh | after: S1
- S4a: a Claude Code plugin in this repository whose async hook labels the agent's terminal with its current tool (`agent-tool`, `agent-target`) and removes them at Stop | files: .claude-plugin/marketplace.json, claude-plugins/herdr-activity/, test/agents/ | after: none
- S4b: the card's live line shows the labelled tool while the agent works, read from `terminals()` | files: mods/workspaces/agents.js, mods/workspaces/lib.js, mods/workspaces/lib.test.js, test/agents/sidebar-proof.sh, README.md | after: S3
