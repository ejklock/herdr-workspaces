<div align="center">

# Herdr ADE

**Several workspaces in one [Herdr](https://herdr.dev) window, each with its own machine, its agents, an editor, a browser and a chat beside every running agent.**

[![npm](https://img.shields.io/npm/v/@ejklock/herdr-workspaces?color=2e6fe0)](https://www.npmjs.com/package/@ejklock/herdr-workspaces)
[![License: Apache-2.0](https://img.shields.io/badge/license-Apache--2.0-2e6fe0)](LICENSE)
[![Herdr 0.1.21+](https://img.shields.io/badge/Herdr-0.1.21%2B-1d1d20)](https://herdr.dev)

</div>

![The workspaces layout: the Acme workspace active, its spaces with a worktree and a Platform group, agents working, done and waiting, and an agent's change open in the side-by-side diff](preview.png)

```sh
npx @ejklock/herdr-workspaces ~/.config/herdr-app
```

## What you get

- **Workspaces, one per client or project set.** Each has a name, an icon, a color, groups of spaces and its own machine: this computer, a herdr-core, or an SSH host. Switch from the chip at the top of the sidebar, or open a workspace in a window of its own.
- **Every agent in sight.** Agents show as cards with their status, the time in it, their space, machine and branch, across every machine the workspace uses, in two styles: the task with a live line, or activity cards.
- **An editor in the sidebar.** A file tree with icons, the git changes with branches, stashes and a commit graph, a side-by-side diff with syntax colors, and Markdown and image previews.
- **Search and replace across the project**, with ripgrep, on the machine the space lives on.
- **A chat beside each running agent.** Claude Code's conversation as it happens: tool calls, diffs with the changed words marked, images, sub-agents. Steer the running turn or queue the next message from the input card. Terminal or Cards look, in three widths.
- **A browser pane** that drives a separate headless Chrome.

## Screenshots

All from demo data: the fictitious workspaces Acme, Globex and Initech, and stand-in agents.

![Spaces, Files and Changes views, then the diff of a changed file and of a new file](docs/media/views.gif)

![Walking the Acme spaces: an agent working, one done, one waiting for permission, and a worktree](docs/media/agents.gif)

| | |
| --- | --- |
| ![The Changes view with branches, stashes and worktrees, and the split diff with syntax colors and the overview ruler](docs/media/changes-diff.png) | ![A new file shown in one green column marked New file](docs/media/new-file.png) |
| Changes view and split diff | A new file in the diff |
| ![The Files view with an icon for each file type, and the editor](docs/media/files-editor.png) | ![A Markdown file rendered, with a Preview / Source switch](docs/media/markdown.png) |
| Files view and editor | Markdown preview |

## Install

Ask your Herdr agent to add `herdr.dev/layouts/ejklock/workspaces`, or run the package with Node, no clone needed:

```sh
npx @ejklock/herdr-workspaces ~/.config/herdr-app      # run it again to update
```

Then pick **Workspaces** as the layout in Settings. Each part beyond the workspaces mod is a plugin you can leave out: `--without editor`, `--without agents` (the chat and the usage bar) or `--without browser`, repeated as needed.

<details>
<summary>From a clone, and what the installer replaces</summary>

```sh
npm install                      # TypeScript, to build the plugins
bin/install ~/.config/herdr-app
```

The plugins, including the workspaces mod (`src/plugins/workspaces`), are built from a clone into `build/` at the repository root, which git ignores; the npm package ships them built. Each build runs `tsc` against the Herdr type files in the app home (`HERDR_APP_HOME`, else `~/.config/herdr-app`), which `bin/plugin/copy-types` copies into the git-ignored `types/` folder at the repository root, the one copy every package reads (`herdr.d.ts` and `gpui-kit.d.ts`). The workspaces mod's sources are TypeScript, checked by `tsc` against those files like the other plugins'; the build bundles them into one `main.js`. The install keeps a plugin's build when nothing it is built from is newer than it, and runs `npm run build` otherwise: no file under the plugin's `src/`, `mods/` or `bin/` folder, no `package.json` or `tsconfig*.json` of the plugin, no root `package-lock.json`, and no file under the repository's `bin/plugin/` folder.

The installer copies the workspaces mod (built into `build/workspaces/mods/workspaces`, the bundle, the icons and `mod.json`), each plugin's mods and `layouts/Workspaces.json` into the app home, as real files: Herdr draws a mod's icons and reloads its edits only from real files, not links. Herdr picks a rerun up in the open window. Each copy carries a `.installed-from` file naming the project, not the checkout. A rerun replaces a copy made from any checkout of the project, or an earlier link into this repository, and refuses anything else (another folder, a foreign link, a layout file it did not make), checking every target and the source layout before it writes any.

With `--without editor` the sidebar's Files and Changes views use Herdr's own `files` and `changes`, the Search view is left out, and any editor copy already in the app home stays untouched. With `--without agents` the layout has no chat toggle, usage or chat host block, the panes keep Herdr's own `pane` header (with no chat button) instead of the plugin's `pane-header`, the tab bar is Herdr's own `tabs` instead of the plugin's `tab-bar`, Settings > Look leaves out the chat's options, and any `chat`, `chat-view`, `usage`, `pane-header` or `tab-bar` copy stays untouched. With `--without browser` nothing of the browser is built or copied. The tab bar uses the `auto-tabs` mod when the app home has a `mods/auto-tabs` folder at install, whichever plugins are installed; with it, a tab shown as a chat has no icon, title or spinner of its agent.

Coming from the old `herdr-editor` repository: remove its `mods/editor` or `mods/my-files` link or copy from the app home first; the installer refuses them and writes nothing.

</details>

## Settings and keys

Settings > Look lists the layout's own options under "Workspaces options":

| Option | Choices |
| --- | --- |
| Conversation look | Terminal (default), as the agent's terminal draws it; Cards, in rounded cards |
| Chat width | Small (600 px), Medium (default, 960 px), Full (the pane's width) |
| Sub-agents | In the chat (default), above the input card; In place of the pane, with no input card and the list at the foot |
| Tool calls | Automatic (default): open while the agent works, folded under "Worked for…" once done; Open: every group stays open and in sight; Closed: each group is one line until clicked |
| Enter while the agent works | Steer (default): the message goes into the running turn at once; Queue: it waits for the turn to end. Cmd+Enter on macOS, Ctrl+Enter elsewhere, does the other |
| Agent cards | Task and live line (default); Activity cards. The card style row of the sidebar's Agents menu opens Settings > Look here |

The installer never writes `keys.json`. Three bindings worth adding:

```json
"cmd-n": "workspaces.new-space",
"cmd-shift-f": "workspaces.focus-space",
"ctrl-;": "chat.toggle"
```

The first makes a new space on the active workspace's core; the second puts the shown space in focus and brings every space back; the third turns the focused terminal into its chat and back (in the `global` section).

## Requirements

- The Herdr app 0.1.21 or later.
- `git` on each space's machine, for the branch marks, and `rg` (ripgrep) for project search.
- `hc` to attach other cores or SSH hosts as machines (optional). A core is made outside the app with `hc machine add --via 'sh -c' --name <workspace> --session <workspace>`.

## What it runs, reads and writes

Herdr warns before installing a mod that reaches the network, runs programs or reads files outside its folder. Nothing here makes a network request apart from the browser pane, which loads the pages you open. In short: the workspaces mod runs `git` and `hc`, reads and writes one store file and opens new windows on request; the chat runs a small reader on the agent's machine that reads only that agent's session and transcript files, never writing them; the usage bar reads one snapshot file per agent. Each part lists every command and file in its own README: [chat and usage](src/plugins/agents/README.md), [editor](src/plugins/editor/README.md), [browser](src/plugins/browser/README.md).

<details>
<summary>The workspaces mod, command by command</summary>

- Runs `git` through `exec` (`status --porcelain=v2 --branch`, `rev-parse --show-toplevel`, `rev-parse --git-common-dir`) in each space's folder, on the space's machine (`src/adapters/spaces.ts`, `src/roles/menu.ts`).
- Runs `hc machine ls --json` every 15 seconds while the list of spaces is on screen, to list attached machines (`src/adapters/spaces.ts`), and once when the workspace dialog opens, to list the cores to pick (`src/roles/dialog.ts`).
- Reads and writes `<store home>/workspaces/workspaces.json` (creating the folder), where the store home is the absolute path in the shared key `workspaces.home` when set, else this window's app home, and watches that folder for changes by other windows.
- Appends a line for each deferred-command warning to `<app home>/logs/workspaces.log`, keeping the last 200 lines: it reads the file and writes it back whole, with one 5 second deadline for each line, shared by its read, its write and its retry and waited on the sleep of the first long-lived view to start (no program is run for it; a popup's warning has no deadline until one has started), and at most 8 warnings waiting (`src/adapters/host.ts`, over the writer in `@herdr-ade/kernel`). The editor's diff pane keeps the same kind of log in its own file, `<app home>/logs/editor.log`, written by the same writer and only when its loop warns of a deferred command (`src/plugins/editor/src/mods/editor-diff/main.ts`); the editor pane, the file tree, the search and the changes list write their loop's warnings to the same file (`src/plugins/editor/src/mods/editor/main.ts`, `editor-files/main.ts`, `editor-search/main.ts` and `editor-changes/main.ts`); the pane's sleep gives each line its deadline. The browser pane keeps the same kind of log in `<app home>/logs/browser.log` the same way, with the deadline on its own view's sleep (`src/plugins/browser/src/adapters/log.ts`, over the same writer).
- Runs `git rev-parse` while a project is in focus, on each space's machine, once in each folder where the project or a space with an agent is, to tell which spaces are at the project's repository, as its worktrees are; a folder that could not be asked about is asked again after a minute. For an agent shown as a chat it runs `hc get <terminal> --json` first, each time the agent becomes a chat or the focus starts, to know the folder (`src/adapters/repo.ts`).
- Watches the git folder of each local repository a space is in, to refresh the branch and ahead/behind marks.
- Opens a workspace in a new window when "Open in new window" is chosen in the workspace popup, or one space when it is chosen in the space's menu or in the header in focus (`src/adapters/open-window.ts`): `/usr/bin/find` on the main home's `mods/` for the installed mods, `/bin/test -e` on the optional sources, `/usr/bin/nc` on the window's socket to tell whether it already runs and again, once a second, until the new window answers or the 15 s deadline (`OPEN_DEADLINE_MS`) passes (the wait between those probes is the sleep of the chrome view that started last (brand, header or footer, which open and close together), so `/bin/sleep` runs only when that view has not started or its sleep fails), `/bin/mkdir -p`, `/bin/rm -rf` on the window's earlier `mods/my-files`, `mods/my-changes` and `mods/my-diff`, `/bin/rm -f` on the window's earlier `layouts/workspaces.json`, `/usr/bin/rsync -aL --delete` and `/bin/cp -f` into `~/.config/herdr-app-windows/<id>/` only (`_<space id>/` for a space), then `/usr/bin/open -n -b dev.herdr.app --env HERDR_APP_HOME=<that folder>`. It mirrors from the main home every folder under `mods/` (but hidden ones and the three earlier ones it removes), each without its own hidden folders, the chat's helper `helpers/reader-helper/`, `layouts/Workspaces.json`, the layout clicks folder `layouts/.state/`, `keys.json`, `settings.json` and `themes/` (those that exist), and writes the window's `shared.json` (`layout`, `workspaces.active`, `workspaces.home`, `workspaces.focus-first` or, for a space, `workspaces.window-space`, and this window's `chat.panes` and `editor.last-files` added to its own, plus `frame.welcomed` copied from the main home's `shared.json` when it holds a value, keeping its other keys), so the window opens with the main window's theme and panels and without the welcome. It never writes in the main home. A failed step shows as a notification naming it and stops the open, except the copy of the helper or of a mod other than `workspaces`: the notification names it and the window opens.
- Uses the shared state keys `workspaces.active`, `workspaces.home` (read only), `workspaces.focus-first` (set in a new workspace window, cleared once the first space is selected), `workspaces.window-space` (set in a new window of one space, cleared once that space is in focus), `workspaces.project-focus` (true while the window shows one project at a time), `workspaces.space-repos` (the repository of the project in focus and of each space with an agent, looked up while one is in focus), `editor.last-files` (read only: the file each space last opened in the editor) and `workspaces.store`, and, as the shipped mods do, `space.colors`, `agents.sort`, `sidebar.width`, `sidebar.collapsed` and the `localStorage` keys `machines.folded` (one entry per machine header and section, so folding it under one group leaves it open under the others), `groups.folded`, `changed` and `pins`.
- Draws icons from its own folder and from the shipped `mods/workspace-chrome/` folder.

</details>

<details>
<summary>The workspaces mod, feature by feature</summary>

- **Workspaces.** A name, an icon (ten to choose from), a color (six) and a core; create, edit and delete them from the workspace chip. The spaces list and the agents list both show only the active workspace; Default is this computer's spaces. Each window keeps its own active workspace, and the store is one JSON file shared by every window of the app home.
- **A workspace is its core.** Pick any attached machine, an SSH one included, in the Core row of the create/edit dialog; each core belongs to one workspace, and the dialog never creates one. The workspace lists every space of its core. A workspace with no core shows "Choose this workspace's core in Edit". A space on another machine that no workspace names sits under a header for that machine, and its right-click menu has "Move to workspace…".
- **New spaces.** A new space is made on the active workspace's core ("+", Cmd+N with the binding above, or "New space"; in a workspace with no core they open Edit instead). "New space from folder…" makes it in a chosen folder: the system folder picker on this computer or a `sh -c` core, and on an SSH core a chooser that lists that machine's folders from its home, takes a typed absolute or `~` path and has a "Show hidden" toggle.
- **Groups.** Each workspace, and Default, can hold named groups of its spaces, one level deep. Spaces in no group come first, then each group under a header with a chevron that folds it. A worktree belongs to its main checkout's group and moves with it. A space's right-click menu has "Move to group…"; dragging a space onto a group's header or a row in it moves it there, and onto a row in no group takes it out. A group header's menu has Rename and Delete (its spaces stay, in no group).
- **Space cards.** Each space is a two-line card: its badge in its color, its name and a mark when an agent in it needs you or is done; then its machine, the base name of its first terminal's folder and that folder's git branch with commits ahead and behind. A worktree's card sits under its checkout's with a branch icon. The narrow rail keeps one numbered line per space.
- **Agent cards.** Each running agent is a card, grouped by status (Needs you, Done, Working, Idle); a click focuses it. The Agents section's menu sets the sort; the card style is the "Agent cards" option in Settings > Look, kept with or without the agents plugin, which the menu's card style row opens (a Herdr older than 0.1.21 has no layout options and draws the default). "Task and live line" (the default): text lines and no status icon. The task's title leads, on up to two lines; the live line (the agent's own title, else the tab's detail, else the status word) starts with the status (three dots pulsing while the agent works, a question mark while it waits for you, a check once it is done, a hollow dot while idle) and ends with the agent's logo (its monogram when the program has no icon) and the time in its status, which Chat, Terminal and Pin replace on hover; then a line names the space and the machine, and one more the branch when there is one, both in the terminal's monospaced face. A title or live line that only names the agent's program is left out, since the logo says it. "Activity cards": a card in soft relief with the status in a pill, the live line in a monospace well, a footer with the space, the time and the machine, the branch on a line of its own when there is one, and a thin bar that runs while the agent works.
- **Unplaced terminals.** Default lists, under "Unplaced", the live terminals no space holds on any core (a terminal parked behind a chat pane that a chat toggle opened is left out, since its chat pane stands in for it, also while its machine is away), each with a `+` that adds it to the space that works in its folder or nearest to it, else to the shown one, and names that space in its tooltip, and an `x` that closes it; a placed terminal's pane menu offers "Remove from space".
- **One window per workspace.** "Open in new window" in the workspace popup opens the active workspace in its own Herdr window, with its own home `~/.config/herdr-app-windows/<workspace id>` reused on every open; a window already running gets a notification instead.
- **One project at a time.** "Focus on this space", in a space's menu, the icon on its card under the pointer, or the same icon beside the "+" of Spaces for the space on screen, turns the sidebar into that project's own: its files, changes and search, and under them only its agents, with a "+" for a new one. The agents of its worktrees, and of any other space at the same repository, are listed with them: the last line of a card says the branch, or the space for one of another space whose branch is not known, and a click shows that space. Its terminals are the tabs. The project's name opens the list of projects, to change without leaving: each with its badge, its branch and how many of its agents wait for you, are done and work, the ones that wait for you first. Type to filter by name or branch; Enter goes to the marked one. The chip at its right brings every space back. When an agent of another project needs you, the bottom of the sidebar says so and a click goes there. Coming from another space, the file last open in the project comes back with it, in its pane or in a tab of its own; the space already on screen keeps what it shows, such as a chat. "Open in new window", in the space's menu or left of the chip, gives the project a Herdr window of its own, in focus from the start, with the agents shown as chats and the last file it had here; its home, `~/.config/herdr-app-windows/_<space id>`, is reused on every open, and a project already open gets a notification instead. Each window has its own focus, and it outlives a restart.
- **The header row.** The workspace chip on the left and the Spaces, Files, Changes and Search icons on the right; the Files and Changes buttons Herdr's own tab bar has are hidden while the layout is shown, and the agents plugin's has none. The status bar names this computer "default".

</details>

## Inspirations and credits

Fair warning: I'm far more at home in the backend than the frontend, so making this look presentable took the products below as inspiration and a good deal of AI assistance.

- **[Herdr](https://herdr.dev)**, the app this runs in. The workspaces mod and its layout started from Herdr 0.1.9's shipped mods (`spaces`, `agents`, `menu`, `workspace-chrome`, `workspace-status`, `prompt` and the `main` layout).
- **[Heeler](https://github.com/ZingerLittleBee/Heeler)** (Apache-2.0): the chat beside a terminal agent, read from the agent's own files; which transcript lines make the conversation; the input card's layout; the sub-agents strip; the question cards to come.
- **[t3code](https://github.com/pingdotgg/t3code)** (MIT): the agent cards in the sidebar, the chat's Cards look, the folded "Worked for" turn, and keeping a long thread pinned to its newest rows.
- **[oh-my-zsh](https://github.com/ohmyzsh/ohmyzsh)**'s robbyrussell theme (MIT): the look of the prompt line in the chat's input card.
- **[Apache Maka](https://github.com/apache/maka)** (Apache-2.0): the study behind the chat's coming turn and wait states; no code is taken from it.
- **[claude-usage-mod](https://github.com/ejklock/claude-usage-mod)**, my own Claude Code mod: the parts of the usage bar (prompt cache, tokens, cost, rate limits).

Each of these lent an idea, a look or a behavior; none of their code is copied, except the third-party files below, which keep their licenses.

| Files | From | License |
| --- | --- | --- |
| The icons of every mod | [Lucide](https://lucide.dev) | ISC |
| File type icons in the Files view | [Material Icon Theme](https://github.com/material-extensions/vscode-material-icon-theme), herdr file icons | MIT, Apache-2.0 |
| Syntax colors in the diff | [highlight.js](https://highlightjs.org) | BSD-3-Clause |
| ripgrep result parsing and the commit graph's lanes | [Visual Studio Code](https://github.com/microsoft/vscode) | MIT |

## License

[Apache-2.0](LICENSE). See [NOTICE](NOTICE) for the third-party files and where their licenses sit. Developing or releasing: [CONTRIBUTING.md](CONTRIBUTING.md).
