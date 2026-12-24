---
type: ADR
title: Optional plugins live self-contained in the repository
description: Optional plugins such as the editor live self-contained under plugins/, installed by the one bin/install, with their history merged in.
owner: Evaldo Klock
status: Accepted
timestamp: 2026-11-02T13:32:02Z
---

# 0003. Optional plugins live self-contained in the repository

## Context

The editor pane and the my-files tree live in their own repository, herdr-editor (5 commits, no remote, TypeScript built by `tsc`, its build output ignored by git). The owner asked on 2026-11-02 for one repository: "quero sim que o workspaces venha com opção de plugins dentro dele. onde vamos colocar o editor.. não quero dois separados". Herdr refuses a mod import that resolves outside the mod's own folder ([ADR 0002](0002-one-mod-folder-with-a-role-per-block.md)), so the editor and my-files stay separate mod folders whatever the layout, and my-files only makes sense with the editor: its file click opens an editor pane, and it reads the editor's `shared("editor.claims")`.

## Decision

We will keep each optional plugin self-contained under `plugins/<name>/`, with its own `package.json`, sources, tests, build and `mods/` folders; the first is `plugins/editor/`, holding the `editor` and `my-files` mods. The `workspaces` mod is the plugin `plugins/workspaces/`, built into `build/workspaces/mods/workspaces/` like the others and installed as `mods/workspaces`; the repository has no root `mods/` folder. One `bin/install <app home>` installs `workspaces` and every plugin by default, building the workspaces plugin first and each other plugin before copying its mods; `--without <plugin>` skips one. herdr-editor's history comes in without a rewrite: in a fresh clone, one commit moves every file under `plugins/editor/` with `git mv`, and herdr-workspaces merges that clone with `--allow-unrelated-histories`. Since 2026-12-17 the plugins' build entry points (`bin/emit`, `bin/install-files`) stay in each plugin but pass their own lists to shared root helpers under `bin/plugin/`, so a plugin builds and installs from a checkout or the npm package, not from its folder copied alone (issue 0038, found when chat and usage moved into `plugins/agents`, ADR 0010); since 2026-12-21 Herdr's typings are copied once into the root `types/` by `bin/plugin/copy-types`, which no plugin wraps (issue 0051).

Rejected: separate repositories with one install command. It keeps each toolchain apart, but the owner does not want two repositories (2026-11-02).

Rejected: every mod flat in the root `mods/`, TypeScript sources in a root `src/`, one `package.json`. One toolchain and one test command, but it brings a build into a repository that has none, retires ADR 0002's single-folder check, and scatters the moved history over new paths.

## Consequences

**Easier / gained:**
- One repository and one install for the switcher, the editor and my-files.
- The editor keeps its `tsc` build, tests and coverage as they are; `workspaces` is built the same way, with its own `tsc` check and tests.
- `git log --follow` and blame reach herdr-editor's commits through the one rename commit.

**Harder / accepted trade-offs:**
- One `package.json` per plugin (npm workspaces at the root); `npm test` and `npm run test:heavy` at the root run every suite.
- `bin/install` needs Node and the plugins' dev dependencies to build `plugins/workspaces` and, unless skipped, `plugins/editor`.
- herdr-workspaces is public on GitHub under the Apache License 2.0 (MIT until 2026-12-20): the editor's code is published under that license, with the file icons' own license file kept beside them.
- The owner's `~/.config/herdr-app/mods/editor`, today a link into herdr-editor, is replaced by a copy at the next install.

**Follow-ups:**
- [Issue 0004](../issues/0004-editor-plugin-moved-into-the-repository.md): the move and the install.

## Verification

**Implementation impact:** `plugins/editor/`, `package.json`, `bin/install`, `bin/install.test.js`, README.

**Verification criteria:** `mods/` holds only `workspaces`; `git log --follow plugins/editor/src/editor/main.ts` lists herdr-editor's commits that touched that file (`--follow` takes one file, never a folder); `bin/install <scratch home>` installs `workspaces`, `editor` and `my-files`, and `bin/install --without editor <scratch home>` installs only `workspaces` with the Files block on `files`.