---
type: Issue
title: A finished background sub-agent leaves the chat's running list
description: A sub-agent that ended through its hand-back stays Working in the chat; the chat matches every end notice to its sub-agent.
status: closed
timestamp: 2026-12-20T23:27:29Z
---

## 0057. A finished background sub-agent leaves the chat's running list

A background sub-agent that ended through its hand-back stays "Working" in the chat, with a running timer, while Claude Code's own list in the same terminal shows only the live one.

### Scope

- The chat marks a background sub-agent done or failed from every notice Claude Code writes when it ends, including the notice that follows its hand-back.
- The list under the input card holds main and the live sub-agents; one that ended, done or failed, leaves it, and the status line counts only the live ones.
- A sub-agent's card in the transcript shows its end state, and its conversation, opened from that card, shows it ended, with no "Working" footer.
- Not included: the chat's move to programs (issue 0054), which inherits this behavior and its tests.

### Decision

- 2026-12-20 (session, cheap) the cause is reproduced in the Docker harness with the Claude Code version it pins before any fix; the owner's real sessions are never read.
- 2026-12-20 (owner) a sub-agent that ended, done or failed, leaves the list under the input card, as Claude Code's own list does: the list holds main and the live sub-agents only, and a finished one's conversation opens from its card in the transcript. Not taken: keeping finished ones listed below the live ones; keeping them for a few minutes before they leave.
- 2026-12-21 (owner: "ok" to the session's recommendation) the Claude Code the harness pins (2.1.351) carries the hand-back code but offers the hand-back tool to no sub-agent offline (its gate is not reachable from the fake model server), so S1 captures in Docker the case with the same cause it can produce: a finished background sub-agent resumed through `SendMessage` notifies again with its `<task-id>` and a `<tool-use-id>` naming the `SendMessage` call, which a match by call id misses; the hand-back's own notice (`<task-id>` with no `<tool-use-id>`, from the 2026-12-20 evidence) joins the fixtures written by hand and labeled as not captured. Matching by the agent id recorded at launch (A2) covers both. Not taken: the resumed case alone; waiting until the hand-back can be enabled in the harness.

- 2026-12-21 (session, cheap, from the S1 capture) a line counts as an end notice only when Claude Code wrote it as one (its `origin.kind` is `task-notification`), so a person's message that is only a pasted notice ends nothing (A3 read literally). A sub-agent resumed through `SendMessage` is live again from that call until its next notice: its card shows running and it rejoins the list, as in Claude Code's own list. S2 runs at once, on top of S1, so the main branch never holds S1's failing tests alone; issue 0058's move follows it. Not taken: matching the notice text alone; leaving a resumed sub-agent shown done.

- 2026-12-21 (session, cheap, from the S2 review) a notice whose `<tool-use-id>` names neither a sub-agent's call nor a recorded resume still ends the sub-agent its `<task-id>` names, matched by the agent id recorded at launch: the task id is the notified task's own, and a background shell task's id matches no agent, so a resume the parser does not record cannot leave a card running. The older test that swapped only the call id is rewritten to swap both ids, so it still means a notice for another sub-agent. Not taken: ending nothing when the named call is unknown.

### Acceptance

- A1: A background sub-agent that ended through its hand-back leaves the list and the running count; its card in the transcript shows done, with its tool uses and time.
- A2: A background sub-agent whose notice names only its task id, not the call that started it, is matched to its call through the agent id Claude Code recorded at launch.
- A3: A sub-agent with no end notice stays listed and running; a person's message that quotes a notice ends nothing.
- A4: An agent call refused before it launched (an error result, no agent id) never appears in the list.

### Evidence

- 2026-12-20 a se-configs session in Herdr (screenshots under the owner's herdr-core paste folder for terminal t13j): 4 of 5 listed sub-agents ended (one's conversation ends with its hand-back, "Report delivered to your caller"), all shown "Working", "5 sub-agents running"; Claude Code's own list showed one.
- The parser reads a notice only when its text starts with `<task-notification>` and names a `<tool-use-id>` (`plugins/agents/src/adapters/claude-code/transcript.ts:206-214`); a hand-back's notice seen by this session carries `<task-id>` (the agent id) and no `<tool-use-id>`.

### Plan

- S1 (done, aa5c576): the harness captures what Claude Code writes to the parent's transcript when a background sub-agent hands back and ends, and a failing test is built from that capture. | files: test/agents/handback-capture/**, test/agents/handback-proof.sh, the agents plugin's transcript fixtures | after: none
- S2 (done, d8df838): the chat matches each end notice to its sub-agent by call id or agent id (A1-A3). Proof: the agents plugin's tests on the S1 fixture; the sub-agents steps of the herdr harness. | files: the agents plugin's adapters/claude-code/transcript.ts and its tests | after: S1, issue 0051 S1
