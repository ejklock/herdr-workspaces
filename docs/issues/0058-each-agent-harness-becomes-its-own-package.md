---
type: Issue
title: Each agent harness becomes its own package
description: The Claude Code and Pi adapters move into their own packages under src/agents, behind one agent port, with no visible change.
status: open
timestamp: 2026-12-21T02:00:47Z
---

## 0058. Each agent harness becomes its own package

## 0058. Each agent harness becomes its own package

Implements [ADR 0016](../adr/0016-each-agent-harness-is-its-own-workspace-package-behind-a-shared-agent-port.md). The Claude Code and Pi adapters leave the agents plugin's `src/adapters/` for packages under `src/agents/`, behind one agent port package, with no change a person sees.

### Scope

- `src/agents/port` (`@herdr-ade/agent-port`): the plugin's `src/port/` contracts (conversation, prompt, request, snapshot), the record helpers every parser uses (`adapters/content-parts.ts`, `adapters/record-fields.ts`, and `adapters/chat-programs.ts` if both harnesses use it), and the types of what the plugin hands an adapter (the follow loop's records, `projectsRootOf`'s role, the helper runner).
- `src/agents/claude-code` and `src/agents/pi`: each harness's adapter files with their tests and fixtures from `tests/adapters/<harness>/`.
- The agents plugin imports the port and the harnesses through their `exports`; its registry lists them.
- The cruiser rules that keep a harness away from another harness, the host and the plugins.
- Not included: OpenCode's package, which arrives with issue 0038 R4 or issue 0043 U4; any behavior change.

### Decision

- 2026-12-21 (owner: "Um pacote por agente") one package per harness behind a shared agent port (ADR 0016). Not taken: a folder per harness inside the plugin with a boundary rule; one Herdr plugin per harness.
- 2026-12-21 (session, cheap) the move runs after the slices in flight that edit the Claude Code adapter or its tests (issue 0057 S1, issue 0038 C25), and before issue 0057 S2, issue 0043 U2 and issue 0054 S1, which then work in the new packages.

### Acceptance

- A1: The chat, the sub-agents, the request cards and the usage reader behave as before: every agents plugin test passes, and each mod's bundle draws the same tree, compared minified.
- A2: Each harness package's tests and typecheck run alone and pass.
- A3: No harness imports another harness, a plugin, `herdr` or `gpui-kit` (cruiser rules `agent-knows-no-other-agent`, `agent-knows-no-host-and-no-plugin`).

### Plan

- S1: the port and the two harness packages hold the code and tests of today's adapters and port; the plugin reaches them through `exports`; the follow and helper types the adapters used come from the port (A1, A2). Proof: each new package's tests and typecheck, the agents plugin's tests and typecheck, the bundles compared minified, `npm run arch`. | files: src/agents/** (create), src/plugins/agents/src/{adapters,port}/** (moved), src/plugins/agents/tests/adapters/** (moved), src/plugins/agents/src/{bind,chat,chat-view,follow,helper,reader,usage}/** (imports only), src/plugins/agents/package.json, package.json, package-lock.json, tsconfig.base.json | after: issue 0057 S1, issue 0038 C25
- S2: the cruiser rules for the agent packages, each fired by a planted violation (A3). Proof: `npm run arch` exits 0; one planted import per rule is reported. | files: .dependency-cruiser.cjs, .dependency-cruiser-known-violations.json | after: S1
