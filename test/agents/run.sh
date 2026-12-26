#!/bin/sh
# Runs Claude Code, Pi or OpenCode for one real turn in the chat's Docker harness, offline, against a fake model server
# that answers with canned replies (replies.json): the agent calls its shell tool once, then writes the final text.
# Each agent's own transcript goes to $AGENTS_OUT/transcripts; `herdr` starts all three in Herdr terminals instead and
# saves a shot of each finished turn to $AGENTS_OUT/shots. `pane` starts no agent: it tries, in Herdr, whether a mod pane
# can take a terminal pane's place and give it back, and logs what Herdr answered to $AGENTS_OUT/pane (pane-proof.sh).
# `send` starts Claude Code in Herdr terminals on its fake server and times `hc send` to it idle, over a typed draft and
# while it works, with shots, to $AGENTS_OUT/send (send-proof.sh).
# `image` starts no Claude Code: it tries, in Herdr, which paths and formats a mod's image() draws, how a mod writes a file
# under the app's folder, how an image on another machine reaches it, and what Pi's session and OpenCode's export hold for
# an image, and logs the answers to $AGENTS_OUT/image (image-proof.sh).
# `effect` starts no Claude Code: it bundles a small Effect program into a probe mod on the host (effect-probe/build.sh, whose
# `npm ci` installs from npm's cache, else the registry), then tries, in Herdr, whether Effect's timers, retry schedule, interruption,
# one-permit semaphore and Schema decode run in a mod, with the bundle's size and load time, and logs the answers and a shot
# to $AGENTS_OUT/effect (effect-proof.sh). The container stays offline.
# `sidebar` starts Claude Code on a held turn in Herdr with this checkout's Workspaces layout and shows the sidebar's two
# agent card styles in shots, the hover actions, the menu row that opens Settings and the style chosen in Settings > Look,
# to $AGENTS_OUT/sidebar (sidebar-proof.sh); it fails when a check of the script's header fails.
# `commands-probe` starts no Herdr: it runs the plugin's own code that asks Claude Code for its commands and lists a
# folder's files, on a project with a command of its own and a git work tree, and checks the answers, that no transcript
# is written and that the fake model server sees no request; the log goes to $AGENTS_OUT/commands-probe/probe.log
# (commands-probe.sh).
# `composer` starts Claude Code on the fake server in Herdr with this checkout's chat beside it and types into the input
# card as a person does: it shows the completion menu for a slash and for an at sign, moves the highlight, closes the menu,
# picks a command and a file and sends them, with shots, to $AGENTS_OUT/composer; it fails when a check of the script's
# header fails (composer-proof.sh).
# `attach` starts no app: it pastes an image into Claude Code's own prompt in a scratch Herdr terminal (the image on an X
# display's clipboard), then sends text behind it the ways the chat can (with the prompt's line cut and yanked back, with
# a caret move, with no key between), and logs for each which user records the transcript gained, whether the image is an
# image part of the record that holds the text, and how long `hc send` waited, to $AGENTS_OUT/attach (attach-proof.sh).
# `subagents` starts no Herdr: it runs Claude Code headless on a prompt that starts two sub-agents, one of them sleeping,
# lists the config root's projects folder twice a second while it runs, and logs where Claude Code wrote each sub-agent's
# conversation, how the parent's transcript names it and how its file grows, to $AGENTS_OUT/subagents/proof.log
# (subagent-proof.sh).
# `requests` starts Claude Code in Herdr on a question, a plan and a permission the fake model asks for, presses keys in
# each dialog with hc keys and saves each screen hc read prints, to $AGENTS_OUT/requests (requests-proof.sh).
# `host-probe` starts no Claude Code: it adds a zero-size layout block that names a probe mod with a prop to a scratch copy of
# this checkout's Workspaces layout, and tries, in Herdr, whether that block's copy runs its view and its own timer with no
# pane of the mod open, whether two pane copies of the mod and that copy share module state and `localStorage`, and whether
# the block takes visible space, and logs the answers and shots to $AGENTS_OUT/host-probe (host-probe.sh).
# `bg` starts Claude Code in a Herdr terminal on the fake server, sends one prompt, types `/bg` with hc keys, sends a second
# prompt the way the screen after it allows, and logs which session files name which session before and after, the process
# tree, the HC_TERMINAL_ID of each process and which transcript the second turn writes to, with the raw files and the files
# the run produced, to $AGENTS_OUT/bg (bg-proof.sh). It starts no app: hc runs against a scratch herdr-core in the container.
# `loops` starts no Claude Code: it installs this checkout's Workspaces layout and a probe mod into a scratch app home and
# tries, in Herdr, whether a promise resolved inside `render` resumes a task right after it, in which places of a mod's code `set_props` on a
# retained child is accepted, and which readings (agents(), panes(), terminals(), focused(), spaces(), a setShared write)
# re-render a mod's root, and logs the answers to $AGENTS_OUT/loops (loop-proof.sh).
# `engine` starts no Claude Code: it bundles one sidebar-sized view on a plain view loop and on an Effect loop on the host
# (engine-probe/build.sh, whose `npm ci` installs from npm's cache, else the registry), then opens each as a mod in Herdr and
# logs the bytes of each bundle beside today's sidebar bundle and the time from the tab's creation to the first draw of each,
# with shots, to $AGENTS_OUT/engine (engine-proof.sh). The container stays offline.
# `handback` starts no Herdr: it runs Claude Code headless on the scenario of handback-capture/, which starts four background
# sub-agents (one that ends, is resumed through SendMessage and ends again, one that ends, one still running, one refused before
# it launched), stops Claude Code once the parent answered the last notice, and logs what the parent's transcript holds for each
# (its notices with their task and call ids), with the files the run wrote and the trimmed parent transcript, to
# $AGENTS_OUT/handback/proof.log (handback-proof.sh).
# `midcall` starts no Herdr: it runs Claude Code headless on the `midcall` scenario of replies.json, which starts three background
# sub-agents and runs a slow shell command while two of them end, resumes one through SendMessage and runs a second slow command
# while it ends again, and logs how the parent's transcript holds each notice and where it lies against the slow commands, with the
# trimmed parent transcript, to $AGENTS_OUT/midcall/proof.log (midcall-proof.sh).
# `paste` starts Claude Code on the fake server in a Herdr terminal on a second herdr-core reached as another machine (`hc machine
# add --via`), with this checkout's chat beside it, puts a PNG and then two files on the X display's clipboard and presses ctrl+v in
# the chat's field as a person does: it checks a chip per paste, that no key reaches the terminal, that the send delivers the
# picture to the agent's transcript on the machine and copies the files beside the terminal, and that the picture's file is gone
# after the send, with shots, to $AGENTS_OUT/paste (paste-proof.sh); it ends with the report's count line.
# `editor` starts no agent: it installs this checkout's editor mods and layout with bin/install into a scratch app home (the
# mods are bundled on the host first, as the release does) and drives the editor in Herdr as a person does, with the pointer
# and the keyboard: a typed change saved with cmd-s and with the Save button, a file on another machine read-only until its Edit
# button is pressed and then saved, the changes list showing the saved file and a commit typed in its commit box landing in
# the scratch repository, the file tree drawing a new file and the search finding a typed text, with shots, to
# $AGENTS_OUT/editor (editor-proof.sh); it ends with the report's count line.
# `chat-remote` starts Claude Code on the fake server idle in a Herdr tab with a second pane, on this computer and on a second
# herdr-core reached as another machine (`hc machine add --via`), turns its pane into its chat and back five times with
# chat.toggle, then twice more after one finished turn, and on the second core installs the mods again over the running app
# with a chat pane open and turns the pane back and on again, and last has such a reinstall cut a toggle between the park and
# the split, so the next instance has to give the terminal its pane back. After each toggle it records the shared chat.panes pairs, the
# terminal's terminals() row, agents(), the sidebar's agent card, whether an Unplaced row names the terminal (the sidebar's
# rule over the window's data, and a shot of the drawn sidebar), the toggle's `chat-toggle:` log lines and the time the toggle
# took to land, and checks that no Unplaced row names it, that it keeps its card and that each toggle lands within 5 s, with
# shots, to $AGENTS_OUT/chat-remote (chat-remote-proof.sh); a check that fails is a finding and stays failed. It observes: it
# changes no file of the checkout. It ends with the report's count line.
# `idle` starts four Claude Codes on the fake server in Herdr tabs behind a fifth one, and reads the CPU time each process uses
# over a minute with the four terminals hidden and then with their four chats hidden; with IDLE_TIMERS set it counts the chats'
# repeating timers instead. It judges no reading: a run is compared with a run of another checkout (idle-proof.sh).
# Every mode writes one report, $AGENTS_OUT/report.md, with a line per check: passed, failed with its message and the shot
# it took, or skipped, naming the failed check it waits on. Its last line counts them, and it is also the last line of the
# output. report.sh does this; the probe goes on past a failed check that the next checks do not wait on.
# usage: sh test/agents/run.sh <claude|pi|opencode|herdr|pane|send|image|effect|host-probe|sidebar|commands-probe|composer|attach|paste|subagents|handback|midcall|requests|bg|loops|engine|editor|chat-remote|idle>
set -eu
case ${1:-} in
  claude|pi|opencode|herdr|pane|send|image|effect|host-probe|sidebar|commands-probe|composer|attach|paste|subagents|handback|midcall|requests|bg|loops|engine|editor|chat-remote|idle) mode=$1 ;;
  *) echo "usage: sh test/agents/run.sh <claude|pi|opencode|herdr|pane|send|image|effect|host-probe|sidebar|commands-probe|composer|attach|paste|subagents|handback|midcall|requests|bg|loops|engine|editor|chat-remote|idle>" >&2; exit 2 ;;
esac
DIR=$(cd "$(dirname "$0")" && pwd)
REPO=$(cd "$DIR/../.." && pwd)
OUT=${AGENTS_OUT:-/tmp/claude-$(id -u)/chat-s0b}
IMAGE=herdr-chat-s0b
# host_fails <message>: a failure on the host, before a probe could run: the report holds it as the one failed check.
host_fails() {
  mkdir -p "$OUT"
  printf '# %s\n- failed: the host prepares the run: %s\nChecks: 0 passed, 1 failed, 0 skipped\n' "$mode" "$1" > "$OUT/report.md"
  echo "run.sh $mode: $1" >&2
  echo "Checks: 0 passed, 1 failed, 0 skipped"
  exit 1
}
# One container per run, named with this shell's pid, so two runs (of one mode or two) can share the machine; the trap
# below removes it when the run ends.
NAME=herdr-chat-s0b-$mode-$$

# The plugins' build and the imports from /repo read this checkout's node_modules, whose workspace links are relative, so
# no other checkout's node_modules can stand in for it: a git worktree runs `npm install` of its own first. Checked before
# any host build or Docker call.
if [ ! -d "$REPO/node_modules" ]; then
  host_fails "no node_modules at $REPO/node_modules; run \`npm install\` there first"
fi

# Two runs share this checkout's build folder. The host builds below run under one lock file at a time, created by the
# shell's noclobber (an exclusive create, which an external mkdir is not on every system): a run waits for the other's
# builds, up to ten minutes, and removes the lock when its builds end or it is stopped. Each run then copies
# build/workspaces and build/agents/helper to its own folder under $OUT, which its container sees in their place, so a
# later run's builds never change those files while a container reads them. The effect and engine probes' bundles are not
# copied: two runs of one of them at once can still rebuild its bundles under each other.
LOCK=$REPO/build/.agents-host-lock
SNAP=$OUT/.build-$$
mkdir -p "$REPO/build" "$OUT"
rm -f "$OUT/report.md"
waited=0
until (set -C; : > "$LOCK") 2>/dev/null; do
  # No lock to wait for and a build folder this run cannot write: waiting would not help, so say so at once.
  if [ ! -e "$LOCK" ] && [ ! -w "$REPO/build" ]; then host_fails "cannot write $REPO/build"; fi
  if [ "$waited" -ge 600 ]; then
    host_fails "another run has held $LOCK for ten minutes; remove that file if no run is building"
  fi
  sleep 1; waited=$((waited + 1))
done
trap 'rm -f "$LOCK"; rm -rf "$SNAP"' EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
# The probe mod's bundle is built here, on the host, because the container has no network. The build runs `npm ci` from the
# lockfile on every run: it installs from npm's cache when the packages are there, and from the registry otherwise.
if [ "$mode" = effect ]; then
  sh "$DIR/effect-probe/build.sh" || host_fails "the effect bundle did not build"
fi
# The engine probe's two bundles are built here for the same reason, and the build checks that both draw the same tree.
if [ "$mode" = engine ]; then
  sh "$DIR/engine-probe/build.sh" || host_fails "the engine bundles did not build"
fi
# These modes install the chat with the reader helper the container reads from build/agents/helper, which is built on
# the host: it is built from this checkout's source on every run (cargo keeps it when nothing changed). On a Linux x86_64
# host with the musl target the container runs that fresh build; a host without that target (macOS, or Linux without
# musl) builds another target, and the container may run an older musl build left in build/agents/helper.
case $mode in
  herdr|sidebar|composer|paste|bg|chat-remote|idle)
    sh "$REPO/src/plugins/agents/helper/bin/build" >/dev/null || host_fails "the reader helper did not build"
    ;;
esac
# The workspaces mod is installed from its plugin's build, which the container cannot make: it has no network, and no Herdr
# types until the app starts. So the build's bundle is written here, on the host, without the type check, as the release does,
# for every mode that runs bin/install; the install keeps a build that no source is newer than.
case $mode in
  herdr|pane|send|image|effect|host-probe|sidebar|composer|paste|requests|loops|engine|editor|chat-remote|idle)
    (cd "$REPO" && npm run emit --silent --workspace src/plugins/workspaces) || host_fails "the workspaces plugin did not emit" ;;
esac
# The editor's five mods are bundled the same way for the modes that install them.
case $mode in
  editor|sidebar)
    (cd "$REPO" && npm run emit --silent --workspace src/plugins/editor) || host_fails "the editor plugin did not emit" ;;
esac
rm -rf "$SNAP"; mkdir -p "$SNAP"
if [ -d "$REPO/build/workspaces" ]; then cp -R "$REPO/build/workspaces" "$SNAP/workspaces"; fi
case $mode in
  editor|sidebar) if [ -d "$REPO/build/editor" ]; then cp -R "$REPO/build/editor" "$SNAP/editor"; fi ;;
esac
if [ -d "$REPO/build/agents/helper" ]; then cp -R "$REPO/build/agents/helper" "$SNAP/helper"; fi
trap 'rm -rf "$SNAP"' EXIT
rm -f "$LOCK"
docker build -q -t "$IMAGE" "$DIR" >/dev/null || host_fails "docker build of the harness image failed"
docker rm -f "$NAME" >/dev/null 2>&1 || true
trap 'docker rm -f "$NAME" >/dev/null 2>&1 || true; rm -rf "$SNAP"' EXIT
set --
if [ -d "$SNAP/workspaces" ]; then set -- "$@" -v "$SNAP/workspaces:/repo/build/workspaces:ro"; fi
if [ -d "$SNAP/helper" ]; then set -- "$@" -v "$SNAP/helper:/repo/build/agents/helper:ro"; fi
if [ -d "$SNAP/editor" ]; then set -- "$@" -v "$SNAP/editor:/repo/build/editor:ro"; fi
# --network none: the agents reach only the fake server on the container's own loopback.
docker run -d --name "$NAME" --init --network none \
  -v "$DIR:/agents:ro" -v "$REPO:/repo:ro" -v "$OUT:/out" "$@" "$IMAGE" sleep infinity >/dev/null \
  || host_fails "docker run could not start the container"
status=0
if [ "$mode" = herdr ]; then
  # dbus-run-session: the app publishes its accessibility tree on a private session bus that herdr.sh then reads.
  # CHAT_PANE_REPEAT, when set, is how many times herdr.sh turns each left case's chat pane on and back.
  docker exec -e CHAT_PANE_REPEAT "$NAME" dbus-run-session -- bash /agents/herdr.sh || status=$?
elif [ "$mode" = pane ]; then
  docker exec "$NAME" dbus-run-session -- bash /agents/pane-proof.sh || status=$?
elif [ "$mode" = send ]; then
  docker exec "$NAME" dbus-run-session -- bash /agents/send-proof.sh || status=$?
elif [ "$mode" = image ]; then
  docker exec "$NAME" dbus-run-session -- bash /agents/image-proof.sh || status=$?
elif [ "$mode" = effect ]; then
  docker exec "$NAME" dbus-run-session -- bash /agents/effect-proof.sh || status=$?
elif [ "$mode" = loops ]; then
  docker exec "$NAME" dbus-run-session -- bash /agents/loop-proof.sh || status=$?
elif [ "$mode" = engine ]; then
  docker exec "$NAME" dbus-run-session -- bash /agents/engine-proof.sh || status=$?
elif [ "$mode" = editor ]; then
  docker exec "$NAME" dbus-run-session -- bash /agents/editor-proof.sh || status=$?
elif [ "$mode" = chat-remote ]; then
  docker exec "$NAME" dbus-run-session -- bash /agents/chat-remote-proof.sh || status=$?
elif [ "$mode" = idle ]; then
  docker exec -e IDLE_SECONDS -e IDLE_TIMERS "$NAME" dbus-run-session -- bash /agents/idle-proof.sh || status=$?
elif [ "$mode" = host-probe ]; then
  docker exec "$NAME" dbus-run-session -- bash /agents/host-probe.sh || status=$?
elif [ "$mode" = sidebar ]; then
  docker exec "$NAME" dbus-run-session -- bash /agents/sidebar-proof.sh || status=$?
elif [ "$mode" = composer ]; then
  docker exec "$NAME" dbus-run-session -- bash /agents/composer-proof.sh || status=$?
elif [ "$mode" = attach ]; then
  docker exec "$NAME" bash /agents/attach-proof.sh || status=$?
elif [ "$mode" = paste ]; then
  docker exec "$NAME" dbus-run-session -- bash /agents/paste-proof.sh || status=$?
elif [ "$mode" = requests ]; then
  docker exec -e REQUEST_CASES "$NAME" dbus-run-session -- bash /agents/requests-proof.sh || status=$?
elif [ "$mode" = bg ]; then
  docker exec "$NAME" bash /agents/bg-proof.sh || status=$?
elif [ "$mode" = commands-probe ]; then
  docker exec "$NAME" bash /agents/commands-probe.sh || status=$?
elif [ "$mode" = subagents ]; then
  docker exec "$NAME" bash /agents/subagent-proof.sh || status=$?
elif [ "$mode" = handback ]; then
  docker exec "$NAME" bash /agents/handback-proof.sh || status=$?
elif [ "$mode" = midcall ]; then
  docker exec "$NAME" bash /agents/midcall-proof.sh || status=$?
else
  docker exec "$NAME" bash /agents/turn.sh "$mode" || status=$?
fi
# The chown only gives the host user the files the container wrote; a container that died mid-run cannot run it, and the
# count line below still has to come.
docker exec "$NAME" chown -R "$(id -u):$(id -g)" /out || true
# A probe that stopped outside every check (the script ended, or the container died) left no count line: that is a failed
# check of its own, and the report ends with the count.
report=$OUT/report.md
if [ ! -f "$report" ] || ! tail -n 1 "$report" | grep -q '^Checks: '; then
  # The probe wrote report.md as the container's user, so the host may not be allowed to append to it, but $OUT is the host
  # user's: the closed report is written to a file beside it and moved over the old one.
  closed=$(mktemp "$OUT/.report.XXXXXX")
  if [ -f "$report" ]; then cat "$report" > "$closed"; else printf '# %s\n' "$mode" > "$closed"; fi
  printf -- '- failed: the probe ends its run: it stopped with exit %s before it counted its checks\n' "$status" >> "$closed"
  printf 'Checks: %s passed, %s failed, %s skipped\n' "$(grep -c '^- passed: ' "$closed" || true)" "$(grep -c '^- failed: ' "$closed" || true)" \
    "$(grep -c '^- skipped: ' "$closed" || true)" >> "$closed"
  chmod 644 "$closed"
  mv -f "$closed" "$report"
  [ "$status" -ne 0 ] || status=1
fi
echo "run.sh $mode: exit $status, report $report"
tail -n 1 "$report"
exit "$status"
