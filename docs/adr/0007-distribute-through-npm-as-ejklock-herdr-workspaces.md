---
type: ADR
title: Distribute through npm as @ejklock/herdr-workspaces
description: Publish the project on npm as the scoped package @ejklock/herdr-workspaces beside the GitHub releases, with the editor plugin built at publish.
owner: Evaldo Klock
status: Accepted
timestamp: 2026-11-29T20:37:05Z
---

# 0007. Distribute through npm as @ejklock/herdr-workspaces

## Context

Today the project installs only from a clone: `bin/install <app home>`, or through Herdr's layout directory once the repository carries the `herdr-layout` topic. Each release is a git tag and a GitHub release with generated notes. The owner asked on 2026-11-29 to publish the project on npm as well ("acho que tem que publicar no npm isso"). A name on the public registry is hard to take back: npm allows an unpublish only within 72 hours, and a published version number can never be reused.

## Decision

We will publish the project on npm as the scoped package `@ejklock/herdr-workspaces`, beside the GitHub releases. `npx @ejklock/herdr-workspaces <app home>` runs the same `bin/install`. Each release publishes one npm version equal to its tag (`v0.1.15` is `0.1.15`). The package carries the editor plugin already built, so an install needs neither TypeScript nor Herdr's type files.

Rejected: no npm package, only the clone and Herdr's layout directory. Nothing to maintain, but installing needs git and a clone.

Rejected: the unscoped name `herdr-workspaces`. It is shorter, but it takes a global name that a later official Herdr package could expect; the scope ties the package to its owner.

## Consequences


**Easier / gained:**
- An install without git: `npx @ejklock/herdr-workspaces ~/.config/herdr-app`.
- The editor is built once at publish, not on every user's machine.

**Harder / accepted trade-offs:**
- Each release also needs an npm login with 2FA, and the root `package.json` carries a version that must match the tag.
- The publisher's machine must have a Herdr app home with `herdr.d.ts` and `gpui-kit.d.ts`, since the editor build reads them.
- A published version is permanent: a bad one is deprecated and followed by a new version, never replaced.

**Follow-ups:**
- [Issue 0033](../issues/0033-publish-to-npm-as-ejklock-herdr-workspaces.md): the package and the first published version.
- ADR 0008 (2026-12-16) renames the package to `@ejklock/herdr-ade`; the rest of this decision holds under the new name.

## Verification

**Implementation impact:** `package.json`, `bin/install`, a Node launcher in `bin/`, `bin/install.test.js`, README.

**Verification criteria:** `npm pack --dry-run` lists the workspaces mod, the layout, both installers and the built editor mods, and no tests, sources or type files; `npx` of the packed tarball installs every mod into a scratch app home; `npm view @ejklock/herdr-workspaces version` prints the release tag's version.