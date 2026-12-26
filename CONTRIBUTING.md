# Contributing

## Development

```sh
npm test                                   # the unit tests of every package: no test may start a program
npm run test:heavy                         # the tests that start one (the installer, git, rg, cargo, a shell), a few minutes
bin/install <scratch app home>
herdr-app check <scratch app home>/mods/workspaces
```

A unit test lives in a package's `tests/` folder (at the root, beside its script in `bin/`), a heavy one in `tests-heavy/` (at the root,
`test/heavy/`). `bin/run-tests.mjs` runs each unit file in a process that has no permission to start another, so a test in the wrong
folder fails with `ERR_ACCESS_DENIED`, and so does one that opens a network port. Both commands work in one package's folder too, and there
`npm test -- --test-name-pattern=<text>` runs only the matching tests. A pull request runs both.

Switch a window to the layout and back:

```sh
herdr-app do layout.switch '{"name":"Workspaces"}'
herdr-app do layout.switch '{"name":"main"}'
```

The end-to-end harness runs the real app in Docker with stand-in agents: `test/agents/README.md`.

Once per clone, `bin/git-hooks/install` points git at the versioned hooks in `bin/git-hooks/`: after a commit or a merge on
`main` in the main checkout they run `codegraph sync -q` in the background, so a local [codegraph](https://github.com/colbymchenry/codegraph)
index (`codegraph init -y`, kept out of git under `.codegraph/`) stays current. Another branch, a worktree, or a clone with no index or no
`codegraph`, skips them.

## Building the plugins

The plugins are TypeScript, so installing them from a clone needs Node and the `typescript` package (`npm install` at the
root of this repository) to build, the workspaces mod included, and the npm package ships the plugins built. The build runs `tsc` against Herdr's type files, which `bin/plugin/copy-types` copies from the app home (`HERDR_APP_HOME`, else `~/.config/herdr-app`) into the git-ignored `types/` folder at the repository root, the one copy every package reads (`herdr.d.ts` and `gpui-kit.d.ts`). The workspaces mod's sources are TypeScript, checked like the other plugins', so a change to Herdr's mod API that breaks the sidebar fails the type check. The install keeps a plugin's build when nothing it is built from is newer than it: no file under the plugin's `src/`, `mods/` or `bin/` folder, no `package.json` or `tsconfig*.json` of the plugin, no root `package-lock.json`, and no file under the repository's `bin/plugin/` folder.
A build writes nothing under `src/plugins/`: each plugin's complete mods (each mod's bundle as its one `main.js`, the licenses of the code it holds, and copies of the tracked `mod.json`, icons and licenses) are assembled in `build/<plugin>/mods/<mod>/` at the root of this repository, which git ignores, and the reader helper's binaries and manifest go to `build/agents/helper/`. The install, `npm pack` and the release read `build/`, and the package ships it under the same `build/` paths.
Its icons keep their own licenses:
`src/plugins/editor/mods/editor-files/LICENSE-herdr-file-icons.txt` (Apache-2.0),
`src/plugins/editor/mods/editor-files/icons/LICENSE-material-icon-theme.txt` (MIT) and, for the buttons and fold arrows
drawn as SVGs, Lucide (ISC), whose license is `LICENSE-lucide.txt` in each editor mod's folder. See `src/plugins/editor/README.md`
for what each mod does.

## Releasing

A release is a `vX.Y.Z` tag, a GitHub release and the npm version `X.Y.Z`. `npm run release -- X.Y.Z` creates the branch `chore/<initials>-release-X.Y.Z` from a clean, up-to-date `main`, sets the version in `package.json` and `package-lock.json`, runs the tests, pushes the branch and opens its pull request with `gh`; it refuses, changing nothing, on a dirty tree, another branch, a `main` that differs from `origin/main`, a version not above the current one or an existing tag. After the pull request merges, `npm run release -- X.Y.Z --tag` tags the merged version on `origin/main` (annotated `vX.Y.Z`), pushes the tag and prints the workflow page and the approval command. `.github/workflows/release.yml` checks the tag against the version, runs the tests, installs the packed package into a scratch app home, creates the GitHub release and stages the version on npm through trusted publishing, to be approved with 2FA (`npm stage approve`, or the Staged Packages tab on npmjs.com). The runner has no Herdr, so it writes the plugins' JavaScript with `npm run emit -w src/plugins/editor`, `npm run emit -w src/plugins/agents` and `npm run emit -w src/plugins/browser` (no type check, same output); the type check runs with the full build, on a machine with Herdr, before the merge.

## The workspaces mod

`src/main.ts` (the mod's entry, `src/mods/workspaces/main.ts`, re-exports it) picks a role from `props().role` (spaces, agents, chrome, status, menu, switcher, dialog, group-dialog, folder-chooser) and delegates
to that role's file in `src/roles/`. A role that draws is a program in `src/ui/<role>/`, and `src/adapters/` holds what runs its commands on the host, among them the one that opens a workspace in a new window (`open-window.ts`). `src/kernel/` holds the pure store logic; `npm test` runs `tests/kernel/` and the other tests.

The store is `<store home>/workspaces/workspaces.json`, where the store home is the app home unless the
shared value `workspaces.home` holds an absolute path; the active workspace of a window is the shared
value `workspaces.active` (absent means Default, this computer's spaces).

A mod's command is written `<mod>.<command>` in `keys.json` (`"cmd-n": "workspaces.new-space"`); Herdr rejects the colon form with `keys.json was not applied: … unknown action`.

## Derived from shipped mods (Herdr 0.1.9)

| File | Derived from |
|---|---|
| `ui/spaces/` | `spaces` |
| `ui/agents/` | `agents` |
| `ui/menu/` | `menu` |
| `ui/chrome/` and the SVGs | `workspace-chrome` |
| `ui/status/` | `workspace-status` |
| `ui/dialog/` | `prompt` (text field) |
| `ui/group-dialog/` | `prompt` (text field) |
| `ui/name-dialog/` (the name entry, store change and frame both dialogs share) | `prompt` (text field) |
| `ui/switcher/` | `menu` (popup) |
| `layouts/Workspaces.json` | `main` |
| `src/plugins/agents/src/pane-header/main.ts` and `src/plugins/agents/mods/pane-header/` (the SVGs) | `pane`, of Herdr 0.1.21 (`cloned_from` in its `mod.json`): the chat button added, and a chat pane named after its agent |
| `src/plugins/agents/src/tab-bar/` and `src/plugins/agents/mods/tab-bar/` | `tabs`, of Herdr 0.1.21 (`cloned_from` in its `mod.json`): a tab whose agent is shown as a chat keeps the agent's icon, title and status; the side panel's buttons left out |

`RECIPE.md` is the brief another agent can build the layout from.
