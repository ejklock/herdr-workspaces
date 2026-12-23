---
type: ADR
title: Agent usage reaches Herdr through one snapshot port, with a reader per agent and nothing installed in it
description: Agent usage reaches Herdr as one versioned snapshot per terminal, produced by a reader per agent in plugins/agents from the agent's own files, with nothing installed in the agent.
owner: Evaldo Klock
status: Accepted
timestamp: 2026-12-17T02:43:21Z
---

# 0009. Agent usage reaches Herdr through one snapshot port, with a reader per agent and nothing installed in it

## Context

The owner wants the usage of each running agent (context used, tokens, prompt cache, cost and the 5-hour and 7-day limits) shown in Herdr, for Claude Code, Pi and OpenCode first and for more agent harnesses later ("ports/adapters pq daí conseguimos incluir mais harness depois", 2026-12-16). Each agent exposes usage differently: Claude Code gives its limits and cost only to its own status line command or to a function-hook mod (`session.measure`, as the owner's `token-usage` mod in `claude-usage-mod` reads it), not in its transcript; Pi and OpenCode report usage in their own extension and plugin events. Agents may run on another machine, and the chat already reads there through `exec(…, {on: machine})`. ADR 0003 keeps every optional plugin self-contained.

## Decision

We will define one usage snapshot (a versioned JSON document: agent, model, context used and size, input, output, cache read and cache write tokens, cost in US dollars, and limit windows with their used percent, reset time and length) as the port. Each agent gets an adapter that lives on the Herdr side, in `plugins/agents` (ADR 0010), and installs nothing into the agent: it runs on the agent's machine through `exec`, binds the Herdr terminal to the agent's session from the agent's own process and files on exact evidence only, and turns the agent's own transcript or session files into the snapshot. Claude Code's adapter reads the `claude` process in the terminal's foreground tree, its `sessions/<pid>.json` (accepted when its `procStart` matches the live process) and its transcript's usage and `cost-state` lines, and gets the 5-hour and weekly limits from a `get_usage` control request to the user's own `claude` with no session persistence and no hooks; Pi's reads its session file named in its argv; OpenCode's reads its own CLI's export. When no exact evidence exists the consumer offers a "Choose a conversation" list, never a guess. The usage mod runs each adapter only for the terminals a consumer shows, through one exec per machine that waits until a wanted file grows or a short timeout, parses the result against the snapshot version it knows, and publishes it under a Herdr `shared` key; the chat draws its usage bar from that key. A new harness joins by adding one adapter that produces the same snapshot.

Rejected alternatives:

- An adapter inside each agent (a Claude Code hook mod, a Pi extension, an OpenCode plugin) writing the snapshot to a file per terminal: every user would install three pieces on every machine; the owner prefers installing nothing.
- A long-lived reader process on each machine behind a localhost TCP port: `hc exec` ends what it started at its timeout, an SSH machine needs a tunnel, and any local user can connect to the port.
- Extending the owner's `token-usage` mod: couples two repositories.
- The status line command copying its JSON to a file: changes the owner's status line and starts a process per refresh.

## Consequences

**Easier / gained:**
- Usage shows for any agent started by hand in any terminal, on this computer or another machine, with nothing installed in the agent.
- Codex or another harness is one adapter in `plugins/agents`; the consumers do not change.
- The owner's status line and `token-usage` stay untouched.

**Harder / accepted trade-offs:**
- The adapters read undocumented files (Claude Code's `sessions/<pid>.json`, its transcript lines, its `subagents/` folder) that may change between agent versions; each adapter keeps fixtures per agent version and a "can't tell" path.
- OpenCode keeps its sessions in its own database, which its adapter reads read-only for the schema versions it knows (owner, 2026-12-21, issue 0038 Decision); an unknown schema falls back to its CLI's export, slow and large for a long session.
- Claude Code's limits start a short `claude` process every few minutes while a consumer shows the agent.
- The snapshot's schema is a contract between the plugin and its consumers; a change an older reader cannot read (a field removed, or its meaning changed) bumps its version, while a new optional field keeps it, since a reader drops the fields it does not know (owner, 2026-12-22, issue 0038 Decision).
- The chat depends on a `shared` key another plugin writes; the chat and the usage mod ship together in `plugins/agents`.
