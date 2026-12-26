# Agents on a fake model server

Claude Code, Pi and OpenCode each run one real turn offline in Docker against a fake model server, call their shell
tool once and write their own transcript. The transcripts are the fixtures the chat view renders.

```sh
sh test/agents/run.sh claude     # Claude Code, headless; transcript: claude.jsonl
sh test/agents/run.sh pi         # Pi, headless; transcript: pi.jsonl
sh test/agents/run.sh opencode   # OpenCode, headless; transcript: opencode.json (opencode export)
sh test/agents/run.sh herdr      # all three in Herdr 0.1.21 terminals, the prompt sent with hc send; shots/*.png, then the chat
sh test/agents/run.sh pane       # no agent: whether a mod pane can take a terminal pane's place and give it back; pane/
sh test/agents/run.sh send       # how long hc send to Claude Code takes idle, over a typed draft and while it works; send/
sh test/agents/run.sh image      # which paths a mod's image() draws, how a mod writes a picture there, how one reaches it from another machine, and what Pi and OpenCode keep of an image; image/
sh test/agents/run.sh effect     # whether a mod bundled with Effect 4 loads and runs its timers, retry, interruption, semaphore and Schema; effect/
sh test/agents/run.sh host-probe  # whether a zero-size layout block runs a mod's view and timer with no pane open, and whether copies share module state; host-probe/
sh test/agents/run.sh loops      # whether a promise resolved in render resumes a task right after it, which places accept set_props on a retained child, and which readings re-render a mod's root; loops/
sh test/agents/run.sh engine     # the bytes and the time to first draw of one sidebar-sized view on a plain view loop and on an Effect loop, beside today's sidebar bundle; engine/
sh test/agents/run.sh subagents  # no Herdr: where Claude Code writes each sub-agent's conversation, how the parent names it and how its file grows; subagents/
sh test/agents/run.sh handback   # no Herdr: what the parent's transcript holds when a finished background sub-agent is resumed through SendMessage and ends again, beside an ordinary notice, a sub-agent with none and a refused Agent call; handback/
sh test/agents/run.sh midcall    # no Herdr: how the parent's transcript holds the end notices of background sub-agents that end while it is inside a tool call, one resumed through SendMessage and ended again; midcall/
sh test/agents/run.sh paste      # the chat's field for Claude Code on a second core reached as another machine: ctrl+v with a PNG and then two files on the X clipboard draws the chips, sends no key, and the send delivers the picture to the machine's transcript and copies the files beside the terminal; paste/
sh test/agents/run.sh bg         # no app: Claude Code in a herdr-core terminal sent to the background with /bg; which session files name which session, the process tree, HC_TERMINAL_ID and the transcript the next turn grows; bg/
sh test/agents/run.sh editor     # no agent: the editor mods installed with bin/install into a scratch app home; a typed change saved with cmd-s and with the Save button, a file on another machine read-only until Edit, the changes list and a commit from its box, the file tree with a new file, the search; editor/
sh test/agents/run.sh chat-remote  # Claude Code's pane turned into its chat and back, idle and while a turn runs, on this computer and on a second core in a workspace of that core, and the mods reinstalled while a toggle runs: its Unplaced row, its agent card (by the sidebar's rule and drawn), the chat toggle's log and how long each toggle took; chat-remote/
```

Output goes to `$AGENTS_OUT`, by default `/tmp/claude-<uid>/chat-s0b` (`transcripts/` and `shots/`; `pane/` for the
`pane` mode, `send/` for the `send` mode, `image/` for the `image` mode, `effect/` for the `effect` mode, `host-probe/` for the `host-probe` mode, `loops/` for the `loops` mode,
`engine/` for the `engine` mode, `subagents/` for the `subagents` mode, `handback/` for the `handback` mode, `bg/` for the `bg` mode, `editor/` for the `editor` mode, `chat-remote/` for the `chat-remote` mode). Each run gets its own container, named with the run's pid, so two runs can share the machine;
give each its own `AGENTS_OUT` so their output does not mix.

## The report

Every mode writes one report per run, `$AGENTS_OUT/report.md`, with one line per check:

```
- passed: <the check>
- failed: <the check>: <the message, with the line that failed> [screenshot: shots/failed-<check>.png]
- skipped: <the check>: waits on "<the failed check>" (failed)
Checks: 12 passed, 1 failed, 3 skipped
```

- The report ends with the count line, and that line is also the last line `run.sh` prints. The run exits 1 when any
  check failed, and 0 otherwise.
- A failed check does not stop the run. A check that waits on another one (`--needs`) is skipped, naming the failed
  check, when that check failed or was itself skipped; every other check still runs. A setup step that every later check
  needs (the X display and the app, the plugin's install, the fake model's servers) still ends the run: it is reported
  as a failed check and every remaining check as skipped.
- A mode that installs mods runs `herdr-app check` on each installed mod, and reports one check per mod
  ("herdr-app check passes on the mod <name>"), the probe mods of the scratch app home included.
- A step that shoots the window leaves `shots/failed-<check>.png` when it fails, and its report line names the file.
- When the host cannot prepare the run (no `node_modules`, the helper build, the bundles), the report holds one failed
  check, "the host prepares the run", with the reason. When a probe stops before it counts its checks, `run.sh` adds a
  failed check with the probe's exit status. The probe wrote `report.md` as the container's user, which the host may not
  be allowed to append to, so `run.sh` writes the closed report to a temporary file in `$AGENTS_OUT` and moves it over
  the old one.
- `report.sh` is the library (mounted in the container at `/agents/report.sh`): `report_start <mode>` plans the checks
  it finds as `unit "<name>"` and `setup "<name>"` lines of the probe, `unit <name> [--needs <check>]... <function>
  [args]` runs the function in a subshell and carries its variables, functions and working directory over to the
  later checks even when it fails, `setup` is a `unit` whose failure ends the run, `fact`, `unmet` and `unmet_here`
  add a passed or a failed line inside a check, `check_installed_mods <app home>` adds the `herdr-app check` lines, and
  `report_end` writes the count line. A probe that runs under Node prints `ok`, `FAIL`, `fact:` and `SKIP <check> ::
  <the check it waits on>` lines, which `report_node_checks` turns into report lines.
- `bash test/agents/report-test.sh` tests the library on small probes, with no Docker: planted failures, the skipped
  dependents, the setup that ends the run, the state a check carries over, the mod checks, that every probe `run.sh`
  dispatches ends with `report_end`, and `run.sh`'s closing block, including a report the host cannot write to.

## How it runs

- The image `herdr-chat-s0b` (`Dockerfile`) builds from this folder alone: `ubuntu:24.04` by tag and digest, Xvfb,
  at-spi2-core and python3-dbus (the accessibility check below), Node 22.11.0, herdr-core 0.1.23 and the Herdr app
  0.1.21 from releases.herdr.dev, each download checked by sha256,
  then `npm i -g` of Claude Code 2.1.351, Pi 0.73.1 and OpenCode 1.19.6 and `mock-llm-server@0.2.2` under
  `/opt/fake-server`, at exact versions. The build stops when an installed version is not the pinned one. ripgrep, which
  the editor's Search view runs, comes from the same apt snapshot, in a layer of its own at the end.
- What is pinned: the apt packages come from the Ubuntu archive as it stood on one date (`UBUNTU_SNAPSHOT`, a
  snapshot.ubuntu.com snapshot of the base's release), so a rebuild installs the same packages. The agents' and the
  fake server's own npm dependencies are not pinned: `npm i` resolves them anew on each build, so a rebuild can bring
  newer versions of them.
- The container runs with `--network none`: each agent reaches only its own fake server on the container's loopback
  (Claude Code 8787, Pi 8788, OpenCode 8789). The only key is the dummy `fake-key-for-the-fake-model-server`.
- `replies.json` holds the canned turn: the prompt, each agent's shell tool call (`echo fake-tool-ok`) and the final
  Markdown text with a list and a code block. `serve.mjs` answers the request that carries the prompt and no tool
  result with the tool call, and every other request (the one carrying the tool result, a title request) with the
  final text. It uses the server's rule API because the server's JSON script matches only the last user message, and
  Claude Code ends each request with a system message.
- A turn counts only when it happened: `verify.mjs` requires that the fake server's request log
  (`/__mock/requests`) holds a request whose tool message is exactly `fake-tool-ok` once trimmed, and that the saved
  transcript holds the prompt, the tool call, the tool result and the final text. The tool result counts only when its
  trimmed text is exactly `fake-tool-ok` and the agent did not mark it an error (Claude Code `is_error`, Pi
  `isError`, OpenCode a `tool` part whose `state.status` is not `completed`), so a denied or failed command whose
  message quotes `echo fake-tool-ok` fails the run. The `herdr` mode waits for that request before it looks for the
  final text on the screen, takes each shot only with no dialog open, and fails unless the window's `status` reports
  `errors: []`.
- A fresh app home opens with the welcome dialog over the window. The `herdr` mode skips it by writing
  `"frame.welcomed": "skipped"` into the scratch app home's `shared.json` before the app starts; that file is app
  state the Workspaces mod also writes, and only the scratch home inside the container gets the key.
- Provider configs, each in the agent's documented place: `claude/settings.json` (`ANTHROPIC_BASE_URL`,
  `ANTHROPIC_API_KEY`, exact allow rules for the commands the fake model asks for and edits under `/work`); `pi/models.json` and `pi/settings.json` (a
  custom `openai-completions` provider); `opencode/opencode.json` (a custom `@ai-sdk/openai-compatible` provider,
  bash allowed).
- `claude/claude.json` is copied to `~/.claude.json` in the `herdr` and `send` modes only. Its keys (onboarding done, the dummy
  key approved, `/work` trusted) are Claude Code's own internal state, not documented settings; without them the
  interactive first run stops on a connectivity check against api.anthropic.com. `claude -p` needs none of them.
- The `herdr` mode installs this checkout's Workspaces layout with `bin/install --without editor --without agents` into
  a scratch `HERDR_APP_HOME` inside the container, so the owner's app home and herdr-core sessions are never touched.
  The agents plugin is installed later, from the chat step below.

## The binding check

After the three turns, the `herdr` mode binds Claude Code's terminal to its session with the agents plugin's own code
(`bind-check.mjs`, run by `herdr.sh`), clears the conversation and binds it again:

```sh
sh test/agents/run.sh herdr   # builds the helper on the host first, under build/agents/helper
```

- The check reads the terminal from `hc get <terminal> --json` (`foreground`, `turn`; `hc ls --json` lists a short
  form without the foreground), waits until its `turn` is above the one it
  was told (Herdr counts a turn each time the status leaves `working`), and asks through the plugin's runner
  (`createHelperRunners` in `src/helper/runner.ts`) and `TerminalBinder` (`src/bind/bind.ts`), which Node 22 runs with
  `--experimental-strip-types`. The runner runs the helper from a scratch app home that the check fills from
  `build/agents/helper`, the way the installer would; the host's build is a glibc one when the host has no musl target,
  and the check installs it under the musl target's name, which the runner looks for on Linux.
- It compares the answer with the transcript the harness found Claude Code writing: the path must be that file and the
  session id must equal both the file's name and the `sessionId` inside it.
- Then `herdr.sh` sends `/clear` and the prompt again with `hc send`, waits for a turn of a new session in the
  transcripts, and asks again after the terminal's next turn: the answer must be the new session and its file, and
  differ from the first.
- `run.sh` builds the helper on the host first and ends with a report of one failed check, "the host prepares the run",
  when the build fails; the run also ends that way when `build/agents/helper/manifest.json` is missing.

## The chat beside Claude Code

After the binding check, `herdr.sh` shows the chat on Claude Code's tab:

- `/repo` is mounted read-only and the build writes under the checkout, so the step copies the checkout (without
  `.git`, `node_modules` and the Rust build folders) to `/tmp/repo-copy`, links the mounted `node_modules` into it and
  runs `bin/install --without editor` there: the agents plugin is built (its build reads the types the running app
  wrote into its home) and installed into the scratch app home, with the helper from `build/agents/helper` (which `run.sh`
  builds on the host before the container starts), and the Workspaces layout with the pane headers' chat button is switched to again. A
  probe mod (`pane-probe`, written by `herdr.sh` into the scratch app home only) runs in a tab of its own and logs what a
  mod sees of the window (`focused()`, `panes()` and `agents()`) to `/tmp/pane-probe.log` each time it changes, since
  the app's `status` names only the focused pane; the log is kept as `pane-probe.log` beside the shots.

## The chat per pane

Before the toggle in the tab bar, `herdr.sh` turns terminal panes into their chat and back with `chat.toggle` in six
tabs: A, a terminal that printed its process id and 200 numbered lines (more than its terminal has rows) and then runs Pi
(`pane-<side>`) or only sleeps and never redraws (`plain-<side>`), on the left of a shell B, on its right, and alone in
its tab.

- Each case logs the `panes()` rows of the tab and the focus (`focused()` and the app's `status`) before and after each
  toggle, and every list of the tab's panes the probe saw on the way, and the log names the sequence the toggle uses.
  With B beside it: `terminal.park` of A, `pane.split` "right" of the pane that took A's width with the `chat-view`
  mod, `pane.focus` of the new chat pane, and `pane.swap` "left" of it when A stood first; back, `pane.close` of the
  chat pane, `pane.focus` of the pane that took its width, `terminal.keep` "right", `pane.focus` of A's pane, and
  `pane.swap` "left" of it when the chat pane stood first. Alone in its tab A is split first (`pane.split`, then
  `terminal.park`), and back kept beside the chat pane before the chat pane closes. It also logs the `agents()` rows
  of A while A is parked.
- A click high on each side of the tab, read back through the probe's `focused()`, gives the order: with the chat on,
  the chat pane must be where A was and B where it was; after the toggle back the order, the columns and rows `hc get`
  reports for A and B, and A's process (`kill -0` on the id A printed) must be the same as before. A's first numbered
  line is read back through `hc read --lines 500`: the run fails when the plain A had it before and not after, and logs
  what the Pi A keeps. The log also gives A's columns and rows while parked (`hc get`): Herdr sizes a parked terminal
  200x120, and Pi, which redraws itself on the resize, comes back without the lines above its screen, while the plain A
  keeps all 200. The shots are
  `pane-<left|right|alone>-1-before.png` and `plain-<left|right|alone>-1-before.png`, `-2-chat.png` and `-3-back.png`, and the log prints how many pixels differ
  between the first and the last (the focus colour included).
- With the Pi A on the left, B is focused and the chat's Terminal button clicked where the shots place it; the log says whether
  the click focused the chat pane before `chat.toggle` arrived (the chat pane turns back into A) or not (B turns into its
  chat, which is turned back), or that the click missed.
- Any of these that does not hold fails the run.
- It selects Claude Code's tab and checks the chat buttons in the pane headers, in the light theme here and in the dark
  one during the width step: the accessibility tree (next section) holds no button named "Toggle chat" (the tab bar has
  no chat button); the chat toggle shares a "Show chat" button for Claude Code's pane (`chat.pane-buttons`, which the
  probe logs as `paneButtons`) and something is drawn where it sits, at the right end of the pane's header (29 px from
  the window's right edge, 65 px below its top); a click there with the pointer turns the pane into its chat pane, whose
  header then holds the shared "Show terminal" button, drawn in the same place, and a click on it turns it back; a tab
  running a plain `bash` has neither, shared or drawn. Herdr 0.1.21 lists a pane header's button in the accessibility
  tree only some of the time (one run found no "Show chat" there while the header drew it, the next found "Show chat"
  and never "Show terminal"), so the header's buttons are clicked with the pointer; the log says what the tree held
  before each click. Shots: `shots/pane-header-claude-<theme>.png` (the tab bar and Claude Code's
  header with its button), `pane-header-hover-<theme>.png` (the button hovered, tooltip showing),
  `pane-header-chat-<theme>.png` (the chat pane with its own header button), `pane-header-back-<theme>.png` (the
  terminal back) and `pane-header-shell-<theme>.png` (the plain shell, no button), for `light` and `dark`. While the
  chat is shown, Claude Code's icon stays in its tab and in the pane's header, told by the pixels of its color; later, while
  a held turn runs behind the chat, the tab's spinner turns from one shot to the next, and nothing in the tabs moves once
  the turn is stopped, which the core then has as looked at (`herdr.seen`), since the chat was on screen in the focused
  window.
  It then clicks "Show chat" again, which turns Claude Code's terminal pane into its chat pane, and waits until the chat's
  reader helper follows the transcript of the session Claude Code is writing (`reader-helper follow` in the process
  list). With the terminal parked it logs the `agents()` rows for it and saves `shots/sidebar-parked.png`; when a row
  names a pane, it runs `pane.focus` with it, as the sidebar's agent card does on a click, and logs the answer. It then
  runs `chat.toggle` on the chat pane, waits until that helper no longer runs (the chat pane closed), and runs
  `chat.toggle` again on the terminal's pane, which the toggle focused, until the helper follows once more, logging the
  focus after each. It saves `shots/claude-chat.png`
  once the chat stopped changing between two shots 300 ms apart: the person's prompt, the folded "Worked for" row
  and the reply.
- It sends a second prompt with `hc send`, and saves `shots/claude-chat-2.png` once the chat settles again.
- The step fails when the plugin does not build or install, the window reports errors after the install (a mod that
  cannot load shows there), the accessibility tree holds a "Toggle chat" button, a header's chat button is not shared, not drawn or does not turn the pane, a plain shell's has one, the helper
  never follows the transcript, does not stop when the chat pane closes or stops following it later, or the second turn
  adds fewer than 1000 changed pixels to the chat. The chat has no text the harness can read, so what it shows is read from
  the shots (by eye) and checked by the pixels that changed; the follower process proves it is bound to the right file.
- The time the chat takes to show the reply is measured with the shots themselves: a Node loop polls the transcript every
  2 ms and prints the time it first saw Claude Code's reply line (t0) while shots are taken back to back (about
  40 ms each, each stamped with the time asked for and the time it came back). The first shot after t0 whose chat area
  (right of the sidebar, below the header, above the toast) equals the settled picture gives the time to the reply
  on screen, including the 150 ms fade of a new turn and the shot's own duration; the first shot that differs from the
  last one before t0 gives the earliest it showed. Both are printed as `latency:` lines.

## The input card

After the long conversation, `herdr.sh` drives the chat's input card with the keyboard and the accessibility tree:

- The agents start through a small launcher that prints the OSC 7 folder sequence, and `/work` is a git repository on the branch `feat/input-card`, so Herdr knows the folder; the card's prompt line takes the branch from the pane's `branch`.
- The chat pane is turned back into Claude Code's terminal and on again with `chat.toggle`, because the clicks of the earlier steps took the keyboard from the field; a new chat pane's field has it. The tree must hold a button named "Send". `shots/card-idle.png` shows the card idle and empty.
- The keyboard types one line, Shift+Return, a second line (`shots/card-draft.png`), then Return. Before Return the step freezes the chat's reader helper (`hold_follow`: SIGSTOP on the `reader-helper follow` process of the chat's session, repeated every 50 ms so a helper started meanwhile is frozen too, and checked to be stopped, the process ids it saw being recorded and required to be stopped still, those very processes, once the transcript holds the message after the pending bubble was shot), so the chat cannot learn of the transcript's new line; only the harness does this. Within 2.5 s of the send the chat must draw a two-line bubble (`shots/claude-chat-pending.png`, a shot that ended after 2.5 s does not count): from 3 s on, a send the chat does not show makes it read the transcript again past the frozen reader. The chat holds none before the send and the reader is frozen, so the bubble is the pending one, drawn from what was sent, and exactly one is drawn in that shot. Then the step waits until Claude Code's transcript holds exactly one user line with both lines and the line break, and fails printing the user lines it did find. The reader is then released. `shots/claude-chat-typed.png` must hold exactly one two-line message bubble, the chat before the send holding none (the tallest bubble, read in the column at the content's right edge, is at least 45 px, where a one-line bubble is 31 px there; the reply alone adds none): the pending bubble is gone once the transcript holds the message. The card is empty again (`shots/card-idle-after-send.png`). The shots read the bubble's shape and grey; the unit tests (`pending.test.ts`, `composer.test.ts`) pin which messages are pending and when they go, not the drawing (`draw.ts` needs the app's GPU modules): the "Sending…" label and the bubble's text are not asserted anywhere, and `shots/claude-chat-pending.png` is there to be looked at.
- The keyboard types the held prompt of `replies.json` and Return. For that prompt (and no other) `serve.mjs` answers Claude Code with a shell call of `sleep 600`, so the turn stays open. The step waits until the tree holds one button named "Stop" (`shots/card-working.png`), presses it through the tree, and waits until the transcript holds "[Request interrupted by user" and the tree shows "Send" again in place of "Stop" (a "Stop" still in the tree fails; a tree that holds neither button, which it does at times, is logged and then checked in the pixels: after `shots/card-after-stop.png` the card's button place must read as in `shots/card-idle.png`, at most 50 differing pixels in a 50x50 area, and not as in `shots/card-working.png`, at least 200). `shots/claude-chat-interrupted.png` must hold the centred notice that the typed chat did not (at least 6 rows with ink between x 740 and 975 and none left of 735 or right of 980, which no message, code block or bubble makes). A turn stopped before the agent answered at all would be taken back into Claude Code's input box with no interrupt line, which is why the held reply is a tool call.
- A `!` is typed into the field for `shots/card-shell.png`: a draft that starts with `!` is a shell command, and the card's status line carries a red "! Shell command" mark. That line must differ from the one of `shots/card-before-shell.png`, taken just before the `!` is typed, in at least 30 pixels or the run fails; the log prints the count as `card: a typed ! marks a shell command, N pixels of the status line`. The `!` is then deleted, and before the attach step the status line must read as it did before the `!` again.
- Last, a file is attached (see below).
- The tree of the app goes empty for about ten seconds at times, and for minutes at others. The steps that find a button by name (Send, Stop) wait up to 60 seconds for it; the steps that press one (Attach files, Remove <file>) wait 30 seconds and then click where the shots place the button, and each logs which route it took. The jump button is pressed at a place that accounts for the card's height (`CARD_BLOCK`).
- The caret blinks, so the card shots are taken after a short pause and are looked at, not compared.

### Attaching a file

After the shell-command step `herdr.sh` attaches a file through the card's "+" button and sends it with text:

- A 200x120 png is made in `/tmp/attach`. The button named "Attach files" is pressed through the tree, else the "+" is clicked where the shots place it (the log says `attach: pressed through the accessibility tree` or `attach: the accessibility tree was empty, so the button was clicked`), and the app opens its own file picker (`pickFiles`), which asks the desktop's FileChooser portal. The container has no desktop and no portal, so a stand-in (`/tmp/portal.py`, written by `herdr.sh` and run with `python3-dbus`, with the GLib main loop reached through `ctypes`) takes the portal's name on the session bus just before the click and answers `OpenFile` with that one file. Everything on the app's side of the portal, the picker call included, is the real one; the run prints the `OpenFile` request the app made (title, `multiple`, `accept_label`) and fails when there is none. No dialog window is shown, so nothing is typed into one, and a file dropped on the card is not driven: neither a drop nor a GTK dialog can be made from outside the app in this image.
- `shots/card-attached.png` must differ from `shots/card-before-attach.png` in at least 400 pixels of the card's lower part (the run before the chip measured 767; the same card with no chip must differ in at most 100) (a chip pushes the status line and the field up and covers where they were), and the chip must still be there after a click in the field gave it the keyboard back from the Attach button (`shots/card-attached-draft.png`, taken with the text typed). Turning the chat back into its terminal would close the chat pane, and the draft and its chip with it.
- Before anything is sent the chip is removed: the button named "Remove photo.png" is pressed through the tree, else the x is clicked where the shots place it (`remove chip: ...`, with the same two logs). `shots/card-detached.png` must read as the card before the chip (at most 100 differing pixels, logged as `card: the chip is gone after it was removed`), and the file is attached again (`shots/card-attached-again.png`, the chip drawn again) for the send.
- The text "Here is the picture." and Return send the message. The run waits for a user line of Claude Code's transcript that holds the text and prints how it holds the file: the run fails unless that line has an image block or the file's path in its text, and the log states which (`transcript: Claude Code kept N image block(s) and ... the path as text`). With Claude Code 2.1.351 the line is `[Image #1] Here is the picture.` with one image block and no path.
- After the reply, `shots/card-after-attached-send.png` must read as the empty card after the typed message's reply (`shots/card-idle-after-send.png`, at most 100 differing pixels): both follow a finished turn, so their status lines say the same word, where the card before the chip followed the stopped turn. Claude Code's terminal is parked behind its chat pane and not seen, so its status stays "done" after a reply.
- Last, after the tool views below and `errors: []`, the app is quit with Claude Code's chat pane open and started again. The log says what it restores: the `panes()` rows (read by a new probe tab), whether the chat pane is listed, whether a pane shows Claude Code's terminal, and, on a restored chat pane, what the toggle does (`shots/restart-after-toggle.png`). This step fails nothing.
- The chip shows an icon, not the picture: the app's `image()` element loads only files inside its own folder (a probe with the same png inside the app folder drew; the file's absolute path, a `file://` path and a `../` path each drew nothing).

### The tool views

After the attached file's reply `herdr.sh` shows how the chat draws Claude Code's tool calls:

- The window is made 100 px taller (1440x1000), so the opened turn fits in the chat without scrolling. A second Claude Code starts in a tab of its own and is sent the edit prompt of `replies.json`, for which `serve.mjs` answers one call at a time: a Write that makes `/work/notes.txt`, a Read of it, an Edit of one line in it and a shell command that waits 15 s, then prints the file and its folder. Once the turn's transcript exists, the tab's terminal pane is turned into its chat with `chat.toggle`, and the run waits until the chat's reader helper follows that transcript.
- `shots/tool-views-running.png` is taken 3 s after the transcript holds the command's call, while it waits: the changes open, the Read and the running command in their open groups. When the turn has already ended by then, the log says so and there is no such shot.
- `shots/tool-views-done.png` is taken once the transcript holds the turn's final text and the chat settles: the two changes open below the closed "Worked for" row, then the final text.
- The "Worked for" row is found as in the longer conversation above (the first row with ink in the column 600 px from the window's left edge) and clicked (`shots/tool-views-worked.png`), then the command's group 74 px below it (`shots/tool-views-command.png`, the command with its first output lines and "… +N lines") and the Read's group 30 px below it (`shots/tool-views-open.png`). Each click must change at least 1000 pixels of the chat, or the run fails naming the row it missed.
- The chat pane is turned back into its terminal and the window goes back to 1440x900. The window must then report `errors: []`.

## The chat's sub-agents

After the tool views and before the images, `herdr.sh` starts a third Claude Code in a tab of its own, turns its chat
on and sends the `subagents` prompt of `replies.json`, whose answer starts three sub-agents at once: a quick one and one
whose command sleeps 10 s, both waited for, and one that sleeps 60 s in the background (as `subagent-proof.sh` runs it
headless). The chat gives its sub-agent controls names in the accessibility tree, and `atspi.py named` finds a node of
any role by its exact name.

- While the slow sub-agent runs, its row names the command it runs ("└ ● Bash sleep 10"): the parent's transcript
  names a waited-for sub-agent only once it ends, so the chat finds its id through the helper's `subagents` listing and
  then follows its own transcript. The accessibility tree does not expose a label inside a button, so this is shown by
  `shots/card-subagents-slow.png`, taken three seconds after the sub-agent's sleep call. The log says whether the
  plugin's reader found it running and not named by the parent both before and after the shot (`subagent-check.mjs
  --unnamed`); only then is the shot the listing's proof, and the run goes on either way. Claude Code 2.1.351 names
  the slow sub-agent in the parent's transcript within seconds while it still runs, so the listing's proof is not made
  in this run; with a longer sleep it also writes the parent's final text while the sub-agent sleeps, so it can hand a
  waited-for sub-agent to the background (an inference from the reader's output). After Cards is chosen in Settings > Look, `shots/card-subagents-slow-cards.png` shows the rows in the
  cards look while the background sub-agent runs (`--running`), and Terminal is chosen again.
- While the sub-agents run, the tree must hold the row of the background and the slow sub-agent ("Open sub-agent
  <type>: <task>") and the list's entries for `main` and the quick sub-agent ("Show main", "Show <type>: <task>"), and
  the plugin's own reader (`subagent-check.mjs`, which runs `ClaudeCodeConversation`, `ConversationRows` and
  `listedSubAgents` on the live transcript) must find three sub-agent rows and three list entries, with the states
  it holds then (running or ended, as the timing gives).
- `shots/card-subagents-main.png` is the main conversation with the rows and the list; it and
  `shots/card-subagents-slow.png` show the card's status line with the count of running sub-agents ("1 sub-agent
  running": by then only the background sub-agent runs; the plural is a unit test of `runningLabel`). After a click in the card's empty field, ↓ must highlight the last sub-agent's
  entry (its name then ends in "(highlighted)", `shots/card-subagents-highlight.png`) and Enter open its conversation;
  each is logged with its result, and a click on the entry stands in when Enter showed nothing in the tree. Either way
  the background sub-agent's conversation must show ("Back to main" and "Open in pane" in the tree,
  `shots/card-subagent-view.png`), and Esc the main one again: its rows back in the tree and "Back to main" gone
  (`shots/card-subagents-back.png`). The tree goes empty for some seconds at times, so each lookup waits up to 60 s.
- The entry is clicked again and then Open in pane, which must put a second chat pane in the tab
  (`shots/card-subagent-pane.png`). Once the turn's final text and the background sub-agent's notification are in the
  transcript, the first chat pane still shows the
  background sub-agent (`shots/card-subagents-before-esc.png`) while the keyboard is in the new pane. After
  `pane.focus` of the first chat pane, Esc must show its main conversation again, since that copy of the chat view
  knows its pane and gives its field the keyboard when the focus arrives there. The tree goes empty
  for minutes at times, so the proof is the first pane's pixels: with every sub-agent ended nothing there moves but
  the caret, and at least 3000 pixels must change; the tree's answer (the quick sub-agent's row back, "Back to main"
  gone) is logged too. Then `pane.go` up and right from each chat pane must leave the focus on a listed pane, never
  on the layout's zero-size `chat-host` block, the chat view's hidden copy in the tab bar. `shots/card-subagents-done.png` then shows the ended rows with their final words and the list,
  flat in the terminal's look, and `shots/card-subagents-done-cards.png` the same in the cards look; the reader must
  still find the three sub-agents.
- The dark appearance is chosen in Settings > Look as the chat's width scenario chooses it (the dialog turns dark),
  twice. While the background sub-agent runs: `shots/dark-subagents-running-cards.png` and
  `shots/dark-subagents-running.png` (rows, list and count, cards look then terminal look). Once all ended:
  `shots/dark-subagent-view.png` (both panes), `shots/dark-subagents-highlight.png` (↓ in the first pane's empty
  field), then, with the pane Open in pane made closed, the list at the Small and the Full chat width
  (`shots/dark-subagents-width-small.png`, `shots/dark-subagents-width-full.png`), `shots/dark-subagents-cards.png`, the edit tab's tool views with their diffs in both looks
  (`shots/dark-tool-views-cards.png`, `shots/dark-tool-views.png`) and Claude Code's tab with the steered messages
  (`shots/dark-claude-chat.png`). The light appearance and the terminal look are chosen again after each pass; after the second, the list
  at Full and at Small in the light theme (`shots/subagents-width-full.png`, `shots/subagents-width-small.png`), and
  Medium is chosen again.

## The chat's images

After the input card's checks and before the final `errors: []` check, `herdr.sh` has Claude Code read a picture and
checks that the chat draws it. `herdr.sh` replaces Claude Code's fake server with one it writes inline
(`/opt/fake-server/read-picture-claude.mjs`, as `image-proof.sh` writes its own): a request that carries the `images`
prompt of `replies.json` gets a `Read` of `/work/picture.png`, and once the tool result is back it gets the held
reply's call (a `Bash` that waits for a permission), so the turn stays open and its tool group stays open too; any other
request gets the final text. It is a function rule, not a queue, so a request Claude Code makes on its own cannot use
the replies up.

- The picture is made in the run with ImageMagick: 600x400, the left half flat magenta (`#ff00ff`) and the right half
  flat cyan. Nothing else in the window is magenta, so a shot's magenta pixels (8% tolerance, inside the chat's area) say
  how large the picture is drawn: a thumbnail of it is 300x200 and holds 150x200 = 30,000 magenta pixels, the picture
  opened is 600x400 and holds four times as many.
- `hc send` gives Claude Code the prompt. The run waits for an image block in Claude Code's transcript (it fails, naming
  how many requests the fake server saw, when there is none; only an image block inside a tool result counts, not the
  picture attached earlier in the run, and a failed wait or a missing thumbnail leaves the transcript in
  `shots/images-transcript.jsonl`), then for a shot of the chat with at least two thirds of
  the thumbnail's pixels (the chat reads the bytes through the helper's `image` command, writes them as text into
  `cache/chat-image-parts` of the app home, decodes them into `cache/chat-images` and fades the picture in).
- `shots/images-thumbnail.png` must hold between 20,000 and 40,000 magenta pixels, and the app home must hold at least
  one picture in `cache/chat-images` and no file in `cache/chat-image-parts`. A click on the middle of the magenta half, found in the shot,
  gives `shots/images-open.png`, which must hold at least twice the thumbnail's pixels. A second click on the magenta of
  that shot gives `shots/images-closed.png`, whose count must be within a tenth of the thumbnail's.

## The accessibility check

The chat toggle in the tab bar is found and pressed the way a screen reader or an AT-SPI test does, by role and name:

- `run.sh herdr` runs `herdr.sh` under `dbus-run-session`, so the container has a private session bus. Before the app
  starts, `atspi.py enable` sets `IsEnabled` and `ScreenReaderEnabled` on that bus's `org.a11y.Status`; the app then
  publishes its accessibility tree on the accessibility bus the session names. The image carries `at-spi2-core` and
  `python3-dbus` for this; the plugin takes no dependency, and the client is only a script of the harness.
- `atspi.py find <name>` waits up to 15 s (or the seconds given) for push buttons with that accessible name and
  succeeds only when the tree holds exactly one, printing its box in the window (`x y width height`); otherwise it
  names what the tree held, for example `expected exactly one button named 'Toggle chat', found 0` followed by the
  buttons and named nodes it did hold. With a wait of 3 s, `found 0` for "Toggle chat" is what `herdr.sh` expects:
  the tab bar has no chat button. Before each click on a header's chat button the log keeps what `find` answered for
  its name.
- `atspi.py press <name>` runs the button's first AT-SPI action, with no pointer; the input card's buttons are pressed
  this way.
- Herdr applies an element's `accessibility_label` only to the `Button`, `Link` and `Checkbox` components, so the
  header's chat button is a `Button` with its name; on Herdr 0.1.21 a pane header's button is in the tree only some
  of the time, so the harness clicks it with the pointer. The chat's own text is not
  in the tree on 0.1.21, so the rest of the chat is still checked by shots and the follower process.
- The press leaves the window's idea of the pointer on the button, which keeps it looking hovered until the pointer
  moves, so `herdr.sh` moves the pointer before the shot of the shown chat.

## The pane proof

`run.sh pane` runs `pane-proof.sh` in the same container as the `herdr` mode, with no agent and no fake server. It
installs the Workspaces layout without the agents plugin into a scratch app home and adds the probe mod
(`probe-mod/`, installed as `probe-view`), a mod that draws its own name and appends one JSON line per record to
`/tmp/pane-probe.log`: its `props()`, and `focused()`, `panes()` and the terminals each time they change, its own
size, and on its `probe-view.tab-new` command what `run("tab.new", …)` returned and the `terminals()` rows after it.
The probe, not chat-view, takes the terminal's place: chat-view ignores the props it is given and shows the focused
terminal.

- With two terminals A and B in a tab, A on the left and then A on the right, it parks A (`terminal.park`), splits B's
  pane with the probe (`pane.split` with `mod` and `props: {terminal: A}`), moves the mod pane with `pane.swap`
  when it landed on B's other side, closes it (`pane.close`) and gives A a pane again (`terminal.keep`, each
  `place` in turn until A is back on its side, else `pane.swap`). The side each pane sits on is read by clicking each
  half of the window and asking `focused()`; widths come from `hc get` (columns and rows) and the probe's own size.
  A prints its process id and 200 numbered lines, more than its 42 rows, and `hc read --lines 500` reads them back
  from the screen and the history above it, before the park and after A is back.
- The props are checked on the copy of the probe the split started (the first `init` record after it), and a click
  counts as on the mod pane only when `focused()` names the pane id `pane.split` returned.
- Then the probe's `tab.new` command, and `hc ls --json` for comparison; last, a tab with a single pane is parked
  and split.
- Each question ends in a `Q1:` … `Q5:` line (`Q1b` to `Q3b` for A on the right), `panes()` rows are logged before,
  during and after each step, and the shots go to `pane/shots` (`A-on-the-left-*`, `A-on-the-right-*`,
  `single-*`). The log is `pane/pane-proof.log`, beside the probe's records (`probe.log`) and the app's log. A
  command Herdr refuses is logged as an answer. The run fails only when its own setup breaks: no X display, the layout
  does not install or load, the app does not start, the probe never reports, `tab.new` or `terminal.open` answers no
  id, or a terminal never prints its marker.

What Herdr 0.1.21 answers:

- `pane.split` takes `direction` "right" or "down" only ("left" is refused), so the mod lands right of B; with A on
  the left, `pane.swap {pane: the mod pane, direction: "left"}` puts it in A's place. Measured beside it: the probe
  572x782 logical px, B 67 or 68 columns by 42 rows, as before the park.
- The copy the split started gets the props in `props()` (its `terminal` is A's); the view's constructor argument is
  null. A click on the mod pane makes `focused()` name that pane, by the id `pane.split` returned, with
  `terminal: null`.
- `terminal.keep` with `place` "right" brings A back beside the focused pane of the shown tab; with "left" or no place
  it opens A in a new tab. With A on the left a `pane.swap` then restores the order. A comes back with the columns and
  rows it had, the same process, and all 200 lines, its first one included, in its history.
- In a mod, `run("tab.new", …)` resolves to null and still opens the tab; the CLI answers the same command with
  `space`, `tab` and `terminal`. `terminals()` rows carry `argv` (Herdr's shell wrapper, then the command);
  `hc ls --json` rows do not.
- Parking a tab's only terminal removes the tab; `terminals()` still lists the terminal and its process is alive (the
  sidebar shows it under Unplaced), and its old pane id is gone, so nothing can be split in its place.

## The idle readings

`run.sh idle` runs `idle-proof.sh`: four Claude Codes on the fake server, each with one finished turn, in four tabs behind a
fifth one. It reads the CPU time each process name uses over a minute (`IDLE_SECONDS`) with the four terminals hidden, turns
each pane into its chat, hides them and reads again; each reading is an `idle-cpu:` line, in milliseconds of CPU per second.
With `IDLE_TIMERS=1` it counts instead how many repeating timers of each period the four hidden chats run (`idle-timers:`
lines). It judges no reading. To compare two commits, run both checkouts at the same time, so both meet the same load:

    AGENTS_OUT=<dir a> sem --id se-heavy -j 2 --fg sh <checkout a>/test/agents/run.sh idle
    AGENTS_OUT=<dir b> sem --id se-heavy -j 2 --fg sh <checkout b>/test/agents/run.sh idle

## The composer proof

`run.sh composer` runs `composer-proof.sh` in the same container as the `herdr` mode: Claude Code on its fake server in
a Herdr 0.1.21 terminal, in `/work`, a git repository with two project commands (`hello-there` and `hello-world`) and
the file `notes/plan.md`, with the chat shown beside it and the keyboard driven by `xdotool`, as a person types. The
menu's rows are buttons named by what they pick, so the accessibility tree is read for them. Each check that does not
hold is a failed line of the report, and the checks that wait on it are skipped:

- The input card's bottom row holds a prompt line between the Attach files button and the Send button: the shot of that room
  holds ink that does not fill it. The line is read from `00-prompt-line.png`, which must show `➜ work git:(main)` in the
  theme's green, cyan, blue and red, and the status line above it without the branch. The email part shows only when
  Claude Code's answer carries one: the run asks the plugin's own commands read in the container and logs `account:`
  with the email or with none. In this container it carries none: an `oauthAccount` with an `emailAddress` in the
  scratch `~/.claude.json` changed nothing, because the answer's `account` holds `tokenSource`, `apiKeySource` and
  `apiProvider` for a dummy API key and no email, so the email part is proved by the unit tests alone.
- Typing `/hel` opens a menu with a row named `/hello-there` whose y in the window is above the Send button's. A down
  arrow changes the shot (the highlight moved to `hello-world`); Escape removes the row from the tree.
- Ctrl+A and Backspace, then `/hello-th`, open the menu again; Enter picks without sending (the transcript holds no
  command record yet) and a second Enter sends: the transcript holds `<command-name>/hello-there</command-name>`, or the
  fake model server was sent the command's text. The pick's shot shows the field as `/hello-there `.
- Typing `@pla` opens the files with a row named `notes/plan.md`, again above Send; Tab picks it, `please` is typed and
  Return sends: a user line of the transcript reads exactly `@notes/plan.md please`.
- Another tab is shown and the chat's again: a text typed next, with no click, goes out. The mods are then installed again
  four times over the open chat, and a text typed after each, and one typed after another tab and back, go out too.

Last, `/clear` starts another conversation in the terminal three times, and what is typed after each, with no click, must go
out.

The shots, `00-prompt-line.png` to `14-typed-after-clear-3.png`, go to `$AGENTS_OUT/composer/shots` and the log to
`$AGENTS_OUT/composer/composer-proof.log`. The accessibility tree names only buttons, so what no check reads is read
from the shots: the placeholder (`Ask anything. @ files, / commands`), which row is highlighted and the look of the rows.
Run it with `sem --id se-heavy --fg sh test/agents/run.sh composer`.

## The sub-agent proof

`run.sh subagents` runs `subagent-proof.sh` in the container with no Herdr: Claude Code 2.1.351 headless (`claude -p`,
`--output-format stream-json`) on the fake server, with a scratch config root (`CLAUDE_CONFIG_DIR`, holding only the
provider settings) and a scratch folder. Its prompt is the one in `replies.json` under `subagents`; the fake server
answers it with three `Agent` tool calls in one answer: a `general-purpose` one that runs `echo quick-helper-ok` and an
`Explore` one that runs `sleep 10`, both with `run_in_background: false`, and a `general-purpose` one that runs
`sleep 60` with `run_in_background: true`. `serve.mjs` tells a sub-agent's request from the parent's by the task text: a
sub-agent's conversation starts with its call's `prompt` as a user message, and no parent request holds it as one. The
shell commands are allowed on the command line (`--allowedTools`); `claude/settings.json`, which this proof copies too,
allows the same three for the `herdr` mode's interactive Claude Code. That one is started with `--permission-mode
acceptEdits`: in the auto mode it starts in, each sub-agent waits for a check that runs on Anthropic's servers and cannot
pass through the fake server ("Auto mode can't check actions in this session").

While Claude Code runs the script lists every file under `projects/` with its size twice a second and, at each sample,
reads the parent's transcript (the line of each `Agent` call and of its tool result, the notification record, the
records that end a turn, the output file a tool result names), each sub-agent file (records, the tool call still
without a result) and meta file. Afterwards it prints each finding as a `fact:` line with the file and line it comes
from (a sampled value with its sample number, a meta file by its name), and a `check` line (`ok` or `FAIL`) where the
run compares two files. A fact it did not find is a failed line of the report, and the facts that wait on it are
skipped:

- Claude Code does not exit 0, or a result event of its stream is an error or not the parent's final text;
- the request the fake server received has no `Agent` tool, has a `Task` tool, or has no `run_in_background` input
  whose description says agents run in the background by default;
- the parent's transcript is not written, lacks its prompt record, holds a record with `isSidechain` true, or lacks a
  tool result for one of the three `Agent` calls;
- a sub-agent's transcript or meta file is not written under `projects/`, they disagree with the parent (call id, task
  text, description, type, agent id, session id), the last answer is not the canned text, or the meta file does not say
  `finished` at the end;
- fewer than two samples fall in the waited-for slow sub-agent's run, or the parent's file holds that call's tool
  result in one of them;
- the background sub-agent's result came after it ended or says `completed`, its output file is not a symlink to its
  transcript at each sample while it ran, the parent's first turn did not end before it, or no notification record
  naming its call reached the parent and got a turn.

Claude Code stays alive until the background sub-agent ends, so the run takes about sixty-five seconds. The log goes
to `$AGENTS_OUT/subagents/proof.log`, the stream to `claude-stream.jsonl` and the config root's `projects/` tree to
`projects/` beside it. Run it with `sem --id se-heavy --fg sh test/agents/run.sh subagents`.

What a run shows on Claude Code 2.1.351. The background sub-agent sleeps 60 s, so it outlasts the parent's first turn
in the chat's harness too; the numbers below come from a run in which it slept 20 s. Each item is a fact that `proof.log` states with its file and line (a
sampled value with its sample number); the numbers are from one run and vary a little from run to run; an item that is
an inference says so:

- The request the fake server received carries the tool list `Agent`, `Bash`, `Edit`, `ListAgents`, `Read`,
  `ReportFindings`, `ScheduleWakeup`, `Skill`, `ToolSearch`, `Workflow`, `DeferredToolPlaceholder`, `Write`: there is
  an `Agent` tool and no `Task` tool. The `Agent` tool's inputs are `description`, `prompt`, `subagent_type`, `model`,
  `effort`, `run_in_background` and `isolation`, with `description` and `prompt` required. The schema of
  `run_in_background` is `{"type":"boolean"}` with no `default` key; its description says "Agents run in the
  background by default", and that is the only place the run shows the default.
- The parent's transcript is `projects/<folder of the cwd>/<session id>.jsonl`. Each sub-agent has its own pair of
  files in a folder named by that session id: `projects/<folder>/<session id>/subagents/agent-<agent id>.jsonl` (its
  conversation) and `agent-<agent id>.meta.json`. None of the parent's records (0 of 44 in one run) has
  `isSidechain: true`; it holds the calls and the results with each sub-agent's final text.
- The parent names a sub-agent twice: the assistant record's `tool_use` block has `id` (`toolu_...`), `name` `Agent`
  and `input` with `description`, `prompt`, `subagent_type`; the user record that answers it has a `tool_result` block
  with the same id and a `toolUseResult` whose keys include `status` (`completed`), `agentId`, `agentType`, `prompt`,
  `toolsUsed`, `totalDurationMs`, `totalTokens` and `totalToolUseCount`. The `agentId` is the sub-agent file's name.
  The result record of a waited-for sub-agent is written within a tenth of a second of the sub-agent's last record.
  At each of the 20 samples while the slow one ran, the parent's file held its `tool_use` and no `tool_result` for it,
  and held the quick one's result from the first sample on. While one runs, the link from the parent's file to its
  files is therefore the `tool_use` id, which its meta file holds as `toolUseId`.
- The sub-agent's records name the parent by `sessionId`, which is the parent's session id: every record carries it
  (20 of 20 in one file) and every record carries `agentId`, the sub-agent's own id; a sub-agent has no session id of
  its own. Most records have `isSidechain: true` (14 of 20 in that file), the first record has `parentUuid: null`, and
  its `promptId` is the one of the parent's prompt record. The meta file holds `agentType`, `isBuiltIn`,
  `description`, `toolUseId`, `spawnDepth`, `requestShape` (`foreground` for these two) and, once it finished,
  `finished: true`; while it runs the `finished` key is absent.
- The task text is the first record's user message, exactly the call's `prompt`; the type and short description are in
  the meta file and in the call's `input` (`subagent_type`, `description`).
- The sub-agents' files and meta files are all listed at the first sample (half a second in) and their records
  overlap in time (the files were written at once). The meta file is there while the sub-agent runs, without the
  `finished` key, so a running sub-agent is one whose meta file has no `finished`.
- While the slow sub-agent ran (twenty samples over ten seconds) its file did not grow: it held the user record, the
  attachments, the request records and the assistant record with the `Bash` `tool_use` (14 records, about 55 KB in
  one run), and the `tool_result` and the final answer were written when the command ended (18 records). The tool it
  runs is the last `tool_use` with no `tool_result` after it, as the log's `open tool` shows. That a sub-agent that
  makes many calls grows between its tool calls, not during one, is an inference from the record order: this run has
  one call per sub-agent.
- What marks a sub-agent finished: the meta file's `finished: true`, an assistant record with `stop_reason`
  `end_turn` as the file's last conversation record, and the parent's `tool_result` with `status` `completed`. The
  last two are written within a tenth of a second of each other; the meta file shows `finished` from the next
  sample on, within half a second.

A background sub-agent (`run_in_background: true`), from the same run:

- Its files land in the same folder, named the same way, as a waited-for one's. Its meta file differs in
  `requestShape` (`background`, against `foreground`) and in `launchedWithDefaults: true`, a key the waited-for ones'
  meta files do not have. While it ran (40 samples over twenty seconds) the meta file had no `finished` key, as for a
  waited-for one, and got `finished: true` at the end.
- Its file did not grow while it ran either: 14 records (about 55 KB in one run) with the open `Bash` `sleep 20`,
  then 20 records when the command ended. Its records overlap in time with the other two sub-agents' (the files were
  written at once).
- The parent's tool result for it came a few milliseconds after the call, not at the end: a user record whose
  `toolUseResult` has `isAsync: true`, `status: "async_launched"`, the `agentId` (the file's name), `description`,
  `prompt`, `outputFile` and `canReadOutputFile: true`, and whose text says "The agent is working in the background.
  You will be notified automatically when it completes." So for a background sub-agent the parent's file names the
  file's `agentId` from the start, and `status` is `async_launched`, never `completed`.
- `outputFile` is `/tmp/claude-0/<cwd folder>/<session id>/tasks/<agent id>.output` (`claude-0` is the user id of the
  container's process), outside the config root. In the container it was a symlink to the sub-agent's own `.jsonl` file
  under the config root at every sample while the sub-agent ran.
- The parent's first turn (an assistant record with `stop_reason` `end_turn`) ended about ten seconds before the
  sub-agent did, when the waited-for ones were done; it did not wait for the background one. `claude -p` then stayed
  alive: when the sub-agent ended, the parent's file got a `queue-operation` record with `operation: "enqueue"` whose
  `content` is a `<task-notification>` with `task-id` (the agent id), `tool-use-id` (the call's id), `output-file`,
  `status` (`completed`), `summary` (`Agent "<description>" finished`), `result` (the sub-agent's final text) and
  `usage` (`subagent_tokens`, `tool_uses`, `duration_ms`), within tens of milliseconds of the sub-agent's last record.
  A `dequeue` record, a user record with the same text and a second parent turn (an assistant record) followed within
  tens of milliseconds, and Claude Code exited within tens of milliseconds after that. The stream holds two `result`
  events, one per parent turn. That `claude -p` waits for the background sub-agent is what this run showed; whether an
  interactive session behaves the same way was not run.

Not covered: any sub-agent type other than `general-purpose` and `Explore`, a sub-agent that makes more than one tool
call, and an interactive Claude Code (the proof is headless).

## The background proof

`run.sh bg` runs `bg-proof.sh` in the container with no Herdr app: `hc` (herdr-core 0.1.23) starts a terminal that runs a
shell, and the shell runs Claude Code 2.1.351 on the fake server with a scratch config root (`CLAUDE_CONFIG_DIR`, holding
the provider settings and the first-run answers). One prompt is sent and its turn ends (snapshot A); `/bg` is typed with
`hc keys` and Enter while a sampler, every 0.1 s, logs each change of a `sessions/<pid>.json` and of the claude processes
(snapshot B once the screen and the files settle); a second prompt is then sent the way the screen after `/bg` allows
(snapshot C). A snapshot is raw files under `bg/raw/<A|B|C>`: the screen, `hc get` of the terminal,
`ps -o pid,ppid,lstart,args`, each `sessions/<pid>.json` read by the pid's name, `/proc/<pid>/stat`, `HC_TERMINAL_ID` from
`/proc/<pid>/environ`, the transcripts' sizes and, in B and C, `claude agents --json`. The log (`bg/bg-proof.log`) states
each fact with the file or sample it comes from, and `not found` for a value it did not see. It fails (exit 1) when the
terminal, Claude Code or a turn does not come up, when `/bg` prints no `backgrounded` line (it prints the screen), when
no worker file or more than one has `kind` bg and the job's id, when the second turn's line is in no transcript or in
more than one, or when `claude agents --json` prints no JSON array or names no entry for the worker's pid and sessionId.

What the log states, for each snapshot: every session file with its `kind`, `sessionId`, `jobId`, `parkedJobId` and
`status` and whether its `procStart` equals field 22 of its pid's stat; the process tree below the terminal's shell and
the worker's ancestors to pid 1; the `HC_TERMINAL_ID` of the client, the worker and the daemon processes against the
terminal's address; how the second prompt was reached; which transcript grew and whether its name is the worker's
`sessionId`; and what `claude agents --json` lists. `bg/transitions` holds the sampler's files, `bg/config` the config
root's session files (without the `.key` files) and its `projects` folder.
Run it with `sem --id se-heavy --fg sh test/agents/run.sh bg`.

## The send timings

`run.sh send` runs `send-proof.sh` in the same container as the `herdr` mode: Claude Code on its fake server, in
Herdr 0.1.21 terminals; `hc --version` reports `hc 0.1.23` (herdr-core). There is no `config.toml`, so hc runs on
its defaults; `hc --help` gives `draft_wait = 60` ("seconds a draft holds sends and notes after your last key"), and
the run prints that line. It times `hc send <terminal> -- <text>`, the command the chat's input card runs, under
`timeout -k 5 45` (Herdr stops a mod's `herdr.hc` call after 30 s; exit 124, or 137 once killed, reads as stopped).
S1, S2, S3, S5 and S7 each start a Claude Code in a tab of its own; S4 sends to S3's, and S6 starts none:

- `S1` idle with an empty prompt; `S2` idle with `hello` typed at the prompt by `hc keys` and no Enter; `S3` working
  on the held turn of `replies.json` (the `sleep 600` tool call, allowed with `--allowedTools "Bash(sleep 600)"` on
  Claude Code's command line), checked to be still working 20 s after the tool call showed with nothing sent; `S4` a
  second send as soon as S3's returned, before anything is looked at, so the turn may still be working (its line
  carries the status hc reported just then); `S5` as S2 with `--force`; `S7` idle with `hello` typed through the
  window as a person types it (a click in the pane, then `xdotool type`, no Enter; the run fails unless the screen then
  shows `❯ hello`); `S6`, last, for each send still running at 45 s, Claude Code's prompt and whether the text
  arrived, 75 s after that send started (15 s past the 60 s draft hold).
- Each scenario logs one `Sn:` line (the seconds the send took or `still blocked at 45 s`, its exit code, its stdout
  and stderr), then the states `hc get` reported over the next 10 s, the bottom of the screen and the transcript
  lines that hold the sent text (a user message with its whole text, or a `queue-operation`). The shots go to
  `send/shots`: `s1-idle-empty`, `s2-draft-before`, `s2-idle-draft`, `s3-working-before`, `s3-working` (after S3's
  and S4's sends), `s4-working-again`, `s5-draft-before`, `s5-idle-draft-force`, `s7-draft-before`,
  `s7-idle-draft-window`, and `s6-after-sn` per blocked send. The log is `send/send-proof.log` and ends with a
  summary of the `Sn:` lines; `run.sh` then prints `run.sh send: exit <status>` and the report's count line. The run exits 0 whatever `hc send`
  does; it fails only when its own setup breaks (no X display, the layout or the app, Claude Code never taking input,
  the held turn not staying open by itself, or the window not taking the typed draft).

What it measured with Claude Code 2.1.351:

- A click and a draft typed through the window hold the send: S7 was still running at 45 s and stopped (exit 124,
  nothing printed). Once stopped, the text never arrived: 75 s after the send started the prompt still shows
  `❯ hello`, hc reports `idle`, and no transcript line holds the text (`s6-after-s7.png`). The run does not separate
  the draft from the person's last key or click, which is how `hc --help` words `draft_wait`. Inferred, not driven
  here: the chat card runs the same `hc send` and stops it at 30 s, so its send is lost the same way.
- A draft typed with `hc keys` does not hold the send, with or without `--force`: S2 and S5 returned in 0.4 s and the
  text is pasted after the draft, so Claude Code receives one user message `helloSecond message, sent over a typed
  draft.`.
- With an empty prompt the send returns at once, idle (S1, 1.4 s) or working (S3 and S4, 0.2 s each, both reporting
  `"status":"working"`). Claude Code queues both messages (`queue-operation` enqueue, then remove), moves the running
  `sleep 600` to the background (`1 shell still running`) and answers them; hc reported the turn `done` 1.1 s after
  S4's send returned.
- Not measured here: a core on another machine.

## The image proof

`run.sh image` runs `image-proof.sh` in the same container as the `herdr` mode, with the probe mod `image-probe/`
(`main.js`, `mod.json`) copied into a scratch app home (`/tmp/herdr-home`), and answers four questions with one `Qn:`
line each. The probe draws `image(path)` for each `{label, path}` of its props (a tab per case, `tab.new` with `mod` and
`props`), re-reads a cells file if it is given one, draws again every 500 ms, and runs two jobs a tab starts with its
props: the write routes (Q2) and the pull from a machine (Q3). A picture counts as drawn when its flat colour (one colour
per format) covers more than 2000 pixels of the shot: the probe draws each 160x100 px, so a drawn picture covers about
14,500 (about 3,300 for the large pictures of 700 KB and more, which colour only a strip) and a missing one 0. The shots go to `image/shots` (`q1-form-<form>`, `q1-names`, `q1-late-1-missing`,
`q1-late-2-appeared`, `q1-late-3-new-path`, `q1-swap-1` to `-3`, `q1-broken`, `q2-written-*`, `q3-remote-*-drawn`); the
log is `image/image-proof.log` with the probe's records (`probe.log`), Pi's and OpenCode's transcripts of the image
turns and the app's log beside it. The run fails only when its own setup breaks (no X display, the layout or the app, a
fixture picture that cannot be made, the probe mod never starting); what Herdr does is the answer.

- Q1 draws four pictures (png, jpeg, gif, webp, 120x80 each) through nine path forms, then names, a late file, a replaced
  file and broken files. Q2 times the largest `exec` argument and `writeTextFile` text, and three routes for a picture's
  bytes. Q3 adds a second hc core as the machine `other` (`hc machine add --session machine-b --via 'env -u HC_SOCKET
  HOME=... XDG_RUNTIME_DIR=... sh -c'`, as the image has no ssh), so a transfer measures the route, not a network, and
  moves a 1 MB picture (about 1,014,000 bytes of random pixels, which a PNG cannot shrink) to and from it. Q4 runs Pi
  and OpenCode each twice on the fake server, with a model set to take images (the copies of `pi/models.json` and
  `opencode/opencode.json` under `$HOME` are edited, not the repository's): once with the picture attached (`pi
  @file`, `opencode run -f file`) and once with a turn where the agent calls its `read` tool on the picture.

What it measured with Herdr 0.1.21, hc 0.1.23, Pi 0.73.1 and OpenCode 1.19.6:

- Q1: `image()` loads a file by a path relative to the app's folder, whether it names the folder
  (`cache/chat-images/a.png`), `./` it or the folder's root (`a.png`), for png, jpeg, gif and webp. An absolute path
  inside the folder, a `file://` path, a `../` path (inside or outside the folder) and an absolute path outside draw
  nothing, as the app logs `asset paths resolve against the application directory`; a symlink inside the folder to a file
  outside it draws. The format comes from the bytes: a PNG named `.jpg`, a JPEG named `.png`, a file with no extension, a
  name in capitals and a name with a space all draw. A 1 MB PNG draws too.
- Q1: an element drawn while its file is missing draws nothing and the app logs a WARN and an ERROR on every draw; the
  picture shows by itself once the file exists at that path (at most 3 s later, the probe drawing every 0.5 s), with no new
  path. A path the element has drawn keeps its picture: a file replaced under it, by a rename or in place, does not show
  (the old picture stays), so a cache must give each picture a name that never holds other bytes (a hash of them). An
  empty file, a text file, a truncated PNG and a folder draw nothing and log an ERROR each (the log names an SVG parse
  failure for the empty and the text file); the window's `errors` stays empty.
- Q2: one `exec` argument may hold 131,071 bytes and no more (131,072 fails with `Argument list too long`), and the
  arguments together have a limit between 524,284 bytes (four of 131,071 pass) and 2,097,136 bytes (sixteen fail). `writeTextFile` takes at most 1 MiB of
  text (`Text file exceeds 1 MiB`), writes UTF-8 only (U+00FF becomes two bytes), makes missing folders, refuses to
  replace a file unless `expected` is its current text, and a relative path lands where the app was started, not in the
  app folder, so use `appHome()`. `hc(["file","write",path])` has no stdin and makes an empty file. No other function of
  `herdr.d.ts` writes a file from bytes (the `feedback*` ones are frame-only). Bytes reach the folder as base64 text: one
  `writeTextFile` file (so an image under about 768 KiB) and `base64 -d` through `exec`, two files for the 1 MB picture, or 14 `exec` runs
  of 96 KiB chunks; each result has the source's SHA-256 and draws by its path. The times differ from run to run and
  were taken while the probe's other tabs kept running `exec` every 0.5 s, so they are upper bounds under load; one
  run gave 62 ms for one file, 62 ms for two files and 370 ms for the chunks (`image-proof.log` has each run's own).
- Q3: `hc` has no command that copies a file from a machine to this computer. `hc put <machine/terminal> <file>` sends
  this computer's file to the terminal's machine and prints where it landed (under that machine's hc state folder; 62 ms
  for the 1 MB picture); `hc file read --on` is text only (it refuses a picture and says `for bytes: hc exec cat`);
  `hc exec --on <machine> cat <file>` returns the bytes untouched (87, 88 and 160 ms for 1 MB in one run's three tries, the same SHA-256). From a mod,
  `exec("base64", ["-w0", file], {on: machine})` prints the text (`herdr.d.ts` gives 8 MiB of output, not measured here), and the Q2 steps write it: 193 ms in all for the 1 MB picture in that run, drawn by its path.
- Q4: Pi's session file holds an image in a message's `content` as `{type: "image", mimeType, data}` with the bytes as
  inline base64, in the user message when the person attaches it and in the `toolResult` message of its `read` tool.
  OpenCode's export holds a `file` part `{type, mime, url, filename, ...}` with the bytes inline as a `data:` URL, in the
  user message (beside a synthetic `text` part that says the Read tool ran), and `state.attachments[]` entries of the same
  shape under the `tool` part of its `read` tool. Each decodes to the picture's own bytes.

## The Effect proof

`run.sh effect` asks whether Effect 4 runs inside a Herdr mod. It first builds the probe's bundle on the host
(`effect-probe/build.sh`: `npm ci` from `effect-probe/package-lock.json`, which pins `effect` 4.2.1, `esbuild` 0.28.2 and
`acorn` 8.19.2, then one minified ESM file, `effect-probe/dist/main.js`, from `effect-probe/main.ts` with `gpui-kit`,
`gpui-base` and `herdr` left external; the folder `dist/` and `node_modules/` are not in git), because the container has
no network. The product's own build (`src/plugins/agents`, plain `tsc`, no runtime dependency) is untouched.

The build carries a shim, because Herdr's runtime freezes the prototypes of `Object`, `Function`, `Array`, `String` and
`Number` and lacks some globals Effect uses. At bundling time an esbuild plugin parses each of Effect's own files (the
files on disk stay as installed) and rewrites, in the bundle, every assignment `a.<property> = v` whose property is one of
the frozen prototypes' data properties (`toString`, `name`, `length`, `constructor`, ...) into `__herdrShim_set(a, "<property>", v)`,
every `a[key] = v` whose key is an expression (it may be any of those names, as when Schema decodes an object with a
`constructor` key) into `__herdrShim_set(a, key, v)`, and every `Object.assign(...)` into `__herdrShim_assign(...)`. They assign as before and
fall back to `Object.defineProperty` (value, writable, enumerable, configurable) only when the assignment would hit a
read-only property an object inherits; `__herdrShim_assign` converts its target and sources to objects as `Object.assign` does. The
bundle's banner holds those helpers (and the one they share), each named with the prefix `__herdrShim_` so that no name a
mod declares at its top level can clash with one. The bundle gets `TextEncoder`, `TextDecoder`, `AbortController` and
`AbortSignal` from maintained packages (`bin/plugin/polyfills.mjs`) through esbuild's `inject`, in its own scope and each used
only when the runtime has none. The build prints and
writes (`dist/shim-sites.txt`, copied to `effect/shim-sites.txt` by the run) the number of rewritten sites and each one's
file and property, and the compound, logical, `++` and `--` writes to the same properties it left alone, so an Effect
upgrade can be judged by that number (the build line of each run's log gives the counts). After bundling the build runs the
same sources in Node with the five prototypes frozen, the globals the runtime lacks deleted and `setTimeout` and
`setInterval` refusing calls, and the probe's own checks must pass there; it also compares the banner's `__herdrShim_assign`,
the packages' `TextEncoder` and `TextDecoder` with Node's own on fixed cases and 4,000 pseudo-random byte strings. So the build fails fast:
`sh test/agents/effect-probe/build.sh --no-shim` builds without the shim and exits 1 with `Cannot assign to read only
property 'toString'`, the failure Herdr gives; `--measure` also times decoding a 10,000-key Record with and without the
rewrite of computed keys; any other argument exits 2.

What the shim does not cover (kept as limits): writes that are not plain `=` on a computed key or a frozen name
(compound, logical, `++`, `--`: listed in `shim-sites.txt`, not changed, and only harmful when the key names an inherited
read-only property; the loaded Effect code has 12), destructuring and `for ... of` targets, `Reflect.set`, an object whose own
`set` trap throws, `AbortController` listeners with the `once` option, `DOMException`, the static methods of
`AbortSignal` (`abort`, `timeout`, `any`) and the `stream` option of `TextDecoder`.

`effect-proof.sh` then runs
in the same container as the `image` mode: it installs this checkout's Workspaces layout into a scratch app home, copies
the probe mod (`effect-probe/mod.json`, the bundle as `main.js`) and a control mod with no Effect in it, opens a tab for
each, and prints one `Qn:` line per question from their JSON-line log (`effect/probe.log`; the run's log is
`effect/effect-proof.log`, the shot `effect/shots/q8-result.png`, the app's log `effect/app.log`). The run exits 1 when
the bundle does not build, the layout does not install, the app does not start or the control mod never logs, and also
when the probe never logs `init`, after it prints every answer it can; otherwise it exits 0 whatever Herdr answers. A
`verdicts:` line gives each question's yes or no, so two runs compare.

What the question set asks: Q1 which timers and other globals the runtime has and whether a resolved Promise's reaction
runs before the next frame; Q2 the bundle's size and the time from the tab's creation to the probe's `init` record; Q3
`Effect.sleep("200 millis")` on Effect's own clock, else once on a clock backed by the mod's `cx.sleep`; Q4 `Effect.retry`
with `Schedule.exponential("50 millis")` on an effect failing three times; Q5 a fiber sleeping 5 s, interrupted after
100 ms, and its finalizer; Q6 a one-permit `Semaphore` around three 100 ms tasks; Q7 a `Schema.Struct` decoding a
transcript-like line and one missing `message`; Q8 a line an Effect computed, drawn into the probe's element on a magenta
background the run counts in the shot.

What it found with Herdr 0.1.21 and hc 0.1.23, in two runs of the shimmed bundle (run 1 and run 2) that exited 0 and gave
the same verdicts on the `verdicts:` line (`Q1=no`, `Q2` to `Q8` yes). Every figure below is from the `Qn:` line of those
two logs, or their `build:` and `bundle:` lines, as named:

- Build (`shim:` and `build:` lines, both runs): 232 rewritten sites in 45 files, 183 of them computed-key writes, 29
  `Object.assign` calls, 8 `name`, 8 `length`, 2 `entries`, 1 `filter`, 1 `replace`; 12 compound, logical, `++` or `--`
  writes left alone (listed in `effect/shim-sites.txt`). The Node check printed `loaded under frozen prototypes, 6 answers,
  all ok` in both.
- Q1 (the `Q1:` line): the runtime has `setTimeout`, `clearTimeout`, `setInterval`, `queueMicrotask`, `performance.now`
  and `process`, but calling `setTimeout` throws `` `setTimeout` is not available in the shell: use cx.timer.after(ms,
  callback) `` and `setInterval` likewise (`cx.timer.every`); `queueMicrotask` works. It has no `setImmediate`,
  `structuredClone`, `AbortController`, `AbortSignal` or `MessageChannel`, and none of `TextEncoder`, `TextDecoder`,
  `Event`, `EventTarget`, `Headers`, `Request`, `Response`, `ReadableStream`, `Intl`, `WebAssembly` and others (the line
  lists them). A Promise reaction queued in `init` ran 12 ms later in run 1 and 21 ms later in run 2, with one frame drawn
  in between, so a resolved Promise does not run before the next frame. The line lists the frozen prototypes: `Object`,
  `Function`, `Array`, `String` and `Number`; `Error`, `Promise`, `Map`, `Set`, `Date` and the typed arrays are open, no
  constructor is frozen, `globalThis` is extensible. `Object.assign(Object.create({}), {toString() {}})` and
  `o.toString = ...` throw `'toString' is read-only` while `Object.defineProperty` works.
- Q2 (the `Q2:` line and the `bundle:` line of `effect-proof.sh`): the shimmed bundle is 112,345 bytes, 38,300 gzipped
  (`gzip -9`; `build.sh` prints 38,372 with zlib level 9). Its `init` record came 25 ms after the tab was created in run 1
  and 40 ms in run 2; the module evaluated under 1 ms before `init` ran.
- Q3: `Effect.sleep("200 millis")` on Effect's own clock fails with the `setTimeout` text above, because Effect's clock
  calls `setTimeout`; on a clock whose `sleep` waits with the mod's `cx.sleep` it completed after 202 ms in both runs. Q4 to
  Q6 ran on that clock.
- Q4: 4 tries; gaps of 51, 102 and 202 ms in run 1, 51, 112 and 200 ms in run 2. Q5: the fiber stopped as interrupted, its
  finalizer ran, 0 ms from the interrupt to its end, in both. Q6: three 100 ms tasks ran back to back, never overlapping
  (1-101, 102-203, 203-303 ms in run 1; 1-102, 102-203, 203-303 ms in run 2).
- Q7: the full line decoded to its fields; the line missing `message` failed with `SchemaError: Missing key at
  ["message"]`; a record of strings on `{constructor}` and on `{toString}`, and a struct with a `valueOf` field on
  `{valueOf}`, decoded, in both runs (Schema writes such keys with `a[key] = v`, which a frozen `Object.prototype`
  refuses without the computed-key rewrite).
- Q8: the probe's element shows the line an Effect computed, `Effect computed 6 x 7 = 42`, on a magenta background that
  covers 43,471 px of `effect/shots/q8-result.png` in both runs.

## The host-block probe

`run.sh host-probe` asks, in Herdr 0.1.21, two things about copies of one mod: whether a layout block that names a mod with
a prop and has no size runs that mod's view and its own `cx.timer.every` with no pane of the mod open, and whether such a
copy and the mod's pane copies share module state while they are alive together. `host-probe.sh` installs this checkout's
Workspaces layout into a scratch app home with one extra block at the end of the root's children (`{"id":"probe-host",
"type":"block","content":{"mod":"host-probe","props":{"role":"host"}},"size":{"px":0}}`; the checkout's layout file is not
touched) and the plain-JavaScript probe mod (`host-probe/main.js`, no build), which keeps a counter, an object made at load
and a list of live copies in its module and logs each copy's start, its 250 ms ticks and its `localStorage` keys. The run
prints one `Qn:` line per question: Q1 the block's copy starts with `props().role === "host"` and ticks for 60 s with no
other copy open, per 10 s (when `px: 0` starts no copy, the app restarts with `px: 1` and the line says so); Q2 two pane
copies opened at once see each other's entry and the same load-time object, and the block's copy sees both; Q3 the block's
copy still ticks for 30 s after both pane copies close; Q4 it still ticks after a new space and a new tab are focused; Q5
whether `localStorage` is shared between copies; Q6 whether the block takes visible space (pixels of its magenta colour in
two shots). The records are in `host-probe/probe.log`, the run's log in `host-probe/host-probe.log`, the shots in
`host-probe/shots`. The run exits 1 only when the harness's own setup breaks, whatever Herdr answers.

## The loop probe

`run.sh loops` asks, in Herdr 0.1.21, five things a shared view loop is built on. `loop-proof.sh` installs this checkout's
Workspaces layout and the plain-JavaScript probe mod (`loop-probe/main.js`, no build) into a scratch app home and prints one
`Qn:` line per question from the probe's own log. Q1: a task started with `cx.spawn` awaits a promise that is resolved
inside `render`; the line gives values and no verdict: for each kind of trial (resolved in `render` with a timer
invalidating the view every 8 ms, resolved in `render` after one `notify` and no timer, resolved in a `cx.timer.after`
callback as the comparison) whether the task resumed, the time from the resolve to the resume, the `cx.phase()` where it
resumed, the frames drawn between them and the timer callbacks that ran between them (none means no other host entry came
in between). Q2: `entity.set_props` on a retained child, called from init, a promise continuation, a task before and after an
await, a `cx.timer.after` callback, a `setTimeout` callback, `render`, an `on_click` handler (the proof clicks the view with
xdotool, once the probe has logged the Q1 answer, and again every second until it logs the Q2 answer) and an `on_size_change` callback; the attempt in `render` also waits for the Q1
trials to end; for each the line gives the phase `cx.phase()` reported, whether the call threw
(with the message) and whether the child's `update(props)` ran with the props given. Q3: seven copies of the probe share a
tab, each reading one thing in `render` (`agents()`, `panes()`, `terminals()`, `focused()`, `spaces()`, the shared value,
nothing), beside a driver copy that reads nothing in `render` and does the harness's own reading (`panes()`) and writing
(`setShared`) in its timer, so that no counted copy does either; the proof causes one change at a time and counts each
counted copy's renders in the 4 s after it: a stand-in agent
(`loop-probe/standin.sh`, which reports over OSC 7501) told to work with `hc send`, a label set with `hc label`, a terminal
started with `hc run --bg`, a pane renamed, the focus moved, a space renamed (the app's own commands), and a `setShared`
write by the driver copy; a quiet window comes first, during which every copy's 250 ms timer runs without a notify (a timer tick alone). One change can touch more than one reading, and a change
that re-renders every mod shows in the copy that reads nothing too, so the line credits a reading with the causes whose
window held more of its renders than the reads-nothing copy's in the same window (that copy against its own quiet window),
marks a cause whose command answered an error, and the `Q3 matrix:` line under it holds every count; unless the reads-nothing
copy logged its init and drew at least once, the counts have no baseline, and the line says so with the verdict no. Q4: a copy of its own, alone in a tab, calls
`cx.timer.after(0, callback)` and `cx.spawn(task)` once each from inside `render`; for each the line gives the phase
`cx.phase()` reported there, whether the call threw (with the message) and whether its callback or task ran later, in which phase and
how many milliseconds after (the task also awaits a sleep and says in which phase it resumed). Q5: a copy that notifies itself from its own
timer every 100 ms sits in a tab; the proof opens and selects another tab, which hides it, checks every 0.5 s that the window
is still on the other tab, counts the copy's timer callbacks and its renders over the 3 s it stays hidden, then selects the
copy's tab again with `tab.select` and gives the time from that command to the copy's first render, and its renders in the 2 s
after the select is confirmed; the gap between each select and the status that confirms it is in neither window. The `verdicts:`
line says yes only when the measure held: Q1 needs at least one trial whose promise a render resolved (a timer's resolve does not
count), Q2 every place exercised, Q3 the reads-nothing copy, having drawn, Q4 both calls made in a render, Q5 renders before the
hide, timer callbacks while hidden and a window that stayed on the other tab at every check.
The records are in `loops/probe.log`, the run's log in `loops/loop-proof.log`, the shots in `loops/shots`. The run exits 1
only when the harness's own setup breaks, whatever Herdr answers.

## The engine probe

`run.sh engine` measures what an Effect engine costs a view loop. `engine-probe/` holds one view the size of the sidebar's
agents list (twelve cards, each a row with a title, a status line and two actions, one card's status line changing once a
second) and two mods that draw it: `plain.ts` on the smallest loop that can (a model, the pure `update` of `program.ts`, the
view, one redraw each time the queue of messages is drained) and `effect.ts` on a loop whose commands are Effects, whose timer
is a Stream, whose stored pins are decoded by a Schema and whose ports come from a Layer, run on the mod's own clock with
microtask scheduling as the agents plugin runs Effect. `engine-probe/build.sh` builds both on the host, since the container
is offline (`npm ci` from `engine-probe/package-lock.json`, then the product's bundler, `bin/plugin/bundle.mjs`, into
`engine-probe/dist/plain/main.js` and `dist/effect/main.js`, each with its `mod.json`, and minified copies in
`dist/minified/`), prints each bundle's bytes, gzipped bytes and sha256, and runs `check.mjs`: both bundles in Node under the
mod runtime's limits (frozen prototypes, missing globals, timer functions that refuse the call) must draw twelve cards and the
same tree after the open, a timer period, a pin and a focus. `engine-proof.sh` opens each mod in a tab five times, alternating
which goes first, and prints `Q1:` the bytes of both bundles beside today's Workspaces sidebar bundle, `Q2:` the milliseconds
from the call that created the tab to the copy's `init`, its first `render` and its first layout (the root's first size
report, which stands in for the first paint), every round's value with the median (a throwaway mod is opened and closed
first, so the first mod opened after the start costs neither bundle), and `Q3:` whether each loop keeps drawing from its timer, with the pixels that
differ between the two shots. The records are in `engine/probe.log`, the rounds in `engine/trials.txt`, the run's log in
`engine/engine-proof.log`, the shots in `engine/shots`. The run exits 1 only when the harness's own setup breaks.

## The hand-back proof

`run.sh handback` runs `handback-proof.sh` in the container with no Herdr: Claude Code 2.1.351 headless on a fake server of
its own, `handback-capture/serve.mjs`, which reads `handback-capture/scenario.json` (the shared `serve.mjs` cannot give
it: the parent's answer depends on the notices the conversation holds so far). One prompt makes the parent start four
sub-agents in the background in one answer, each call with an id the scenario names:

- `resumed` prints a line and ends. When its notice reaches the parent, the parent loads the `SendMessage` tool (a
  deferred tool, which Claude Code accepts only after `ToolSearch` loaded it) and sends the finished sub-agent a message.
  Claude Code resumes it; it answers and ends again.
- `ordinary` waits twenty seconds and ends with an ordinary notice.
- `running` waits five minutes, so it still runs when the proof stops Claude Code.
- `refused` is an `Agent` call of a sub-agent type that does not exist, answered with an error result and no agent id.

The proof stops Claude Code (SIGKILL) two seconds after the parent answered the last of the three notices. It then prints
each finding as a `fact:` line with the file and line it comes from, and a `check` line (`ok` or `FAIL`) where the run
compares two records: the launch record of each sub-agent (the parent's tool result and the agent id it names), the
first notice of `resumed`, the `SendMessage` call and its tool result, the second notice of `resumed` with its
`<task-id>` and the `<tool-use-id>` of the `SendMessage` call, the ordinary notice, the absence of any notice for
`running` and its files that say it still runs, and the error result of the refused call. It also prints one line per
record of the parent's transcript. A fact it did not find is a failed line of the report, and the facts that wait on it
are skipped. The log goes to `$AGENTS_OUT/handback/proof.log`, the fake server's log to `server.log`, the config
root's `projects/` tree to `projects/`, and the parent's transcript as the agents plugin's fixture keeps it (no
`api-request` line, each attachment cut to its type, strings over 400 characters cut) to `parent.trimmed.jsonl`. Run it
with `sem --id se-heavy -j 2 --fg sh test/agents/run.sh handback`.

## The attach proof

`run.sh attach` runs `attach-proof.sh`: Claude Code on the fake model server in a scratch herdr-core terminal, with an
image on the container's X clipboard (xclip) and no app, driven with `hc keys` and `hc send` as the chat drives it. Each
experiment starts from an idle prompt, changes one thing and prints one `E<n>:` line with the user records the transcript
gained (place, meta or not, parts, the start of the text); the predictions are in the script's header. The run of
2026-12-21 answered: a ctrl+v, then the cut and yank of the line (ctrl+e, ctrl+u, ctrl+y), then `hc send` of a newline
and text keeps the image part in the record that holds the text (`E1-cut-yank`, as `E1-control` without the cut); `hc send`
after a ctrl+v sent with `hc keys` answered in about 0.2 s, so no draft hold applies (read from `E1-control`'s timing);
ctrl+a then ctrl+u puts the sent text before the token (`E3-line-start`), ctrl+e alone after it (`E3-line-end`). It fails
only when the terminal, Claude Code or a turn does not come up. The log goes to `$AGENTS_OUT/attach/attach-proof.log` with
the transcript and the fake server's log beside it. Run it with `sem --id se-heavy -j 1 --fg sh test/agents/run.sh attach`.

## The editor proof

`run.sh editor` runs `editor-proof.sh`: this checkout's editor mods and Workspaces layout installed with `bin/install
--without agents --without browser` into a scratch app home (the five mods are bundled on the host first, by `npm run emit`
of the editor plugin, as the release does), then the real app driven with the pointer and the keyboard. The mods' views
publish no accessibility nodes (the tree holds the window alone), so a button is found by the dark pixels at its place in a
shot of the 1440x900 window, and every fact is proved where it lands, never by the probe's own say-so:

| Check | Proved by |
|---|---|
| the mods install, `herdr-app check` passes on each | the install's exit, the app's check on every mod folder |
| a typed change saved with cmd-s (Super+S on Linux) | the typed text in the file, and the unsaved mark and Save gone |
| a typed change saved with the Save button | the typed text in the file, and Save gone |
| a read-only file shows no Save until Edit | a file on another machine (a second herdr-core added with `hc machine add --via`, as `paste` does; its files are the container's): typing changes neither the file nor the button, Edit then typing draws Save, and Save writes the text on the machine |
| the changes list shows the saved file | one row under Changes while `git status` lists the one change `a.txt` |
| a commit from the commit box | the newest commit of the scratch repository has the typed message and holds `a.txt`; the list is empty after it (the confirmation "Stage all and commit" is answered) |
| the file tree shows a new file | one more row once the file exists on disk |
| the search finds a typed text | the match's highlight is drawn for the text typed by cmd-s, and none for a text that is in no file |

The image carries ripgrep (a layer of its own in the `Dockerfile`), which the Search view runs. The files the editor saves
outside the repository (`/tmp/editor-local`, `/tmp/editor-remote`) keep the repository's one change the cmd-s file. Shots
go to `$AGENTS_OUT/editor/shots`, the log to `editor-proof.log`. Run it with `sem --id se-heavy -j 1 --fg sh
test/agents/run.sh editor`; a run takes about two minutes.

## The chat-remote proof

`run.sh chat-remote` runs `chat-remote-proof.sh`: Claude Code on the fake server, idle (no prompt sent), in a tab with a
second pane (a `sleep` terminal on its right), first on this computer (the Default workspace) and then on a second
herdr-core reached as another machine (`hc machine add --via`, as `paste` does), with this checkout's Workspaces layout, the
agents plugin and the probe mod (`probe-lib.sh`, the probe `herdr.sh` also reads) installed in a scratch app home. The second
core's part runs with a workspace whose core is that machine active. No harness mode makes one active, so the run writes
the store the sidebar follows (`<app home>/workspaces/workspaces.json`) and chooses the workspace in the workspace popup with
the pointer. It observes: it changes no file of the checkout, and a check that fails is a finding, kept failed.

For each place the pane is turned into its chat and back with `chat.toggle` five times while Claude Code is idle, twice
after one finished turn and once while a turn runs (the fake server's held prompt, a `sleep 600` tool call, stopped with
Escape afterwards). On the second core the toggle that turns the pane back is then pressed while `bin/install` installs the
mods over the running app: a `cp` first on the install's `PATH` presses it as the install is about to write the chat toggle's
mod. Up to three reinstalls move the press against that write until it falls between the toggle's start and end lines. The
pane is then turned into its chat and back five more times.

Last, a reload cuts the toggle while it turns the second core's pane into its chat, between `terminal.park` and
`pane.split`. The app reloads a mod some hundreds of milliseconds after its files are written, longer than a whole
toggle, so the run first measures that delay (it writes the chat mod's manifest over itself three times and reads the
app's warning of stranded script tasks) and then has the `cp` shim write the manifest, the last of the mod's files, wait
the delay less 70 ms, press the toggle and hold the install for 2 s, so no later write moves the reload. Up to three
installs move the press by 60 ms until the next instance of the chat mod repairs the terminal and no chat pane stands.
The one that does, or the third, is recorded with the first state of the window from the reload on that shows the terminal
in no pane and no chat pane, and the state after the repair. The pane is then turned into its chat and back five more
times. The probe mod looks every 100 ms in this mode.

After each toggle, once it has ended in its log (or 20 s passed) and the probe has logged the window, the run writes one
record to `$AGENTS_OUT/chat-remote/states.jsonl` and prints it: the active workspace, the shared `chat.panes` pairs, the
terminal's `terminals()` row (address as written, `status`, `state`, labels) and any other row with the same terminal id,
`agents()` for it, its agent card, whether an Unplaced row names it, the `chat-toggle:` lines of every `<app home>/logs/*.log`
not printed before, and the milliseconds from `chat.toggle` until the probe shows the chat pane in the terminal's place or
the terminal back in its tab (the probe looks every 300 ms, so a time is good to about half a second). The record of the
toggle pressed during the reinstall also holds the time the mod was written and the app log's lines around the press.

The card and the Unplaced row are each read two ways. By the rule: `visibleAgents` over `withChatAgents` for the card and
`unplacedTerminals` for the row, the checkout's own functions over the window's data, with the app's store and active
workspace. Drawn: a shot of the sidebar (`shots/*.png`), since the accessibility tree names only buttons. The pixels are cut
from control shots taken before any toggle, and checked there:

- the "Unplaced" header from a shot taken while a terminal no space holds exists (`hc run --bg`), found in it and not in the
  shot without it;
- each place's card (its last line, the space's badge and name) from what differs between the shot with the card's pane
  focused and the shot with the other pane focused, found in both and nowhere once the card is painted over.

An oracle that fails is removed, so every check that reads it fails as unreadable.

Each line of the report names its place and phase. A fact that could not be read (a shot, a record, a log line, the judge
itself) fails its check.

| Check, for each place and phase | Held when |
|---|---|
| no Unplaced row names the terminal | the rule and the shots name none of the states where the pane is turned into its chat, nor the one the toggle pressed during the reinstall leaves |
| the terminal keeps its agent card | in those same states the sidebar's rule lists it once (on its chat pane while parked) and the shot holds the card's pixels |
| each toggle shows within 5 s | the panes show it in time, and its log lines start it, hold one `landed` line for each step the start line names and end it, with no override |
| while a turn runs | the terminal reports `working` in both states |
| in the five idle round trips and the five after the reinstall | no `chat-toggle:` line says an earlier toggle was overridden, and every toggle that started has its end line before the next press |
| the toggle pressed during the reinstall | the install wrote the chat toggle's mod between the toggle's start and end lines |
| the cut toggle | the next instance logs a `repair:` line, no split landed and the tab holds no chat pane; from the reload on the window showed the terminal in no pane and no chat pane; after the repair it is back in its tab, the repair lands every step and ends, no Unplaced row names it and it keeps its card |

Shots, the log (`chat-remote-proof.log`), the records, the app's logs (`app-logs/`), the probe's log and the installs' output go
to `$AGENTS_OUT/chat-remote`. Run it with `sem --id se-heavy -j 1 --fg sh test/agents/run.sh chat-remote`.

## Fake model server: the candidates

Compared on 2026-12-16. Needed: a permissive license, Anthropic Messages streaming with `tool_use`, OpenAI chat
completions streaming with `tool_calls`, and a scripted sequence (turn 1 a tool call, turn 2 text after the tool
result).

| Candidate | License | Last release | Anthropic stream + tool_use | OpenAI stream + tool_calls | Scripted sequence | Runtime |
| --- | --- | --- | --- | --- | --- | --- |
| [mock-llm-server](https://github.com/acus9345/mock-llm-server) | MIT | 0.2.2, 2026-12-07 | yes | yes | queue, rules on the last user message, function rules on the whole request | Node 20+, zero dependencies |
| [llm-mock-server](https://github.com/theblixguy/llm-mock-server) | MIT | 1.1.0, 2026-06-12 | yes | yes | `replySequence` per rule, `whenToolResult` | Node 22+, fastify, zod and four more |
| [fakellm](https://github.com/1dg618/fakellm) | MIT | 0.3.5, 2026-05-22 | yes | yes | rules on `turn` and `tool_result_contains` per conversation | Python 3.10+, FastAPI, uvicorn |
| [llmposter](https://github.com/SkillDoAI/llmposter) | AGPL-3.0 | 0.5.0, 2026-07-07 | yes | yes | named state machines | Rust binary |
| [MockServer](https://www.mock-server.com/mock_server/llm_response_mocking.html) | Apache-2.0 (its repository; the LLM page states none) | not stated on the LLM page | tool calls yes; streamed tool calls not documented | same | `conversationPredicates` with `turnIndex` | Java |

Chosen: **mock-llm-server 0.2.2**. It covers both APIs with streamed tool calls (tested by its author against the
official SDKs), has the newest release, needs no dependency beyond the Node already in the image, and its function
rules see the whole conversation, which Claude Code's trailing system message requires. llmposter is out on its
license; MockServer does not document streamed tool calls for these two APIs; fakellm and llm-mock-server would also
work but bring a Python stack or six npm dependencies.

## What each transcript holds

Each holds the user prompt, the shell tool call, its result `fake-tool-ok` and the final text:

- Claude Code: `~/.claude/projects/-work/<session>.jsonl` (`user`, `assistant` with `tool_use`, `user` with
  `tool_result`, `assistant` with text, among its bookkeeping lines). A message sent with a pasted image is followed by
  a second `user` record with `isMeta: true` and only the text `[Image: source: <path>]`, so a check for the message's
  image part reads the last user record that is not meta (`last_user_has_image` in `composer-proof.sh`).
- Pi: `~/.pi/agent/sessions/--work--/<session>.jsonl` (`message` lines with roles `user`, `assistant` with a
  `toolCall`, `toolResult`, `assistant`).
- OpenCode: `opencode export <session>`, its documented export (a user `text` part, a `tool` part with input and
  output, a `text` part). Its database is never opened.

