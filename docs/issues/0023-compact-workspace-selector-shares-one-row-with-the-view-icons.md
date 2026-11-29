---
type: Issue
title: Compact workspace selector shares one row with the view icons
description: Puts a compact workspace chip on the row of view icons, moves the window button into the switcher popup and adds tooltips.
status: closed
timestamp: 2026-11-28T23:47:18Z
---

## 0023. Compact workspace selector shares one row with the view icons

## What / Why

On 2026-11-28 the owner asked to tighten the sidebar header. Today `layouts/Workspaces.json` stacks the `workspace-selector` block (69px: a "Workspace" label, the selector and the window button) over the `sidebar-views-bar` block (40px: the Spaces, Files and Changes icons), and the icon row leaves most of its width empty (`mods/workspaces/chrome.js:38-71`).

### Scope

- One `sidebar-header` block replaces `workspace-selector` and `sidebar-views-bar`. In the wide sidebar it draws a compact workspace chip (icon, name, chevron) on the left and the view icons on the right, on one row. In the narrow rail it draws the workspace icon over the shown view's icon, as today.
- The "Workspace" label leaves the sidebar.
- The window button leaves the sidebar and becomes an "Open in new window" item in the workspace switcher popup.
- The chip, each view icon and the window item get a tooltip on hover.
- The tab bar's Files and Changes buttons are hidden while the Workspaces layout is shown, through `shared("workspace.panels")`.

### Decision

- Layout: option D of five wireframes, a compact chip on the views row. Owner, 2026-11-28. Not taken: A (today's layout), B (full selector beside the icons, window button kept), C (icons above the selector, no label), E (workspace as a breadcrumb in the brand row).
- Narrow rail: one block of 64px that stacks the workspace icon over the view icon in the rail and draws one row in the wide sidebar. Owner, 2026-11-28. Not taken: a 36px block with 16px icons side by side in the rail; keeping two blocks with a 36px selector.
- Tooltips use the kit's `.tooltip(text)`, as `agents.js` does. Owner asked, 2026-11-28.
- The tab bar's Files and Changes buttons (`auto-tabs` and Herdr's `tabs`, read from `shared("workspace.panels")`, default `["files", "changes"]`) are hidden: the `workspaces` chrome writes `workspace.panels` as `[]` when the Workspaces layout draws and the key is not already empty. This supersedes the 2026-11-27 choice in issue 0019 to keep them. The key is global to the app home, so another layout with a right panel shows no buttons until the key is cleared. Owner, 2026-11-28. Not taken: `bin/install` writing the key into `shared.json`; keeping the buttons.
- "Open in new window" in the switcher popup does not run the window open itself: the popup records a request in a shared key and closes at once, and the header block, which never closes, runs `openWorkspaceWindow`. Waiting in the popup kept it open up to 15 s, and a dismissed popup would cancel the open mid-way and leave the workspace's open guard set (review of round 1). Session judgment, 2026-11-28. Not taken: awaiting the open inside the popup.

### Acceptance

- In a scratch app home installed by `bin/install`, the wide sidebar shows the chip and the three view icons on one row, with no "Workspace" label and no window button; the narrow rail shows the two icons stacked.
- The switcher popup has "Open in new window", which opens the active workspace as the window button did.
- Hovering the chip, a view icon or the window item shows its tooltip.
- With the Workspaces layout shown, the tab bar has no Files or Changes button, and that app home's `shared.json` holds `"workspace.panels": []`.
- `node --test mods` and `node --test bin/install.test.js` pass.

### Plan

- S1: one sidebar header row with the compact chip and the view icons; the window button moves into the switcher popup; tooltips | files: layouts/Workspaces.json, mods/workspaces/chrome.js, mods/workspaces/switcher.js, mods/workspaces/lib.js, mods/workspaces/lib.test.js, bin/install.test.js, RECIPE.md, README.md | after: none

### Outcome

Shipped in #21 (merge 977dee7; feature commits 50bd546, the popup request fix and the clock-free seq in later rounds). One `sidebar-header` block draws the workspace chip beside the view icons, stacked in the rail; "Open in new window" lives in the switcher popup and the header opens the window; tooltips on every control; `workspace.panels` hides the tab bar's Files and Changes buttons. Proved by `node --test mods` and the quality gate. Not verified: the header on screen.
