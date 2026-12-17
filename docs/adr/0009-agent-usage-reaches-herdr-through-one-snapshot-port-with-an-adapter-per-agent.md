---
type: ADR
title: Agent usage reaches Herdr through one snapshot port, with an adapter per agent
description: Agent usage reaches Herdr as one versioned snapshot per terminal, written by an adapter inside each agent and read by a plugins/usage mod.
owner: Evaldo Klock
status: Accepted
timestamp: 2026-12-17T02:43:21Z
---

# 0009. Agent usage reaches Herdr through one snapshot port, with an adapter per agent

## Context

The owner wants the usage of each running agent (context used, tokens, prompt cache, cost and the 5-hour and 7-day limits) shown in Herdr, for Claude Code, Pi and OpenCode first and for more agent harnesses later ("ports/adapters pq daí conseguimos incluir mais harness depois", 2026-12-16). Each agent exposes usage differently: Claude Code gives its limits and cost only to its own status line command or to a function-hook mod (`session.measure`, as the owner's `token-usage` mod in `claude-usage-mod` reads it), not in its transcript; Pi and OpenCode report usage in their own extension and plugin events. Agents may run on another machine, and the chat already reads there through `exec(…, {on: machine})`. ADR 0003 keeps every optional plugin self-contained.

## Decision

We will define one usage snapshot (a versioned JSON document: agent, model, context used and size, input, output, cache read and cache write tokens, cost in US dollars, and limit windows with their used percent, reset time and length) as the port. Each agent gets an adapter that runs inside that agent and writes its snapshot to a file per Herdr terminal on the agent's machine, `${XDG_STATE_HOME:-$HOME/.local/state}/herdr-usage/${HC_SESSION:-default}/<HC_TERMINAL_ID>.json`, written atomically. The core's session name is part of the path because the workspaces' cores run on one computer with one home and each numbers its terminals from `t1`; the reader expands the same expression on the target machine, whose exec carries that core's `HC_SESSION`. Claude Code's adapter is our own Claude Code function-hook mod in the style of `token-usage`; Pi's is an extension and OpenCode's a plugin. A new optional plugin, `plugins/usage`, reads the file of each terminal a consumer shows through `exec` on that terminal's machine, parses it against the version it knows, and publishes it under a Herdr `shared` key; the chat draws its usage bar from that key. A new harness joins by writing the same snapshot.

Rejected alternatives:

- The readers and the bar inside `plugins/chat`: anything else that shows usage would need the chat installed.
- Extending the owner's `token-usage` mod to write the snapshot: couples two repositories.
- The status line command copying its JSON to a file: needs se-configs to change the owner's status line, and starts a process per refresh.
- A terminal label (`hc label <terminal> usage=<json>`) as the channel: one `hc` process per measure and a large label.

## Consequences

**Easier / gained:**
- Codex or another harness is one adapter that writes the snapshot; the Herdr side does not change.
- Usage works for an agent on another machine, as the chat's reading does.
- The owner's status line and `token-usage` stay untouched.

**Harder / accepted trade-offs:**
- The snapshot's schema is a contract between two plugins and several adapters; a change bumps its version and the reader keeps reading the older one.
- The chat depends on a `shared` key another plugin writes; without `plugins/usage` the chat shows no bar.
- Claude Code's adapter needs a Claude Code build with function hooks.
- Pi's and OpenCode's limits show only when their provider reports them.
