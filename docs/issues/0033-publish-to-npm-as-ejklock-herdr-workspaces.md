---
type: Issue
title: Publish to npm as @ejklock/herdr-workspaces
description: Package the project for npm as @ejklock/herdr-workspaces, runnable with npx, and release v0.1.15 on GitHub and npm.
status: in-progress
timestamp: 2026-11-29T20:37:05Z
---

## 0033. Publish to npm as @ejklock/herdr-workspaces

## 0033. Publish to npm as @ejklock/herdr-workspaces

## What / Why

The project installs only from a clone. The owner asked on 2026-11-29 to publish it on npm and to release through `gh`. See [ADR 0007](/adr/0007-distribute-through-npm-as-ejklock-herdr-workspaces.md).

### Scope

The root `package.json` (name, version, `bin`, `files`, `prepack`), a Node launcher that runs `bin/install` from the package folder, `bin/install` building the editor only from a checkout, tests, README. Release `v0.1.15` on GitHub and npm.

### Decision


- The owner chose on 2026-11-29 the scoped name `@ejklock/herdr-workspaces`. Not taken: no npm package; the unscoped `herdr-workspaces`.
- Cheap choice: the package ships the editor mods already built, by a `prepack` script; `bin/install` builds the editor only when `plugins/editor/src` exists, which is true in a checkout and false in the package. Not taken: building at install, which would need TypeScript and Herdr's type files on every user's machine.
- Cheap choice: npm's bin link is a symlink, so `bin/install`'s `dirname "$0"` would name `node_modules/.bin`; a Node launcher resolves the package folder and runs `sh bin/install` with the same arguments and exit code.
- Cheap choice: the npm version equals the release tag without the `v`, starting at `0.1.15`.

- The owner chose on 2026-11-29 to release through a `release.yml` workflow like `@ejklock/living-docs`: a `vX.Y.Z` tag checks the version, runs the tests, creates the GitHub release and stages the npm version through trusted publishing (OIDC, no token), approved by the owner with 2FA. The runner has no Herdr app home, so the workflow emits the editor with `tsc --noCheck`, whose JS matched the full build byte for byte on all 34 files (`cmp`, 2026-11-29); type checking stays local, before the merge. Not taken: the workflow only testing and creating the GitHub release, with `npm publish` kept on the owner's machine; committing Herdr's type files so CI runs the full build (reverses issue 0005's decision).

### Acceptance


- [x] `npm pack --dry-run` lists the workspaces mod, the layout, both installers and the built editor mods, and no `*.test.js`, `*.d.ts`, `jsconfig.json` or editor sources (`bin/package.test.js`).
- [x] The packed tarball, run with `npx`, installs every mod and the layout into a scratch app home (PR #33).
- [x] `bin/install` from a checkout still builds the editor; from a copy without `plugins/editor/src` it uses the built output and runs no build (`bin/install.test.js`).
- [x] `v0.1.15` exists as a GitHub release (tag on `d9e5b0e`).
- [x] `v0.1.15` exists as the npm version `0.1.15`: `npx @ejklock/herdr-workspaces@0.1.15` from the registry installs every mod into a scratch app home (2026-11-29).
- [x] Without Herdr, `npm test`, `npm run emit -w plugins/editor`, the pack and the `npx` install pass in a clean copy, and the emitted JavaScript matches the full build on all 39 files (`cmp`, 2026-11-29).
- [ ] A tag runs `release.yml` green: a GitHub release and a staged npm version approved by the owner. The `v0.1.16` run failed at `npm ci` on Linux because the lockfile listed only the macOS TypeScript binary; the lockfile now lists every platform, guarded by `bin/lockfile.test.js`, and the job replayed green in a Linux container. `v0.1.16` has no GitHub release and no npm version; `v0.1.17` follows.
