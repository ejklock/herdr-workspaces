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

### Acceptance

- A1: Each running agent in the sidebar's Agents list shows as a card with its space's badge and name, its task title, its status with an icon, a color from the theme and the time in that status, and a footer with its machine, its git branch and its agent's logo; a click focuses the agent as today.
