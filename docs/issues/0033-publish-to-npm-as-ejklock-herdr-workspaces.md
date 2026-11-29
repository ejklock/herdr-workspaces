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

### Acceptance

- [ ] `npm pack --dry-run` lists the workspaces mod, the layout, both installers and the built editor mods, and no `*.test.js`, `*.d.ts`, `jsconfig.json` or editor sources.
- [ ] The packed tarball, run with `npx`, installs every mod and the layout into a scratch app home.
- [ ] `bin/install` from a checkout still builds the editor; from a copy without `plugins/editor/src` it uses the built output and runs no build.
- [ ] `v0.1.15` exists as a GitHub release and as the npm version `0.1.15`.
