---
type: Issue
title: The marks of a working agent draw nothing again
description: The marks that pulse while an agent works are drawn so that the Herdr after 0.1.21 fades them in the window it has drawn, with the same look and pace.
status: closed
timestamp: 2026-12-24T17:50:07Z
---

## 0080. The marks of a working agent draw nothing again

### Scope

Each mark that pulses while an agent works has Herdr 0.1.21 build its whole view again thirty times a second. The Herdr that follows it fades such a mark in the window it has drawn, but only an icon, or a box with a background and nothing in it. Four of our marks were neither, and one of them on screen is enough to keep the cost.

- In: how the mark of a running command, in both looks of the chat, the hollow dot of a running sub-agent and the bar of the sidebar's activity card are drawn.
- Out: the pace and the strength of the pulses, which stay, and what Herdr 0.1.21 itself spends on a loop, which a mod cannot change.

### Decision

- 2026-12-24 (owner) the animations stay as fluid as they are; only the four marks that miss what the next Herdr asks are drawn another way.

### Acceptance

- A1: every mark that pulses in the chat, with its agent working or waiting for the person and in both looks, is an icon with nothing else painted, or a box with a background and nothing in it.
- A2: the same holds for the task card and the activity card of the sidebar.
- A3: the mark of a command and the hollow dot of a sub-agent look as they did, in place, size and color; the activity card's bar lights its three thirds in turns, where a segment swept along it.

### Plan

- S1: the four marks are drawn as Herdr can fade them in the drawn window | files: src/plugins/agents/src/ui/conversation/view/, src/plugins/agents/src/ui/sub-agent/view/draw-subagents.ts, src/plugins/agents/mods/chat-view/ring.svg, src/plugins/workspaces/src/ui/agents/view/card.ts, src/core/look/src/motion.ts, src/core/view-program/src/testing/ | after: none | proof: on 2026-12-24 the 3,864 agents, 1,051 workspaces and 244 core tests pass, and each new test fails on the mark it covers as it was; a real Herdr 0.1.21 passes its 64 checks and the sidebar its 53; with one agent working and its chat shown, the main thread of a Herdr built from its commit 3178841 goes from 137 and 149 to 90 and 77 ms/s, and that of 0.1.21 stays at about 160
