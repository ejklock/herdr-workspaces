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
- 2026-12-18 (owner, from four HTML prototypes) agent cards come in two styles, chosen in the Agents section's menu of the Workspaces layout (Herdr's Settings window shows only Herdr's own settings): "Orb and live line" (default: an orb holding the agent's logo spins while it works and breathes while it waits for the person; the second line says what it does now; actions on hover) and "Activity cards" (cards in soft relief: the status in a pill, the live line in a monospace well, a footer with space, machine and branch, and a bar that runs while it works). Not taken: a status rail on the left; cards grouped under Working / Waiting / Done headers.
- 2026-12-18 (owner) the cards do not show the agent's current tool: the live line keeps the agent's own title, else the tab's detail, else the status word. Herdr learns only the agent's state from it (OSC 7501), so the tool needs either a hook inside the agent or a reader of its conversation, and both cost more than one line of text is worth. Not taken: a hook shipped as a Claude Code plugin that labels the terminal with `hc label` (a second product to keep, an install on every machine, JSON parsed in `sed`, Claude Code only); the helper following each working agent's conversation, as Heeler polls it every 1 s (one waiting exec per working agent); the same hook pasted into each machine's settings without a plugin. The activity card's well shows the live line.
- 2026-12-18 (owner) the card keeps the title it has (the tab's name when someone named it, else the agent's own terminal title); no generated title. Not taken: a title generated from the conversation's first message by a chosen agent, provider and model, global with a per-space override, as t3code does (`textGenerationModelSelection` and `ProjectSettingsOverrides` in its `packages/contracts/src/settings.ts`, `claude -p` in `apps/server/src/textGeneration/ClaudeTextGeneration.ts`).
- 2026-12-16 (session, cheap, owner's goal "va implementando tudo ate ficar completo") the open points are settled so the work runs to the end; each is a look the owner judges on the shots. A space card has two lines (about 48px): the space's monogram badge, its name and the mark of what needs you; then the machine's icon and name, the folder's base name and the branch of the space's first pane that reports one. The badge takes the space's stored color through `MARK` (spaces.js:40), else a color hashed from the space's name over `MARK`'s six (t3code's `projectIdentity.ts` way). The machine icon is `monitor.svg` for this computer (no machine, or a `sh -c` core) and `server.svg` for another, both already in the mod. The agent card comes first (S1), the space card after (S2). Not taken: asking each point before the work; a three-line space card.
- 2026-12-17 (session, cheap, S2 plan) the space card reads its branch, ahead and behind from the git the list already asks for the space's first terminal's folder (`refreshGit`, spaces.js:211), not from a pane's `branch`, so a space with no agent still shows it. Its badge shows the same letters as the agent card (`monogram`), its machine follows the agent card's rule (`cardMachine`: the monitor icon with "This computer" in the tooltip here, the server icon and name elsewhere), and master or main show as any other branch. A worktree under its checkout keeps its indent and branch icon in place of the badge. The narrow sidebar's numbered rows stay as they are. Not taken: the pane's branch; hiding master and main on the card.
- 2026-12-17 (session, cheap, from S2's hand-back and shots) the space card is 48px (46px for a worktree under its checkout, keeping the old 2px step); its second line joins folder and branch with " · " in one text that ends in "…" when too long, so a long pair cuts the branch first; the repo name the old row showed when it differed from the space's name is gone; a space on a `sh -c` core shows the monitor icon with the core's name, as its agent card does. Not taken: equal heights; folder and branch cut apart; the repo name on the card.
- 2026-12-19 (owner) after seeing the 2026-12-17 shots of the space cards, redo them over main's current agent cards. Not taken: drop them; adjust the look first; keep them for later.
- 2026-12-19 (session, cheap, S2 redo) the space card reuses main's helpers: its badge letters and fill come from `monogram` and `badgeFill` (a space with no stored color takes the default `ansi6`, no hash; `MARK` is gone from spaces.js), and `monogram` shows a name with no letter or digit by its first visible character ("~" shows "~", an emoji whole), "?" only for a blank name, on both lists; its machine rule is the space card's own (`spaceCardFooter`: the monitor with "This computer" in the tooltip here, a `sh -c` core's name with the monitor, another machine's name with the server icon), because main's agent card shows "default" for this computer and `cardMachine` is gone. Not taken: changing the agent card's machine rule; a "?" for a symbols-only name.

### Acceptance

- A1: Each running agent in the sidebar's Agents list shows as a card with its space's badge and name, its task title, its status with an icon, a color from the theme and the time in that status, and a footer with its machine, its git branch and its agent's logo; a click focuses the agent as today.
- A2: Each space in the sidebar's Spaces list shows as a two-line card: its badge in its color, its name and a mark when something in it needs you; then its machine, its folder and its branch. A click selects the space and dragging moves it, as today.

### Plan

- S1: agent cards in the Agents list, still grouped by status (done, PR #71) | files: mods/workspaces/agents.js, mods/workspaces/lib.js, mods/workspaces/lib.test.js, mods/workspaces/ (Lucide SVGs), README.md | after: none
- S2: space cards in the Spaces list, two lines: badge, name, what needs you; machine, folder, branch (done 2026-12-19, PR #118) | files: mods/workspaces/spaces.js, mods/workspaces/lib.js | after: S1
- S3: agent cards in two styles, "Orb and live line" (default) and "Activity cards", switched from the Agents menu; the live line shows the agent's title (done, PR #91) | files: mods/workspaces/agents.js, mods/workspaces/lib.js, mods/workspaces/lib.test.js, test/agents/sidebar-proof.sh, test/agents/run.sh | after: S1
