---
type: ADR
title: Architecture boundaries are dependency-cruiser rules run through the gate
description: The import boundaries are one dependency-cruiser rule set at the repository root, run through the gate, with a baseline that only shrinks.
owner: Evaldo Klock
status: Accepted
timestamp: 2026-12-20T20:30:48Z
---

# 0014. Architecture boundaries are dependency-cruiser rules run through the gate

## Context

[ADR 0006](0006-arms-isolated-around-a-pure-kernel-with-injected-ports.md) enforces its import rules with a Node test per plugin (`plugins/editor/tests/imports.test.ts`, `plugins/browser/tests/imports.test.ts`): each parses imports with a regular expression and keeps a hand-written list of the files that may import Herdr. The agents plugin and the sidebar have no such test, and no rule crosses plugins. The gate has a `deps-cruiser` check that is opt-in: it runs when the gate's working directory holds a `.dependency-cruiser.{js,cjs,mjs,json}`, cruising the first of `src`, `lib`, `app`, `source` found there, and passing `--ignore-known` when `.dependency-cruiser-known-violations.json` exists (read from `se-gates` 1.22.0). [ADR 0012](0012-views-are-programs-with-a-pure-update-run-by-one-loop-per-mod.md) and [ADR 0013](0013-code-lives-under-a-root-src-as-private-workspace-packages-reached-through-their-exports.md) add boundaries that need one enforcer.

## Decision

We will state the architecture boundaries as dependency-cruiser rules in one `.dependency-cruiser.cjs` at the repository root, run through the gate.

- The rules, each named for its intent: no cycles; pure code (a kernel, a port contract, a program's update) reaches no host, kit, Effect, adapter, entry or loop; a view builds elements only; an update does not import a view; Herdr is imported only by adapters, mod entries and the loop; kit values only in views and the loop; Effect only in adapters; adapters are wired only by entries; entries are roots; the look is a leaf; the shared kernel depends on nothing; a core package names no plugin; no plugin imports another; a core package is reached only through its exports; folders are reached through `#` aliases; shipped code imports no test.
- Tests are exempt from the layer rules and bound by two: no cross-plugin import, and other packages only through their exports.
- Existing violations are listed once in `.dependency-cruiser-known-violations.json`, which only shrinks; a migration slice ends with no entry left under its folder.
- The arch gate runs from the repository root, which gets its own `se-gates.config.json`. Until the gate's image can be pulled where CI runs, the same file is run by a pinned `dependency-cruiser` dev dependency through `npm run arch`.
- oxlint keeps off every rule that overlaps these (`import/no-cycle`, `no-restricted-imports`).

This amends ADR 0006's Verification: the import-rule tests are retired in the slice where these rules cover what they assert.

Rejected: keeping the Node tests and adding one per plugin. Four hand-written parsers and allow-lists, none able to see across plugins.

Rejected: oxlint or ESLint import rules for boundaries. They judge one file's imports by name and cannot follow a resolved path, a workspace link or a cycle.

Rejected: the gate's `policy` check (Rego over the dependency graph). It needs the same graph and a second language for the same rules.

## Consequences

**Easier / gained:**
- One rule set for every package, with the fix written in each rule's comment.
- A boundary violation fails before review.

**Harder / accepted trade-offs:**
- dependency-cruiser has no host install in the gate; it runs in the gate's pinned arch image (dependency-cruiser 18.1.0), which `se-gates check --gate arch` pulls by digest and ran on this machine on 2026-12-20 (`se-gates arch doctor` still names a `:latest` tag as missing, which does not matter). With `--runtime host` or no Docker the check is skipped and the run ends unverified (exit 3), never green; whether CI can pull the image is checked with the first arch job.
- A rule whose pattern matches nothing is silent, so each rule needs a planted violation once.
- The baseline is a shared file: the session regenerates it after each wave, no coder edits it.

**Follow-ups:**
- Issue 0052: the config, the baseline, the root gate config and the CI job.

## Verification

**Implementation impact:** `.dependency-cruiser.cjs`, `.dependency-cruiser-known-violations.json`, `se-gates.config.json`, `.github/workflows/ci.yml`, `package.json`; later the two `imports.test.ts` files.

**Verification criteria:**
- `npm run arch` and `se-gates check --gate arch` at the root report no error-severity finding.
- For each rule, a planted violation produces that rule's finding (run once, output recorded in the issue).
- The baseline's entry count never rises between waves.
