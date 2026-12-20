# herdr-workspaces: a workspace switcher layout for the Herdr app

A Herdr app layout and mod (`workspaces`) that groups your spaces into workspaces, so one Herdr window stays tidy when you run many AI coding agents across several herdr-core machines. The sidebar lists only the chosen workspace's spaces (Default, this computer's spaces, by default), with a compact workspace chip on the header row at the top of the sidebar, above the spaces list, to pick, create, edit and delete workspaces (name, icon, color, core), and a "Move to workspace…" item in the right-click menu of a space on another machine. The status bar names this computer "default" instead of "This computer". Default also lists, under "Unplaced", the live terminals no space holds on any core (a workspace, those of its own core), each with a `+` that adds it to the shown space (when that space is on the terminal's own machine) and an `x` that closes it; a placed terminal's pane menu offers "Remove from space". Everything is served by one mod folder, `mods/workspaces/`.

![The workspaces layout: the Acme workspace active, its spaces with a worktree and a Platform group, agents working, done and waiting, and an agent's change open in the side-by-side diff](preview.png)

## Features

- Workspaces with a name, an icon (ten to choose from), a color (six) and a core; create, edit and delete them from the workspace chip.
- The spaces list and the agents list both show only the active workspace; Default shows this computer's spaces.
- A workspace is its core: pick any attached machine, an SSH one included, in the Core row of the create/edit dialog (each core belongs to one workspace; the dialog never creates a core). The workspace lists every space of its core.
- Default is this computer's spaces.
- A space on another machine (one no workspace names, such as an SSH host) sits under a header for that machine, and its right-click menu has "Move to workspace…" to list it in a workspace. Spaces of this computer and of a workspace's core have no such item.
- Groups: each workspace, and Default, can hold named groups of its spaces, one level deep. The sidebar lists the spaces in no group first, then each group under a header with a chevron that folds it (the fold is kept in the window's `localStorage`). A worktree row nested under its main checkout belongs to the main checkout's group: its menu and a drag move the main checkout, and the worktrees go with it. In the narrow rail a folded group's spaces are not listed. A space's right-click menu has "Move to group…" with the workspace's groups, "No group" and "New group…"; dragging a space onto a group's header, or onto a row inside a group, moves it there, and dragging it onto a row in no group takes it out. A group header's right-click menu has Rename and Delete. Deleting a group leaves its spaces in no group. Another workspace and Default do not show a workspace's groups. Groups live in the workspace store file (`groups` and `grouped`).
- A workspace with no core shows the row "Choose this workspace's core in Edit", which opens the dialog.
- A core is made outside the app with `hc machine add --via 'sh -c' --name <workspace> --session <workspace>`.
- A new space is made on the active workspace's core. To make Cmd+N do that, set `"cmd-n": "workspaces.new-space"` in your `keys.json` (the mod never edits it; a mod's command is written `<mod>.<command>`, and Herdr rejects the colon form with `keys.json was not applied: … unknown action`). In a workspace with no core, "+", Cmd+N and "New space" open Edit instead, to choose one. The "+" opens a menu with "New space" and "New space from folder…"; the second makes the space in a chosen folder on the active workspace's core (a cancel makes nothing). It is shown for every core. On a core that runs on this computer (Default, or a core whose `hc machine ls` target is `sh -c`) it opens the system folder picker; on an SSH core it opens a folder chooser that lists that machine's folders from its home, takes a typed absolute or `~` path and has a "Show hidden" toggle.
- Agent status (working, blocked, done, idle), sub-agents, a status bar with machine, branch and agent counts.
- The sidebar's Spaces list draws each space as a two-line card: its badge in its color (the first letters of its name's first two words, as its agents' cards show them; a name with no letter or digit shows its first character), its name and a mark when an agent in it needs you or is done; then its machine (This computer by its icon alone, a core or another machine by name), the base name of the folder its first terminal is in and that folder's git branch (main and master included) with commits ahead and behind. A worktree's card sits under its checkout's with a branch icon in place of the badge. A click selects the space and a drag moves it; the narrow rail keeps one numbered line per space.
- The sidebar's Agents list draws each running agent as a card, still grouped by status, and a click focuses the agent. The Agents section's menu (the icon at its right) sets the sort, kept across restarts. The card style is the layout's "Agent cards" option in Settings > Look, which an install keeps with or without the agents plugin; the menu's card style row opens Settings > Look, and a Herdr older than 0.1.21, which has no layout options, draws the default. "Orb and live line" (the default) is a round orb holding the agent's logo, ringed in its status color (the ring turns while the agent works, breathes while it waits for you, and is still when it is done or idle); beside it the task title, the live line (the agent's own title, else the tab's detail, else the status word) and a muted line with the space, the machine (`monitor` for this computer, named "default", `server` for another machine) and the git branch; at the right edge the time in its status ("12s", "4m", "1h 5m", ticking once a second while the window is shown and the list is not the narrow rail), which three small actions replace while the pointer is over the card: Chat (only where the agents plugin is installed), Terminal and Pin. "Activity cards" is a card in soft relief: the logo, the title and the status in a pill, a monospace well with the live line, a footer with the space's badge (its monogram on the space's own color, or the Spaces list's default teal) and name, the time, the machine and the branch, and a thin bar that runs while the agent works. A missing branch or title leaves its slot out. The cards' layout follows [t3code](https://github.com/pingdotgg/t3code)'s agent card; their icons are [Lucide](https://lucide.dev) icons (ISC).
- The workspace store is one JSON file shared by every window of the app home.
- "Open in new window" in the workspace popup opens the active workspace, or Default, in a new Herdr window; the popup closes at once and the window opens from the sidebar header. That window shows the workspace selected with its first listed space focused, and uses this home's workspace store. Each workspace has one window home, `~/.config/herdr-app-windows/<workspace id>` (Default: `_default`), reused on every open. If that window is already running, you get a notification and nothing else happens.
- The sidebar header is one row: the workspace chip on the left and the Spaces, Files and Changes icons on the right, followed by a Search icon when the installed layout has the Search block (in the narrow rail, the workspace icon over the shown view's icon). The chip, each view icon and "Open in new window" show a tooltip on hover. While the layout is shown, the tab bar's Files and Changes buttons are hidden by setting the shared key `workspace.panels` to `[]` (global to the app home).

## Screenshots

All from demo data: the fictitious workspaces Acme, Globex and Initech, and stand-in agents.

The sidebar views (Spaces, Files, Changes), then the diff of a changed file and of a new one:

![Spaces, Files and Changes views, then the diff of a changed file and of a new file](docs/media/views.gif)

Each space shows its agent's status; the agents list keeps every agent of the workspace in sight:

![Walking the Acme spaces: an agent working, one done, one waiting for permission, and a worktree](docs/media/agents.gif)

| | |
| --- | --- |
| ![The Changes view with branches, stashes and worktrees, and the split diff with syntax colors and the overview ruler](docs/media/changes-diff.png) | ![A new file shown in one green column marked New file](docs/media/new-file.png) |
| Changes view and split diff | A new file in the diff |
| ![The Files view with an icon for each file type, and the editor](docs/media/files-editor.png) | ![A Markdown file rendered, with a Preview / Source switch](docs/media/markdown.png) |
| Files view and editor | Markdown preview |
| ![An image file opened as the image](docs/media/image.png) | |
| Image preview | |

## Install

Ask your Herdr agent to add `herdr.dev/layouts/ejklock/workspaces` (the layout is listed there once the repository carries the `herdr-layout` topic). Herdr tells you before adding it that the mod runs programs and reads files outside its folder; see "What it runs, reads and writes".

Or from npm, with Node installed and no clone:

```sh
npx @ejklock/herdr-workspaces ~/.config/herdr-app
```

The package runs the same `bin/install`, takes the same `--without editor`, `--without agents` and `--without browser` flags, and carries every plugin already built, so it needs neither TypeScript nor Herdr's type files. Run it again to update.

Or by hand, from a clone of this repository:

```sh
bin/install ~/.config/herdr-app
```

The script copies `mods/workspaces` (without tests and editor files) and `layouts/Workspaces.json` (replacing an earlier `workspaces.json` it installed) into
the app home; Herdr draws a mod's icons and reloads its edits only from real files, not links. Rerun it
after each change: Herdr picks the edit up in the open window. The copy carries a `.installed-from` file
naming the project (`herdr-workspaces`), not the checkout. The layout's left-sidebar Files, Changes and Search views use the `editor-files`, `editor-changes` and `editor-search` mods when the editor
plugin is installed (the default); with `--without editor` they use Herdr's `files` and `changes` and the Search block is left out. The tab bar uses the `auto-tabs` mod when the app home has a `mods/auto-tabs` folder at install (se-configs installs it; this repository does not ship it) and Herdr's `tabs` otherwise, with or without `--without editor`. A rerun replaces a copy made from any checkout of the project (an earlier marker holding a checkout path counts too) or an earlier link into this repository and refuses anything else (another folder, a foreign
link, a layout file it did not make), checking every target and the source layout before writing any. After updating from an install that used the earlier `workspaces` layout, pick Workspaces once in Settings; this starts Herdr's per-layout clicks (sidebar width, the layout's theme picks) fresh.

## Plugins

`bin/install` also installs the editor plugin from `plugins/editor/` and the agents plugin, which holds the chat and the usage mods, from `plugins/agents/` by default; `--without` names a plugin to skip (`editor`, `agents` or `browser`) and may repeat, as in `bin/install --without editor --without agents <app home>`. With `--without editor` the editor is not built and any editor, `editor-files`, `editor-changes`, `editor-diff` or `editor-search` copy already in the app home
stays untouched (the layout then goes back to Herdr's `files` and `changes`), while the agents plugin is still built. The editor plugin adds:

- `editor`: an editable file editor pane (save, formatters, conflict handling).
- `editor-files`: the file tree in the left sidebar's Files view, whose click opens a file in the editor, with a colored icon for each file type.
- `editor-changes`: the list of changed files in the left sidebar's Changes view, whose click opens the file in `editor-diff`.
- `editor-diff`: a side-by-side diff pane of one file, HEAD against the working tree, or a file shown read-only at a match with the match highlighted.
- `editor-search`: the left sidebar's Search view: it searches the focused space's folder with ripgrep (`rg`, which must be installed on the machine the space lives on) as you type, with match case, whole word and regular expression toggles and include and exclude globs, lists the matches by file, and opens a clicked match in `editor-diff`. With `--without editor` the installed layout has no Search block.

### Agents

`bin/install --without agents <app home>` builds and copies none of the agents plugin's mods, leaves any `chat`, `chat-view` or `usage` copy already in the app home untouched, and writes a layout without the chat button block, the usage block and the chat host block (the chat host is a hidden zero-size copy of the chat view that sends a queued message at the end of the agent's turn when no chat pane is open; the chat panes themselves have no block: the chat button splits the chat view into a tab as a pane). The agents plugin adds the chat and the usage mods.

#### Chat

The chat mods are:

- `chat`: a 28 px button right of the tab bar and the `chat.toggle` command. Either one turns the focused terminal pane into that terminal's chat, in the same place, and a focused chat pane back into its terminal; every other pane of the tab keeps showing its terminal. Turning the chat on parks the terminal (`terminal.park`: its pane goes and it keeps running; Herdr sizes a parked terminal 200 columns by 120 rows until it has a pane again, so a terminal program that redraws itself on a resize, as Pi does, may clear its own history, while a terminal that only printed keeps it) and splits a chat pane off the pane that took its width, swapped to the left when the terminal stood first, so the chat pane has the terminal's place and width; turning it off closes the chat pane and keeps the terminal again in the same way (`terminal.keep`). A terminal alone in its tab gets its chat pane split off before it is parked, and back is kept beside it before it closes, since the tab would otherwise close. The button shows as on while a chat pane has the focus. After the split it focuses the new chat pane, and after the keep the terminal's pane. The block remembers which chat pane it opened for which terminal in its `localStorage` (key `chat-panes`), so the memory outlives a restart of the window; on a chat pane it did not open the toggle does nothing. When a step does not show within 5 s after the terminal was parked or its chat pane closed, the toggle shows a warning naming the step and tries to keep the terminal beside the focused pane again; the warning says whether that landed, and a terminal still without a pane shows under the sidebar's Unplaced list.
- `chat-view`: the chat, drawn in the theme's own colors in the style of [Heeler](https://github.com/ZingerLittleBee/Heeler)'s chat (see `docs/research/0002-heeler-chat-visual-style-mapped-to-gpui-kit.md`). Settings > Look offers its "Conversation look": Terminal (the default, as the agent's terminal draws it) or Cards (tool groups and changes in rounded cards, as [t3code](https://github.com/pingdotgg/t3code) draws them), and its "Chat width": Small (a 600 px column), Medium (the default, 760 px) or Full (the pane's whole width), which the conversation and the input card follow; a change shows at once in an open chat. An install without the agents plugin leaves both options out. A chat pane shows the terminal it was opened for, whichever pane has the focus. For a terminal running Claude Code it shows the conversation: the terminal is bound to its Claude Code session through the reader helper (the terminal's machine need not be this computer), the session's transcript is followed, and each turn is drawn as it is written, within about a second. The person's message is a bubble; an image the person attached is a thumbnail in it, and one a tool returned is a thumbnail under that call's line (at most 320 x 200 px, over a placeholder while its bytes come, fading in once they have) that a click opens larger in place and a second click closes, and one that cannot be shown (a format the chat does not draw, over 20 MiB, a failed read, or an app on Windows) is a chip naming its type, size and the reason, which a click tries again; the agent's text is Markdown, with its links opened as Herdr opens them and any raw HTML in it shown as text; consecutive tool calls are one row ("3 tools" and their names) that opens to each call drawn as the agent's terminal draws it (a command with its first output lines, a read or a search as one line, any other call with its input and result), a change to a file is shown open where it occurred as a diff with its changed words marked (its first 40 lines, the rest behind "… +N lines"; numbered once Claude Code has recorded the change) and stays in sight when the turn folds, a call with no result yet shown as running, and anything the helper left out shown as "N KB left out"; a finished turn folds behind a closed "Worked for <duration>" row with the last text visible; reasoning is not shown. The view stays at the newest row unless the person scrolls up; then a button takes it back, and reaching the top loads earlier turns. For any other terminal it names the agent with its status and says "No conversation linked", and it says why when it cannot tell which conversation a Claude Code terminal is writing (choosing one by hand comes later), when the helper is not installed or the machine has none, or when the transcript cannot be read (shown only once it has lasted 3 seconds; it keeps trying, waiting 250 ms and doubling up to 10 s between tries). An agent that sends no status report (Claude Code, Pi or OpenCode on their setup screens) is recognized by its program in Herdr's program table (the agents `knownAgents()` lists) and shown with its program's name and no status. The chat's content fades in and rises over 150 ms when it shows; a new turn fades in and rises and the jump-to-latest button fades, each over 150 ms, tool groups and "Worked for" rows open and close by height over 200 ms, and a working agent's status dot pulses, which is the only thing that loops. Herdr gives a mod no reduced-motion setting, so the chat always animates. When its terminal runs no agent, or is gone, it says "No agent in this pane". While its terminal is parked behind the chat pane, the card's status line keeps the git branch it read from the terminal's pane before the park. An agent on a workspace's core or on another machine is shown the same way as one on this computer. Its "Terminal" button turns the chat pane back into its terminal. In the input card, typing `/` at the start of the message opens a menu of the agent's commands and skills, and typing `@` before a word opens a menu of the files in the agent's working folder, above the card (up to eight rows, scrolling to keep the highlighted one in view); the arrows move the highlight, Enter or Tab or a click on a row puts `/name ` or `@path ` into the message, and Escape closes the menu. With the menu closed, Enter sends and Shift+Enter breaks the line as before.

The install never writes `keys.json`. To bind the swap to a key, add a line to the `global` section of your `keys.json`, which the button's tooltip then names:

```json
"ctrl-;": "chat.toggle"
```

The chat mods make no network request. They run `pane.split` (with the `chat-view` mod), `terminal.park`, `pane.focus`, `pane.swap`, `terminal.keep` and `pane.close` to turn a terminal pane into its chat and back, run `chat.toggle` from the chat view's Terminal button, and ask Herdr for its known agents (`knownAgents()`) to recognize an agent that has not reported a status. While the chat view shows a Claude Code terminal it runs `hc machine ls --json` once to tell this computer's machines from others, `hc get <terminal> --json` (once, and again only when the terminal or its turn changes) and the reader helper (`reader-helper bind` and `reader-helper follow`) on the terminal's machine, which read that Claude Code's session and transcript files and nothing else; the chat view never writes to them. To draw an image it has the helper print the image's base64 text from the transcript (on the terminal's machine), writes that text as files in `cache/chat-image-parts` of the app's folder with `writeTextFile`, and runs `sh` on this computer (`test -s`, `base64 -d`, `mv`, `rm`) to turn them into `cache/chat-images/<hash>-<size>.<png|jpeg|gif|webp>`, where `find` removes pictures a week old and leftover text files once for each chat view, when it first shows a conversation. Nothing in that path goes to the network. The plugin's icons are [Lucide](https://lucide.dev) icons (ISC), shipped with Lucide's license in `plugins/agents/mods/chat/LICENSE-lucide.txt` and `plugins/agents/mods/chat-view/LICENSE-lucide.txt`.

#### Usage

The usage mod is:

- `usage`: a block at the right end of the tab bar that takes no room and draws nothing. About every 2 seconds it reads the usage snapshot of each terminal another mod asks for in the shared key `usage.want` (a list of `{terminal, machine}`), on that terminal's machine, and publishes them in the shared key `usage.byTerminal`, keyed by Herdr's terminal id. A terminal whose snapshot is missing, unreadable or of an unknown version is left out. Each agent's adapter writes the snapshot; `plugins/agents/README.md` describes the snapshot and the keys.

The usage mod makes no network request and writes no file; for each wanted terminal it runs `sh -c` through `exec` on the terminal's machine, printing the first 262,145 bytes (256 KiB and one more: an ASCII file over the cap arrives one character too long and is dropped, and a multi-byte file cut at that byte is dropped because the cut text is not valid JSON) of `${XDG_STATE_HOME:-$HOME/.local/state}/herdr-usage/${HC_SESSION:-default}/<terminal id>.json` (the terminal's core session and its id in that core) with `head -c`, and it sets `usage.byTerminal` only when a snapshot changed. With nothing wanted it runs nothing.

### Browser

`bin/install --without browser <app home>` builds and copies nothing of the browser plugin and leaves any `browser` copy already in the app home untouched. The browser plugin adds `browser`: a live web browser pane that drives a separate headless Chrome (or Chromium / Microsoft Edge) over CDP (`plugins/browser/README.md`).

### Building the plugins

The plugins are TypeScript, so installing them from a clone needs Node and the `typescript` package (`npm install` at the
root of this repository) to build; the workspaces mod needs neither, and the npm package ships the plugins built. The build reads Herdr's type files from the app home (`HERDR_APP_HOME`, else `~/.config/herdr-app`).
A build writes nothing under `plugins/`: each plugin's complete mods (the compiled JavaScript, the vendored files and copies of the tracked `mod.json`, `main.js`, icons and licenses) are assembled in `build/<plugin>/mods/<mod>/` at the root of this repository, which git ignores, and the reader helper's binaries and manifest go to `build/agents/helper/`. The install, `npm pack` and the release read `build/`, and the package ships it under the same `build/` paths.
Its icons keep their own licenses:
`plugins/editor/mods/editor-files/LICENSE-herdr-file-icons.txt` (Apache-2.0),
`plugins/editor/mods/editor-files/icons/LICENSE-material-icon-theme.txt` (MIT) and, for the buttons and fold arrows
drawn as SVGs, Lucide (ISC), whose license is `LICENSE-lucide.txt` in each editor mod's folder. See `plugins/editor/README.md`
for what each mod does.

If you used the old `herdr-editor` repository, with a link or a copy of its `editor` or `my-files` mod in
your app home: remove that link or copy (`mods/editor`, `mods/my-files`), then run `bin/install <app home>`.
The installer refuses a link pointing outside this repository and a folder it did not make, and writes
nothing in that case.

## Usage

Switch to the layout and back:

```sh
herdr-app do layout.switch '{"name":"Workspaces"}'
herdr-app do layout.switch '{"name":"main"}'
```

In the layout, click the workspace chip at the top of the sidebar: pick Default or a workspace, or choose "New workspace…" to give one a name, an icon and a color. Click Edit on a workspace to pick its core; a space on another machine has "Move to workspace…" in its right-click menu to list it there. Each window keeps its own active workspace.

## Layout of the mod

`main.js` picks a role from `props().role` (spaces, agents, chrome, status, menu, switcher, dialog) and delegates
to that role's file; `window.js` opens a workspace in a new window. `lib.js` holds the pure store logic; `npm test` runs `lib.test.js`.

The store is `<store home>/workspaces/workspaces.json`, where the store home is the app home unless the
shared value `workspaces.home` holds an absolute path; the active workspace of a window is the shared
value `workspaces.active` (absent means Default, this computer's spaces).

## What it runs, reads and writes

Herdr warns installers about mods that reach the network, run programs or read files outside their folder. This one:

- Makes no network request.
- Runs `git` through `exec` (`status --porcelain=v2 --branch`, `rev-parse --show-toplevel`, `rev-parse --git-common-dir`) in each space's folder, on the space's machine (`spaces.js`, `menu.js`).
- Runs `hc machine ls --json` through `hc` every 15 seconds to list attached machines (`spaces.js`), and once when the workspace dialog opens, to list the cores to pick (`dialog.js`).
- Reads and writes `<store home>/workspaces/workspaces.json` (creating the folder), where the store home is the absolute path in the shared key `workspaces.home` when set, else this window's app home, and watches that folder for changes by other windows.
- Watches the git folder of each local repository a space is in, to refresh the branch and ahead/behind marks.
- Opens a workspace in a new window when "Open in new window" is chosen in the workspace popup (`window.js`): `/bin/test -e` on the optional sources, `/usr/bin/nc` on the window's socket to tell whether it already runs, `/bin/mkdir -p`, `/bin/rm -rf` on the window's earlier `mods/my-files`, `mods/my-changes` and `mods/my-diff`, `/bin/rm -f` on the window's earlier `layouts/workspaces.json`, `/usr/bin/rsync -aL --delete` and `/bin/cp -f` into `~/.config/herdr-app-windows/<id>/` only, then `/usr/bin/open -n -b dev.herdr.app --env HERDR_APP_HOME=<that folder>`. It mirrors from the main home the mods `workspaces`, `editor`, `editor-files`, `editor-changes`, `editor-diff`, `editor-search`, `chat`, `chat-view`, `usage` and `auto-tabs`, `layouts/Workspaces.json`, the layout clicks folder `layouts/.state/`, `keys.json`, `settings.json` and `themes/` (those that exist), and writes the window's `shared.json` (`layout`, `workspaces.active`, `workspaces.home` and `workspaces.focus-first`, plus `frame.welcomed` copied from the main home's `shared.json` when it holds a value, keeping its other keys), so the window opens with the main window's theme and panels and without the welcome. It never writes in the main home. A failed step shows as a notification naming it.
- Uses the shared state keys `workspaces.active`, `workspaces.home` (read only), `workspaces.focus-first` (set in a new workspace window, cleared once the first space is selected) and `workspaces.store`, and, as the shipped mods do, `space.colors`, `agents.sort`, `sidebar.width`, `sidebar.collapsed` and the `localStorage` keys `machines.folded` (one entry per machine header and section, so folding it under one group leaves it open under the others), `groups.folded`, `changed` and `pins`.
- Draws icons from its own folder and from the shipped `mods/workspace-chrome/` folder.

## Requirements

- The Herdr app 0.1.21 or later: the chat view reads the layout's Settings > Look options with `layoutOptions()`, which older versions lack, and its build checks against the `herdr.d.ts` the app writes into its home. The end-to-end harness runs `herdr-app` 0.1.21; the shipped mods and layout the Workspaces mod derives from are 0.1.9.
- `git` on the machine of each space, for the branch marks.
- `hc` to attach other cores as machines (optional).

## Derived from shipped mods (Herdr 0.1.9)

| File | Derived from |
|---|---|
| `spaces.js` | `spaces` |
| `agents.js` | `agents` |
| `menu.js` | `menu` |
| `chrome.js` and the SVGs | `workspace-chrome` |
| `status.js` | `workspace-status` |
| `dialog.js` | `prompt` (text field) |
| `group-dialog.js` | `prompt` (text field) |
| `switcher.js` | `menu` (popup) |
| `layouts/Workspaces.json` | `main` |

## Development

```sh
npm test                                   # this repository's tests, then each plugin's
bin/install <scratch app home>
herdr-app check <scratch app home>/mods/workspaces
```

A release is a `vX.Y.Z` tag, a GitHub release and the npm version `X.Y.Z`. `npm run release -- X.Y.Z` creates the branch `chore/<initials>-release-X.Y.Z` from a clean, up-to-date `main`, sets the version in `package.json` and `package-lock.json`, runs the tests, pushes the branch and opens its pull request with `gh`; it refuses, changing nothing, on a dirty tree, another branch, a `main` that differs from `origin/main`, a version not above the current one or an existing tag. After the pull request merges, `npm run release -- X.Y.Z --tag` tags the merged version on `origin/main` (annotated `vX.Y.Z`), pushes the tag and prints the workflow page and the approval command. `.github/workflows/release.yml` checks the tag against the version, runs the tests, installs the packed package into a scratch app home, creates the GitHub release and stages the version on npm through trusted publishing, to be approved with 2FA (`npm stage approve`, or the Staged Packages tab on npmjs.com). The runner has no Herdr, so it writes the plugins' JavaScript with `npm run emit -w plugins/editor`, `npm run emit -w plugins/agents` and `npm run emit -w plugins/browser` (no type check, same output); the type check runs with the full build, on a machine with Herdr, before the merge.

`RECIPE.md` is the brief another agent can build the layout from.

## License

MIT, see `LICENSE`.