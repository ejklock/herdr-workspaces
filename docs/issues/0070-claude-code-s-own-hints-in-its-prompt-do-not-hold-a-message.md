---
type: Issue
title: Claude Code's own hints in its prompt do not hold a message
description: Claude Code's suggestions and examples in its empty prompt no longer hold a message from the chat, and a terminal open on a sub-agent does.
status: closed
timestamp: 2026-12-24T10:47:00Z
---

## 0070. Claude Code's own hints in its prompt do not hold a message

### Scope

Claude Code draws dim text of its own in its empty prompt, and `hc read` prints a screen with no color. Measured with Claude Code 2.1.357 on 2026-12-24:

- A prompt suggestion ("run the tests"), after each turn from the second on where suggestions are on, was taken for a person's draft: the chat held the message and said "The terminal's prompt has unsent text".
- `Message @general-purpose…` shows while the terminal is open on a sub-agent. The rule above it carries a title, which the chat did not read as the prompt's edge, so the message went out with no notice and the sub-agent got it.
- An example (`Try "fix lint errors"`) shows in a new session. It reads as a draft too, but the chat has no input card before the first message.

- In: the reading of Claude Code's prompt, the check before a send from the chat, the notice's words.
- Out: sending from the chat to a sub-agent, and bringing the terminal back to the main agent.

### Decision

- 2026-12-24 (owner) the red notice that Claude Code's own hints cause is to go.

### Acceptance

- A1: with a suggestion in Claude Code's empty prompt, a message from the chat goes out with no notice, and so does a queued one.
- A2: a draft typed in the terminal still holds the message, and stays as it was with its caret.
- A3: with the terminal open on a sub-agent nothing is sent, and the notice names the sub-agent and says how to go on.

### Plan

- S1: the check before a send tells a hint from a draft by a space that is taken back, and a prompt open on a sub-agent has a notice of its own | files: src/agents/port/src/prompt.ts, src/agents/claude-code/src/prompt.ts, src/agents/claude-code/tests/, src/plugins/agents/src/ui/composer/store.ts, src/plugins/agents/tests/ui/composer/, src/plugins/agents/README.md | after: none | proof: in Herdr 0.1.21 with Claude Code 2.1.357, a message sent from the chat over a suggestion goes out where `main` shows the red notice, and one sent with the terminal on a sub-agent is held with its own notice and reaches the main agent once back, where `main` gives it to the sub-agent; `src/agents/claude-code/tests/prompt.test.ts`, `src/plugins/agents/tests/ui/composer/store.test.ts`
