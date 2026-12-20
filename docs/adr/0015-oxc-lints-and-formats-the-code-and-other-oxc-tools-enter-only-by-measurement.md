---
type: ADR
title: Oxc lints and formats the code, and other Oxc tools enter only by measurement
description: oxlint and oxfmt, pinned, from one root config each; tsc stays the type checker; Rolldown or a minifier only after a measurement.
owner: Evaldo Klock
status: Accepted
timestamp: 2026-12-20T20:30:48Z
---

# 0015. Oxc lints and formats the code, and other Oxc tools enter only by measurement

## Context

The repository has no JavaScript or TypeScript linter config and no formatter: only `.jscpd.json`. The gate runs its own ESLint checks (`typed-eslint`: the `no-unsafe-*` family, `no-explicit-any`, `consistent-type-assertions`, `switch-exhaustiveness-check`; `canonical-eslint`: `max-params`, `no-console`, `explicit-module-boundary-types`), `knip`, `jscpd`, `crap`, comment checks and `tsconfig-flags`, and no formatter. Parallel coders in separate worktrees would each lay out code their own way. The owner chose on 2026-12-20 to adopt the Oxc linter and formatter and to use other Oxc tools where they are useful. On that date npm has oxlint 1.98.0, oxfmt 0.83.0 (before 1.0), oxc-parser, oxc-transform and oxc-minify 0.163.0, oxc-resolver 11.25.0, Rolldown 1.5.1 and tsdown 0.23.11. The build uses esbuild 0.28.2 and acorn 8.19.2 in `bin/plugin/bundle.mjs`.

## Decision

We will lint with oxlint and format with oxfmt, each from one root config and pinned to an exact version.

- `.oxlintrc.json`: the plugins `typescript`, `import`, `unicorn`, `promise` and `oxc`; the `correctness` category as errors, `suspicious` and `perf` as warnings until their count is zero. It keeps what one file shows by itself. Every rule the gate owns and every rule the cruiser owns ([ADR 0014](0014-architecture-boundaries-are-dependency-cruiser-rules-run-through-the-gate.md)) is off, so a finding has one owner.
- Type-aware mode stays off: the gate's `typed-eslint` owns those rules, it needs Herdr's typings from an app home, and its page calls its coverage incomplete. The promise rules it would add (`no-floating-promises`, `no-misused-promises`, `await-thenable`) are a later slice, local only, measured first.
- `.oxfmtrc.json`: the defaults, which match the code, with the line width the owner picks (140 rewraps the fewest of today's lines: 2.9% are longer). The first pass formats code only; records, layouts, `mod.json`, Markdown and YAML are ignored.
- Root scripts `lint`, `fmt` and `fmt:check`, and one CI job. No per-package scripts: both tools cover the tree in one run, and a slice is checked by passing its path.
- The whole-tree format pass is one commit with nothing else in it, listed in `.git-blame-ignore-revs`, run alone after the folder move and before any parallel work. An oxfmt upgrade is its own pass.
- `tsc` stays the type checker. Another Oxc tool enters the build only after a measurement, as its own slice: Rolldown in place of esbuild if the chat-view bundle shrinks by a margin the owner sets; a minifier if a pane opens visibly sooner.

Rejected: ESLint with Prettier. The gate already runs its ESLint rules; a project config would add a slower second copy of the same engine.

Rejected: Biome. One tool for both, but the owner chose Oxc, whose formatter follows Prettier's output.

Rejected now: oxc-parser in place of acorn (the shim edits Effect's files by position; one parse of one dependency is not slow), oxc-transform and isolated declarations (no package emits output once every mod is bundled), oxc-resolver as a direct dependency (the bundler and the cruiser resolve by themselves), tsdown (no library is published), oxlint's `--type-check` in place of `tsc`.

## Consequences

**Easier / gained:**
- A coder's diff holds only its change.
- Lint in CI needs no app home.

**Harder / accepted trade-offs:**
- Two more dev dependencies with one native package per platform; oxfmt is before 1.0 and may change its output between versions.
- A second linter beside the gate's: when the gate gains a rule, the same rule goes off here.
- One commit rewrites most source files; open branches must land or rebase first.

**Follow-ups:**
- Issue 0052: the configs, the scripts, the pass, and the two measurement slices.

## Verification

**Implementation impact:** `package.json`, `package-lock.json`, `.oxlintrc.json`, `.oxfmtrc.json`, `.git-blame-ignore-revs`, `.github/workflows/ci.yml`, every formatted source file.

**Verification criteria:**
- `npm run fmt:check` and `npm run lint` exit 0 in CI.
- The mod bundles built before and after the format commit are byte-identical.
- `bin/lockfile.test.js` passes with the new native packages.
- No rule appears both in `.oxlintrc.json` as on and in the gate's owned rule list (`se-gates describe --rules`).
