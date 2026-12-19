---
type: Issue
title: The TypeScript plugins compile into build outside their sources
description: The TypeScript plugins write their compiled mods into a build folder outside their sources, read by install, pack and release.
status: open
timestamp: 2026-12-17T18:33:02Z
---

## 0046. The TypeScript plugins compile into build outside their sources

## What / Why

The editor and agents plugins are TypeScript, and `tsc` writes their JavaScript into each plugin's own `mods/<mod>/` folders, beside the tracked `mod.json`, `main.js` and icons (`plugins/agents/tsconfig.json` `outDir: mods/chat`, the same in every plugin tsconfig). Git ignores those files, but they show in the editor's tree next to the sources, and any local build, test run or agent leaves them there. The owner (2026-12-17): "o build tá gerando coisas no código em ts.. não deveria.. só deveria ocorrer isso realmente no build/release".

### Scope

- Every plugin tsconfig writes into one ignored `build/` folder at the repository root, outside `plugins/` (for example `build/agents/mods/chat/…`), and nothing compiled is written under `plugins/`.
- The installers, `npm pack` (package.json `files` and `prepack`) and the release workflow read the compiled mods from `build/`, together with each mod's tracked `mod.json`, `main.js` and assets from the plugin.
- Tests keep running from the TypeScript sources with no build.

### Decision

- 2026-12-17 owner: the TypeScript plugins compile into a `build/` folder outside their sources, read by the install, the pack and the release. Not taken: compiling only into a temporary folder during install and release; keeping the output beside the sources.
- 2026-12-17 session: the package ships the mods and the reader helper under `build/<plugin>/mods/…` and `build/agents/helper/…` instead of `plugins/…`; the only reader of those paths is the package's own `bin/install`, and keeping the old ones would need a second install mode.
- 2026-12-17 session: `bin/plugin/assemble` copies each mod's hand-written files into `build/` chosen by name (not by git), so it also runs where there is no `.git`.
- 2026-12-17 session: the plugins' `.gitignore` keep the old compiled-file lines, so a checkout that still holds output from earlier builds does not see it as untracked.
- Follow-up, not in S1: a compiled file whose source is renamed or removed stays in `build/` until the folder is deleted, as it did under `mods/` before; cleaning `build/<plugin>` before `tsc` would remove it. Release runs on a fresh checkout and is not affected.

### Acceptance

- A1: After `npm run build` in either plugin, `git status --short --ignored plugins` lists no compiled `.js` under `plugins/`, and the compiled mods are under `build/`.
- A2: `bin/install` into a scratch app home installs the same files as before, byte for byte, read from `build/` and the plugins' tracked files.
- A3: The packed tarball holds the same mod files as before, byte for byte, with `plugins/<plugin>/mods/` mapped to `build/<plugin>/mods/` and `plugins/agents/helper/dist/` to `build/agents/helper/`.

### Plan

- S1: the plugins' tsconfigs, emit and install scripts, package.json and release.yml move to `build/` | files: plugins/editor/tsconfig*.json, plugins/agents/tsconfig*.json, bin/plugin/, plugins/editor/bin/, plugins/agents/bin/, bin/install, package.json, .gitignore, plugins/*/.gitignore, .github/workflows/release.yml, bin/*.test.js | after: issue 0038 H1b committed
