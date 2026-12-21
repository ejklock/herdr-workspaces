---
type: ADR
title: Agent integrations live in one agents plugin with an adapter per harness
description: Chat, usage and every per-harness agent reader live in one optional plugin, plugins/agents, built from one source tree.
owner: Evaldo Klock
status: Accepted
timestamp: 2026-12-17T10:10:46Z
---

# 0010. Agent integrations live in one agents plugin with an adapter per harness

## Context

The chat (issue 0038) and the usage bar (issue 0043, ADR 0009) read the same files on the agent's machine: Claude Code's transcript and `sessions/<pid>.json`, Pi's session file, OpenCode's export. With nothing installed in the agents, both need the same work per harness: bind a Herdr terminal to its session on exact evidence, follow the transcript without rereading it, and parse turns and usage. ADR 0003 keeps each optional plugin self-contained under `plugins/<name>/` with its own build; the chat lived in `plugins/chat` and the usage reader in `plugins/usage`. A Docker spike (/tmp/claude-1000/spike-facts.md, 2026-12-17) found that Claude Code reports its status and Pi and OpenCode do not, that Pi keeps no session file open and hides its argv, and that OpenCode cannot be given a session id.

## Decision

We will hold every agent integration in one optional plugin, `plugins/agents`: the per-harness adapters (binding, the follow script that runs on the agent's machine, the conversation and usage parsers), the usage mod that publishes the snapshot (ADR 0009), and the chat's mods (`chat` and `chat-view`), as `plugins/editor` holds several mods built from one source tree. `plugins/chat` and `plugins/usage` move into it; `bin/install --without agents` skips them together. A new harness joins with one package under `src/agents/` and one line in this plugin's registry ([ADR 0016](0016-each-agent-harness-is-its-own-workspace-package-behind-a-shared-agent-port.md)); the chat and the usage bar name no agent.

Rejected alternatives:

- A shared library (`plugins/agents-core`) built into separate chat and usage plugins: two plugins would depend on a third at build time, bending ADR 0003, and a change to the readers rebuilds both.
- The usage plugin publishing each terminal's session under a `shared` key for the chat: the chat would need the usage plugin to find any conversation, and the transcript parsers would live in two places.
- Keeping the chat and the usage reader apart, each with its own readers: the same binding and parsing written twice.

## Consequences

**Easier / gained:**
- One adapter per harness serves the chat, the usage bar and later consumers (the sidebar's agent cards).
- One follow loop per machine can serve every consumer of a terminal, so a transcript is read once.

**Harder / accepted trade-offs:**
- The chat and the usage bar install and uninstall together; someone who wants only one gets both.
- The move rewrites paths in the install, package and release scripts and in the README, and retires `--without chat` and `--without usage` for `--without agents`.
