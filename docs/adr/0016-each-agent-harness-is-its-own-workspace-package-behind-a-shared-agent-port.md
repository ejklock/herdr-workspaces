---
type: ADR
title: Each agent harness is its own workspace package behind a shared agent port
description: Each agent harness lives in its own workspace package under src/agents, behind one shared agent port, bundled into the agents plugin.
owner: Evaldo Klock
status: Accepted
timestamp: 2026-12-21T01:59:21Z
---

# 0016. Each agent harness is its own workspace package behind a shared agent port

# 0016. Each agent harness is its own workspace package behind a shared agent port

## Context

The agents plugin holds one adapter folder per agent harness ([ADR 0010](0010-agent-integrations-live-in-one-agents-plugin-with-an-adapter-per-harness.md)): `src/plugins/agents/src/adapters/claude-code/` (binding evidence, transcript, tool views, request dialogs, prompt, commands, sub-agents) and `adapters/pi/` (transcript, tool views); OpenCode has none yet, and the usage readers of [issue 0043](../issues/0043-usage-plugin-each-agent-s-usage-through-a-port-and-one-adapter-per-agent.md) will add one more part per harness. Nothing stops one harness's adapter from importing another's, and the adapters reach into the plugin's own folders (`follow/`, `helper/`, `reader/`). Every harness shares the plugin's manifest, tests and typecheck, so a change to one runs them all. On 2026-12-21 the owner chose one package per agent over a folder per agent with a boundary rule.

## Decision

We will hold each agent harness in its own private workspace package under `src/agents/`, behind one shared agent port package, all bundled into the agents plugin's mods.

- `src/agents/port` (`@herdr-ade/agent-port`) holds what every harness and the plugin share: the conversation, prompt, request and usage snapshot contracts, the record helpers every parser uses, and the types of what the plugin hands an adapter (the follow loop's records, the helper runner).
- `src/agents/<harness>` (`@herdr-ade/agent-claude-code`, `@herdr-ade/agent-pi`, later `@herdr-ade/agent-opencode`) holds that harness's specifics: binding evidence, transcript and tool-view parsing, request dialogs, prompt and commands, sub-agents and usage, each with its own tests and fixtures, `test` and `typecheck` scripts.
- A harness package imports only the agent port, `@herdr-ade/kernel` and its own files, through `exports` and its `#` map. It never imports another harness, a plugin, `herdr` or `gpui-kit`; whatever needs the host (exec, the follow loop, the helper) is passed in as a function typed by the port.
- The agents plugin keeps the registry that lists the harness packages, the binding orchestration, the follow loop, the helper, the usage publisher and the chat's mods. A new harness joins with one package and one registry line.
- The packages are inlined at build, as the core packages are ([ADR 0013](0013-code-lives-under-a-root-src-as-private-workspace-packages-reached-through-their-exports.md)); nothing is published apart.

This amends ADR 0010: the adapters leave the plugin's `src/adapters/` for `src/agents/<harness>`; the plugin stays the one that installs the chat, the usage bar and their readers. It amends ADR 0013: `src/agents/` joins `src/core/` and `src/plugins/` as a package group, and its rejection of a shared package for the adapters is withdrawn.

Rejected: a folder per harness inside the plugin with a dependency-cruiser rule that one harness never imports another (the session's recommendation). The boundary would hold, but every harness would keep sharing the plugin's manifest, tests and typecheck.

Rejected: one Herdr plugin per harness. The chat and the usage bar would need every harness plugin installed to find a conversation, which ADR 0010 rejected.

Rejected: the port inside `src/core/`. The core packages serve every plugin; the agent port serves only the agents plugin and the harness packages.

## Consequences

**Easier / gained:**
- One harness's tests and typecheck run alone, and its fixtures live beside its parsers.
- The boundary between harnesses is a package boundary the cruiser checks.
- A new harness is one package and one registry line.

**Harder / accepted trade-offs:**
- One move of the adapters, the port and their tests, with the follow and helper types lifted into the port so no harness imports the plugin; it runs after the slices in flight that edit the Claude Code adapter.
- More manifests and `#` maps to keep.

**Follow-ups:**
- Issue 0058: the move and the boundary rules.

## Verification

**Implementation impact:** `src/plugins/agents/src/{adapters,port}/`, the plugin's registry and importers (`bind/bind.ts`, `chat/main.ts`, `chat-view/adapters.ts`, `chat-view/session.ts`), the plugin's `tests/adapters/`, the root `package.json` workspaces, `.dependency-cruiser.cjs`.

**Verification criteria:**
- The dependency-cruiser rules `agent-knows-no-other-agent` and `agent-knows-no-host-and-no-plugin`, with `packages-through-exports-only`, report no error.
- Each harness package's `npm test` and `npm run typecheck` pass alone.
- The agents plugin's mods bundle to the same tree, compared minified, before and after the move.
