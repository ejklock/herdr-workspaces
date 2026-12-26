#!/bin/bash
# Inside the container: installs this checkout's Workspaces layout into a scratch Herdr app home, starts Claude Code,
# Pi and OpenCode in Herdr terminals on their fake model servers, sends each the prompt with `hc send` and saves a shot
# of each finished turn to /out/shots. Then it binds Claude Code's terminal to its session with the plugin's own code
# (bind-check.mjs), clears the conversation and binds it again. Then it builds and installs the agents plugin from a
# copy of the checkout, with a probe mod that logs what a mod sees of the window (panes(), agents(), focused()) to
# /tmp/pane-probe.log. It turns terminal panes into their chat and back with the toggle (the chat per pane): A, a
# terminal that printed more lines than it has rows and then runs Pi, or only sleeps and never redraws, on the left of a
# shell B, on its right, and alone in its tab, with a shot before, with the chat and after each, the panes() rows around
# each toggle, the order a click on each side finds, A's columns and rows before, while parked and after, A's process and
# its first line; and it clicks the chat's Terminal button of the Pi A on the left while B has the focus, which has to turn
# A's chat pane back into A. CHAT_PANE_REPEAT (default 1) turns the left cases' chat pane on and back that many times in
# all. In the light theme, and again in the dark one, it checks that the tab bar holds no chat button ("Toggle chat" is
# not in the accessibility tree), that the chat toggle shares a "Show chat" button for Claude Code's pane and that one is
# drawn at the right end of its header, clicks it with the pointer to turn the pane into its chat, clicks the chat pane's
# header button "Show terminal" to turn it back, and checks that a plain shell's pane has neither, shared or drawn, with a
# shot of each (pane-header-*-light.png and pane-header-*-dark.png). It then clicks "Show chat" again to
# turn Claude Code's terminal pane into its chat, records what agents() and the sidebar's card show for the parked
# terminal, saves what the chat shows (claude-chat.png), sends a second prompt with `hc send`
# and saves the chat again (claude-chat-2.png), after timing how long the chat took to show the reply. After the press it
# turns the chat back and on again once with the `chat.toggle` command. After a longer conversation it drives the chat's input
# card with the keyboard and the accessibility tree: a two-line message (Shift+Return between the lines, then Return),
# which the chat shows as a pending bubble while its reader helper is frozen and as exactly one bubble once the helper
# runs again, a held reply that the card's Stop button ends, and a draft that starts with ! marked as a shell command, with a shot of each state (card-*.png). A
# second Claude Code then runs the edit prompt in a tab of its own, and its chat pane is shot while the turn's command
# runs, once the turn is done and with its folded work opened (tool-views-*.png). It fails when a
# turn did not reach the tool result, a click on the edit turn's "Worked for" row or one of its groups opens nothing, a binding does not equal the transcript Claude Code wrote, the tree does not hold
# exactly one such button, the chat does not follow Claude Code's transcript or does not draw the second turn, the typed
# message does not reach the transcript as one user line, is not drawn as a pending bubble before the chat's reader
# delivers the line, or is not drawn as exactly one bubble after it, Stop does not end the held turn, a toggle
# does not put the chat pane in its terminal's place or does not give the same terminal back in its place with its size,
# or the window reports an error. After the attached file's send it types a draft into Claude Code's prompt through the window
# with the chat off, turns the chat on and sends from the card: it fails unless the card shows "Send anyway" within 5 s with
# the transcript still without a line and the draft in the prompt, "Send anyway" puts one user line holding the draft and the
# message into the transcript, a send to the freed prompt puts one user line (card-draft-in-prompt.png), and over a draft
# of two lines Send anyway releases Herdr's hold within 25 s and puts both lines and the message into one user line. It
# logs how long Claude Code takes to draw the prompt's box after a key and fails when that is more than half of the
# composer's bound for waiting on it, and over a draft that ends in an empty line Send anyway puts the message after the
# empty line, never joined to the draft's last word. On a held turn it then queues a message with Ctrl+Return and steers one
# with Return: it fails when the card has a Steer or a Queue button (the choice is in Settings > Look), and unless it lists the queued message
# with Edit, Remove and Send now (card-queued.png) while the transcript holds no record of its text, the steered message
# reaches the transcript during the turn (as the queue operation Claude Code records for it), and the queued one arrives as
# one user line after it once the turn ended, with its row gone. A message queued on another held turn must be listed again
# when the chat pane is turned back to the terminal and on again (card-queued-reopened.png), and with the pane turned back to
# the terminal it must arrive once as one user line within 15 s of the end of that turn, which `hc send` brings about, and its
# row must be gone when the chat is on again. A third Claude Code starts three sub-agents with its chat on: the chat must
# draw a row for each and the list under the card, a click on an entry must show that sub-agent's conversation and Esc the
# main one, and Open in pane must add a chat pane (card-subagent*.png; see the README). Then it has Claude Code read a picture of flat colours (/work/picture.png)
# through the fake model's Read tool, and fails unless the chat draws the result as a thumbnail, a click opens it larger in
# place and a second click closes it (images-thumbnail.png, images-open.png, images-closed.png). Last it restarts the app
# and logs what it restores of a chat pane, which fails nothing.
# Each section is a check of the run's report (/out/report.md): a failed one is reported with its message and a shot, and
# the checks that wait on it are reported as skipped, while the others still run. A section the rest of the run needs
# (the app start, the install, the chat's helpers) ends the run when it fails, with every later check skipped.
# Run it under `dbus-run-session` (run.sh does): the app publishes its tree on that session bus.
# shellcheck disable=SC2329 # each check and its helpers run through unit and wait_for, which shellcheck cannot follow
set -euo pipefail
# agent-env.sh is mounted at /agents in the container, a path shellcheck cannot follow from the checkout.
# shellcheck disable=SC1091
. /agents/agent-env.sh
# shellcheck source=report.sh disable=SC1091
. /agents/report.sh
# shellcheck source=probe-lib.sh disable=SC1091
. /agents/probe-lib.sh
V=0.1.21
H=herdr-app-$V

# app_do <command> [json]: runs an app command (`<app> do ...`).
app_do() {
  "$H" "do" "$@"
}
export DISPLAY=:99 XDG_RUNTIME_DIR=/tmp/xdg HERDR_APP_HOME=/tmp/herdr-home
export HC_SOCKET=$XDG_RUNTIME_DIR/herdr-core/default.sock
SHOTS=/out/shots
rm -rf "$SHOTS"; mkdir -p "$SHOTS" "$XDG_RUNTIME_DIR" "$HERDR_APP_HOME"; chmod 700 "$XDG_RUNTIME_DIR"

# wait_for <what> <seconds> <command...>: reruns the command each second until it succeeds, else fails naming it.
wait_for() {
  local what=$1 seconds=$2
  shift 2
  for _ in $(seq "$seconds"); do
    "$@" > /dev/null 2>&1 && return 0
    sleep 1
  done
  echo "timed out after ${seconds}s waiting for $what" >&2
  return 1
}

# status_is <expression>: true when the JavaScript expression holds for the window's status `s`.
status_is() {
  $H status | node -e 'const s = JSON.parse(require("fs").readFileSync(0, "utf8")); process.exit(eval(process.argv[1]) ? 0 : 1)' "$1"
}

# screen_has <terminal> <text>: true when the terminal's screen or history holds the text.
screen_has() {
  hc read "$1" | grep -qF "$2"
}

terminal_of() { sed -n 's/.*"terminal": "\(t[0-9]*\)".*/\1/p'; }

tab_of() { sed -n 's/.*"tab": "\([A-Za-z0-9]*\)".*/\1/p'; }

# Each section below is a check of the run's report (/out/report.md), run in order; one that waits on another is skipped when it fails.
export REPORT_SHOT_DIR=$SHOTS
report_shot() { "$H" shot "$1"; }
# The EXIT trap runs in the shell that runs every check, so it is set here and not inside one.
trap 'release_held_follow 2> /dev/null || true; cp "$PROBE_LOG" /out/pane-probe.log 2> /dev/null || true' EXIT
report_start herdr
start_app() {
for agent in claude pi opencode; do serve "$agent"; configure "$agent"; done
skip_claude_first_run
# The folder the agents run in is a git repository on a branch, which the card's status line names. Herdr learns a
# terminal's folder from the OSC 7 sequence its shell prints, which a plain bash does not, so each agent starts through a
# small launcher that prints it.
git init -q -b feat/input-card /work
printf '#!/bin/bash\nprintf "\\033]7;file://localhost/work\\007"\ncd /work\nexec "$@"\n' > /tmp/in-work
chmod +x /tmp/in-work

Xvfb :99 -screen 0 1600x1000x24 > /tmp/xvfb.log 2>&1 &
wait_for "the X display" 30 xdotool getdisplaygeometry
# The Workspaces layout and its mods only: these turns need only the terminals. The agents plugin needs the types the
# running app writes into its home, so it is built and installed below, once the app has started.
sh /repo/bin/install --without editor --without agents --without browser "$HERDR_APP_HOME" > /dev/null || { echo "harness: the layout did not install" >&2; exit 1; }
# A fresh app home opens with the welcome dialog over the window, and overlay.close does not close it. The app keeps
# "skipped" in its shared state once the dialog's close button is pressed; the scratch home starts with that.
node -e '
  const fs = require("fs"), file = process.argv[1];
  const shared = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : {};
  fs.writeFileSync(file, JSON.stringify({ ...shared, "frame.welcomed": "skipped" }));
' "$HERDR_APP_HOME/shared.json"
# The app publishes its accessibility tree only while the session says assistive technology is on, and reads that when
# it starts.
timeout 30 python3 /agents/atspi.py enable
setsid nohup "$H" > /tmp/app.log 2>&1 &
wait_for "the app window" 60 "$H" status
wait_for "a window with no dialog" 30 status_is 's.overlays.length === 0'
# The window opens at 1280x820; the shots are taken at the size of a laptop screen.
WINDOW=$(xdotool search --onlyvisible --name Herdr | head -1)
xdotool windowsize "$WINDOW" 1440 900
WINDOW_W=1440
WINDOW_H=900
app_do layout.switch '{"name":"Workspaces"}' > /dev/null
wait_for "the Workspaces layout" 30 status_is 's.layout === "Workspaces"'

declare -gA COMMAND=(
  [claude]="claude"
  [pi]="pi --offline --no-context-files"
  [opencode]="opencode"
)
# What each agent shows once it takes input.
declare -gA READY=(
  [claude]="shift+tab"
  [pi]="escape interrupt"
  [opencode]="ctrl+p commands"
)
FINAL=$(node -p 'require("/agents/replies.json").final.split("\n")[2]')
app_do space.new '{"name":"agents","argv":["bash","-c","cd /work; exec sleep infinity"]}' > /dev/null
wait_for "the agents space" 30 status_is 's.space !== null'
  return 0
}
setup "the X display, the fake model servers, the Workspaces layout and the app start" start_app

# agent_turn <claude|pi|opencode>: the agent takes the prompt in a Herdr terminal and shows its final text; a shot is saved.
agent_turn() {
  local agent=$1
  echo "=== $agent"
  MADE=$(app_do tab.new "{\"name\":\"$agent\",\"argv\":[\"bash\",\"-c\",\"exec /tmp/in-work ${COMMAND[$agent]}\"]}")
  T=$(echo "$MADE" | terminal_of)
  if [ "$agent" = claude ]; then
    CLAUDE_T=$T
    CLAUDE_TAB=$(echo "$MADE" | tab_of)
  fi
  wait_for "$agent to take input" 60 screen_has "$T" "${READY[$agent]}"
  hc send "$T" "$PROMPT" > /dev/null
  # Herdr reports Claude Code's turns but not Pi's, so the turn is followed on the fake server, then on the screen.
  wait_for "$agent to send the tool result back" 120 server_got_tool_result "$agent"
  if ! wait_for "$agent to show the final text" 60 screen_has "$T" "$FINAL"; then
    hc read "$T" | tail -20 >&2
    exit 1
  fi
  wait_for "no dialog over the window" 10 status_is 's.overlays.length === 0'
  $H shot "$SHOTS/$agent.png" > /dev/null
  echo "shot: $agent.png"
  return 0
}
unit "Claude Code takes the prompt and shows its final text in a Herdr terminal" agent_turn claude
unit "Pi takes the prompt and shows its final text in a Herdr terminal" agent_turn pi
unit "OpenCode takes the prompt and shows its final text in a Herdr terminal" agent_turn opencode

# bind_check <args...>: the plugin's own binding code asked about a terminal (bind-check.mjs); needs the helper that
# run.sh builds it on the host with `src/plugins/agents/helper/bin/build`; this container reads it from /repo/build.
bind_check() {
  REPO_ROOT=/repo node --experimental-strip-types --disable-warning=ExperimentalWarning /agents/bind-check.mjs "$@"
}

# cleared_turn_written <session id>: true once Claude Code has written a turn into a transcript of another session.
cleared_turn_written() {
  local file
  file=$(newest "$HOME/.claude/projects" '*.jsonl')
  [ "$(basename "$file" .jsonl)" != "$1" ] && node /agents/verify.mjs transcript claude "$file"
}

check_binding() {
echo "=== bind: Claude Code's terminal $CLAUDE_T"
if [ ! -f /repo/build/agents/helper/manifest.json ]; then
  echo "no helper under /repo/build/agents/helper: run.sh builds it on the host before the container starts" >&2
  exit 1
fi
FIRST=$(newest "$HOME/.claude/projects" '*.jsonl')
FIRST_ID=$(basename "$FIRST" .jsonl)
bind_check "$CLAUDE_T" "$FIRST" --after-turn 0 | tee /tmp/bind-first.log
FIRST_TURN=$(sed -n 's/.*turn \([0-9]*\)$/\1/p' /tmp/bind-first.log)
echo "=== bind: after /clear and one more turn"
hc send "$CLAUDE_T" "/clear" > /dev/null
sleep 3
hc send "$CLAUDE_T" "$PROMPT" > /dev/null
wait_for "Claude Code to write a turn of the cleared conversation" 120 cleared_turn_written "$FIRST_ID"
SECOND=$(newest "$HOME/.claude/projects" '*.jsonl')
bind_check "$CLAUDE_T" "$SECOND" --after-turn "$FIRST_TURN" --not "$FIRST_ID"
  return 0
}
unit "the plugin's binding code answers Claude Code's terminal with the transcript Claude Code wrote, before and after /clear" --needs "Claude Code takes the prompt and shows its final text in a Herdr terminal" check_binding

install_chat() {
# --- The chat: the agents plugin built from a copy of this checkout and installed into the running app's home.
# /repo is read-only, and the build writes under the checkout, so it runs in a copy; node_modules stays the mounted one.
# The build reads the types the running app wrote into its home (bin/plugin/copy-types).
echo "=== chat: build and install the agents plugin"
COPY=/tmp/repo-copy
rm -rf "$COPY"; mkdir -p "$COPY"
# .claude holds the agent's settings and worktrees, which the plugins' build does not read (and whose sandbox placeholders come and go).
tar -C /repo --exclude=./.git --exclude=./.claude --exclude=./node_modules --exclude=./src/plugins/agents/helper/target \
  --exclude=./build/agents/helper-target -cf - . | tar -C "$COPY" -xf -
NODE_MODULES=/repo/node_modules
[ -d "$NODE_MODULES" ] || { echo "no node_modules at /repo for the plugin's build" >&2; exit 1; }
ln -s "$NODE_MODULES" "$COPY/node_modules"
# The probe: a mod that logs what a mod sees of the window (focused(), panes(), agents() and terminals()) to PROBE_LOG each time it
# changes and every five seconds, since the app's status names only the focused pane. It goes into the scratch app home only, runs in a tab of
# its own (opened below) and keeps its timer whichever tab is shown. Its log is kept beside the shots.
PROBE_LOG=/tmp/pane-probe.log
: > "$PROBE_LOG"
install_pane_probe "$HERDR_APP_HOME"
sh "$COPY/bin/install" --without editor "$HERDR_APP_HOME" | sed 's/^/  /'
app_do layout.switch '{"name":"Workspaces"}' > /dev/null
wait_for "the Workspaces layout with the chat" 30 status_is 's.layout === "Workspaces" && s.errors.length === 0'
  return 0
}
setup "the agents plugin builds and installs from a copy of the checkout, and the Workspaces layout loads with the chat" install_chat
check_installed_mods "$HERDR_APP_HOME" "the agents plugin builds and installs from a copy of the checkout, and the Workspaces layout loads with the chat"

# reply_count_is <transcript> <n>: true once the transcript holds n of Claude Code's final replies.
reply_count_is() {
  [ "$(node -e 'const l = require("fs").readFileSync(process.argv[1], "utf8").split("\n").filter(x => x.includes("\"type\":\"assistant\"") && x.includes(process.argv[2])); console.log(l.length)' "$1" "$DONE_TEXT")" -ge "$2" ]
}

# helper_follows <session id>: true while the chat's reader helper follows that session's transcript.
helper_follows() {
  pgrep -f -- "reader-helper follow .*$1.jsonl" > /dev/null
}

# helper_stopped <session id>: true while no reader helper follows that session's transcript.
helper_stopped() {
  ! helper_follows "$1"
}

# hold_follow <session id>: freezes the reader helper that follows that session's transcript (SIGSTOP, again and again,
# so a helper started meanwhile is frozen too), so the chat cannot learn of a line the agent writes until release_follow.
# Only the harness does this: it makes the moment between the send and the transcript's line last as long as a shot needs.
hold_follow() {
  local pattern
  pattern=$(follow_pattern "$1")
  HOLD_FOLLOW_FLAG=$(mktemp)
  # The freezing runs while the flag file exists and stops by itself when release_follow removes it, after the `pkill` it
  # is in the middle of; it also stops after a minute and lets the helper run, so a harness that dies cannot leave it
  # frozen.
  (
    for _ in $(seq 1200); do
      [ -e "$HOLD_FOLLOW_FLAG" ] || exit 0
      pkill -STOP -f -- "$pattern" || true
      sleep 0.05
    done
    pkill -CONT -f -- "$pattern" || true
  ) > /dev/null 2>&1 &
  HOLD_FOLLOW_PID=$!
  HOLD_FOLLOW_SESSION=$1
}

# follow_pattern <session id>: the command line of the reader helper that follows that session's transcript, as a regular
# expression that starts at the line's first character: a `pgrep` or `pkill` that carries this text in its own arguments
# never matches itself, which a pattern that is free to match anywhere would (the freezing would stop its own search).
follow_pattern() {
  printf '^[^ ]*/reader-helper follow .*%s\\.jsonl' "$1"
}

# follow_held <session id>: true while every reader helper that follows that session's transcript is stopped, and there is one.
follow_held() {
  local pid found=false
  while read -r pid; do
    found=true
    case $(timeout 5 ps -o stat= -p "$pid") in T*) ;; *) return 1 ;; esac
  done < <(timeout 5 pgrep -f -- "$(follow_pattern "$1")")
  $found
}

# follow_pids <session id>: the process ids of the reader helpers that follow that session's transcript, on one line.
follow_pids() {
  timeout 5 pgrep -f -- "$(follow_pattern "$1")" | sort -n | tr '\n' ' ' || true
}

# pids_stopped <process ids>: true when every one of those processes still exists and is stopped. This is the freezing seen
# again on the very helpers that were seen frozen, not on whichever helper runs now.
pids_stopped() {
  local pid
  for pid in $1; do
    case $(timeout 5 ps -o stat= -p "$pid") in T*) ;; *) return 1 ;; esac
  done
}

# follow_running <session id>: true when no reader helper that follows that session's transcript is stopped.
follow_running() {
  local pid
  while read -r pid; do
    case $(timeout 5 ps -o stat= -p "$pid") in T*) return 1 ;; esac
  done < <(timeout 5 pgrep -f -- "$(follow_pattern "$1")")
}

# release_follow <session id>: lets the reader helper run again. The freezing ends first (its flag file goes and the
# loop is waited for, so no `pkill -STOP` is left to run after the `pkill -CONT`), then the helper is continued. Fails
# when a helper is still stopped a few seconds later.
release_follow() {
  rm -f "$HOLD_FOLLOW_FLAG"
  wait "$HOLD_FOLLOW_PID" 2> /dev/null || true
  HOLD_FOLLOW_PID=
  pkill -CONT -f -- "$(follow_pattern "$1")" || true
  wait_for "the chat's reader helper to run again" 5 follow_running "$1"
}

# release_held_follow: release_follow for a freezing that is still on, whichever step ended the run; the EXIT trap runs it.
release_held_follow() {
  [ -z "${HOLD_FOLLOW_PID:-}" ] || release_follow "$HOLD_FOLLOW_SESSION"
}

# now_ms: the time in milliseconds since the epoch.
now_ms() {
  echo $(( $(date +%s%N) / 1000000 ))
}

# chat_area <png>: the geometry of the chat in a shot: right of the sidebar, below the pane's header and the chat's
# header (whose status dot pulses), above the toasts that come up in the window's bottom right corner, and left of the
# pane's right margin, where the scrollbar shows just after a scroll and the running pill floats while the agent works
# (its time moves each second and it fades five seconds after the turn ends; running_pill_* check it on its own).
chat_area() {
  local width height
  width=$(identify -format %w "$1")
  height=$(identify -format %h "$1")
  echo "$((width * 64 / 100))x$((height * 70 / 100))+$((width * 22 / 100))+$((height * 15 / 100))"
}

# chat_differs <png> <png>: how many pixels of the chat differ between two shots (3% colour tolerance).
chat_differs() {
  local area answer
  area=$(chat_area "$1")
  answer=$(compare -metric AE -fuzz 3% "$1[$area]" "$2[$area]" null: 2>&1 || true)
  echo "${answer%%[ .]*}"
}

# block_top_y <png>: the y of the first row whose pixel at x 900 is a shell block's black (#0C0C0C); empty when none is.
block_top_y() {
  convert "$1" -crop "1x$(identify -format %h "$1")+900+0" +repage -depth 8 txt:- | awk -F'[,:]' 'NR > 1 && /#0C0C0C/ { print $2; exit }'
}

# chat_differs_aligned <png> <png>: how many pixels of the chat differ (3% colour tolerance) between two shots of one
# conversation, each cut from 80 px above the top of its first shell block to 480 px below it, so a chat that scrolled a
# few pixels between the shots compares as the same; a shot with no shell block differs by every pixel.
chat_differs_aligned() {
  local first second width left band=560 answer
  first=$(block_top_y "$1")
  second=$(block_top_y "$2")
  width=$(identify -format %w "$1")
  if [ -z "$first" ] || [ -z "$second" ]; then
    echo $((width * band))
    return
  fi
  left=$((width * 22 / 100))
  convert "$1" -crop "$((width * 64 / 100))x$band+$left+$((first - 80))" +repage /tmp/aligned-first.png
  convert "$2" -crop "$((width * 64 / 100))x$band+$left+$((second - 80))" +repage /tmp/aligned-second.png
  answer=$(compare -metric AE -fuzz 3% /tmp/aligned-first.png /tmp/aligned-second.png null: 2>&1 || true)
  echo "${answer%%[ .]*}"
}

# column <png> <x> <y> <height>: the grey level (0 to 255) of each pixel of a column, one per line.
column() {
  convert "$1" -crop "1x$4+$2+$3" +repage -colorspace Gray -depth 8 txt:- 2>/dev/null | awk -F'[()]' 'NR > 1 { print $2 }'
}

# tallest_bubble <png>: the height in pixels of the tallest message bubble of the chat. A bubble is the rows where the
# column at the content's right edge is the bubble's grey and the column left of every one-line bubble is the page's white;
# a code block is grey there too but fills that second column, so it does not count.
tallest_bubble() {
  column "$1" "$BUBBLE_EDGE_X" "$CHAT_ROWS_Y" "$CHAT_ROWS_H" > /tmp/bubble-edge.txt
  column "$1" "$BUBBLE_INSIDE_X" "$CHAT_ROWS_Y" "$CHAT_ROWS_H" > /tmp/bubble-inside.txt
  paste /tmp/bubble-edge.txt /tmp/bubble-inside.txt |
    awk '$1 >= 244 && $1 <= 248 && $2 >= 253 { run++; if (run > best) best = run; next } { run = 0 } END { print best + 0 }'
}

# bubbles_at_least <png> <height>: how many message bubbles of the chat are at least that tall, found as tallest_bubble finds them.
bubbles_at_least() {
  column "$1" "$BUBBLE_EDGE_X" "$CHAT_ROWS_Y" "$CHAT_ROWS_H" > /tmp/bubble-edge.txt
  column "$1" "$BUBBLE_INSIDE_X" "$CHAT_ROWS_Y" "$CHAT_ROWS_H" > /tmp/bubble-inside.txt
  paste /tmp/bubble-edge.txt /tmp/bubble-inside.txt |
    awk -v least="$2" '$1 >= 244 && $1 <= 248 && $2 >= 253 { run++; next } { if (run >= least) count++; run = 0 } END { if (run >= least) count++; print count + 0 }'
}

# ink_rows <png> <x> <width>: the rows of the chat column that hold dark pixels between the two x positions.
ink_rows() {
  convert "$1" -crop "$3x$CHAT_ROWS_H+$2+$CHAT_ROWS_Y" +repage -colorspace Gray -threshold 55% -negate -scale "1x$CHAT_ROWS_H!" -threshold 0 -depth 8 txt:- 2>/dev/null |
    awk -v y0="$CHAT_ROWS_Y" -F'[,:]' 'NR > 1 && /#F+ / { print $2 + y0 }'
}

# notice_rows <png>: how many rows hold ink in the middle of the chat and none on either side of it: a centred notice,
# which no message, code block or bubble makes (they all start at the left edge or end at the right one).
notice_rows() {
  ink_rows "$1" 740 235 | sort > /tmp/ink-middle.txt
  ink_rows "$1" 374 362 > /tmp/ink-left.txt
  ink_rows "$1" 980 354 > /tmp/ink-right.txt
  sort -u /tmp/ink-left.txt /tmp/ink-right.txt | comm -23 /tmp/ink-middle.txt - | wc -l
}

# settled_shot <png>: saves a shot once the chat stopped changing between two shots 300 ms apart, with no dialog open.
settled_shot() {
  local before=/tmp/settle-before.png
  wait_for "no dialog over the window" 10 status_is 's.overlays.length === 0'
  $H shot "$before" > /dev/null
  for _ in $(seq 40); do
    sleep 0.3
    $H shot "$1" > /dev/null
    [ "$(chat_differs "$before" "$1")" = 0 ] && return 0
    cp "$1" "$before"
  done
  echo "the chat kept changing: $1 never settled" >&2
  return 1
}

# at_chat <x> <y>: moves the pointer to a place in the window (its position is read each time).
at_chat() {
  eval "$(xdotool getwindowgeometry --shell "$WINDOW")"
  xdotool mousemove $((X + $1)) $((Y + $2))
}

# rows_since <tab> <ms>: each different list of the tab's panes the probe logged since that time, left to right as
# panes() lists them: the states a toggle went through, as a mod sees them.
rows_since() {
  node -e '
    const [file, tab, since] = [process.argv[1], process.argv[2], Number(process.argv[3])];
    let last = "";
    for (const line of require("fs").readFileSync(file, "utf8").split("\n")) {
      let d;
      try { d = JSON.parse(line); } catch { continue; }
      if (d.what !== "state" || d.at < since) continue;
      const rows = d.panes.filter(p => p.tab === tab).map(p => p.mod ?? p.terminal).join(" | ");
      if (rows !== last) console.log("    [" + rows + "]");
      last = rows;
    }
  ' "$PROBE_LOG" "$1" "$2"
}

# shot <name>: saves a shot of the window once no dialog covers it.
shot() {
  wait_for "no dialog over the window" 10 status_is 's.overlays.length === 0'
  sleep 0.5
  $H shot "$SHOTS/$1.png" > /dev/null
  echo "shot: $1.png"
}

# pane_fails <message>: a chat-per-pane check failed.
pane_fails() {
  echo "chat per pane: $1" >&2
  exit 1
}

# what_is_at <x> <y>: clicks there and names what focused() then shows: a terminal's id or "chat pane".
what_is_at() {
  at_chat "$1" "$2"
  sleep 0.3
  xdotool click 1
  probe_settled '!d.focused ? "nothing" : d.focused.terminal !== null ? d.focused.terminal : (d.panes.find(p => p.pane === d.focused.pane) || {}).mod === "chat-view" ? "chat pane" : "pane " + d.focused.pane'
}

# order_now: what a click on the left and then on the right of the tab area focuses.
order_now() {
  echo "left: $(what_is_at "$LEFT_X" "$CLICK_Y"); right: $(what_is_at "$RIGHT_X" "$CLICK_Y")"
}

# sizes_of <terminals...>: the columns and rows `hc get` gives each terminal, like "t9 67x42 t10 68x42".
sizes_of() {
  local t
  for t in "$@"; do
    hc get "$t" --json 2> /dev/null | node -e 'const d = JSON.parse(require("fs").readFileSync(0, "utf8")); process.stdout.write(process.argv[1] + " " + d.cols + "x" + d.rows + " ")' "$t"
  done
  echo
}

# text_of <terminal>: the terminal's screen and up to HISTORY_LINES lines of the history above it.
text_of() {
  hc read --lines "$HISTORY_LINES" "$1" 2> /dev/null || true
}

# marker_of <terminal>: the process id the terminal printed as A's marker; empty when hc read does not reach it.
marker_of() {
  text_of "$1" | sed -n 's/.*A marker \([0-9][0-9]*\).*/\1/p' | awk 'NR == 1'
}

# scrollback_of <terminal>: how many of A's numbered lines the terminal's screen and history hold.
scrollback_of() {
  text_of "$1" | grep -c "^A scrollback line [0-9]" || true
}

# first_line_of <terminal>: "back" when A's first numbered line, long scrolled off the screen, is still readable.
first_line_of() {
  if [ "$(text_of "$1" | grep -c "^A scrollback line 1 *$" || true)" -gt 0 ]; then echo back; else echo "not readable through hc read"; fi
}

# new_tab <name> <argv words...>: a selected tab with one terminal running the command; sets TAB and TERM_ID.
new_tab() {
  local name=$1 argv answer
  shift
  argv=$(node -e 'console.log(JSON.stringify(process.argv.slice(1)))' "$@")
  answer=$(app_do tab.new "{\"name\":\"$name\",\"argv\":$argv}")
  TAB=$(echo "$answer" | tab_of)
  TERM_ID=$(echo "$answer" | terminal_of)
  [ -n "$TAB" ] && [ -n "$TERM_ID" ] || pane_fails "tab.new answered no tab and terminal: $answer"
  app_do tab.select "{\"id\":\"$TAB\"}" > /dev/null
  wait_for "tab $name to be selected" 10 status_is "s.tab === \"$TAB\""
}

# open_beside <argv words...>: a second terminal right of the focused pane; sets TERM_ID.
open_beside() {
  local argv answer
  argv=$(node -e 'console.log(JSON.stringify(process.argv.slice(1)))' "$@")
  answer=$(app_do terminal.open "{\"argv\":$argv,\"place\":\"right\"}")
  TERM_ID=$(echo "$answer" | terminal_of)
  [ -n "$TERM_ID" ] || pane_fails "terminal.open answered no terminal: $answer"
}

# toggle_on <terminal> <tab>: focuses the terminal's pane, runs chat.toggle, waits for a chat pane in its place and logs
# the states the tab went through.
toggle_on() {
  local since
  app_do pane.focus "{\"pane\":\"$(pane_of "$1")\"}" > /dev/null
  sleep 0.5
  since=$(now_ms)
  app_do chat.toggle > /dev/null
  wait_for "a chat pane in the place of $1" 15 chat_in_place_of "$1" "$2" || { panes_log "when no chat pane took the place of $1" "$2"; pane_fails "the toggle on $1 put no chat pane in its place"; }
  sleep 1.5
  echo "the toggle on $1 went through:"
  rows_since "$2" "$since"
}

# toggle_off <terminal> <tab> <chat pane>: focuses the chat pane, runs chat.toggle, waits for the terminal back in a pane of
# the tab and logs the states the tab went through.
toggle_off() {
  local since
  app_do pane.focus "{\"pane\":\"$3\"}" > /dev/null
  sleep 0.5
  since=$(now_ms)
  app_do chat.toggle > /dev/null
  wait_for "$1 back in its tab" 15 terminal_back_in "$1" "$2" || { panes_log "when $1 did not come back" "$2"; pane_fails "the toggle on chat pane $3 did not give $1 back"; }
  sleep 1.5
  echo "the toggle on chat pane $3 went through:"
  rows_since "$2" "$since"
}

# terminal_button_check <A> <B> <tab> <A's chat pane>: with B focused, clicks the chat's Terminal button and logs what
# turned. The button runs chat.back:<A>, which names A's chat pane whichever pane has the focus, so A's chat pane turns
# back into A; B, which has the focus, would turn into its chat only if the button acted on the focused pane. Sets
# BUTTON_TURNED_BACK to yes when A came back.
terminal_button_check() {
  local others
  BUTTON_TURNED_BACK=no
  app_do pane.focus "{\"pane\":\"$(pane_of "$2")\"}" > /dev/null
  sleep 0.8
  echo "before a click on the chat's Terminal button at $TERMINAL_BUTTON_X,$TERMINAL_BUTTON_Y: $(focus_now)"
  at_chat "$TERMINAL_BUTTON_X" "$TERMINAL_BUTTON_Y"
  sleep 0.3
  xdotool click 1
  sleep 4
  panes_log "after the click on the chat's Terminal button" "$3"
  if terminal_back_in "$1" "$3"; then
    BUTTON_TURNED_BACK=yes
    echo "Terminal button: chat.back:$1 turned A's chat pane back into A while B had the focus"
  elif chat_in_place_of "$2" "$3"; then
    echo "Terminal button: B, which had the focus, turned into its chat, so the button acted on the focused pane; it is turned back"
    others=$(probe_now "(d.panes.find(p => p.tab === \"$3\" && p.mod === \"chat-view\" && p.pane !== \"$4\") || {}).pane || \"\"")
    toggle_off "$2" "$3" "$others"
  else
    echo "Terminal button: nothing turned, so the click at $TERMINAL_BUTTON_X,$TERMINAL_BUTTON_Y missed the button or ran nothing"
  fi
}

# turn_on_and_back_again <pi|plain> <A> <B> <tab> <order before> <order with the chat> <times>: runs the left case's
# toggle on and back <times> - 1 more times, as the first time did (the Pi A goes back by the chat's Terminal button, the
# plain A by chat.toggle on the focused chat pane), and fails when A is not in its place after one of the backs.
turn_on_and_back_again() {
  local kind=$1 A=$2 B=$3 tab=$4 expect_before=$5 expect_on=$6 times=$7 round chat order
  for round in $(seq 2 "$times"); do
    echo "=== chat per pane: A left ($kind A), turn $round of $times"
    toggle_on "$A" "$tab"
    order=$(order_now)
    [ "$order" = "$expect_on" ] || pane_fails "the chat pane is not in A's place in turn $round: $order, not $expect_on"
    chat=$(chat_panes_in "$tab")
    BUTTON_TURNED_BACK=no
    [ "$kind" != pi ] || terminal_button_check "$A" "$B" "$tab" "$chat"
    [ "$BUTTON_TURNED_BACK" = yes ] || toggle_off "$A" "$tab" "$chat"
    order=$(order_now)
    echo "order after back $round of $times (a click on each side, then focused()): $order"
    [ "$order" = "$expect_before" ] || pane_fails "A is not back in its place in turn $round: $order, not $expect_before"
  done
}

# pane_scenario <pi|plain> <left|right|alone>: A, a terminal that printed its process id and A_LINES numbered lines and
# then runs Pi or only sleeps, on that side of a shell B or alone in its tab, turned into its chat and back. The plain A
# never redraws, so the run fails when it loses the history it had; what the Pi A keeps is logged.
pane_scenario() {
  local kind=$1 side=$2 name A B="" tab_under a_pid chat expect_before expect_on order sizes_before a_size_before sizes_parked sizes_after differing first_before first_after
  if [ "$kind" = pi ]; then name="pane-$side"; else name="plain-$side"; fi
  echo "=== chat per pane: A $side ($kind A)"
  if [ "$side" = right ]; then
    new_tab "$name" bash -c "$PANE_B_COMMAND"; B=$TERM_ID; tab_under=$TAB
    open_beside bash -c "${A_COMMAND[$kind]}"; A=$TERM_ID
  else
    new_tab "$name" bash -c "${A_COMMAND[$kind]}"; A=$TERM_ID; tab_under=$TAB
    if [ "$side" = left ]; then open_beside bash -c "$PANE_B_COMMAND"; B=$TERM_ID; fi
  fi
  wait_for "A to take input" 60 screen_has "$A" "${A_READY[$kind]}" || pane_fails "A never printed what it shows when ready"
  [ -z "$B" ] || wait_for "B's marker" 20 screen_has "$B" "B marker" || pane_fails "B printed no marker"
  a_pid=$(marker_of "$A")
  if [ -z "$a_pid" ]; then
    a_pid=$(hc get "$A" --json | node -e 'console.log(JSON.parse(require("fs").readFileSync(0, "utf8")).pid ?? "")')
    echo "A's marker is not readable through hc read; its process id comes from hc get: $a_pid"
  fi
  case $side in
    left) expect_before="left: $A; right: $B"; expect_on="left: chat pane; right: $B" ;;
    right) expect_before="left: $B; right: $A"; expect_on="left: $B; right: chat pane" ;;
    alone) expect_before="left: $A; right: $A"; expect_on="left: chat pane; right: chat pane" ;;
  esac
  panes_log "before (A=$A, B=${B:-none})" "$tab_under"
  first_before=$(first_line_of "$A")
  echo "A: process $a_pid, $(scrollback_of "$A") of $A_LINES numbered lines readable through hc read, line 1 $first_before"
  # shellcheck disable=SC2086 # B is empty when A is alone, and then names no terminal
  sizes_before=$(sizes_of "$A" $B)
  a_size_before=$(sizes_of "$A")
  echo "terminal sizes before (columns x rows): $sizes_before"
  shot "$name-1-before"
  order=$(order_now)
  echo "order before (a click on each side, then focused()): $order"
  [ "$order" = "$expect_before" ] || pane_fails "the tab is not laid out as expected before the toggle: $order, not $expect_before"

  toggle_on "$A" "$tab_under"
  panes_log "after the toggle on A" "$tab_under"
  chat=$(chat_panes_in "$tab_under")
  echo "agents() while A is parked: $(probe_now "JSON.stringify(d.agents.filter(a => a.address === \"$A\"))")"
  sizes_parked=$(sizes_of "$A")
  if [ "$sizes_parked" = "$a_size_before" ]; then
    echo "A's size while parked (columns x rows, from hc get): $sizes_parked, unchanged from before the toggle"
  else
    echo "A's size while parked (columns x rows, from hc get): $sizes_parked, changed from $a_size_before before the toggle"
  fi
  kill -0 "$a_pid" 2> /dev/null || pane_fails "A's process $a_pid is gone while A is parked"
  shot "$name-2-chat"
  order=$(order_now)
  echo "order with the chat (a click on each side, then focused()): $order"
  [ "$order" = "$expect_on" ] || pane_fails "the chat pane is not in A's place: $order, not $expect_on"

  BUTTON_TURNED_BACK=no
  [ "$kind" != pi ] || [ "$side" != left ] || terminal_button_check "$A" "$B" "$tab_under" "$chat"
  [ "$BUTTON_TURNED_BACK" = yes ] || toggle_off "$A" "$tab_under" "$chat"
  panes_log "after the toggle back" "$tab_under"
  shot "$name-3-back"
  order=$(order_now)
  echo "order after (a click on each side, then focused()): $order"
  [ "$order" = "$expect_before" ] || pane_fails "A is not back in its place: $order, not $expect_before"
  [ "$side" != left ] || turn_on_and_back_again "$kind" "$A" "$B" "$tab_under" "$expect_before" "$expect_on" "$CHAT_PANE_REPEAT"
  # shellcheck disable=SC2086 # B is empty when A is alone, and then names no terminal
  sizes_after=$(sizes_of "$A" $B)
  echo "terminal sizes after (columns x rows): $sizes_after"
  [ "$sizes_after" = "$sizes_before" ] || pane_fails "A or B changed size: $sizes_before before, $sizes_after after"
  kill -0 "$a_pid" 2> /dev/null || pane_fails "A's process $a_pid is gone after the toggle back"
  first_after=$(first_line_of "$A")
  echo "A after: the same process $a_pid, $(scrollback_of "$A") of $A_LINES numbered lines readable through hc read, line 1 $first_after"
  if [ "$kind" = plain ] && [ "$first_before" = back ] && [ "$first_after" != back ]; then
    pane_fails "the plain A, which never redraws, lost its history over the toggle: line 1 was readable through hc read before and is not after"
  fi
  differing=$(compare -metric AE -fuzz 3% "$SHOTS/$name-1-before.png" "$SHOTS/$name-3-back.png" null: 2>&1 || true)
  echo "shots: ${differing%%[ .]*} pixels differ between $name-1-before.png and $name-3-back.png (3% tolerance, the focus colour included)"
}

ready_chat() {
# The chat column's rows between the chat's header and the input card, as the shots of a 1440x900 window place them: the
# chat pane fills Claude Code's tab under the pane's 30 px header.
CHAT_ROWS_Y=131
CHAT_ROWS_H=594
# The chat's content runs from x 374 to 1334 (the Medium column, 960 px): the user's bubbles sit at its right edge, the
# notices at its middle.
BUBBLE_EDGE_X=1328
BUBBLE_INSIDE_X=1000
# A one-line bubble is 42 px tall (31 at the column the check reads, for its rounded corners), a two-line one 66 (54).
TWO_LINE_BUBBLE=45
# The notice's line of text: its glyphs span about a dozen rows.
NOTICE_TEXT_ROWS=6








DONE_TEXT=$(node -p 'require("/agents/replies.json").final.split("\n")[0]')
CHAT_SESSION=$(basename "$SECOND" .jsonl)

# --- The probe, written into the app home before the plugin's install above: a tab of its own that logs the window.
PROBE_TAB=$(app_do tab.new '{"name":"probe","mod":"pane-probe"}' | tab_of)
wait_for "the probe to log the window" 30 grep -q '"what":"state"' "$PROBE_LOG"
echo "probe: tab $PROBE_TAB logs the window to $PROBE_LOG"












# --- The chat per pane. Each case turns A's terminal pane into A's chat with the toggle and back, and checks with clicks
# which side holds what, A's columns and rows, A's process and its first line, which only the history above the screen holds.
echo "=== chat per pane: the toggle's sequence"
echo "the toggle (src/plugins/agents/src/chat/pane-swap.ts) turns a terminal pane that shares its tab into its chat with terminal.park of the terminal, pane.split \"right\" of the pane that took its width (the one before it in its tab, else the one after; mod chat-view, props {terminal}), pane.focus of the new chat pane, and pane.swap \"left\" of the chat pane when the terminal stood first; it turns a chat pane that stands first or alone in its tab back with pane.focus of the chat pane, terminal.keep of the terminal \"right\", pane.focus of the terminal's pane and pane.close of the chat pane, which gives the chat pane's width to the terminal on its right, and any other chat pane back with pane.close of the chat pane, pane.focus of the pane that took its width, terminal.keep of the terminal \"right\" and pane.focus of the terminal's pane. No turning back moves a pane, and a keep that lands beside the wrong pane is parked and kept again. A pane alone in its tab is split first: pane.split \"right\" of the terminal's own pane, pane.focus of the chat pane, terminal.park. The panes() lists below show each state a mod saw on the way."

# Where a click lands on the left and the right pane of a two-pane tab in the 1440x900 window (the sidebar takes the left
# 268 px), high in the pane so that it misses the chat's centred message and its Terminal button.
LEFT_X=520
RIGHT_X=1160
CLICK_Y=200
# The chat's Terminal button in the left pane of a two-pane tab, under the message a chat shows for an agent with no
# conversation linked.
TERMINAL_BUTTON_X=563
TERMINAL_BUTTON_Y=518
# How many times the left cases turn A's terminal into its chat and back, the first included: CHAT_PANE_REPEAT, else once.
CHAT_PANE_REPEAT=${CHAT_PANE_REPEAT:-1}
case $CHAT_PANE_REPEAT in
  '' | *[!0-9]* | 0) echo "CHAT_PANE_REPEAT must be a positive whole number, not '$CHAT_PANE_REPEAT'" >&2; exit 2 ;;
esac
# A prints more lines than its terminal has rows, so its first lines are only in the history above the screen. A is Pi,
# a program that draws its own screen, or a plain terminal that only sleeps after its lines and never redraws.
A_LINES=200
HISTORY_LINES=500
A_LINES_COMMAND="echo \"A marker \$\$\"; seq 1 $A_LINES | sed \"s/^/A scrollback line /\""
declare -gA A_COMMAND=(
  [pi]="$A_LINES_COMMAND; exec /tmp/in-work ${COMMAND[pi]}"
  [plain]="$A_LINES_COMMAND; exec sleep infinity"
)
declare -gA A_READY=(
  [pi]="${READY[pi]}"
  [plain]="A scrollback line $A_LINES"
)
PANE_B_COMMAND='echo "B marker $$"; exec bash'
  return 0
}
setup "the chat's helpers, the probe tab and the per-pane constants are ready" ready_chat

for kind in pi plain; do
  for side in left right alone; do
    unit "chat per pane: A ($kind) $side" pane_scenario "$kind" "$side"
  done
done

# button_drawn <png>: true when something is drawn where the chat button sits (the grey level varies over its square).
button_drawn() {
  local spread
  spread=$(convert "$1" -crop "18x18+$((CHAT_BUTTON_X - 9))+$((CHAT_BUTTON_Y - 9))" +repage -colorspace gray -format '%[fx:standard_deviation]' info: 2> /dev/null)
  echo "the grey level's spread where the chat button sits in $(basename "$1"): ${spread:-none}" >&2
  awk -v s="${spread:-0}" 'BEGIN { exit !(s > 0.03) }'
}

# claude_icon_drawn <png> <where> <area>: fails the run unless Claude Code's own icon is drawn in that part of the shot, told
# by the pixels of its color (70 of them in the tab bar and in a pane's header, 14 px icons; none or 11 without the icon).
claude_icon_drawn() {
  local pixels
  pixels=$(convert "$1[$3]" -alpha off -fuzz 8% -fill black +opaque '#D97757' -fill white +opaque black -format '%[fx:round(mean*w*h)]' info: 2> /dev/null)
  if [ "${pixels:-0}" -lt 40 ]; then
    echo "Claude Code's icon is not drawn in $2: ${pixels:-0} pixels of its color in $(basename "$1") (at least 40)" >&2
    exit 1
  fi
  echo "drawn: Claude Code's icon in $2 ($pixels pixels of its color, $(basename "$1"))"
}

# shared_button_is <pane> <label>: true once the toggle shares that pane's button with that name ("" for none).
shared_button_is() {
  probe_holds "((d.paneButtons || {})[\"$1\"] || { label: \"\" }).label === \"$2\""
}

# click_header_button <name> <what>: clicks the chat button of the pane header with the pointer, then moves the pointer
# away; logs whether the accessibility tree lists a button of that name.
click_header_button() {
  local listed
  listed=$(timeout 20 python3 /agents/atspi.py find "$1" 2 2>&1 | head -1 || true)
  echo "accessibility, before clicking \"$1\" ($2): $listed"
  at_chat "$CHAT_BUTTON_X" "$CHAT_BUTTON_Y"
  sleep 0.8
  xdotool click 1
  sleep 0.3
  at_chat $((WINDOW_W / 2)) $((WINDOW_H / 2))
}

# no_button <name> <where>: fails the run when the accessibility tree holds any button of that name within 3 s.
no_button() {
  local answer
  answer=$(timeout 30 python3 /agents/atspi.py find "$1" 3 2>&1 || true)
  case $answer in
    *"found 0"*) echo "accessibility: no button named \"$1\" $2" ;;
    *) echo "a button named \"$1\" is there $2: $answer" >&2; exit 1 ;;
  esac
}

# pane_header_round <light|dark>: in Claude Code's tab with its terminal shown (a chat pane open there is turned back
# first and on again after), shots the window with no chat button in the tab bar and Claude Code's header with one
# (pane-header-claude-<theme>.png) and hovered (pane-header-hover-<theme>.png), clicks it and shots the chat pane in the
# terminal's place with its own header button (pane-header-chat-<theme>.png), clicks that one and shots the terminal
# back (pane-header-back-<theme>.png), then shots a plain shell's tab, whose header has no chat button
# (pane-header-shell-<theme>.png). Each step checks what the toggle shares, what panes() lists and what is drawn: Claude Code's
# icon stays in its tab and in the pane's header while the chat is shown.
pane_header_round() {
  local theme=$1 was_on pane chat shell_pane
  app_do tab.select "{\"id\":\"$CLAUDE_TAB\"}" > /dev/null
  wait_for "Claude Code's tab" 10 status_is "s.tab === \"$CLAUDE_TAB\""
  was_on=$(chat_panes_in "$CLAUDE_TAB")
  [ -z "$was_on" ] || toggle_off "$CLAUDE_T" "$CLAUDE_TAB" "$was_on"
  at_chat $((WINDOW_W / 2)) $((WINDOW_H / 2))
  pane=$(pane_of "$CLAUDE_T")
  no_button "Toggle chat" "in the tab bar"
  wait_for "the toggle to share Show chat for Claude Code's pane $pane" 15 shared_button_is "$pane" "Show chat" || { echo "the toggle shares no Show chat button for Claude Code's pane $pane: $(probe_now 'JSON.stringify(d.paneButtons)')" >&2; exit 1; }
  echo "shared: $(probe_now "JSON.stringify((d.paneButtons || {})[\"$pane\"])")"
  shot "pane-header-claude-$theme"
  button_drawn "$SHOTS/pane-header-claude-$theme.png" || { echo "nothing is drawn at the right end of Claude Code's header ($theme)" >&2; exit 1; }
  echo "drawn: a button at the right end of Claude Code's header ($theme)"
  claude_icon_drawn "$SHOTS/pane-header-claude-$theme.png" "its tab, its terminal shown ($theme)" "$TABS_AREA"
  at_chat "$CHAT_BUTTON_X" "$CHAT_BUTTON_Y"
  sleep 1.5
  shot "pane-header-hover-$theme"
  at_chat $((WINDOW_W / 2)) $((WINDOW_H / 2))
  click_header_button "Show chat" "Claude Code's terminal pane, $theme"
  wait_for "a chat pane in the place of $CLAUDE_T" 15 chat_in_place_of "$CLAUDE_T" "$CLAUDE_TAB" || { panes_log "when the header's button put no chat pane in place of $CLAUDE_T" "$CLAUDE_TAB"; exit 1; }
  wait_for "the chat to follow Claude Code's transcript" 30 helper_follows "$CHAT_SESSION"
  chat=$(chat_panes_in "$CLAUDE_TAB")
  echo "the header's Show chat turned Claude Code's pane into chat pane $chat: $(focus_now)"
  wait_for "the toggle to share Show terminal for chat pane $chat" 15 shared_button_is "$chat" "Show terminal" || { echo "the toggle shares no Show terminal button for chat pane $chat: $(probe_now 'JSON.stringify(d.paneButtons)')" >&2; exit 1; }
  settled_shot "$SHOTS/pane-header-chat-$theme.png"
  echo "shot: pane-header-chat-$theme.png"
  button_drawn "$SHOTS/pane-header-chat-$theme.png" || { echo "nothing is drawn at the right end of the chat pane's header ($theme)" >&2; exit 1; }
  claude_icon_drawn "$SHOTS/pane-header-chat-$theme.png" "its tab, shown as a chat ($theme)" "$TABS_AREA"
  claude_icon_drawn "$SHOTS/pane-header-chat-$theme.png" "the chat pane's header ($theme)" "$HEADER_AREA"
  click_header_button "Show terminal" "Claude Code's chat pane, $theme"
  wait_for "$CLAUDE_T back in its tab" 15 terminal_back_in "$CLAUDE_T" "$CLAUDE_TAB" || { panes_log "when the header's button did not give $CLAUDE_T back" "$CLAUDE_TAB"; exit 1; }
  wait_for "the chat to stop following Claude Code's transcript once its pane closed" 30 helper_stopped "$CHAT_SESSION"
  echo "the header's Show terminal gave Claude Code's terminal back: $(focus_now)"
  pane=$(pane_of "$CLAUDE_T")
  wait_for "the toggle to share Show chat again for Claude Code's pane $pane" 15 shared_button_is "$pane" "Show chat"
  shot "pane-header-back-$theme"
  if [ -z "$SHELL_TAB" ]; then
    new_tab shell bash
    SHELL_TAB=$TAB
    SHELL_T=$TERM_ID
  else
    app_do tab.select "{\"id\":\"$SHELL_TAB\"}" > /dev/null
    wait_for "the shell's tab" 10 status_is "s.tab === \"$SHELL_TAB\""
  fi
  sleep 1
  shell_pane=$(pane_of "$SHELL_T")
  shared_button_is "$shell_pane" "" || { echo "the toggle shares a chat button for the plain shell's pane $shell_pane" >&2; exit 1; }
  at_chat $((WINDOW_W / 2)) $((WINDOW_H / 2))
  shot "pane-header-shell-$theme"
  if button_drawn "$SHOTS/pane-header-shell-$theme.png"; then
    echo "something is drawn where a chat button would sit in the plain shell's header ($theme)" >&2
    exit 1
  fi
  echo "the plain shell's pane $shell_pane has no chat button, shared or drawn ($theme)"
  app_do tab.select "{\"id\":\"$CLAUDE_TAB\"}" > /dev/null
  wait_for "Claude Code's tab" 10 status_is "s.tab === \"$CLAUDE_TAB\""
  [ -z "$was_on" ] || toggle_on "$CLAUDE_T" "$CLAUDE_TAB"
}

check_header_buttons_light() {
# --- The chat button in the pane headers. The agents plugin's install puts the panes' header on its pane-header mod, its
# clone of Herdr's pane header, which draws the chat toggle's button for its own pane at the header's right end: on a
# terminal pane whose program the chat has an adapter for (Claude Code) the button "Show chat", on a chat pane the toggle
# opened the button "Show terminal", and none on any other pane. The toggle shares which pane gets which under
# chat.pane-buttons, which the probe logs as paneButtons. Herdr 0.1.21 lists a pane header's button in the accessibility
# tree only some of the time (one run found none, the next found "Show chat" and never "Show terminal"), so the button is
# clicked with the pointer where it is drawn, and the shots and the drawn pixels show it there. The tab bar holds no chat button any more.
# The centre of the chat button in the header of a pane that has the tab's whole width: the pane's frame ends 9 px from
# the window's right edge, the header's padding is 10 px and the button 20 px wide; the header is 30 px tall below the
# 42 px tab bar and the 8 px above the pane's frame (Herdr 0.1.21).
CHAT_BUTTON_X=$((WINDOW_W - 29))
CHAT_BUTTON_Y=65
# The first tabs, Claude Code's among them, and the left end of the pane's header, where its icon and name stand.
TABS_AREA="400x42+268+0"
HEADER_AREA="300x30+276+50"
SHELL_TAB=
SHELL_T=






echo "=== chat: the chat button in the pane headers, light"
pane_header_round light
  return 0
}
unit "the chat button in the pane headers, in the light theme, is shared, drawn, clickable and absent on a plain shell" --needs "Claude Code takes the prompt and shows its final text in a Herdr terminal" check_header_buttons_light

check_header_button_opens_chat() {
echo "=== chat: Claude Code's tab shown as its conversation, by clicking its header's chat button"
click_header_button "Show chat" "Claude Code's terminal pane"
wait_for "the chat to follow Claude Code's transcript" 30 helper_follows "$CHAT_SESSION"
CLAUDE_CHAT_PANE=$(chat_panes_in "$CLAUDE_TAB")
panes_log "after the press, Claude Code's terminal $CLAUDE_T parked" "$CLAUDE_TAB"

# What the window offers for a terminal parked behind its chat pane: agents() rows, and the sidebar's agent card, whose
# click runs pane.focus with the pane its agents() row names.
  return 0
}
unit "a click on the header's chat button turns Claude Code's pane into its conversation" --needs "Claude Code takes the prompt and shows its final text in a Herdr terminal" --needs "the chat button in the pane headers, in the light theme, is shared, drawn, clickable and absent on a plain shell" check_header_button_opens_chat

# first_hairline_y <png>: the y of the first row below the chat's header that is not white in the column 600 px from the left.
first_hairline_y() {
  convert "$1" -crop "1x$CHAT_ROWS_H+600+$CHAT_ROWS_Y" +repage -depth 8 txt:- | awk -v y0="$CHAT_ROWS_Y" -F'[,:]' 'NR > 1 && $0 !~ /#FFFFFF/ { print $2 + y0; exit }'
}

check_parked_and_long_chat() {
echo "=== chat: Claude Code's terminal parked behind its chat pane"
PARKED_ROW=$(probe_settled "JSON.stringify(d.agents.filter(a => a.address === \"$CLAUDE_T\"))")
echo "agents() rows for the parked terminal $CLAUDE_T: $PARKED_ROW"
# The sidebar lists the parked agent from the pairs the chat toggle shares and the terminal's status in terminals(): the
# same function the sidebar runs, on what the window gives a mod now, must list it once, on its chat pane.
wait_for "the chat toggle to share Claude Code's chat pane" 15 probe_holds "Array.isArray(d.chatPanes) && d.chatPanes.some(p => p[1] === \"$CLAUDE_T\")"
SIDEBAR_ROWS=$(grep '"what":"state"' "$PROBE_LOG" | tail -1 | node --experimental-strip-types --disable-warning=ExperimentalWarning --input-type=module -e '
import { readFileSync } from "node:fs";
const { withChatAgents } = await import(process.argv[1]);
const d = JSON.parse(readFileSync(0, "utf8"));
const rows = withChatAgents(d.agents, d.terminals, d.panes, d.spaces, d.chatPanes).filter(a => a.address === process.argv[2]);
console.log(JSON.stringify(rows.map(a => ({ address: a.address, pane: a.pane, status: a.status, chat: a.chat ?? false }))));
' "$COPY/src/plugins/workspaces/src/kernel/rows.ts" "$CLAUDE_T")
echo "sidebar agents for the parked terminal $CLAUDE_T: $SIDEBAR_ROWS"
if [ "$(node -e 'const r = JSON.parse(process.argv[1]); console.log(r.length === 1 && r[0].pane === process.argv[2] && r[0].chat === true && ["working", "blocked", "done", "idle"].includes(r[0].status))' "$SIDEBAR_ROWS" "$CLAUDE_CHAT_PANE")" != true ]; then
  echo "the sidebar does not list the parked terminal $CLAUDE_T once, on its chat pane $CLAUDE_CHAT_PANE: $SIDEBAR_ROWS" >&2
  exit 1
fi
echo "sidebar card: the parked terminal $CLAUDE_T keeps its card, on its chat pane $CLAUDE_CHAT_PANE"
shot sidebar-parked
PARKED_PANE=$(probe_now "(d.agents.find(a => a.address === \"$CLAUDE_T\") || {}).pane || \"\"")
if [ -z "$PARKED_PANE" ]; then
  echo "sidebar card: agents() names no pane for $CLAUDE_T, so its card's click has no pane to focus"
else
  CARD_ANSWER=$(app_do pane.focus "{\"pane\":\"$PARKED_PANE\"}" 2>&1 | tr '\n' ' ' || true)
  echo "sidebar card: the card's pane.focus of pane $PARKED_PANE answered: $CARD_ANSWER"
  panes_log "after the card's pane.focus" "$CLAUDE_TAB"
fi
app_do tab.select "{\"id\":\"$CLAUDE_TAB\"}" > /dev/null
app_do pane.focus "{\"pane\":\"$CLAUDE_CHAT_PANE\"}" > /dev/null
sleep 0.5

# The toggle command is the other route to the same swap: on the focused chat pane it turns it back into Claude Code's
# terminal (the chat pane closes, and its reader helper stops following the transcript), then on the terminal's pane,
# which the toggle focused, into a new chat pane.
app_do chat.toggle > /dev/null
wait_for "the chat to stop following Claude Code's transcript once its pane closed" 30 helper_stopped "$CHAT_SESSION"
echo "after the toggle back: $(focus_now)"
app_do chat.toggle > /dev/null
wait_for "the chat to follow Claude Code's transcript again" 30 helper_follows "$CHAT_SESSION"
echo "after the toggle on again: $(focus_now)"
# The press leaves the window's idea of where the pointer is on the button, which keeps the button looking hovered
# until the pointer really moves.
at_chat $((WINDOW_W / 2 + 40)) $((WINDOW_H / 2))
settled_shot "$SHOTS/claude-chat.png"
echo "shot: claude-chat.png"

# The second prompt. The chat is timed from the moment the transcript got the reply to the first shot that equals the
# settled picture: a node loop polls the file every 2 ms for the reply's line and prints the time it first saw it, while
# shots are taken back to back (each takes about 40 ms) and each is stamped with the time it was asked for and the time
# it came back.
SECOND_PROMPT="Say it again."
BEFORE_LINES=$(grep -c "\"type\":\"assistant\".*$DONE_TEXT" "$SECOND" || true)
rm -rf /tmp/lat /tmp/line-ms; mkdir -p /tmp/lat
node -e '
  const fs = require("node:fs");
  const [file, text, have] = [process.argv[1], process.argv[2], Number(process.argv[3])];
  const lines = () => fs.readFileSync(file, "utf8").split("\n").filter(l => l.includes("\"type\":\"assistant\"") && l.includes(text)).length;
  const deadline = Date.now() + 120000;
  (function poll() {
    if (lines() > have) { console.log(Date.now()); return; }
    if (Date.now() > deadline) process.exit(1);
    setTimeout(poll, 2);
  })();
' "$SECOND" "$DONE_TEXT" "$BEFORE_LINES" > /tmp/line-ms &
WATCH=$!
hc send "$CLAUDE_T" "$SECOND_PROMPT" > /dev/null
STARTED=$(now_ms)
n=0
while :; do
  n=$((n + 1))
  name=$(printf '/tmp/lat/%04d' "$n")
  asked=$(now_ms)
  $H shot "$name.png" > /dev/null
  echo "$asked $(now_ms)" > "$name.ms"
  if [ -s /tmp/line-ms ] && [ $(( $(now_ms) - $(cat /tmp/line-ms) )) -gt 1500 ]; then break; fi
  if [ $(( $(now_ms) - STARTED )) -gt 90000 ]; then echo "Claude Code never wrote the second reply" >&2; exit 1; fi
done
wait "$WATCH"
settled_shot "$SHOTS/claude-chat-2.png"
echo "shot: claude-chat-2.png"

LINE_MS=$(cat /tmp/line-ms)
FIRST_SETTLED=
echo "latency: t0 is the moment the reply's line was first seen in the transcript; each shot, asked and answered at t0 +ms, and how many chat pixels differ from the settled chat:"
for png in /tmp/lat/*.png; do
  read -r asked answered < "${png%.png}.ms"
  [ "$answered" -ge $((LINE_MS - 400)) ] || continue
  [ "$asked" -le $((LINE_MS + 1000)) ] || continue
  differing=$(chat_differs "$png" "$SHOTS/claude-chat-2.png")
  printf '  asked %+d, answered %+d: %s\n' $((asked - LINE_MS)) $((answered - LINE_MS)) "$differing"
  if [ -z "$FIRST_SETTLED" ] && [ "$differing" = 0 ]; then FIRST_SETTLED=$((answered - LINE_MS)); fi
done
if [ -z "$FIRST_SETTLED" ]; then
  echo "no shot within a second of the reply's line showed the settled chat" >&2
  exit 1
fi
echo "latency: the first shot equal to the settled chat came back $FIRST_SETTLED ms after t0 (it includes the 150 ms fade of the new turn and the shot's own 40 ms)"

# The chat must have followed the transcript and drawn the second turn: the helper still follows it, and the chat holds
# more than it did after the first turn.
helper_follows "$CHAT_SESSION" || { echo "the chat's reader helper no longer follows $CHAT_SESSION" >&2; exit 1; }
DRAWN=$(chat_differs "$SHOTS/claude-chat.png" "$SHOTS/claude-chat-2.png")
if [ "$DRAWN" -lt 1000 ]; then
  echo "the chat did not draw the second turn: only $DRAWN pixels differ from the first shot" >&2
  exit 1
fi
echo "chat: $DRAWN pixels were added by the second turn"

# A longer conversation: five more turns, then the chat scrolled up with the mouse wheel, the first turn's folded work
# opened, and the jump button pressed. The first turn's "Worked for" row is found in the shot of the scrolled chat: it is
# the first row with a hairline left of the person's bubbles, in the column 600 px right of the window's left edge.
for number in 3 4 5 6 7; do
  hc send "$CLAUDE_T" "Question number $number: say it again." > /dev/null
  wait_for "reply $number in the transcript" 120 reply_count_is "$SECOND" "$number"
  sleep 1
done
settled_shot "$SHOTS/claude-chat-bottom.png"
at_chat 800 450
for _ in $(seq 100); do xdotool click 4; sleep 0.03; done
settled_shot "$SHOTS/claude-chat-scrolled.png"
if [ "$(chat_differs "$SHOTS/claude-chat-bottom.png" "$SHOTS/claude-chat-scrolled.png")" -lt 20000 ]; then
  echo "the wheel did not scroll the chat up (pointer: $(xdotool getmouselocation), window: $(xdotool getwindowgeometry --shell "$WINDOW" | tr '\n' ' '))" >&2
  exit 1
fi
WORKED_Y=$(first_hairline_y "$SHOTS/claude-chat-scrolled.png")
[ -n "$WORKED_Y" ] || { echo "no \"Worked for\" row in the scrolled chat" >&2; exit 1; }
at_chat 560 "$WORKED_Y"; xdotool click 1
sleep 0.6
at_chat 560 $((WORKED_Y + 30)); xdotool click 1
sleep 0.8
at_chat 800 450
settled_shot "$SHOTS/claude-chat-long.png"
echo "shot: claude-chat-long.png"
# The jump button sits at the bottom centre of the scroll area, 16 px above the input card, whose block (the card and the
# space around it) is CARD_BLOCK pixels high with one row in its field; the window's status bar takes the last 28 px.
CARD_BLOCK=148
at_chat $(( (WINDOW_W + 268) / 2 )) $((WINDOW_H - 28 - CARD_BLOCK - 32)); xdotool click 1
settled_shot "$SHOTS/claude-chat-jumped.png"
JUMPED=$(chat_differs "$SHOTS/claude-chat-bottom.png" "$SHOTS/claude-chat-jumped.png")
if [ "$JUMPED" != 0 ]; then
  echo "the jump button did not bring the chat back to its newest row: $JUMPED pixels differ from the bottom" >&2
  exit 1
fi
echo "chat: the jump button brought it back to the newest row"
  return 0
}
unit "the parked terminal keeps its card, the chat draws the second turn and a long conversation scrolls and jumps back" --needs "Claude Code takes the prompt and shows its final text in a Herdr terminal" --needs "a click on the header's chat button turns Claude Code's pane into its conversation" --needs "the plugin's binding code answers Claude Code's terminal with the transcript Claude Code wrote, before and after /clear" check_parked_and_long_chat

# card_shot <png>: a shot of the window once the card has been drawn for a moment (its caret blinks, so it never settles).
card_shot() {
  sleep 0.8
  wait_for "no dialog over the window" 10 status_is 's.overlays.length === 0'
  $H shot "$1" > /dev/null
  echo "shot: $(basename "$1")"
}

# pill_pixels <png> <png>: how many pixels of the pill's corner differ between two shots (5% colour tolerance).
pill_pixels() {
  local answer
  answer=$(compare -metric AE -fuzz 5% "$1[$PILL_AREA]" "$2[$PILL_AREA]" null: 2>&1 || true)
  echo "${answer%%[ .]*}"
}

# running_pill_working <shot without the pill> <shot while the agent works>: the pill shows while the agent works.
running_pill_working() {
  local shown
  shown=$(pill_pixels "$1" "$2")
  if [ "$shown" -lt "$PILL_PIXELS" ]; then
    echo "the chat drew no running pill while the agent worked: its corner differs in $shown pixels from the idle chat (at least $PILL_PIXELS)" >&2
    exit 1
  fi
  echo "pill: shown while the agent works ($shown pixels of its corner differ from the idle chat, $(basename "$2"))"
}

# status_timeline <terminal> <since ms>: each change in the status the app gives the terminal since then, as the probe
# logged it (the terminals() row, its pane's and its agents() row, which a terminal parked behind a chat pane lacks), with
# the milliseconds after since.
status_timeline() {
  # shellcheck disable=SC2016 # the JavaScript expands its own template strings
  node -e '
    const [log, terminal, since] = process.argv.slice(1);
    let last = "";
    for (const line of require("fs").readFileSync(log, "utf8").split("\n")) {
      if (!line) continue;
      const d = JSON.parse(line);
      if (d.what !== "state") continue;
      const row = (d.terminals ?? []).find(t => t.address === terminal);
      const pane = d.panes.find(p => p.terminal === terminal);
      const agent = d.agents.find(a => a.address === terminal);
      const now = `terminals: ${row?.status ?? "-"}, pane: ${pane?.status ?? "-"}, agents: ${agent?.status ?? "-"}`;
      if (now === last) continue;
      last = now;
      console.log(`  ${d.at - Number(since) >= 0 ? "+" : ""}${d.at - Number(since)} ms ${now}`);
    }' "$PROBE_LOG" "$1" "$2" | awk '/^  -/ { before = $0; next } { if (before != "") print before; before = ""; print } END { if (before != "") print before }'
}

# turn_records <transcript> <text>: the transcript's records from the first one holding the text on, each as its time,
# type, subtype and the start of its text, so the moment Claude Code ended the turn shows.
turn_records() {
  # shellcheck disable=SC2016 # the JavaScript expands its own template strings
  node -e '
    const [file, text] = process.argv.slice(1);
    let on = false;
    for (const line of require("fs").readFileSync(file, "utf8").split("\n")) {
      if (!line) continue;
      if (!on && !line.includes(text)) continue;
      on = true;
      const d = JSON.parse(line);
      const body = JSON.stringify(d.message?.content ?? d.attachment ?? d.content ?? "").slice(0, 90);
      console.log(`  ${d.timestamp ?? "-"} ${d.type} ${d.subtype ?? ""} ${body}`);
    }' "$1" "$2"
}

# turn_ended_after <transcript> <text>: true once the transcript records the end of a turn (its turn_duration line) after
# the first line holding the text.
turn_ended_after() {
  node -e '
    const [file, text] = process.argv.slice(1);
    const lines = require("fs").readFileSync(file, "utf8").split("\n");
    const from = lines.findIndex(line => line.includes(text));
    process.exit(from >= 0 && lines.slice(from).some(line => line.includes("\"turn_duration\"")) ? 0 : 1);
  ' "$1" "$2"
}

# running_pill_done <terminal> <shot without the pill> <shot prefix> <transcript>: a turn on the terminal whose one shell
# command waits 15 s and then ends by itself, with nothing left running; the pill shows while it runs, shows a check once the
# turn ends, and is gone some five seconds later. agents() names no row for a terminal parked behind its chat pane, so the
# shots alone tell the states apart: the Working pill moves (its ring turns), the Done pill (a check) holds still.
# A turn shorter than a status poll would never be seen working, and a Done the chat did not see arrive is not shown,
# hence the 15 s. Every turn ends with the same reply, so once the pill is gone the corner is as it was before the turn,
# or holds still apart from the Done shot when the turn's lines reach the corner.
running_pill_done() {
  local terminal=$1 reference=$2 prefix=$3 start now shown still=0 done_at gone_at moving=0 sent
  local shot=/tmp/pill-now.png previous=/tmp/pill-previous.png
  sent=$(now_ms)
  hc send "$terminal" -- "$PILL_PROMPT" > /dev/null
  start=$(now_ms)
  $H shot "$previous" > /dev/null
  while [ "$moving" -lt 2 ]; do
    sleep 0.3
    $H shot "$shot" > /dev/null
    shown=$(pill_pixels "$reference" "$shot")
    if [ "$shown" -ge "$PILL_PIXELS" ] && [ "$(pill_pixels "$previous" "$shot")" -gt "$PILL_NOISE" ]; then moving=$((moving + 1)); else moving=0; fi
    cp "$shot" "$previous"
    if [ $(($(now_ms) - start)) -gt 60000 ]; then
      echo "the pill's corner never moved while the held turn ran, within 60 s of its send ($shown pixels from the chat before the turn)" >&2
      exit 1
    fi
  done
  cp "$shot" "$SHOTS/$prefix-working.png"
  echo "shot: $prefix-working.png (the corner moved over 3 shots while the turn ran)"
  start=$(now_ms)
  while :; do
    sleep 0.3
    $H shot "$shot" > /dev/null
    now=$(now_ms)
    shown=$(pill_pixels "$reference" "$shot")
    if [ "$shown" -ge "$PILL_PIXELS" ] && [ "$(pill_pixels "$previous" "$shot")" -le "$PILL_NOISE" ]; then
      still=$((still + 1))
      [ "$still" -eq 1 ] && done_at=$now
    else
      still=0
    fi
    cp "$shot" "$previous"
    # The Working pill's ring turns, so a corner that holds still for over 1.5 s holds the Done pill.
    [ "$still" -ge 3 ] && [ $((now - done_at)) -gt 1500 ] && break
    if [ $((now - start)) -gt 60000 ]; then
      echo "the pill never held still as Done within 60 s of the Working shot, for a turn of a 15 s command ($shown pixels from the chat before the turn)" >&2
      pill_turn_evidence "$terminal" "$sent" "$4" >&2
      exit 1
    fi
  done
  cp "$shot" "$SHOTS/$prefix-done.png"
  turn_ended_after "$4" "$PILL_PROMPT" || { echo "the pill held still as Done before Claude Code's transcript recorded the turn's end" >&2; pill_turn_evidence "$terminal" "$sent" "$4" >&2; exit 1; }
  echo "shot: $prefix-done.png (the pill held still for $((now - done_at)) ms over $((still + 1)) shots, $shown pixels from the chat before the turn)"
  # Gone: the corner is as before the turn, or, since the turn's own lines may reach the corner at a wide chat, it holds
  # exactly still again and differs from the Done shot by as much as the check.
  while :; do
    sleep 0.3
    $H shot "$shot" > /dev/null
    now=$(now_ms)
    if [ "$(pill_pixels "$reference" "$shot")" -le "$PILL_NOISE" ]; then gone_at=$now; break; fi
    if [ "$(pill_pixels "$SHOTS/$prefix-done.png" "$shot")" -ge "$PILL_CHECK_PIXELS" ] && [ "$(pill_pixels "$previous" "$shot")" -eq 0 ]; then gone_at=$now; break; fi
    cp "$shot" "$previous"
    if [ $((now - done_at)) -gt 12000 ]; then
      echo "the running pill still showed $((now - done_at)) ms after the Done shot (it fades 5 s after the turn ends)" >&2
      exit 1
    fi
  done
  cp "$shot" "$SHOTS/$prefix-gone.png"
  echo "shot: $prefix-gone.png"
  if [ $((gone_at - done_at)) -lt 2500 ]; then
    echo "the running pill was gone $((gone_at - done_at)) ms after the Done shot, well before its 5 s" >&2
    exit 1
  fi
  echo "pill: said Done, then its corner was back as before the turn $((gone_at - done_at)) ms after the Done shot (it fades 5 s after the chat saw the turn end)"
  pill_turn_evidence "$terminal" "$sent" "$4"
}

# pill_turn_evidence <terminal> <ms the prompt was sent> <transcript>: what the app said of the terminal's status from
# then on, and the transcript's records from the prompt on, kept with a copy of the transcript.
pill_turn_evidence() {
  echo "pill: the status of $1 from the prompt on (ms after its send):"
  status_timeline "$1" "$2"
  echo "pill: the transcript from the prompt on:"
  turn_records "$3" "$PILL_PROMPT"
  cp "$3" /out/pill-turn.jsonl 2> /dev/null || true
}

# user_texts <transcript>: the text of each user line of Claude Code's transcript, as a JSON list.
user_texts() {
  node -e '
    const texts = [];
    for (const line of require("fs").readFileSync(process.argv[1], "utf8").split("\n")) {
      let record;
      try { record = JSON.parse(line); } catch { continue; }
      if (record.type !== "user" || !record.message) continue;
      const content = record.message.content;
      texts.push(typeof content === "string" ? content : (content || []).map((b) => b.text || "").join("\n"));
    }
    console.log(JSON.stringify(texts));
  ' "$1"
}

# user_message_count_is <transcript> <text> <n>: true when exactly n user lines hold exactly that text.
user_message_count_is() {
  [ "$(user_texts "$1" | node -e 'const t = JSON.parse(require("fs").readFileSync(0, "utf8")); console.log(t.filter((x) => x === process.argv[1]).length)' "$2")" = "$3" ]
}

# card_button <name> [seconds]: the box of the one button of that name in the accessibility tree, or why there is not one.
# The app's tree goes empty for ten seconds or so at times, so a wait is long. At times one lookup's tree stays empty
# (only the window's main, herdr-app and Herdr nodes) for its whole wait, so a failed lookup is tried once more, after
# a short pause, from a new connection to the bus.
card_button() {
  timeout 90 python3 /agents/atspi.py find "$1" "${2:-60}" && return 0
  echo "card: the lookup of the $1 button found an empty tree; trying once more" >&2
  sleep 2
  timeout 90 python3 /agents/atspi.py find "$1" "${2:-60}"
}

# reply_count <transcript>: how many of Claude Code's final replies the transcript holds.
reply_count() {
  node -e 'const l = require("fs").readFileSync(process.argv[1], "utf8").split("\n").filter(x => x.includes("\"type\":\"assistant\"") && x.includes(process.argv[2])); console.log(l.length)' "$1" "$DONE_TEXT"
}

# reply_count_above <transcript> <n>: true once the transcript holds more than n of Claude Code's final replies.
reply_count_above() {
  [ "$(reply_count "$1")" -gt "$2" ]
}

# stop_button_drawn: true while the accessibility tree holds a button named Stop, or one named Stopping…, which the card
# draws while a stop waits for the agent to leave work.
stop_button_drawn() {
  timeout 30 python3 /agents/atspi.py find "Stop" 1 > /dev/null 2>&1 || timeout 30 python3 /agents/atspi.py find "Stopping…" 1 > /dev/null 2>&1
}

# send_is_back: true once the accessibility tree holds a button named Send again and none named Stop or Stopping….
send_is_back() {
  timeout 30 python3 /agents/atspi.py find "Send" 1 > /dev/null 2>&1 && ! stop_button_drawn
}

pending_bubble_drawn() {
  timeout 2 "$H" shot "$SHOTS/claude-chat-pending.png" > /dev/null && [ "$(tallest_bubble "$SHOTS/claude-chat-pending.png")" -ge "$TWO_LINE_BUBBLE" ]
}

# area_pixels <png> <png> <area>: how many pixels of the area differ between two shots (5% colour tolerance).
area_pixels() {
  local answer
  answer=$(compare -metric AE -fuzz 5% "$1[$3]" "$2[$3]" null: 2>&1 || true)
  echo "${answer%%[ .]*}"
}

# tabs_moving: how many pixels of the first tabs, Claude Code's among them, changed over three shots taken one after another: a
# spinner turns, a tab at rest does not.
tabs_moving() {
  local shot most=0 changed
  $H shot /tmp/tabs-0.png > /dev/null
  for shot in 1 2; do
    sleep 0.3
    $H shot "/tmp/tabs-$shot.png" > /dev/null
    changed=$(area_pixels "/tmp/tabs-$((shot - 1)).png" "/tmp/tabs-$shot.png" "$TABS_AREA")
    case $changed in
      '' | *[!0-9]*) echo "the tabs of two shots could not be compared: $changed" >&2; return 1 ;;
    esac
    if [ "$changed" -gt "$most" ]; then most=$changed; fi
  done
  echo "$most"
}

# turns_of <terminal>: the turns its agent finished and the last one a person looked at, as the core has them, like "turn 3 seen 2"
# (`hc ls --json` leaves the labels out).
turns_of() {
  hc get "$1" --json 2> /dev/null | node -e '
    const { turn, labels } = JSON.parse(require("fs").readFileSync(0, "utf8"));
    console.log(`turn ${turn} seen ${labels?.["herdr.seen"]}`);
  '
}

# turn_is_seen <terminal>: true once the last turn its agent finished is the last one a person looked at.
turn_is_seen() {
  [[ $(turns_of "$1") =~ ^turn\ ([0-9]+)\ seen\ ([0-9]+)$ ]] && [ "${BASH_REMATCH[1]}" = "${BASH_REMATCH[2]}" ]
}

# interrupts_above <transcript> <n>: true once the transcript records more than n interrupts.
interrupts_above() {
  [ "$(grep -c 'Request interrupted by user' "$1" || true)" -gt "$2" ]
}

# esc_interrupts <transcript>: with the agent working in the main conversation and nothing else for Esc to do (no menu,
# no highlight, no sub-agent shown), Esc in the chat interrupts the turn as the card's Stop does: the transcript records
# one more interrupt. The card's status line and the pill say "Esc interrupt" meanwhile (card-esc-hint.png). The field
# gets the keyboard by a click, since pressing Stop through the tree took it to the button.
esc_interrupts() {
  local before
  before=$(grep -c 'Request interrupted by user' "$1" || true)
  at_chat 565 782
  sleep 0.3
  xdotool click 1
  at_chat $((WINDOW_W / 2)) 300
  sleep 0.5
  xdotool type --delay 40 -- "$HELD_PROMPT"
  xdotool key Return
  if ! wait_for "the card to show Stop while the held turn works again" 90 card_button "Stop" 1; then
    echo "the card never showed Stop for the second held turn" >&2
    exit 1
  fi
  sleep 1.5
  card_shot "$SHOTS/card-esc-hint.png"
  xdotool key Escape
  if ! wait_for "Claude Code's transcript to record the interrupt Esc made" 60 interrupts_above "$1" "$before"; then
    echo "Esc in the chat did not interrupt the working agent: the transcript holds $(grep -c 'Request interrupted by user' "$1" || true) interrupts, as before it" >&2
    exit 1
  fi
  echo "transcript: Esc in the chat interrupted the working agent, as Stop does ($before interrupts before it)"
  wait_for "the card to show Send again after Esc" 30 send_is_back || echo "card: the tree did not show Send again within 30 s of the Esc (the transcript proves the interrupt)"
}

check_input_card() {
# --- The input card, under the conversation. Everything goes through the keyboard and the accessibility tree, as a
# person or a screen reader would: the field has the keyboard when the chat is shown, and Send and Stop are buttons the
# tree names.
echo "=== chat: the input card"
TYPED_FIRST="Please read this first line,"
TYPED_SECOND="and then this second line."
HELD_PROMPT=$(node -p 'require("/agents/replies.json").held.prompt')
PILL_PROMPT=$(node -p 'require("/agents/replies.json").pill.prompt')


# --- The running pill. While the agent works a pill floats at the chat pane's bottom right, above the input card and
# at the right edge of the conversation's column: a turning ring with no words; once the turn ends a check for five
# seconds, and it fades. PILL_AREA is that corner of the 1440x900 window, where nothing else is drawn: the
# pill changes at least PILL_PIXELS of it, and the corner without the pill differs from another such shot by at most
# PILL_NOISE.
PILL_AREA="175x170+1240+556"
PILL_PIXELS=300
PILL_NOISE=40
# The Done pill is a bare check of about 20 pixels at the 5% tolerance: once it faded, a corner that holds the turn's own
# lines differs from the Done shot by at least this many pixels while two shots in a row are the same.
PILL_CHECK_PIXELS=10














# The clicks above took the keyboard away from the field. Turning the chat pane back into Claude Code's terminal and on
# again opens a new chat pane, whose field has the keyboard, as it has whenever a chat pane opens.
app_do chat.toggle > /dev/null
wait_for "the chat to stop following Claude Code's transcript once its pane closed" 30 helper_stopped "$CHAT_SESSION"
app_do chat.toggle > /dev/null
wait_for "the chat to follow Claude Code's transcript again" 30 helper_follows "$CHAT_SESSION"
xdotool windowfocus "$WINDOW"
at_chat $((WINDOW_W / 2)) 300
sleep 3
card_button "Send" > /dev/null || { echo "the card has no Send button in the accessibility tree" >&2; exit 1; }
card_shot "$SHOTS/card-idle.png"

# A message of two lines, typed with the keyboard: the field has the keyboard without a click. (Pressing a button
# through the tree moves the keyboard to it, so the buttons are pressed after the typing.)
BEFORE_SEND=$(reply_count "$SECOND")
xdotool type --delay 40 -- "$TYPED_FIRST"
xdotool key shift+Return
xdotool type --delay 40 -- "$TYPED_SECOND"
card_shot "$SHOTS/card-draft.png"
settled_shot "$SHOTS/claude-chat-before-typed.png"
# The chat's reader is frozen from here until the pending bubble was seen, so the chat cannot hold the message from the
# transcript yet: a bubble drawn in that time is the pending one, drawn from what was sent.
BUBBLE_BEFORE=$(tallest_bubble "$SHOTS/claude-chat-before-typed.png")
if [ "$BUBBLE_BEFORE" -ge "$TWO_LINE_BUBBLE" ]; then
  echo "the chat drew a two-line bubble before the message was sent: $BUBBLE_BEFORE px tall" >&2
  exit 1
fi
hold_follow "$CHAT_SESSION"
wait_for "the chat's reader helper to be frozen" 10 follow_held "$CHAT_SESSION" || { release_follow "$CHAT_SESSION" || true; exit 1; }
# The helpers seen stopped now are the ones that must still be stopped when the pending bubble is looked at.
FROZEN_HELPERS=$(follow_pids "$CHAT_SESSION")
[ -n "${FROZEN_HELPERS// /}" ] || { release_follow "$CHAT_SESSION" || true; echo "no reader helper followed the chat's session just after it was seen frozen" >&2; exit 1; }
echo "chat: the reader helper(s) frozen before the send: pid ${FROZEN_HELPERS}"
xdotool key Return
# Looked for within 2.5 s of the send: from 3 s on, a send the chat does not show makes it read its terminal's
# transcript again, past the frozen reader.
# A shot counts only when it ended before the deadline, so a slow shot cannot catch the bubble drawn from the transcript.
PENDING_DEADLINE=$(( $(date +%s%N) / 1000000 + 2500 ))
until pending_bubble_drawn && [ $(( $(date +%s%N) / 1000000 )) -lt "$PENDING_DEADLINE" ]; do
  if [ $(( $(date +%s%N) / 1000000 )) -ge "$PENDING_DEADLINE" ]; then
    release_follow "$CHAT_SESSION" || true
    echo "the chat drew no two-line bubble within 2.5 s of the send while its reader was frozen: the tallest bubble is $(tallest_bubble "$SHOTS/claude-chat-pending.png") px" >&2
    exit 1
  fi
  sleep 0.2
done
echo "shot: claude-chat-pending.png"
PENDING_BUBBLES=$(bubbles_at_least "$SHOTS/claude-chat-pending.png" "$TWO_LINE_BUBBLE")
if ! wait_for "Claude Code's transcript to hold the typed message as one user line" 60 user_message_count_is "$SECOND" "$TYPED_FIRST"$'\n'"$TYPED_SECOND" 1; then
  release_follow "$CHAT_SESSION" || true
  echo "the transcript's user lines were: $(user_texts "$SECOND")" >&2
  exit 1
fi
echo "transcript: one user line holds both typed lines"
pids_stopped "$FROZEN_HELPERS" || { release_follow "$CHAT_SESSION" || true; echo "a reader helper that was frozen before the send (pid ${FROZEN_HELPERS}) ran or ended while the pending bubble was looked for" >&2; exit 1; }
release_follow "$CHAT_SESSION" || exit 1
if [ "$PENDING_BUBBLES" != 1 ]; then
  echo "the chat drew $PENDING_BUBBLES two-line bubbles while the message was pending, not one" >&2
  exit 1
fi
echo "chat: the pending bubble is drawn while the chat's reader is frozen, before the transcript's line reaches it"
wait_for "Claude Code's reply to the typed message" 120 reply_count_above "$SECOND" "$BEFORE_SEND"
sleep 2
settled_shot "$SHOTS/claude-chat-typed.png"
echo "shot: claude-chat-typed.png"
# The typed message is drawn as a two-line bubble: the chat holds none before it, and exactly one once the transcript
# holds it, the pending bubble gone. The reply alone, which adds text and a code block but no bubble, does not pass this.
BUBBLE_AFTER=$(tallest_bubble "$SHOTS/claude-chat-typed.png")
BUBBLES_AFTER=$(bubbles_at_least "$SHOTS/claude-chat-typed.png" "$TWO_LINE_BUBBLE")
if [ "$BUBBLE_AFTER" -lt "$TWO_LINE_BUBBLE" ] || [ "$BUBBLES_AFTER" != 1 ]; then
  echo "the chat did not draw the typed message as one two-line bubble: the tallest bubble is $BUBBLE_BEFORE px before it and $BUBBLE_AFTER px after, $BUBBLES_AFTER two-line bubbles are drawn after it, and a two-line one is at least $TWO_LINE_BUBBLE px" >&2
  exit 1
fi
echo "chat: the typed message is drawn as one bubble $BUBBLE_AFTER px tall (the tallest before it was $BUBBLE_BEFORE px)"
card_shot "$SHOTS/card-idle-after-send.png"
# The field is empty again once the message went: its first row (the placeholder, left of where the caret blinks)
# looks as it did before anything was typed, and as it did not with the draft in it.
FIELD_ROW="140x24+395+770"
FIELD_EMPTY=$(compare -metric AE -fuzz 5% "$SHOTS/card-idle.png[$FIELD_ROW]" "$SHOTS/card-idle-after-send.png[$FIELD_ROW]" null: 2>&1 || true)
FIELD_DRAFT=$(compare -metric AE -fuzz 5% "$SHOTS/card-idle.png[$FIELD_ROW]" "$SHOTS/card-draft.png[$FIELD_ROW]" null: 2>&1 || true)
if [ "${FIELD_EMPTY%%[ .]*}" != 0 ] || [ "${FIELD_DRAFT%%[ .]*}" -lt 100 ]; then
  echo "the field is not empty after the send: $FIELD_EMPTY pixels of its first row differ from the empty card, and $FIELD_DRAFT from the card with the draft" >&2
  exit 1
fi
echo "card: the field is empty after the send"

# A reply the fake server holds open: the card shows Stop, and pressing it ends the turn.
xdotool type --delay 40 -- "$HELD_PROMPT"
xdotool key Return
if ! wait_for "the card to show Stop while the agent works" 90 card_button "Stop" 1; then
  echo "the card never showed a button named Stop; the tree holds: $(timeout 30 python3 /agents/atspi.py find "Stop" 1 2>&1 || true)" >&2
  exit 1
fi
card_shot "$SHOTS/card-working.png"
running_pill_working "$SHOTS/card-idle.png" "$SHOTS/card-working.png"
# The agent's tab says that it works although its terminal is parked behind the chat.
SPINNING=$(tabs_moving)
if [ "$SPINNING" -lt 5 ]; then
  echo "the tab of the working agent shows no spinner while its chat is shown: $SPINNING pixels of the tabs changed over three shots" >&2
  exit 1
fi
echo "tab: a spinner turns while the agent works, shown as a chat ($SPINNING pixels of the tabs changed)"
timeout 90 python3 /agents/atspi.py press "Stop" 60
if ! wait_for "Claude Code's transcript to record the interrupt" 60 grep -q 'Request interrupted by user' "$SECOND"; then
  echo "the transcript holds no interrupt after Stop was pressed" >&2
  exit 1
fi
echo "transcript: the interrupt is recorded"
# The button's place at the card's right end, which holds Stop while the agent works and a disabled Send once it is idle
# and the field is empty: the same pixels as in card-idle.png for Send, and others for Stop.
BUTTON_AREA="50x50+1278+791"
BUTTON_NOISE=50
BUTTON_PIXELS=200
SWAP_IN_PIXELS=false
if wait_for "the card to show Send again in place of Stop" 30 send_is_back; then
  echo "card: Send is back in place of Stop, found in the accessibility tree"
else
  # An empty tree (no Send, no Stop and no Stopping…) says nothing about the card, so only a Stop, or a Stopping… that a
  # stop left drawn, fails here; the pixels of the button's place are compared with the shots below, once
  # card-after-stop.png is taken.
  if stop_button_drawn; then
    echo "the card did not go back from Stop to Send after the turn was interrupted: its button is still drawn as Stop or Stopping…" >&2
    exit 1
  fi
  echo "card: the accessibility tree was empty, so the swap from Stop to Send is checked in the pixels of the button"
  SWAP_IN_PIXELS=true
fi
sleep 1.5
settled_shot "$SHOTS/claude-chat-interrupted.png"
echo "shot: claude-chat-interrupted.png"
# The interrupt is drawn as a notice in the middle of the chat, which nothing before it is.
NOTICE_BEFORE=$(notice_rows "$SHOTS/claude-chat-typed.png")
NOTICE_AFTER=$(notice_rows "$SHOTS/claude-chat-interrupted.png")
if [ "$NOTICE_BEFORE" -gt 0 ] || [ "$NOTICE_AFTER" -lt "$NOTICE_TEXT_ROWS" ]; then
  echo "the chat did not draw the interrupt as a centred notice: $NOTICE_BEFORE centred rows before it and $NOTICE_AFTER after, and a line of text is at least $NOTICE_TEXT_ROWS rows" >&2
  exit 1
fi
echo "chat: the interrupt is drawn as a notice $NOTICE_AFTER rows tall"
card_shot "$SHOTS/card-after-stop.png"
RESTING=$(tabs_moving)
if [ "$RESTING" -gt 0 ]; then
  echo "the tab of the agent still moves after its turn was stopped: $RESTING pixels of the tabs changed over three shots" >&2
  exit 1
fi
echo "tab: no spinner once the turn was stopped"
# The window has the focus and the chat is on screen, so the turn that ended there was looked at: the chat says so to the core.
if ! wait_for "the chat to mark the turn that ended on screen as looked at" 15 turn_is_seen "$CLAUDE_T"; then
  echo "the turn that ended in the chat on screen is still news: $(turns_of "$CLAUDE_T")" >&2
  exit 1
fi
echo "core: the turn that ended in the chat on screen is marked as looked at ($(turns_of "$CLAUDE_T"))"
if [ "$SWAP_IN_PIXELS" = true ]; then
  SEND_LOOKS_IDLE=$(area_pixels "$SHOTS/card-idle.png" "$SHOTS/card-after-stop.png" "$BUTTON_AREA")
  STOP_GONE=$(area_pixels "$SHOTS/card-working.png" "$SHOTS/card-after-stop.png" "$BUTTON_AREA")
  if [ "$SEND_LOOKS_IDLE" -gt "$BUTTON_NOISE" ] || [ "$STOP_GONE" -lt "$BUTTON_PIXELS" ]; then
    echo "the card's button did not go back from Stop to Send: its place differs in $SEND_LOOKS_IDLE pixels from the idle card (at most $BUTTON_NOISE) and in $STOP_GONE from the card while the agent worked (at least $BUTTON_PIXELS)" >&2
    exit 1
  fi
  echo "card: the button reads as Send again: $SEND_LOOKS_IDLE pixels differ from the idle card and $STOP_GONE from the card while the agent worked"
fi


esc_interrupts "$SECOND"
  return 0
}
unit "the input card sends a two-line message, shows the pending bubble, stops a held turn and shows the running pill" --needs "the plugin's binding code answers Claude Code's terminal with the transcript Claude Code wrote, before and after /clear" check_input_card

# chat_sends <text>: types the text into the chat's input card and sends it with Return.
chat_sends() {
  at_chat 565 782
  sleep 0.3
  xdotool click 1
  at_chat $((WINDOW_W / 2)) 300
  sleep 0.5
  xdotool type --delay 40 -- "$1"
  xdotool key Return
}

# request_dialog <text>: waits for Claude Code's dialog with the text, then for the chat's next read of the screen.
request_dialog() {
  if ! wait_for "Claude Code's dialog with \"$1\"" 60 screen_has "$CLAUDE_T" "$1"; then
    hc read "$CLAUDE_T" | tail -24 >&2
    echo "Claude Code never showed the dialog with \"$1\"" >&2
    exit 1
  fi
  sleep 2.5
}

# card_keys <what Claude Code shows after> <keys...>: presses the keys in the chat, and once more after a click in the
# conversation gives the card the keyboard when Claude Code's screen does not show the text within 10 s.
card_keys() {
  local after=$1
  shift
  xdotool key "$@"
  if wait_for "Claude Code's screen to show \"$after\" after the chat's keys $*" 10 screen_has "$CLAUDE_T" "$after"; then
    echo "request card: the keys $* pressed in the chat moved Claude Code to \"$after\""
    return 0
  fi
  echo "request card: Claude Code did not show \"$after\" after $*; a click in the conversation gives the card the keyboard, and the keys go again" >&2
  at_chat $((WINDOW_W / 2)) 300
  xdotool click 1
  sleep 1.5
  xdotool key "$@"
  if ! wait_for "Claude Code's screen to show \"$after\" after the keys again" 15 screen_has "$CLAUDE_T" "$after"; then
    hc read "$CLAUDE_T" | tail -24 >&2
    echo "the request card's keys $* never reached Claude Code: its screen does not show \"$after\"" >&2
    exit 1
  fi
  echo "request card: the keys $* pressed in the chat moved Claude Code to \"$after\" (after a click in the conversation)"
}

request_card_scenario() {
  chat_sends "$QUESTIONS_PROMPT"
  request_dialog "Which suites should run?"
  card_shot "$SHOTS/request-question.png"
  if timeout 70 python3 /agents/atspi.py find "End-to-end" 30; then
    echo "request card: the accessibility tree names the option End-to-end on the card"
  else
    echo "request card: the accessibility tree named no End-to-end option (the keys below prove the card)"
  fi
  echo "shot: request-question.png (the conversation's \"Asking 2 questions\" line above the card)"
  card_keys "Where should I commit?" 1 3 Return
  sleep 2
  card_shot "$SHOTS/request-question-2.png"
  card_keys "Submit answers" 2
  sleep 2
  card_shot "$SHOTS/request-review.png"
  card_keys "requests-questions-ok" 1
  if ! wait_for "the answers in Claude Code's transcript" 30 grep -q 'Unit, End-to-end' "$SECOND"; then
    echo "Claude Code's transcript holds no answer \"Unit, End-to-end\"" >&2
    exit 1
  fi
  grep -q 'Stay on main' "$SECOND" || { echo "Claude Code's transcript holds no answer \"Stay on main\"" >&2; exit 1; }
  echo "transcript: the questions were answered from the chat's card: Unit, End-to-end; Stay on main"
  sleep 2
  card_shot "$SHOTS/request-answered.png"
  echo "shot: request-answered.png (the conversation's \"Asked 2 questions\" row with each answer)"
}

# press_card_button <label> <button name> <x> <y>: the button is found by its name and pressed through the tree, as a screen
# reader does (the tree goes empty for ten seconds or so at times, and at others for minutes after a press, so the wait is
# 30 s); when the tree stays empty the button is clicked at x, y where the shots place it, and the log says which way it went.
press_card_button() {
  if timeout 60 python3 /agents/atspi.py press "$2" 30; then
    echo "$1: pressed through the accessibility tree"
  else
    echo "$1: the accessibility tree was empty, so the button was clicked"
    at_chat "$3" "$4"
    sleep 0.5
    xdotool click 1
    sleep 1
    at_chat $((WINDOW_W / 2)) 300
  fi
}

check_shell_mark() {
# --- The request card. The fake model answers the questions prompt with an AskUserQuestion call of two questions, the
# first of which takes several options, and the single prompt with one question. While Claude Code waits, the chat
# reads its dialog off its screen and draws it in the input card's place, and every answer goes through the card's own
# keys: on the first question 1 and 3 tick and Enter sends the ticks, on the second 2 chooses, on the review 1 submits;
# on the single question (in the dark theme, below) a click chooses the field for the person's
# own words. Claude Code's screen moving on after each key, and its transcript's answer, prove the keys came from the chat.
QUESTIONS_PROMPT=$(node -p 'require("/agents/replies.json").requests.find(r => r.name === "questions").prompt')
SINGLE_PROMPT=$(node -p 'require("/agents/replies.json").requests.find(r => r.name === "single").prompt')

# A draft that starts with ! is a shell command: the card's status line carries a red "! Shell command" mark while it does.
# With the mark, the line differs in at least SHELL_PIXELS pixels from the card just before the ! was typed.
STATUS_LINE="300x24+389+741"
SHELL_PIXELS=30
at_chat $((WINDOW_W / 2)) 300
card_shot "$SHOTS/card-before-shell.png"
xdotool type --delay 40 -- "!"
sleep 1
card_shot "$SHOTS/card-shell.png"
SHELL_ON=$(area_pixels "$SHOTS/card-before-shell.png" "$SHOTS/card-shell.png" "$STATUS_LINE")
if [ "$SHELL_ON" -lt "$SHELL_PIXELS" ]; then
  echo "a typed ! did not mark the draft as a shell command: the status line differs in only $SHELL_ON pixels from the card before the ! was typed, and the mark changes at least $SHELL_PIXELS" >&2
  exit 1
fi
echo "card: a typed ! marks a shell command, $SHELL_ON pixels of the status line"
xdotool key BackSpace
sleep 1
  return 0
}
unit "a draft that starts with ! is marked as a shell command in the card" --needs "the input card sends a two-line message, shows the pending bubble, stops a held turn and shows the running pill" check_shell_mark

# --- Unsent text in the terminal's prompt. `hc send` waits for a person's unfinished draft (60 s after the last key) while
# Herdr stops a mod's call at 30 s, so a message sent over a draft typed in the window used to be lost after 30 s. The
# chat reads the terminal's screen before it sends: with a draft in the prompt the card sends nothing, keeps the message,
# says why and offers "Send anyway". The draft is typed through the window as a person types it, with the chat turned
# off, and the chat is turned on again for the sends.
# The sends change the agent's state words on the card, which the shell-command and attach checks compare with earlier shots,
# so the scenario runs once the attach section is done.
prompt_text_scenario() {
echo "=== chat: text in the terminal's prompt"
DRAFT_WORD=hello
SEND_OVER_TEXT="Sent from the card over a draft."
SEND_CLEAR_TEXT="Sent from the card to a free prompt."
TWO_FIRST="first line of a draft"
TWO_SECOND="second line of a draft"
SEND_TWO_TEXT="Sent from the card over two lines."
TRAIL_WORD="hello"
SEND_TRAIL_TEXT="Sent from the card over an empty last line."
# The longest Send anyway may take to put a message in over a draft, in seconds. Herdr stops `hc send` at 30 s, which is
# what a hold that was not released would do.
SEND_OVER_WITHIN=25
# The longest the card may take to answer a press over a draft, in seconds, found through the accessibility tree; `hc send`
# alone would take 30 s and fail.
NOTICE_WITHIN=5
# How long after the press the first look for the notice comes, in seconds. The chat types a space into the prompt and reads
# it five times before it says a person's draft is there (about 1.6 s after the press), and a look that finds no such button
# walks the tree of the whole conversation, which would then be the time measured.
NOTICE_LOOK_AFTER=2

# prompt_reading <terminal>: what the plugin's own reading of Claude Code's prompt makes of the terminal's screen, as JSON,
# without the box (see prompt_box).
prompt_reading() {
  hc read "$1" | REPO_ROOT=/repo node --experimental-strip-types --disable-warning=ExperimentalWarning -e '
    import(process.env.REPO_ROOT + "/src/agents/claude-code/src/prompt.ts").then(({ readClaudeCodePrompt }) => {
      const { box, ...reading } = readClaudeCodePrompt(require("fs").readFileSync(0, "utf8"));
      console.log(JSON.stringify(reading));
    });
  '
}

# prompt_box <terminal>: the exact value of the prompt's box in the plugin's reading, as a JSON string; "null" when the
# reading cannot tell.
prompt_box() {
  hc read "$1" | REPO_ROOT=/repo node --experimental-strip-types --disable-warning=ExperimentalWarning -e '
    import(process.env.REPO_ROOT + "/src/agents/claude-code/src/prompt.ts").then(({ readClaudeCodePrompt }) => {
      const reading = readClaudeCodePrompt(require("fs").readFileSync(0, "utf8"));
      console.log(JSON.stringify(reading.kind === "unknown" ? null : reading.box));
    });
  '
}

# draw_time <terminal> <changed|restored> <box before the cut> <keys...>: runs `hc keys` and, once it returned, reads the
# box until it differs from the box before the cut (changed) or equals it (restored); the milliseconds from the return of
# `hc keys` to the read that showed it, in DRAWN_MS. Fails the run when it is not shown within 6 s.
draw_time() {
  local terminal=$1 want=$2 pre=$3 returned now
  shift 3
  hc keys "$terminal" "$@" > /dev/null
  returned=$(now_ms)
  while :; do
    now=$(prompt_box "$terminal")
    if [ "$want" = changed ] && [ "$now" != "$pre" ] && [ "$now" != null ]; then break; fi
    if [ "$want" = restored ] && [ "$now" = "$pre" ]; then break; fi
    if [ $(($(now_ms) - returned)) -gt 6000 ]; then
      echo "the prompt's box was not $want within 6 s after hc keys $*: $(prompt_reading "$terminal")" >&2
      exit 1
    fi
  done
  DRAWN_MS=$(($(now_ms) - returned))
}

# prompt_is <terminal> <json>: true when the reading of the terminal's prompt is exactly that JSON.
prompt_is() {
  [ "$(prompt_reading "$1")" = "$2" ]
}

# chat_off / chat_on: turns the chat pane into the terminal and back with the `chat.toggle` command, waiting for the chat's
# reader to stop and to follow again; the field has the keyboard once the chat is on.
chat_off() {
  app_do chat.toggle > /dev/null
  wait_for "the chat to stop following Claude Code's transcript once its pane closed" 30 helper_stopped "$CHAT_SESSION"
}
chat_on() {
  app_do chat.toggle > /dev/null
  wait_for "the chat to follow Claude Code's transcript again" 30 helper_follows "$CHAT_SESSION"
  xdotool windowfocus "$WINDOW"
  at_chat $((WINDOW_W / 2)) 300
  sleep 3
}

# notice_up: true once the accessibility tree holds the button named Send anyway.
notice_up() {
  timeout 10 python3 /agents/atspi.py find "Send anyway" 1 > /dev/null 2>&1
}

chat_off
# Claude Code's prompt is free before the draft: what an interrupted turn left in it is cleared first.
hc keys "$CLAUDE_T" ctrl+u > /dev/null
wait_for "Claude Code's prompt to be free" 10 prompt_is "$CLAUDE_T" '{"kind":"empty"}' || { echo "the prompt of $CLAUDE_T is not free: $(prompt_reading "$CLAUDE_T")" >&2; exit 1; }
xdotool windowfocus "$WINDOW"
at_chat 850 450
sleep 0.3
xdotool click 1
sleep 0.5
xdotool type --delay 120 -- "$DRAFT_WORD"
wait_for "the draft in Claude Code's prompt" 10 prompt_is "$CLAUDE_T" "{\"kind\":\"draft\",\"text\":\"$DRAFT_WORD\",\"appendable\":true,\"mayBeSuggestion\":true}" || { echo "the window did not take the typed draft: the reading is $(prompt_reading "$CLAUDE_T")" >&2; exit 1; }
echo "terminal: the prompt holds the draft \"$DRAFT_WORD\" typed through the window"
chat_on
card_button "Send" > /dev/null || { echo "the card has no Send button in the accessibility tree" >&2; exit 1; }
TEXTS_BEFORE=$(user_texts "$SECOND")
REPLIES_BEFORE=$(reply_count "$SECOND")
xdotool type --delay 40 -- "$SEND_OVER_TEXT"
SENT_AT=$(now_ms)
xdotool key Return
sleep "$NOTICE_LOOK_AFTER"
if ! wait_for "the card to show the notice and Send anyway" 15 notice_up; then
  echo "the card showed no Send anyway after the press over a draft in the prompt; the tree holds: $(timeout 30 python3 /agents/atspi.py find "Send anyway" 1 2>&1 || true)" >&2
  exit 1
fi
NOTICE_MS=$(($(now_ms) - SENT_AT))
NOTICE_SECONDS=$(awk -v ms="$NOTICE_MS" 'BEGIN { printf "%.1f", ms / 1000 }')
if [ "$NOTICE_MS" -gt $((NOTICE_WITHIN * 1000)) ]; then
  echo "the card showed Send anyway $NOTICE_SECONDS s after the press over a draft in the prompt, later than $NOTICE_WITHIN s" >&2
  exit 1
fi
card_shot "$SHOTS/card-draft-in-prompt.png"
sleep 3
if [ "$(user_texts "$SECOND")" != "$TEXTS_BEFORE" ]; then
  echo "the transcript gained a line over a draft in the prompt: $(user_texts "$SECOND")" >&2
  exit 1
fi
prompt_is "$CLAUDE_T" "{\"kind\":\"draft\",\"text\":\"$DRAFT_WORD\",\"appendable\":true,\"mayBeSuggestion\":true}" || { echo "the prompt does not hold the draft any more: $(prompt_reading "$CLAUDE_T")" >&2; exit 1; }
echo "chat: the press over the draft in the prompt showed the notice and Send anyway after $NOTICE_SECONDS s, and the transcript gained no line"
timeout 90 python3 /agents/atspi.py press "Send anyway" 60
JOINED="$DRAFT_WORD"$'\n'"$SEND_OVER_TEXT"
if ! wait_for "Claude Code's transcript to hold the draft and the message as one user line" 60 user_message_count_is "$SECOND" "$JOINED" 1; then
  echo "the transcript's user lines were: $(user_texts "$SECOND")" >&2
  exit 1
fi
echo "transcript: Send anyway put one user line holding both texts: $(node -p 'JSON.stringify(process.argv[1])' "$JOINED")"
wait_for "Claude Code's reply to the joined message" 120 reply_count_above "$SECOND" "$REPLIES_BEFORE"
wait_for "Claude Code's prompt to be free after Send anyway" 10 prompt_is "$CLAUDE_T" '{"kind":"empty"}' || { echo "the prompt of $CLAUDE_T is not free after Send anyway: $(prompt_reading "$CLAUDE_T")" >&2; exit 1; }
# The keyboard went to the button pressed through the tree; turning the chat off and on gives it back to the field.
chat_off
chat_on
REPLIES_BEFORE=$(reply_count "$SECOND")
xdotool type --delay 40 -- "$SEND_CLEAR_TEXT"
xdotool key Return
if ! wait_for "Claude Code's transcript to hold the message sent to a free prompt as one user line" 60 user_message_count_is "$SECOND" "$SEND_CLEAR_TEXT" 1; then
  echo "the transcript's user lines were: $(user_texts "$SECOND")" >&2
  exit 1
fi
if notice_up; then
  echo "the card still shows Send anyway after a send to a free prompt" >&2
  exit 1
fi
echo "transcript: a send to a free prompt put one user line"
wait_for "Claude Code's reply to the message sent to a free prompt" 120 reply_count_above "$SECOND" "$REPLIES_BEFORE"
sleep 2
card_shot "$SHOTS/card-prompt-free-after-send.png"

# A draft of two lines typed through the window: Herdr holds `hc send` for it as for one line, and Send anyway must
# release that hold and put the message after both lines. A backslash before Return is Claude Code's line break.
chat_off
hc keys "$CLAUDE_T" ctrl+u > /dev/null
wait_for "Claude Code's prompt to be free" 10 prompt_is "$CLAUDE_T" '{"kind":"empty"}' || { echo "the prompt of $CLAUDE_T is not free: $(prompt_reading "$CLAUDE_T")" >&2; exit 1; }
xdotool windowfocus "$WINDOW"
at_chat 850 450
sleep 0.3
xdotool click 1
sleep 0.5
xdotool type --delay 120 -- "$TWO_FIRST\\"
xdotool key Return
sleep 0.3
xdotool type --delay 120 -- "$TWO_SECOND"
TWO_DRAFT="$TWO_FIRST"$'\n'"$TWO_SECOND"
TWO_READING="{\"kind\":\"draft\",\"text\":$(node -p 'JSON.stringify(process.argv[1])' "$TWO_DRAFT"),\"appendable\":true,\"mayBeSuggestion\":false}"
wait_for "the two-line draft in Claude Code's prompt" 10 prompt_is "$CLAUDE_T" "$TWO_READING" || { echo "the window did not take the two-line draft: the reading is $(prompt_reading "$CLAUDE_T")" >&2; exit 1; }
echo "terminal: the prompt holds a draft of two lines typed through the window"
# How long Claude Code takes to draw the box again after a key, from the return of `hc keys`: the composer's bound for
# waiting on the screen (PROMPT_POLL_READS reads PROMPT_POLL_MS apart) is set from this, and the run fails when the
# measured time is more than half of it. The cut deletes the line the caret is on and the paste puts it back.
DRAWN_MAX_MS=0
for round in 1 2 3 4 5; do
  BOX_BEFORE=$(prompt_box "$CLAUDE_T")
  draw_time "$CLAUDE_T" changed "$BOX_BEFORE" ctrl+e ctrl+u
  CUT_MS=$DRAWN_MS
  draw_time "$CLAUDE_T" restored "$BOX_BEFORE" ctrl+y
  PASTE_MS=$DRAWN_MS
  echo "terminal: round $round: the box was drawn changed $CUT_MS ms after hc keys returned for the cut, and as it was $PASTE_MS ms after it returned for the paste (each read costs about the time of one node start)"
  [ "$CUT_MS" -gt "$DRAWN_MAX_MS" ] && DRAWN_MAX_MS=$CUT_MS
  [ "$PASTE_MS" -gt "$DRAWN_MAX_MS" ] && DRAWN_MAX_MS=$PASTE_MS
done
POLL_BOUND_MS=$(REPO_ROOT=/repo node --experimental-strip-types --disable-warning=ExperimentalWarning -e '
  import(process.env.REPO_ROOT + "/src/plugins/agents/src/ui/composer/store.ts").then(({ PROMPT_POLL_READS, PROMPT_POLL_MS }) => console.log(PROMPT_POLL_READS * PROMPT_POLL_MS));
')
echo "terminal: the slowest draw after a key was $DRAWN_MAX_MS ms; the composer waits up to $POLL_BOUND_MS ms for it"
if [ $((DRAWN_MAX_MS * 2)) -gt "$POLL_BOUND_MS" ]; then
  echo "the box took $DRAWN_MAX_MS ms to be drawn, more than half of the composer's $POLL_BOUND_MS ms bound" >&2
  exit 1
fi
prompt_is "$CLAUDE_T" "$TWO_READING" || { echo "the draft of two lines is not as it was after the cuts and pastes: $(prompt_reading "$CLAUDE_T")" >&2; exit 1; }
chat_on
card_button "Send" > /dev/null || { echo "the card has no Send button in the accessibility tree" >&2; exit 1; }
TEXTS_BEFORE=$(user_texts "$SECOND")
REPLIES_BEFORE=$(reply_count "$SECOND")
xdotool type --delay 40 -- "$SEND_TWO_TEXT"
xdotool key Return
wait_for "the card to show the notice and Send anyway over the two-line draft" 15 notice_up || { echo "the card showed no Send anyway over the two-line draft" >&2; exit 1; }
if [ "$(user_texts "$SECOND")" != "$TEXTS_BEFORE" ]; then
  echo "the transcript gained a line over the two-line draft: $(user_texts "$SECOND")" >&2
  exit 1
fi
PRESSED_AT=$(now_ms)
timeout 90 python3 /agents/atspi.py press "Send anyway" 60
TWO_JOINED="$TWO_DRAFT"$'\n'"$SEND_TWO_TEXT"
if ! wait_for "Claude Code's transcript to hold both lines and the message as one user line" 60 user_message_count_is "$SECOND" "$TWO_JOINED" 1; then
  echo "the transcript's user lines were: $(user_texts "$SECOND")" >&2
  exit 1
fi
SEND_OVER_MS=$(($(now_ms) - PRESSED_AT))
SEND_OVER_SECONDS=$(awk -v ms="$SEND_OVER_MS" 'BEGIN { printf "%.1f", ms / 1000 }')
if [ "$SEND_OVER_MS" -gt $((SEND_OVER_WITHIN * 1000)) ]; then
  echo "Send anyway over the two-line draft took $SEND_OVER_SECONDS s, later than $SEND_OVER_WITHIN s: the hold on the send was not released" >&2
  exit 1
fi
echo "transcript: Send anyway released Herdr's hold after $SEND_OVER_SECONDS s and put one user line holding both lines and the message: $(node -p 'JSON.stringify(process.argv[1])' "$TWO_JOINED")"
wait_for "Claude Code's reply to the two-line message" 120 reply_count_above "$SECOND" "$REPLIES_BEFORE"
wait_for "Claude Code's prompt to be free after Send anyway over two lines" 10 prompt_is "$CLAUDE_T" '{"kind":"empty"}' || { echo "the prompt of $CLAUDE_T is not free after Send anyway over two lines: $(prompt_reading "$CLAUDE_T")" >&2; exit 1; }

# A draft that ends in an empty line: the caret is on that empty line, where the delete takes the line break away. The
# box must come back with its empty row before anything is sent, so the message follows the draft and its line break
# and is never joined to its last word.
chat_off
hc keys "$CLAUDE_T" ctrl+u > /dev/null
wait_for "Claude Code's prompt to be free" 10 prompt_is "$CLAUDE_T" '{"kind":"empty"}' || { echo "the prompt of $CLAUDE_T is not free: $(prompt_reading "$CLAUDE_T")" >&2; exit 1; }
xdotool windowfocus "$WINDOW"
at_chat 850 450
sleep 0.3
xdotool click 1
sleep 0.5
xdotool type --delay 120 -- "$TRAIL_WORD\\"
xdotool key Return
TRAIL_READING="{\"kind\":\"draft\",\"text\":\"$TRAIL_WORD\",\"appendable\":true,\"mayBeSuggestion\":true}"
wait_for "the draft with an empty last line in Claude Code's prompt" 10 prompt_is "$CLAUDE_T" "$TRAIL_READING" || { echo "the window did not take the draft with an empty last line: the reading is $(prompt_reading "$CLAUDE_T")" >&2; exit 1; }
TRAIL_ROWS=$(node -p 'JSON.parse(process.argv[1]).split("\n").length' "$(prompt_box "$CLAUDE_T")")
if [ "$TRAIL_ROWS" != 2 ]; then
  echo "the box of the draft with an empty last line has $TRAIL_ROWS rows, not 2: $(prompt_box "$CLAUDE_T")" >&2
  exit 1
fi
echo "terminal: the prompt holds \"$TRAIL_WORD\" and an empty last line, a box of $TRAIL_ROWS rows, typed through the window"
chat_on
card_button "Send" > /dev/null || { echo "the card has no Send button in the accessibility tree" >&2; exit 1; }
REPLIES_BEFORE=$(reply_count "$SECOND")
xdotool type --delay 40 -- "$SEND_TRAIL_TEXT"
xdotool key Return
wait_for "the card to show the notice and Send anyway over the draft with an empty last line" 15 notice_up || { echo "the card showed no Send anyway over the draft with an empty last line" >&2; exit 1; }
PRESSED_AT=$(now_ms)
timeout 90 python3 /agents/atspi.py press "Send anyway" 60
TRAIL_JOINED="$TRAIL_WORD"$'\n\n'"$SEND_TRAIL_TEXT"
if ! wait_for "Claude Code's transcript to hold the draft, its empty line and the message as one user line" 60 user_message_count_is "$SECOND" "$TRAIL_JOINED" 1; then
  echo "the transcript's user lines were: $(user_texts "$SECOND")" >&2
  exit 1
fi
TRAIL_SECONDS=$(awk -v ms="$(($(now_ms) - PRESSED_AT))" 'BEGIN { printf "%.1f", ms / 1000 }')
echo "transcript: Send anyway over a draft with an empty last line took $TRAIL_SECONDS s and put one user line, the message not joined to the draft's word: $(node -p 'JSON.stringify(process.argv[1])' "$TRAIL_JOINED")"
wait_for "Claude Code's reply to the message sent over the empty last line" 120 reply_count_above "$SECOND" "$REPLIES_BEFORE"
wait_for "Claude Code's prompt to be free after Send anyway over an empty last line" 10 prompt_is "$CLAUDE_T" '{"kind":"empty"}' || { echo "the prompt of $CLAUDE_T is not free after Send anyway over an empty last line: $(prompt_reading "$CLAUDE_T")" >&2; exit 1; }
# Within the 30 s a message that never lands stays drawn: the message sent over the draft shows once, in the person
# message that holds the draft, and no copy with "Sending…" under it follows the reply.
settled_shot "$SHOTS/claude-chat-sent-over.png"
echo "shot: claude-chat-sent-over.png ($(( ($(now_ms) - PRESSED_AT) / 1000 )) s after Send anyway, under the 30 s a message that never lands stays drawn)"
  return 0
}

# area_differs <png> <png>: how many pixels of the card's lower part differ between two shots (5% colour tolerance).
area_differs() {
  area_pixels "$1" "$2" "$CHIP_AREA"
}

# portal_is_up: true while the stand-in owns the portal's name on the session bus.
portal_is_up() {
  dbus-send --session --print-reply --dest=org.freedesktop.DBus /org/freedesktop/DBus org.freedesktop.DBus.NameHasOwner string:org.freedesktop.portal.Desktop | grep -q 'boolean true'
}

# attached_user_entry <transcript> <text> <name>: true when the transcript holds a user line with that text; prints what
# the line holds: whether the file's name is in its text and how many image blocks it has.
attached_user_entry() {
  node -e '
    const [file, text, name] = process.argv.slice(1);
    let found;
    for (const line of require("fs").readFileSync(file, "utf8").split("\n")) {
      let record;
      try { record = JSON.parse(line); } catch { continue; }
      if (record.type !== "user" || !record.message) continue;
      const content = record.message.content;
      const blocks = typeof content === "string" ? [{ type: "text", text: content }] : content || [];
      const whole = blocks.filter((b) => b.type === "text").map((b) => b.text).join("\n");
      if (whole.includes(text)) found = { whole, blocks: blocks.map((b) => b.type), images: blocks.filter((b) => b.type === "image").length, path: whole.includes(name) };
    }
    if (!found) process.exit(1);
    console.log(JSON.stringify(found));
  ' "$1" "$2" "$3"
}

# picker_requests: how many file chooser requests the stand-in has logged so far.
picker_requests() {
  grep -c '^OpenFile' /tmp/portal.log || true
}

# picker_asked_again <n>: true once the stand-in has logged more than n file chooser requests.
picker_asked_again() {
  [ "$(picker_requests)" -gt "$1" ]
}

# attach_through_card <png>: presses the Attach button (by name in the tree, else by a click), waits for the picker's
# request to the portal and for the chip, and takes the shot; the chip must change at least CHIP_PIXELS of the card.
attach_through_card() {
  local asked
  asked=$(picker_requests)
  press_card_button "attach" "Attach files" "$ATTACH_X" "$ATTACH_Y"
  wait_for "the picker to ask the portal for a file chooser" 30 picker_asked_again "$asked" || { echo "the picker never asked the portal to open a file chooser; the stand-in logged:" >&2; cat /tmp/portal.log >&2; exit 1; }
  echo "portal: $(grep '^OpenFile' /tmp/portal.log | tail -n 1)"
  sleep 3
  at_chat $((WINDOW_W / 2)) 300
  card_shot "$1"
  CHIP_DRAWN=$(area_differs "$SHOTS/card-before-attach.png" "$1")
  if [ "$CHIP_DRAWN" -lt "$CHIP_PIXELS" ]; then
    echo "the chip is not drawn: only $CHIP_DRAWN pixels of the card's lower part differ from the card without it, and a chip changes at least $CHIP_PIXELS" >&2
    exit 1
  fi
  echo "card: the chip changes $CHIP_DRAWN pixels of the card's lower part"
}

check_attach() {
# --- Attaching a file. The "Attach files" button is pressed (by its name in the accessibility tree, else clicked where the
# shots place it) and opens Herdr's own file picker, which
# asks the desktop's FileChooser portal. The container has no desktop, so a small stand-in takes the portal's place on the
# session bus at that moment and answers the picker with the one file (an image) the harness made; everything on this
# side of the portal is the app's and the plugin's own code. The chip is checked in a shot by the pixels it adds to the
# card, the file goes with typed text, and the transcript shows what Claude Code received.
echo "=== chat: attaching a file"
ATTACH_DIR=/tmp/attach
ATTACH_NAME=photo.png
ATTACH_FILE=$ATTACH_DIR/$ATTACH_NAME
ATTACH_TEXT="Here is the picture."
# The lower part of the card as the shots of a 1440x900 window place it: with no chip it holds the status line and the
# field's first row; a chip, which sits above the field, pushes both of them up and covers the place they were in.
CHIP_AREA="271x65+389+735"
# A chip changes at least this many pixels of that area, and an empty card as it was changes at most MARK_NOISE.
CHIP_PIXELS=400
MARK_NOISE=100
# The centre of the Attach button, the first of the card's bottom row, with one row in the field and no chip.
ATTACH_X=405
ATTACH_Y=817
rm -rf "$ATTACH_DIR"; mkdir -p "$ATTACH_DIR"
convert -size 200x120 xc:'#dd3333' -fill '#3366cc' -draw 'rectangle 100,0 199,119' "$ATTACH_FILE"




cat > /tmp/portal.py <<'PORTAL'
"""A stand-in for the desktop's FileChooser portal: answers OpenFile with the files named on its command line."""
import ctypes
import sys
import threading
import urllib.parse

import dbus
import dbus.service
from dbus.mainloop.glib import DBusGMainLoop, threads_init

PATHS = sys.argv[1:]
threads_init()
DBusGMainLoop(set_as_default=True)
bus = dbus.SessionBus()
glib = ctypes.CDLL("libglib-2.0.so.0")


class Request(dbus.service.Object):
    @dbus.service.signal("org.freedesktop.portal.Request", signature="ua{sv}")
    def Response(self, code, results):
        pass


class FileChooser(dbus.service.Object):
    @dbus.service.method(dbus.PROPERTIES_IFACE, in_signature="ss", out_signature="v")
    def Get(self, interface, name):
        return dbus.UInt32(4)

    @dbus.service.method(dbus.PROPERTIES_IFACE, in_signature="s", out_signature="a{sv}")
    def GetAll(self, interface):
        return {"version": dbus.UInt32(4)}

    @dbus.service.method("org.freedesktop.portal.FileChooser", in_signature="ssa{sv}", out_signature="o", sender_keyword="sender")
    def OpenFile(self, parent, title, options, sender=None):
        token = str(options.get("handle_token", "t"))
        path = "/org/freedesktop/portal/desktop/request/%s/%s" % (sender[1:].replace(".", "_"), token)
        print("OpenFile: title %r, options %s" % (str(title), dict(options)), flush=True)
        request = Request(bus, path)
        uris = dbus.Array(["file://" + urllib.parse.quote(p) for p in PATHS], signature="s")
        threading.Timer(0.3, lambda: request.Response(dbus.UInt32(0), {"uris": uris})).start()
        return dbus.ObjectPath(path)


name = dbus.service.BusName("org.freedesktop.portal.Desktop", bus)
FileChooser(bus, "/org/freedesktop/portal/desktop")
print("portal ready", flush=True)
glib.g_main_loop_run(glib.g_main_loop_new(None, False))
PORTAL

# The chat shown with the field empty and no chip: the baseline for the chip.
card_shot "$SHOTS/card-before-attach.png"
# The ! is deleted again: the status line reads as it did before it was typed.
SHELL_OFF=$(compare -metric AE -fuzz 5% "$SHOTS/card-before-shell.png[$STATUS_LINE]" "$SHOTS/card-before-attach.png[$STATUS_LINE]" null: 2>&1 || true)
if [ "${SHELL_OFF%%[ .]*}" -gt 20 ]; then
  echo "the shell command mark is still on before the file is attached: $SHELL_OFF pixels of the status line differ from the card before the ! was typed" >&2
  exit 1
fi
python3 /tmp/portal.py "$ATTACH_FILE" > /tmp/portal.log 2>&1 &
PORTAL_PID=$!
wait_for "the portal stand-in on the session bus" 20 portal_is_up



attach_through_card "$SHOTS/card-attached.png"

# The chip's × removes it: pressed by the name "Remove photo.png" in the tree, else clicked where the shots place it (the
# right end of the chip's first row). The card reads as it did before the file was attached, and nothing was sent.
REMOVE_X=514
REMOVE_Y=736
press_card_button "remove chip" "Remove $ATTACH_NAME" "$REMOVE_X" "$REMOVE_Y"
sleep 1
at_chat $((WINDOW_W / 2)) 300
card_shot "$SHOTS/card-detached.png"
CHIP_LEFT=$(area_differs "$SHOTS/card-before-attach.png" "$SHOTS/card-detached.png")
if [ "$CHIP_LEFT" -gt "$MARK_NOISE" ]; then
  echo "the chip is still drawn after its × was pressed: $CHIP_LEFT pixels of the card's lower part differ from the card before it was attached" >&2
  exit 1
fi
echo "card: the chip is gone after it was removed: $CHIP_LEFT pixels of the card's lower part differ from the card before it was attached"
attach_through_card "$SHOTS/card-attached-again.png"

# The Attach button took the keyboard; a click in the field's first row gives it back, and the chip stays. (Turning the
# chat back into its terminal and on again would close the chat pane, and the draft and its chip with it.)
FIELD_CLICK_X=465
FIELD_CLICK_Y=782
xdotool windowfocus "$WINDOW"
at_chat "$FIELD_CLICK_X" "$FIELD_CLICK_Y"
sleep 0.3
xdotool click 1
at_chat $((WINDOW_W / 2)) 300
sleep 3
BEFORE_ATTACHED=$(reply_count "$SECOND")
xdotool type --delay 40 -- "$ATTACH_TEXT"
card_shot "$SHOTS/card-attached-draft.png"
if [ "$(area_differs "$SHOTS/card-before-attach.png" "$SHOTS/card-attached-draft.png")" -lt "$CHIP_PIXELS" ]; then
  echo "the chip did not survive a click in the field: it is not drawn in card-attached-draft.png" >&2
  exit 1
fi
xdotool key Return
if ! wait_for "Claude Code's transcript to hold the message with the file" 60 attached_user_entry "$SECOND" "$ATTACH_TEXT" "$ATTACH_NAME"; then
  echo "the transcript's user lines were: $(user_texts "$SECOND")" >&2
  exit 1
fi
ENTRY=$(attached_user_entry "$SECOND" "$ATTACH_TEXT" "$ATTACH_NAME")
echo "transcript: the user entry is $ENTRY"
if [ "$(node -p 'const e = JSON.parse(process.argv[1]); e.path || e.images > 0' "$ENTRY")" != true ]; then
  echo "the transcript's user entry holds neither the file's path nor an image block" >&2
  exit 1
fi
node -e '
  const e = JSON.parse(process.argv[1]);
  const images = e.images > 0 ? e.images + " image block(s)" : "no image block";
  const path = e.path ? "the path as text" : "no path in the text";
  console.log("transcript: Claude Code kept " + images + " and " + path + " for an image path in a message sent with hc send");
' "$ENTRY"
wait_for "Claude Code's reply to the message with the file" 120 reply_count_above "$SECOND" "$BEFORE_ATTACHED"
sleep 2
settled_shot "$SHOTS/claude-chat-attached.png"
echo "shot: claude-chat-attached.png"
card_shot "$SHOTS/card-after-attached-send.png"
# The card is compared with the empty card after the typed message's reply: both follow a finished turn, so their status
# lines say the same. The card before the attach followed the stopped turn and says another word, and Claude Code's
# terminal, parked behind its chat pane, is not seen, so its status does not move on.
CHIP_LEFT=$(area_differs "$SHOTS/card-idle-after-send.png" "$SHOTS/card-after-attached-send.png")
if [ "$CHIP_LEFT" -gt "$MARK_NOISE" ]; then
  echo "the chip is still drawn after the send: $CHIP_LEFT pixels of the card's lower part differ from the empty card after the typed message's reply" >&2
  exit 1
fi
echo "card: the chip is gone after the send"
kill "$PORTAL_PID" 2>/dev/null || true
  return 0
}
unit "attaching a file through the picker sends it with typed text" --needs "Claude Code takes the prompt and shows its final text in a Herdr terminal" --needs "the plugin's binding code answers Claude Code's terminal with the transcript Claude Code wrote, before and after /clear" --needs "a draft that starts with ! is marked as a shell command in the card" check_attach

unit "the card sends over text in the terminal's prompt with Send anyway" --needs "attaching a file through the picker sends it with typed text" prompt_text_scenario

unit "the request card answers questions, a permission and a plan through the keyboard" --needs "a draft that starts with ! is marked as a shell command in the card" --needs "the plugin's binding code answers Claude Code's terminal with the transcript Claude Code wrote, before and after /clear" --needs "Claude Code takes the prompt and shows its final text in a Herdr terminal" --needs "the card sends over text in the terminal's prompt with Send anyway" request_card_scenario


# --- Steering and queueing while the agent works. A held turn (the fake server answers its prompt with a `sleep 600` tool
# call) keeps Claude Code working. A message typed and sent with Ctrl+Return is queued by the chat: the card lists it with
# Edit, Remove and Send now, and the transcript holds no record of it while the turn runs. A message typed and sent
# with Return steers: Claude Code takes it into the running turn, so the transcript holds it while the turn is open, and
# answering it ends the turn. When the turn ends the chat sends the queued message, whose one user line arrives after the
# steered message's record, and the row goes. A second held turn has a message queued, and the chat pane closes and opens
# again (the row is listed again) and closes once more; `hc send` then ends the turn, and the message still goes out, with no chat
# pane open. Everything goes through the keyboard and the accessibility tree, as a person would.
queue_scenario() {
echo "=== chat: steering and queueing while the agent works"
QUEUE_TEXT="Queued from the card while the turn runs."
STEER_TEXT="Steered from the card into the running turn."

# text_line <transcript> <text>: the number of the first line of the transcript that holds the text; empty when none does.
text_line() {
  grep -nF -- "$2" "$1" | head -1 | cut -d: -f1
}

# record_kind <transcript> <line number>: the type of that line's record, with its operation when it has one.
record_kind() {
  sed -n "${2}p" "$1" | node -e 'const r = JSON.parse(require("fs").readFileSync(0, "utf8")); console.log(r.type + (r.operation ? " " + r.operation : ""))'
}

# drawn_turns <transcript>: what the plugin's own Claude Code reader (the adapter the chat draws from) makes of the file,
# one list per turn, as JSON: "person: <text>" for each person's item and the item's kind for any other.
drawn_turns() {
  REPO_ROOT=/repo node --experimental-strip-types --disable-warning=ExperimentalWarning -e '
    import(process.env.REPO_ROOT + "/src/agents/claude-code/src/transcript.ts").then(({ ClaudeCodeConversation }) => {
      const lines = [];
      let start = 0;
      for (const text of require("fs").readFileSync(process.argv[1], "utf8").split("\n").slice(0, -1)) {
        const end = start + Buffer.byteLength(text) + 1;
        lines.push({ start, end, text });
        start = end;
      }
      const source = new ClaudeCodeConversation();
      source.reset(lines);
      const said = (item) => (item.kind === "person" ? "person: " + item.body.map((part) => part.text ?? "").join("") : item.kind);
      console.log(JSON.stringify(source.turns().map((turn) => turn.items.map(said))));
    });
  ' "$1"
}

# steered_drawn_once <transcript>: true when the drawn turns hold exactly one person's item with the steered text, and the
# turn before it starts with the held prompt and holds a tool call.
steered_drawn_once() {
  drawn_turns "$1" | node -e '
    const turns = JSON.parse(require("fs").readFileSync(0, "utf8"));
    const steered = "person: " + process.argv[1];
    const at = turns.flatMap((items, turn) => items.filter((item) => item === steered).map(() => turn));
    const before = at.length === 1 ? turns[at[0] - 1] : undefined;
    process.exit(before !== undefined && before[0] === "person: " + process.argv[2] && before.includes("tool-call") ? 0 : 1);
  ' "$STEER_TEXT" "$HELD_PROMPT"
}

# queued_row_gone: true once the tree is not empty (a button named Send or Stop is in it) and holds none named Send now.
queued_row_gone() {
  { timeout 30 python3 /agents/atspi.py find "Send" 1 > /dev/null 2>&1 || timeout 30 python3 /agents/atspi.py find "Stop" 1 > /dev/null 2>&1; } &&
    ! timeout 30 python3 /agents/atspi.py find "Send now" 1 > /dev/null 2>&1
}

# The last scenario pressed a button through the tree, which has the keyboard now; the chat turned off and on gives it back to the field.
chat_off
chat_on
card_button "Send" > /dev/null || { echo "the card has no Send button in the accessibility tree" >&2; exit 1; }
REPLIES_BEFORE=$(reply_count "$SECOND")
xdotool type --delay 40 -- "$HELD_PROMPT"
xdotool key Return
if ! wait_for "the card to show Stop while the agent works" 90 card_button "Stop" 1; then
  echo "the card never showed a button named Stop for the held turn; the tree holds: $(timeout 30 python3 /agents/atspi.py find "Stop" 1 2>&1 || true)" >&2
  exit 1
fi
for side in Steer Queue; do
  if timeout 30 python3 /agents/atspi.py find "$side" 1 > /dev/null 2>&1; then
    echo "the card has a button named $side while the agent works; the choice belongs to Settings > Look" >&2
    exit 1
  fi
done
echo "card: no Steer or Queue button is in the accessibility tree while the agent works"

xdotool type --delay 40 -- "$QUEUE_TEXT"
xdotool key ctrl+Return
for action in "Send now" Edit Remove; do
  wait_for "the card to list the queued message with a button named $action" 30 card_button "$action" 1 || { echo "the card lists no queued message: no button named $action; the tree holds: $(timeout 30 python3 /agents/atspi.py find "$action" 1 2>&1 || true)" >&2; exit 1; }
done
card_shot "$SHOTS/card-queued.png"
echo "shot: card-queued.png"
sleep 4
# A message sent into a running turn is recorded as a queue operation and not as a user line, so only a search for its text
# in the whole transcript can tell that it was sent.
if grep -qF -- "$QUEUE_TEXT" "$SECOND"; then
  echo "the transcript holds the queued message while the turn runs: line $(text_line "$SECOND" "$QUEUE_TEXT")" >&2
  exit 1
fi
card_button "Stop" 1 > /dev/null || { echo "the held turn is not working any more, 4 s after the message was queued" >&2; exit 1; }
echo "chat: Ctrl+Return queued the message: the card lists it with Edit, Remove and Send now, and the transcript holds no record of it in 4 s of the running turn"

xdotool type --delay 40 -- "$STEER_TEXT"
xdotool key Return
STEER_PRESSED=$(date +%s)
# Claude Code takes a message sent into a running turn as a queue operation (enqueue, then remove) and writes no user line for it.
if ! wait_for "Claude Code's transcript to hold the steered message" 60 grep -qF -- "$STEER_TEXT" "$SECOND"; then
  echo "the transcript holds no line with the steered message; its user lines were: $(user_texts "$SECOND")" >&2
  exit 1
fi
STEER_AT=$(text_line "$SECOND" "$STEER_TEXT")
echo "transcript: the message steered with Return reached the running turn, in line $STEER_AT, a record of type $(record_kind "$SECOND" "$STEER_AT")"
# The chat's own reader of Claude Code's transcript must draw that message as one person's item, in a turn after the one
# that holds the held prompt and its tool call: Claude Code records the steered text in an attachment once the running
# command has taken it, a moment after the queue operation.
wait_for "the plugin's reader to draw the steered message as one person's item after the held turn" 60 steered_drawn_once "$SECOND" || { echo "the plugin's reader draws the turns $(drawn_turns "$SECOND"), not the steered message once after the held turn" >&2; exit 1; }
echo "chat reader: the steered message is one person's item in the turn after the held turn's"
if ! wait_for "Claude Code's transcript to hold the queued message as one user line once the turn ended" 120 user_message_count_is "$SECOND" "$QUEUE_TEXT" 1; then
  echo "the transcript's user lines were: $(user_texts "$SECOND")" >&2
  exit 1
fi
QUEUE_AT=$(text_line "$SECOND" "$QUEUE_TEXT")
if [ "$QUEUE_AT" -le "$STEER_AT" ]; then
  echo "the queued message (line $QUEUE_AT) did not come after the steered one (line $STEER_AT)" >&2
  exit 1
fi
echo "transcript: when the turn ended the queued message arrived as one user line, in line $QUEUE_AT, after the steered one"
wait_for "the queued row to go from the card" 30 queued_row_gone || { echo "the card still lists the queued message after it was sent" >&2; exit 1; }
echo "chat: the queued row is gone once its message was sent"
wait_for "Claude Code's replies to both messages" 120 reply_count_above "$SECOND" $((REPLIES_BEFORE + 1))
wait_for "Claude Code's prompt to be free after the queue was sent" 20 prompt_is "$CLAUDE_T" '{"kind":"empty"}' || { echo "the prompt of $CLAUDE_T is not free after the queue was sent: $(prompt_reading "$CLAUDE_T")" >&2; exit 1; }
# The records Claude Code wrote from the steered message to the end of the turn are kept, to see their exact shapes.
sed -n "${STEER_AT},\$p" "$SECOND" > /out/steered-turn.jsonl
echo "transcript: the records from line $STEER_AT to the end of the turn are kept in steered-turn.jsonl"

# The chat draws a message just sent as pending for 30 s whatever the transcript holds, so the steered message is shot
# once its press is 40 s old, when only the person's line that its records give it can still show it. The wheel moves the
# chat up from its end to the place between the turn's "Worked for" row and the agent's reply, where that line stands.
steer_aged() {
  [ $(( $(date +%s) - STEER_PRESSED )) -ge 40 ]
}
wait_for "the steered message to be older than its pending row's 30 s" 60 steer_aged
card_button "Send" > /dev/null || { echo "the card has no Send button in the accessibility tree" >&2; exit 1; }
at_chat 800 450
for _ in $(seq 4); do xdotool click 4; sleep 0.1; done
card_shot "$SHOTS/card-steered.png"
for _ in $(seq 20); do xdotool click 5; sleep 0.03; done

# A queued message outlives the chat pane, and goes out when the turn ends even with every chat pane closed, through the
# hidden host copy of the chat view the Workspaces layout holds. The message is queued and the pane is turned back to the
# terminal at once, with no wait between (the pane closes while its card is still changing), and turned on again while the
# turn runs, which must list the row again; then it is turned back to the terminal, the turn is ended from outside with
# `hc send`, and the message must arrive as one user line within 15 s of the turn's end with no chat pane open, and fails
# if it comes only once a chat pane is opened again. The chat pane is then opened again: its row must be gone, and the
# message must have been sent once.
AWAY_TEXT="Queued, then the pane went back to the terminal."
CLOSED_WITHIN=15
ENDING_TEXT="Sent with hc send to end the held turn."
xdotool type --delay 40 -- "$HELD_PROMPT"
xdotool key Return
wait_for "the card to show Stop for the second held turn" 90 card_button "Stop" 1 || { echo "the card never showed Stop for the second held turn" >&2; exit 1; }
xdotool type --delay 40 -- "$AWAY_TEXT"
xdotool key ctrl+Return
chat_off
chat_on
wait_for "the reopened chat to list the queued message again" 30 card_button "Send now" 1 || { echo "the reopened chat does not list the queued message; the tree holds: $(timeout 30 python3 /agents/atspi.py find "Send now" 1 2>&1 || true)" >&2; exit 1; }
echo "chat: the queued row is listed again when the chat pane is opened again"
card_shot "$SHOTS/card-queued-reopened.png"
chat_off
if grep -qF -- "$AWAY_TEXT" "$SECOND"; then
  echo "the transcript holds the queued message before the turn ended: line $(text_line "$SECOND" "$AWAY_TEXT")" >&2
  exit 1
fi
wait_for "every chat pane to be closed before the held turn is ended" 15 probe_holds '!d.panes.some(p => p.mod === "chat-view")' || { echo "a chat pane is still open, so the queued message could be sent by it and not by the host copy" >&2; exit 1; }
hc send "$CLAUDE_T" -- "$ENDING_TEXT" > /dev/null
wait_for "Claude Code's transcript to hold the message that ended the held turn" 60 grep -qF -- "$ENDING_TEXT" "$SECOND" || { echo "the transcript holds no line with the message that ended the held turn" >&2; exit 1; }
if ! wait_for "Claude Code's transcript to hold the queued message as one user line with every chat pane closed" "$CLOSED_WITHIN" user_message_count_is "$SECOND" "$AWAY_TEXT" 1; then
  echo "the queued message did not arrive within $CLOSED_WITHIN s of the turn's end with every chat pane closed; the transcript's user lines were: $(user_texts "$SECOND")" >&2
  exit 1
fi
echo "transcript: within $CLOSED_WITHIN s of the turn's end, with every chat pane closed, the queued message arrived as one user line, in line $(text_line "$SECOND" "$AWAY_TEXT")"
chat_on
wait_for "the queued row to go from the reopened card" 30 queued_row_gone || { echo "the reopened card still lists the queued message after it was sent" >&2; exit 1; }
echo "chat: the queued row is gone once its message was sent"
sleep 5
user_message_count_is "$SECOND" "$AWAY_TEXT" 1 || { echo "the queued message was sent more than once; the transcript's user lines were: $(user_texts "$SECOND")" >&2; exit 1; }
echo "transcript: the queued message was sent once"
wait_for "Claude Code's prompt to be free after the second queue was sent" 120 prompt_is "$CLAUDE_T" '{"kind":"empty"}' || { echo "the prompt of $CLAUDE_T is not free after the second queue was sent: $(prompt_reading "$CLAUDE_T")" >&2; exit 1; }
  return 0
}
unit "the card queues and steers messages while the agent works" --needs "the plugin's binding code answers Claude Code's terminal with the transcript Claude Code wrote, before and after /clear" --needs "the input card sends a two-line message, shows the pending bubble, stops a held turn and shows the running pill" --needs "Claude Code takes the prompt and shows its final text in a Herdr terminal" --needs "the request card answers questions, a permission and a plan through the keyboard" queue_scenario

# fold_marks_y <png> <from y>: the centre y of each run of inked rows in the fold marks' column band, from that y down
# the chat's rows: the group headers' chevrons, in order, and below them the change rows' marks.
fold_marks_y() {
  convert "$1" -crop "${FOLD_MARK_W}x$((CHAT_ROWS_Y + CHAT_ROWS_H - $2))+$FOLD_MARK_X+$2" +repage -depth 8 txt:- |
    awk -v y0="$2" -F'[,:]' '
      NR > 1 && $0 !~ /#FFFFFF/ { inked[$2] = 1 }
      END {
        start = -1
        for (y = 0; y <= 4000; y++) {
          if ((y in inked) && start < 0) start = y
          if (!(y in inked) && start >= 0) { print int((start + y - 1) / 2) + y0; start = -1 }
        }
      }'
}

# edit_transcript: the transcript that holds the edit prompt; empty while none does.
edit_transcript() {
  grep -rlF --include='*.jsonl' -- "$EDIT_PROMPT" "$HOME/.claude/projects" 2> /dev/null | head -1 || true
}

# edit_transcript_written: true once a transcript holds the edit prompt.
edit_transcript_written() {
  [ -n "$(edit_transcript)" ]
}

# command_called <transcript>: true once the transcript holds the edit turn's command call.
command_called() {
  grep -q '"name":"Bash".*sleep 15' "$1"
}

# edit_turn_fails <message>: prints the calls the edit turn's transcript holds, with their results, and the end of
# Claude Code's screen, then fails naming what did not happen.
edit_turn_fails() {
  echo "$1" >&2
  echo "the edit turn's transcript holds:" >&2
  node -e '
    for (const line of require("fs").readFileSync(process.argv[1], "utf8").split("\n")) {
      let record;
      try { record = JSON.parse(line); } catch { continue; }
      const blocks = Array.isArray(record.message?.content) ? record.message.content : [];
      for (const b of blocks) {
        if (b.type === "tool_use") console.error("  call " + b.id + " " + b.name + " " + JSON.stringify(b.input).slice(0, 120));
        if (b.type === "tool_result") console.error("  result " + b.tool_use_id + (b.is_error ? " (error) " : " ") + JSON.stringify(b.content).slice(0, 160));
        if (b.type === "text") console.error("  text " + JSON.stringify(b.text).slice(0, 120));
      }
    }
  ' "$EDIT_FILE"
  echo "Claude Code's screen ends with:" >&2
  hc read "$EDIT_T" | tail -25 >&2
  exit 1
}

# open_and_check <name> <x> <y> <what>: clicks there, waits for the chat to settle, saves the shot as <name>.png and fails
# when the click changed fewer than OPENED_PIXELS pixels of the chat (the row it aimed at did not open).
open_and_check() {
  local before=/tmp/tool-views-before-click.png changed
  $H shot "$before" > /dev/null
  at_chat "$2" "$3"; xdotool click 1
  at_chat $((WINDOW_W - 30)) $((TALL_H / 2))
  sleep 0.6
  settled_shot "$SHOTS/$1.png"
  echo "shot: $1.png"
  changed=$(chat_differs "$before" "$SHOTS/$1.png")
  if [ "$changed" -lt "$OPENED_PIXELS" ]; then
    echo "the click at $2,$3 did not open $4: only $changed pixels of the chat changed" >&2
    exit 1
  fi
  echo "chat: the click at $2,$3 opened $4 ($changed pixels changed)"
}

# first_white <png> <crop> <x|y>: where the first pixel of at least 250 grey lies along a one-pixel line of the image.
first_white() {
  convert "$1" -alpha off -crop "$2" +repage -colorspace gray -depth 8 txt:- 2> /dev/null |
    awk -F'[ ,:()]+' -v along="$3" 'NR > 1 && $3 >= 250 { print (along == "x" ? $1 : $2); exit }'
}

# look_saved_as <value>: true when the app's settings.json keeps that conversation look for the Workspaces layout.
look_saved_as() {
  node -e '
    const settings = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"));
    process.exit(settings.layouts?.Workspaces?.conversation_look === process.argv[2] ? 0 : 1);
  ' "$HERDR_APP_HOME/settings.json" "$1"
}

choose_in_look() {
  local what=$1 x=$2 y=$3 name=$4 top left
  shift 4
  app_do app.settings '{"section":"look"}' > /dev/null
  wait_for "Settings > Look to open" 10 status_is 'JSON.stringify(s.overlays).includes("frame-settings")'
  sleep 1
  $H shot "$SHOTS/$name.png" > /dev/null
  echo "shot: $name.png"
  top=$(first_white "$SHOTS/$name.png" "1x$TALL_H+$((WINDOW_W / 2))+0" y)
  if [ -n "$top" ]; then
    left=$(first_white "$SHOTS/$name.png" "${WINDOW_W}x1+0+$((top + 20))" x)
    SETTINGS_TOP=$top
    SETTINGS_LEFT=$left
  else
    [ -n "$SETTINGS_TOP" ] || { echo "no Settings dialog in $name.png" >&2; exit 1; }
    top=$SETTINGS_TOP
    left=$SETTINGS_LEFT
  fi
  at_chat $((left + x)) $((top + y))
  xdotool click 1
  wait_for "$what kept in settings.json" 10 "$@" || {
    echo "the click at $((left + x)),$((top + y)) in Settings > Look did not choose $what" >&2
    exit 1
  }
  sleep 0.5
  $H shot "$SHOTS/$name-chosen.png" > /dev/null
  echo "shot: $name-chosen.png"
  app_do overlay.close > /dev/null
  status_is 's.overlays.length === 0' || { sleep 1; xdotool key Escape; }
  wait_for "Settings to close" 10 status_is 's.overlays.length === 0'
  at_chat $((WINDOW_W - 30)) $((TALL_H / 2))
}

# choose_conversation_look <value> <x> <y> <shot name>: chooses the conversation look in Settings > Look.
choose_conversation_look() {
  choose_in_look "the $1 look" "$2" "$3" "$4" look_saved_as "$1"
}

check_tool_views() {
# --- The tool views. A second Claude Code, in a tab of its own, runs the edit prompt: a Write that makes
# /work/notes.txt, a Read of it, an Edit of one line in it and a command that waits 15 s before it prints the file and
# its folder. Its chat pane is shot while the command runs (the turn's groups are open then), once the turn is done (the
# changes open below the closed "Worked for" row) and with that row and both of its groups opened. The window is made
# 100 px taller for these shots, so the opened turn fits in the chat without scrolling and each click lands where the
# rows were before it.
echo "=== chat: the tool views of an edit turn"
EDIT_PROMPT=$(node -p 'require("/agents/replies.json").edit.prompt')
EDIT_DONE=$(node -p 'require("/agents/replies.json").edit.final')
TALL_H=$((WINDOW_H + 100))
# From the Worked row's first line of ink: the centre of the first group's header in its fold (a Worked row 28 px tall).
FIRST_GROUP_BELOW=30
# How many pixels of the chat an opened row changes at the least.
OPENED_PIXELS=1000
# The column band of a group's fold mark (the chevron before "1 tool"), and half the mark's height.
FOLD_MARK_X=378
FOLD_MARK_W=7
FOLD_MARK_HALF=6







xdotool windowsize "$WINDOW" "$WINDOW_W" "$TALL_H"
MADE=$(app_do tab.new "{\"name\":\"edit\",\"argv\":[\"bash\",\"-c\",\"exec /tmp/in-work ${COMMAND[claude]}\"]}")
EDIT_T=$(echo "$MADE" | terminal_of)
EDIT_TAB=$(echo "$MADE" | tab_of)
app_do tab.select "{\"id\":\"$EDIT_TAB\"}" > /dev/null
wait_for "the edit tab to be selected" 10 status_is "s.tab === \"$EDIT_TAB\""
wait_for "Claude Code to take input in the edit tab" 60 screen_has "$EDIT_T" "${READY[claude]}"
hc send "$EDIT_T" "$EDIT_PROMPT" > /dev/null
wait_for "Claude Code to write the edit turn's transcript" 60 edit_transcript_written
EDIT_FILE=$(edit_transcript)
EDIT_SESSION=$(basename "$EDIT_FILE" .jsonl)
echo "edit turn: transcript $EDIT_FILE"
toggle_on "$EDIT_T" "$EDIT_TAB"
EDIT_CHAT_PANE=$(chat_panes_in "$EDIT_TAB")
wait_for "the chat to follow the edit turn's transcript" 30 helper_follows "$EDIT_SESSION"
at_chat $((WINDOW_W - 30)) $((TALL_H / 2))
wait_for "the edit turn's command call" 60 command_called "$EDIT_FILE" || edit_turn_fails "the edit turn never called its command"
sleep 3
if grep -qF "$EDIT_DONE" "$EDIT_FILE"; then
  echo "tool views: the turn ended before the chat showed its running command, so there is no shot of it running"
else
  shot tool-views-running
fi
wait_for "the edit turn to end" 120 grep -qF "$EDIT_DONE" "$EDIT_FILE" || edit_turn_fails "the edit turn never wrote its final text"
sleep 2
settled_shot "$SHOTS/tool-views-done.png"
echo "shot: tool-views-done.png"
TOOLS_WORKED_Y=$(first_hairline_y "$SHOTS/tool-views-done.png")
[ -n "$TOOLS_WORKED_Y" ] || { echo "no \"Worked for\" row in the edit turn's chat" >&2; exit 1; }
open_and_check tool-views-worked 560 "$TOOLS_WORKED_Y" "the Worked row"
# The upper group first, where the Worked row's fold puts it. The command's group opens a tall block that can scroll the
# chat, so it is opened last, at the place a new shot shows its header: the second fold mark under the Worked row.
open_and_check tool-views-read 560 $((TOOLS_WORKED_Y + FIRST_GROUP_BELOW)) "the read's group"
$H shot /tmp/tool-views-read-open.png > /dev/null
READ_OPEN_WORKED_Y=$(first_hairline_y /tmp/tool-views-read-open.png)
[ -n "$READ_OPEN_WORKED_Y" ] || { echo "no \"Worked for\" row in the chat once the read's group opened" >&2; exit 1; }
COMMAND_GROUP_Y=$(fold_marks_y /tmp/tool-views-read-open.png $((READ_OPEN_WORKED_Y + FOLD_MARK_HALF + 2)) | sed -n 2p)
[ -n "$COMMAND_GROUP_Y" ] || { echo "no fold mark of the command's group under the read's group (tool-views-read.png)" >&2; exit 1; }
open_and_check tool-views-open 560 "$COMMAND_GROUP_Y" "the command's group"
# The same conversation in the cards look, chosen the way a person chooses it: Settings > Look shows the layout's options
# in the layout's card, a click on Cards keeps the choice in the app's settings.json under the layout's name, and the open
# chat must draw itself again in the other look without a restart, then come back to the terminal's look as it was. The
# dialog sits in the middle of the window, over the window dimmed: its corner is the first pure white pixel down the
# middle of the shot and then along a row below it. The option is the only one the layout declares, under the Layout
# card that keeps its height, so its buttons sit at fixed offsets from that corner (measured on Herdr 0.1.21).
LOOK_CARDS_AT="800 247"
LOOK_TERMINAL_AT="730 247"



# choose_in_look <description> <x> <y> <shot name> <check...>: opens Settings > Look, shoots it, clicks the button at the
# offset from the dialog's corner, waits until the check holds (the choice kept in settings.json), shoots the dialog
# again and closes it. The dialog's corner is found by its first white pixel, which only the light appearance has, so the
# corner found once is kept for the dark one: the dialog has the same place and size in both.
SETTINGS_TOP=""
SETTINGS_LEFT=""

# shellcheck disable=SC2086
choose_conversation_look cards $LOOK_CARDS_AT settings-look
sleep 1
settled_shot "$SHOTS/tool-views-cards.png"
echo "shot: tool-views-cards.png"
CARDS_CHANGED=$(chat_differs "$SHOTS/tool-views-open.png" "$SHOTS/tool-views-cards.png")
if [ "$CARDS_CHANGED" -lt "$OPENED_PIXELS" ]; then
  echo "choosing Cards in the settings did not draw the chat again: only $CARDS_CHANGED pixels of the chat changed" >&2
  exit 1
fi
echo "chat: the cards look drew the open conversation again without a restart ($CARDS_CHANGED pixels changed)"
# The cards are taller, so the person's message, in its accent bubble, is above the view: the chat is scrolled up to it
# for a shot, then back down to the newest row.
for _ in $(seq 20); do xdotool click 4; sleep 0.03; done
sleep 0.6
settled_shot "$SHOTS/tool-views-cards-top.png"
echo "shot: tool-views-cards-top.png"
for _ in $(seq 20); do xdotool click 5; sleep 0.03; done
sleep 0.6
# shellcheck disable=SC2086
choose_conversation_look terminal $LOOK_TERMINAL_AT settings-look-again
sleep 1
settled_shot "$SHOTS/tool-views-terminal-again.png"
echo "shot: tool-views-terminal-again.png"
# The chat may sit a few pixels higher or lower after the round through the cards look, so the two shots are compared
# aligned on the command's black block.
BACK_CHANGED=$(chat_differs_aligned "$SHOTS/tool-views-open.png" "$SHOTS/tool-views-terminal-again.png")
if [ "$BACK_CHANGED" -ge "$OPENED_PIXELS" ]; then
  echo "choosing Terminal again did not bring the terminal's look back: $BACK_CHANGED pixels of the chat differ from before" >&2
  exit 1
fi
echo "chat: the terminal's look came back ($BACK_CHANGED pixels differ from before the switch)"
  return 0
}
unit "the tool views of an edit turn open, with diffs" check_tool_views

# width_saved_as <value>: true when the app's settings.json keeps that chat width for the Workspaces layout.
width_saved_as() {
  node -e '
    const settings = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"));
    process.exit(settings.layouts?.Workspaces?.chat_width === process.argv[2] ? 0 : 1);
  ' "$HERDR_APP_HOME/settings.json" "$1"
}

# grey_at <png> <x> <y>: the grey level (0 to 255) of one pixel.
grey_at() {
  convert "$1" -crop "1x1+$2+$3" +repage -colorspace Gray -depth 8 txt:- 2> /dev/null | awk -F'[()]' 'NR > 1 { print int($2) }'
}

# dialog_is <dark|light>: true when the open Settings dialog is drawn in that theme.
dialog_is() {
  local grey
  $H shot /tmp/dialog-theme.png > /dev/null
  # shellcheck disable=SC2086
  set -- "$1" $DIALOG_BACK_AT
  grey=$(grey_at /tmp/dialog-theme.png $((DIALOG_LEFT + $2)) $((DIALOG_TOP + $3)))
  if [ "$1" = dark ]; then [ "${grey:-255}" -lt 100 ]; else [ "${grey:-0}" -gt 200 ]; fi
}

# open_look <shot name>: opens Settings > Look and shoots it; the first time, reads the dialog's corner from that shot.
open_look() {
  app_do app.settings '{"section":"look"}' > /dev/null
  wait_for "Settings > Look to open" 10 status_is 'JSON.stringify(s.overlays).includes("frame-settings")'
  sleep 1
  $H shot "$SHOTS/$1.png" > /dev/null
  echo "shot: $1.png"
  [ -n "$DIALOG_TOP" ] && return 0
  DIALOG_TOP=$(first_white "$SHOTS/$1.png" "1x$TALL_H+$((WINDOW_W / 2))+0" y)
  [ -n "$DIALOG_TOP" ] || { echo "no Settings dialog in $1.png" >&2; exit 1; }
  DIALOG_LEFT=$(first_white "$SHOTS/$1.png" "${WINDOW_W}x1+0+$((DIALOG_TOP + 20))" x)
}

# close_look: closes the Settings dialog and puts the pointer back over the chat.
close_look() {
  app_do overlay.close > /dev/null
  status_is 's.overlays.length === 0' || { sleep 1; xdotool key Escape; }
  wait_for "Settings to close" 10 status_is 's.overlays.length === 0'
  at_chat $((WINDOW_W - 30)) $((TALL_H / 2))
}

# click_down <x> <rows> <what> <check...>: clicks at the x offset from the dialog's corner on each row offset in turn until
# the check holds; prints the row that worked, or fails naming what it could not choose.
click_down() {
  local x=$1 rows=$2 what=$3 row
  shift 3
  for row in $rows; do
    at_chat $((DIALOG_LEFT + x)) $((DIALOG_TOP + row))
    xdotool click 1
    sleep 0.3
    if wait_for "$what" 2 "$@" 2> /dev/null; then
      echo "$row"
      return 0
    fi
  done
  echo "no click at x $((DIALOG_LEFT + x)) on rows $rows below $DIALOG_TOP in Settings > Look chose $what" >&2
  return 1
}

# choose_chat_width <small|medium|full> <shot name>: chooses the width in Settings > Look and shoots the dialog chosen.
choose_chat_width() {
  local x
  # The buttons' centres, right-aligned in the option's row: Small, Medium, Full.
  case $1 in small) x=672 ;; medium) x=742 ;; *) x=806 ;; esac
  open_look "$2"
  WIDTH_ROW_TRIES=$(click_down "$x" "$WIDTH_ROW_TRIES" "the $1 chat width" width_saved_as "$1") || exit 1
  sleep 0.5
  $H shot "$SHOTS/$2-chosen.png" > /dev/null
  echo "shot: $2-chosen.png (the width's buttons at row $WIDTH_ROW_TRIES below the dialog's top)"
  close_look
}

# appearance_y <png> <x> <from y> <to y>: where the Appearance row's buttons are in a shot of Settings > Look, found from
# the pixels and not from the options above it, whose number varies. Down the column x, which crosses the first preview
# of "Other layouts", that preview is the last dark block of 40 to 70 px (the Workspaces layout's own preview above it is
# 85 px); the Theme section's Appearance row follows 117 px below its bottom edge (Herdr 0.1.21). A preview draws thin
# light lines (its panes' rows) across the column, so light runs of at most 3 px do not end a block; a block that starts
# on the first row looked at, or runs into the last one, is a preview partly out of view, never counted. Prints that y, or nothing
# when no such block lies between the two ys.
appearance_y() {
  convert "$1" -alpha off -crop "1x$(($4 - $3))+$2+$3" +repage -colorspace gray -depth 8 txt:- 2> /dev/null |
    awk -F'[ ,:()]+' -v from="$3" '
      function close_block() { if (start > from && end - start + 1 >= 40 && end - start + 1 <= 70) last = end; run = 0 }
      NR > 1 {
        y = $2 + from; dark = $3 < 90
        if (dark) { if (!run) { start = y; run = 1 }; end = y; gap = 0 }
        else if (run && ++gap > 3) close_block()
      }
      END { if (run && gap > 0) close_block(); if (last != "") print last + 117 }'
}

# scroll_look <notches>: turns the wheel down that many notches over the open dialog's content.
scroll_look() {
  at_chat $((DIALOG_LEFT + 500)) $((DIALOG_TOP + 300))
  for _ in $(seq "$1"); do
    xdotool click 5
    sleep 0.15
  done
  [ "$1" -gt 0 ] && sleep 0.5
  return 0
}

# find_appearance <shot name>: in the open, light dialog, turns the wheel one notch at a time until the Appearance row is
# in view, at least 40 px inside the dialog's top and bottom edges (the dialog is about 620 px tall at any window height,
# so with enough options above it Appearance starts below the fold); sets APPEARANCE_NOTCHES and APPEARANCE_ROW.
find_appearance() {
  local notches y bottom
  bottom=$(convert "$SHOTS/$1.png" -alpha off -crop "1x$((TALL_H - DIALOG_TOP))+$((DIALOG_LEFT + 450))+$DIALOG_TOP" +repage -colorspace gray -depth 8 txt:- 2> /dev/null |
    awk -F'[ ,:()]+' -v top="$DIALOG_TOP" 'NR > 1 && $3 >= 250 { last = $2 + top } END { print last }')
  for notches in $(seq 0 12); do
    [ "$notches" -gt 0 ] && scroll_look 1
    $H shot /tmp/appearance-probe.png > /dev/null
    y=$(appearance_y /tmp/appearance-probe.png $((DIALOG_LEFT + 245)) $((DIALOG_TOP + 10)) "$bottom")
    if [ -n "$y" ] && [ "$y" -ge $((DIALOG_TOP + 40)) ] && [ "$y" -le $((bottom - 40)) ]; then
      APPEARANCE_NOTCHES=$notches
      APPEARANCE_ROW=$((y - DIALOG_TOP))
      cp /tmp/appearance-probe.png "$SHOTS/$1-found.png"
      echo "shot: $1-found.png (Appearance found at y $y after $notches wheel notches)"
      return 0
    fi
  done
  echo "Settings > Look: no Appearance row came into view in 12 wheel notches (the dialog's bottom at ${bottom:-?})" >&2
  return 1
}

# choose_appearance <Dark|Light> <shot name>: chooses the theme in Settings > Look > Appearance. The row is found from the
# pixels the first time (in the light dialog) and reached again by the same wheel notches after that. (Herdr 0.1.21 puts
# no node of the Settings dialog in the accessibility tree, so its buttons cannot be pressed by name.)
choose_appearance() {
  local x row
  # The buttons' centres in the Appearance row: System, Light, Dark.
  case $1 in Light) x=748 ;; *) x=804 ;; esac
  open_look "$2"
  if [ -z "$APPEARANCE_ROW" ]; then
    find_appearance "$2" || exit 1
  else
    scroll_look "$APPEARANCE_NOTCHES"
  fi
  row=$(click_down "$x" "$APPEARANCE_ROW $((APPEARANCE_ROW - 6)) $((APPEARANCE_ROW + 6))" "the $1 appearance" dialog_is "$(echo "$1" | tr 'DL' 'dl')") || exit 1
  sleep 0.5
  $H shot "$SHOTS/$2-chosen.png" > /dev/null
  echo "shot: $2-chosen.png (Appearance at row $row below the dialog's top after $APPEARANCE_NOTCHES wheel notches)"
  close_look
}

# subagents_view_saved_as <value>: true when the app's settings.json keeps that place of the sub-agents for the layout.
subagents_view_saved_as() {
  node -e '
    const settings = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"));
    process.exit((settings.layouts?.Workspaces?.subagents_view ?? "chat") === process.argv[2] ? 0 : 1);
  ' "$HERDR_APP_HOME/settings.json" "$1"
}

# look_option_index <id>: the place of that option among the installed Workspaces layout's options, counted from 0.
look_option_index() {
  node -e 'console.log(Object.keys(JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")).options ?? {}).indexOf(process.argv[2]))' "$HERDR_APP_HOME/layouts/Workspaces.json" "$1"
}

# choose_subagents_view <chat|pane> <shot name>: chooses where a sub-agent shows in Settings > Look, in the row of the
# layout's subagents_view option, whose buttons are right-aligned: In the chat, then In place of the pane. A row's height
# follows its description, so the rows around the expected one are tried too.
choose_subagents_view() {
  local x row
  case $1 in pane) x=760 ;; *) x=642 ;; esac
  row=$((LOOK_OPTION_ROW + LOOK_OPTION_STEP * $(look_option_index subagents_view)))
  open_look "$2"
  row=$(click_down "$x" "$row $((row - 8)) $((row + 8)) $((row - 16)) $((row + 16)) $((row - 24)) $((row + 24))" "the sub-agents shown $1" subagents_view_saved_as "$1") || exit 1
  sleep 0.5
  $H shot "$SHOTS/$2-chosen.png" > /dev/null
  echo "shot: $2-chosen.png (the sub-agents' buttons at row $row below the dialog's top)"
  close_look
}

# column_left <png>: the leftmost x of the chat's ink between its header and its input card, in the light theme.
column_left() {
  local width=$((WINDOW_W - 30 - 285)) height=$((TALL_H - 360))
  convert "$1" -crop "${width}x$height+285+140" +repage -colorspace Gray -threshold 55% -negate -scale "${width}x1!" -threshold 0 -depth 8 txt:- 2> /dev/null |
    awk -F'[,:]' 'NR > 1 && /#F+ / { print $1 + 285; exit }'
}

# width_shot <name>: a settled shot of the chat at the width chosen.
width_shot() {
  sleep 1
  settled_shot "$SHOTS/$1.png"
  echo "shot: $1.png"
}

check_width() {
# --- The chat's width, chosen the way a person chooses it: Settings > Look shows it as the layout's second option, under
# the conversation look. Small, Medium and Full are each chosen there, kept in settings.json, and must move the column's
# left edge at once: further right at Small, further left at Full than at Medium. Then the same three in the dark theme,
# chosen through Settings > Look > Appearance, and back to the light theme and Medium. The dialog's corner is read once,
# in the light theme, whose dialog is white; the buttons sit at offsets from it (Herdr 0.1.21). The width's row follows
# the height of the option's description, so it is found by clicking down a short range of rows, away from every other
# control, until the choice shows; the Appearance row is found from the pixels (see find_appearance).
echo "=== chat: width"
WIDTH_ROW_TRIES="327 319 335 311 343 303 351 359"
# Where Appearance was found: the wheel notches that bring it into the dialog's view and its row there (see
# find_appearance), measured once in the light dialog and reused in the dark one, whose layout is the same.
APPEARANCE_NOTCHES=""
APPEARANCE_ROW=""
# A spot of the dialog's own background, left under its sections, that turns dark with the theme.
DIALOG_BACK_AT="100 450"
DIALOG_TOP=""
DIALOG_LEFT=""













# Settings > Look with the dialog at its top: each option the layout declares is a row about 84 px tall, the first one's
# buttons 247 px below the dialog's top (Herdr 0.1.21).
LOOK_OPTION_ROW=247
LOOK_OPTION_STEP=84





width_shot chat-width-medium
choose_chat_width small settings-width-small
width_shot chat-width-small
choose_chat_width full settings-width-full
width_shot chat-width-full
MEDIUM_LEFT=$(column_left "$SHOTS/chat-width-medium.png")
SMALL_LEFT=$(column_left "$SHOTS/chat-width-small.png")
FULL_LEFT=$(column_left "$SHOTS/chat-width-full.png")
if [ -z "$MEDIUM_LEFT" ] || [ -z "$SMALL_LEFT" ] || [ -z "$FULL_LEFT" ] ||
  [ "$SMALL_LEFT" -le "$MEDIUM_LEFT" ] || [ "$FULL_LEFT" -ge "$MEDIUM_LEFT" ]; then
  echo "the chat's column did not follow the width: its left edge at x ${SMALL_LEFT:-none} small, ${MEDIUM_LEFT:-none} medium, ${FULL_LEFT:-none} full" >&2
  exit 1
fi
echo "chat: the column's left edge follows the width at once: x $SMALL_LEFT small, $MEDIUM_LEFT medium, $FULL_LEFT full"
choose_appearance Dark settings-appearance-dark
width_shot chat-width-full-dark
choose_chat_width small settings-width-small-dark
width_shot chat-width-small-dark
choose_chat_width medium settings-width-medium-dark
width_shot chat-width-medium-dark
SMALL_DARK_CHANGED=$(chat_differs "$SHOTS/chat-width-medium-dark.png" "$SHOTS/chat-width-small-dark.png")
FULL_DARK_CHANGED=$(chat_differs "$SHOTS/chat-width-medium-dark.png" "$SHOTS/chat-width-full-dark.png")
if [ "$SMALL_DARK_CHANGED" -lt "$OPENED_PIXELS" ] || [ "$FULL_DARK_CHANGED" -lt "$OPENED_PIXELS" ]; then
  echo "in the dark theme the chat did not follow the width: $SMALL_DARK_CHANGED pixels differ small to medium, $FULL_DARK_CHANGED full to medium" >&2
  exit 1
fi
echo "chat: the dark theme's chat follows the width ($SMALL_DARK_CHANGED pixels differ small to medium, $FULL_DARK_CHANGED full to medium)"
# The edit turn's command in its black block in the dark theme, in the terminal's look and then the cards look: the block
# stays black, its command colored and broken before each top-level &&, as it is in the light shots above
# (tool-views-open.png, tool-views-cards.png).
settled_shot "$SHOTS/shell-dark-terminal.png"
echo "shot: shell-dark-terminal.png"
# shellcheck disable=SC2086
choose_conversation_look cards $LOOK_CARDS_AT settings-look-shell-dark
sleep 1
settled_shot "$SHOTS/shell-dark-cards.png"
echo "shot: shell-dark-cards.png"
# shellcheck disable=SC2086
choose_conversation_look terminal $LOOK_TERMINAL_AT settings-look-shell-dark-again
  return 0
}
unit "the chat's width and look chosen in Settings move the column" --needs "the tool views of an edit turn open, with diffs" check_width

check_header_buttons_dark() {
echo "=== chat: the chat button in the pane headers, dark"
pane_header_round dark
  return 0
}
unit "the chat button in the pane headers, in the dark theme, is shared, drawn, clickable and absent on a plain shell" --needs "Claude Code takes the prompt and shows its final text in a Herdr terminal" --needs "the chat button in the pane headers, in the light theme, is shared, drawn, clickable and absent on a plain shell" check_header_buttons_dark

check_width_restored() {
app_do tab.select "{\"id\":\"$EDIT_TAB\"}" > /dev/null
wait_for "the edit turn's tab" 10 status_is "s.tab === \"$EDIT_TAB\""
choose_appearance Light settings-appearance-light
width_shot chat-width-medium-light-again
toggle_off "$EDIT_T" "$EDIT_TAB" "$EDIT_CHAT_PANE"
xdotool windowsize "$WINDOW" "$WINDOW_W" "$WINDOW_H"
app_do tab.select "{\"id\":\"$CLAUDE_TAB\"}" > /dev/null
  return 0
}
unit "the light theme, Medium width and the window's size are back after the dark header check" --needs "the tool views of an edit turn open, with diffs" --needs "Claude Code takes the prompt and shows its final text in a Herdr terminal" --needs "the chat's width and look chosen in Settings move the column" check_width_restored

# sub_transcript: the parent's transcript that holds the sub-agents prompt; empty while none does.
sub_transcript() {
  grep -rlF --include='*.jsonl' -- "$SUB_PROMPT" "$HOME/.claude/projects" 2> /dev/null | grep -v '/subagents/' | head -1 || true
}

sub_transcript_written() {
  [ -n "$(sub_transcript)" ]
}

# slow_sub_agent_running: true once the slow sub-agent's own transcript holds its sleep call.
slow_sub_agent_running() {
  grep -qlF '"sleep 10"' "${SUB_FILE%.jsonl}"/subagents/agent-*.jsonl 2> /dev/null
}

# subagent_check <args...>: the plugin's own reader asked about a transcript's sub-agents (subagent-check.mjs).
subagent_check() {
  REPO_ROOT=/repo node --experimental-strip-types --disable-warning=ExperimentalWarning /agents/subagent-check.mjs "$@"
}

# sub_agents_ended: true once the plugin's reader draws no running sub-agent row in the parent's transcript.
sub_agents_ended() {
  ! subagent_check "$SUB_FILE" 2> /dev/null | grep -q '^row: .*" running'
}

# a11y_named <name> [seconds]: true once the accessibility tree holds a node of that name. The app's tree goes empty for
# ten seconds or so at times, so a wait is long, as card_button's is.
a11y_named() {
  timeout 90 python3 /agents/atspi.py named "$1" "${2:-60}"
}

# a11y_gone <name>: true while the accessibility tree holds no node of that name.
a11y_gone() {
  ! timeout 30 python3 /agents/atspi.py named "$1" 1 > /dev/null 2>&1
}

# first_pane_differs <png> <png>: how many pixels of the first of two side-by-side chat panes differ between two shots,
# from its chat header down (3% colour tolerance), as a 1440x900 window places that pane.
first_pane_differs() {
  local answer
  answer=$(compare -metric AE -fuzz 3% "$1[560x770+285+85]" "$2[560x770+285+85]" null: 2>&1 || true)
  echo "${answer%%[ .]*}"
}

# one_chat_pane: true once the sub-agents tab holds one chat pane.
one_chat_pane() {
  [ "$(probe_now "d.panes.filter(p => p.tab === \"$SUB_TAB\" && p.mod === \"chat-view\").length")" = 1 ]
}

# two_chat_panes: true once the sub-agents tab holds two chat panes.
two_chat_panes() {
  [ "$(probe_now "d.panes.filter(p => p.tab === \"$SUB_TAB\" && p.mod === \"chat-view\").length")" = 2 ]
}

# a11y_click <name>: clicks the middle of the one button of that name.
a11y_click() {
  local box x y w h
  box=$(card_button "$1" 30) || return 1
  read -r x y w h <<< "$box"
  at_chat $((x + w / 2)) $((y + h / 2))
  xdotool click 1
}

# sub_agents_fail <message>: prints what the parent's transcript holds of its sub-agents and fails naming what did not happen.
sub_agents_fail() {
  echo "$1" >&2
  [ -n "${SUB_FILE:-}" ] && subagent_check "$SUB_FILE" >&2 || true
  ls -la "${SUB_FILE%.jsonl}/subagents" 2> /dev/null >&2 || true
  $H shot "$SHOTS/card-subagents-failed.png" > /dev/null 2>&1 || true
  echo "Claude Code's screen holds:" >&2
  hc read "$SUB_T" | grep -v '^[[:space:]]*$' | tail -40 >&2
  exit 1
}

check_sub_agents() {
# --- The sub-agents. A third Claude Code, in a tab of its own with its chat on, runs the sub-agents prompt: three
# sub-agents at once, a quick one and one whose command sleeps ten seconds, both waited for, and one that sleeps
# sixty seconds in the background, so it outlasts the parent's first turn. While the slow one runs, the chat draws its row with the command it runs
# ("└ ● Bash sleep 10"), which the chat can only know once the reader helper lists the sub-agents' files, names it and
# follows its own transcript: shot in the terminal's look (card-subagents-slow.png); the cards look, chosen in Settings >
# Look, is shot while the background one runs (card-subagents-slow-cards.png). The chat must draw a row for each sub-agent and the list
# under the card (asked of the accessibility tree by the names the chat gives them), and the plugin's own reader must
# find them in the transcript (subagent-check.mjs). A click on the background sub-agent's entry in the list must show
# its conversation ("Back to main" and "Open in pane" in its header), and Esc must show the main conversation again.
# The list is also chosen from the keyboard (card-subagents-highlight.png: ↑ in the empty field highlights the last
# sub-agent, Enter opens it), and the card's status line counts the sub-agents that run (card-subagents-slow.png,
# card-subagents-main.png). Then Open in pane must put a second chat pane in the tab, and once every sub-agent ended, Esc after pane.focus of the
# first chat pane must show the main conversation there again. Shots: the main conversation with the list
# (card-subagents-main.png), the sub-agent's view (card-subagent-view.png), back on main (card-subagents-back.png), the
# pane beside (card-subagent-pane.png) and the rows once every sub-agent ended, in both looks
# (card-subagents-done.png, card-subagents-done-cards.png).
echo "=== chat: the sub-agents of a turn"
SUB_PROMPT=$(node -p 'require("/agents/replies.json").subagents.prompt')
SUB_DONE=$(node -p 'require("/agents/replies.json").subagents.final')
BACKGROUND_TASK="Wait in the background"








# The least change of the first pane that counts as the main conversation taking a sub-agent's place: once every
# sub-agent ended only the field's caret moves there (some dozens of pixels), and the two views differ in their header,
# rows and list (a running and an ended view of the same sub-agent already differ by about 2000).
ESC_PIXELS=3000





# Claude Code 2.1.351 starts in auto mode, whose check of each sub-agent runs on Anthropic's servers and cannot pass
# through the fake server ("Auto mode can't check actions in this session"); in accept-edits mode sub-agents run
# without asking, and their shell commands are allowed by exact rules in claude/settings.json.
MADE=$(app_do tab.new "{\"name\":\"subagents\",\"argv\":[\"bash\",\"-c\",\"exec /tmp/in-work ${COMMAND[claude]} --permission-mode acceptEdits\"]}")
SUB_T=$(echo "$MADE" | terminal_of)
SUB_TAB=$(echo "$MADE" | tab_of)
app_do tab.select "{\"id\":\"$SUB_TAB\"}" > /dev/null
wait_for "the sub-agents tab to be selected" 10 status_is "s.tab === \"$SUB_TAB\""
wait_for "Claude Code to take input in the sub-agents tab" 60 screen_has "$SUB_T" "${READY[claude]}"
toggle_on "$SUB_T" "$SUB_TAB"
SUB_CHAT_PANE=$(chat_panes_in "$SUB_TAB")
hc send "$SUB_T" "$SUB_PROMPT" > /dev/null
wait_for "Claude Code to write the sub-agents turn's transcript" 60 sub_transcript_written
SUB_FILE=$(sub_transcript)
SUB_SESSION=$(basename "$SUB_FILE" .jsonl)
echo "sub-agents: transcript $SUB_FILE"
wait_for "the chat to follow the sub-agents turn's transcript" 30 helper_follows "$SUB_SESSION" || sub_agents_fail "the chat never followed the sub-agents turn"
wait_for "the slow sub-agent's sleep call" 60 slow_sub_agent_running || sub_agents_fail "the slow sub-agent never called its command"
# The listing runs at most a second after the parent's call, and the follower's first read right after it. The shot
# counts as the listing's proof only while the parent has not named the slow sub-agent (with a 40 s sleep Claude Code
# 2.1.351 handed it to the background and named it within seconds; the 10 s one stayed unnamed in the sub-agent
# proof), so that is checked on both sides of the shot and logged, and the run goes on either way.
sleep 3
UNNAMED_BEFORE=no; UNNAMED_AFTER=no
subagent_check "$SUB_FILE" --unnamed "Wait for a while" > /dev/null 2>&1 && UNNAMED_BEFORE=yes
card_shot "$SHOTS/card-subagents-slow.png"
subagent_check "$SUB_FILE" --unnamed "Wait for a while" > /dev/null 2>&1 && UNNAMED_AFTER=yes
if [ "$UNNAMED_BEFORE$UNNAMED_AFTER" = yesyes ]; then
  echo "sub-agents: listing proof: shot the slow sub-agent's row while it ran unnamed by the parent (card-subagents-slow.png: its command under it came from the helper's listing and its own transcript)"
else
  echo "sub-agents: listing proof NOT made: the slow sub-agent was unnamed before the shot: $UNNAMED_BEFORE, after it: $UNNAMED_AFTER"
fi
# shellcheck disable=SC2086
choose_conversation_look cards $LOOK_CARDS_AT settings-look-subagents
sleep 1
subagent_check "$SUB_FILE" --running "$BACKGROUND_TASK" || sub_agents_fail "the background sub-agent ended before its live line could be shot in the cards look"
card_shot "$SHOTS/card-subagents-slow-cards.png"
echo "sub-agents: shot the running background sub-agent's row in the cards look (card-subagents-slow-cards.png)"
# The same rows, list and count in the dark appearance, in the cards look and then the terminal's, while the background
# sub-agent still runs.
# The width scenario read the Settings dialog's corner in a taller window; the window has its own size again, so the
# corner is read anew from this dialog, still light.
DIALOG_TOP=""
choose_appearance Dark settings-appearance-subagents-dark
sleep 1
card_shot "$SHOTS/dark-subagents-running-cards.png"
# shellcheck disable=SC2086
choose_conversation_look terminal $LOOK_TERMINAL_AT settings-look-subagents-dark
sleep 1
card_shot "$SHOTS/dark-subagents-running.png"
subagent_check "$SUB_FILE" --running "$BACKGROUND_TASK" > /dev/null 2>&1 && echo "sub-agents: dark shots taken while the background sub-agent ran (dark-subagents-running*.png)"
choose_appearance Light settings-appearance-subagents-light
sleep 1
a11y_named "Open sub-agent general-purpose: $BACKGROUND_TASK" > /dev/null || sub_agents_fail "the chat draws no row for the background sub-agent"
a11y_named "Open sub-agent Explore: Wait for a while" > /dev/null || sub_agents_fail "the chat draws no row for the slow sub-agent"
# The list is one line until a click unfolds it; it stays unfolded for the steps below.
a11y_gone "Show main" || sub_agents_fail "the list under the card was unfolded before a click on its line"
a11y_click "Show sub-agents" || sub_agents_fail "the list under the card has no line to unfold it"
sleep 1
a11y_named "Show main" > /dev/null || sub_agents_fail "the list under the card has no entry for the main agent"
a11y_named "Show general-purpose: Count the lines" > /dev/null || sub_agents_fail "the list under the card has no entry for the quick sub-agent"
echo "sub-agents: the chat draws a row for each sub-agent and the list under the card"
subagent_check "$SUB_FILE" --expect 3 || sub_agents_fail "the plugin's reader does not find the three sub-agents"
card_shot "$SHOTS/card-subagents-main.png"
# The list from the keyboard: in the empty field, ↓ highlights the last sub-agent (the background one), whose entry's
# name then ends in "(highlighted)", and Enter opens its conversation; ↑ there brings back the newest sent message
# instead, as this chat has some. The keyboard goes to the field by a click on it
# (the card's field row, as the shots place it with the list unfolded on three sub-agents). The tree goes empty at times, so each
# step is logged with its result and a click on the entry stands in when Enter showed nothing.
app_do pane.focus "{\"pane\":\"$SUB_CHAT_PANE\"}" > /dev/null
at_chat 700 606
sleep 0.3
xdotool click 1
sleep 0.5
xdotool key Down
if a11y_named "Show general-purpose: $BACKGROUND_TASK (highlighted)" 20 > /dev/null 2>&1; then
  echo "sub-agents: keyboard: ↓ in the empty field highlighted the last sub-agent's entry"
else
  echo "sub-agents: keyboard: no highlighted entry found in the tree after ↓"
fi
card_shot "$SHOTS/card-subagents-highlight.png"
xdotool key Return
if a11y_named "Back to main" 20 > /dev/null 2>&1; then
  echo "sub-agents: keyboard: Enter opened the highlighted sub-agent's conversation"
else
  echo "sub-agents: keyboard: Enter showed no sub-agent's conversation in the tree; a click on the entry stands in"
  a11y_click "Show general-purpose: $BACKGROUND_TASK" || sub_agents_fail "the list has no entry to click for the background sub-agent"
fi
a11y_named "Back to main" > /dev/null || sub_agents_fail "neither Enter nor a click on the background sub-agent's entry showed its conversation"
a11y_named "Open in pane" > /dev/null || sub_agents_fail "the sub-agent's header has no Open in pane"
a11y_named "Prompt from main" 5 > /dev/null 2>&1 || echo "sub-agents: the prompt card has no accessible name (drawn as text)"
sleep 1.5
card_shot "$SHOTS/card-subagent-view.png"
echo "sub-agents: the click showed the background sub-agent's conversation"
xdotool key Escape
# The main conversation is back once its rows are: a sub-agent's own view holds no sub-agent row.
a11y_named "Open sub-agent general-purpose: Count the lines" > /dev/null || sub_agents_fail "Esc did not show the main conversation again"
a11y_gone "Back to main" || sub_agents_fail "Esc left the sub-agent's header in the tree"
card_shot "$SHOTS/card-subagents-back.png"
echo "sub-agents: Esc showed the main conversation again"
a11y_click "Show general-purpose: $BACKGROUND_TASK" || sub_agents_fail "the list has no entry to click for the background sub-agent"
a11y_click "Open in pane" || sub_agents_fail "the sub-agent's header has no Open in pane to click"
wait_for "a second chat pane in the sub-agents tab" 15 two_chat_panes || sub_agents_fail "Open in pane put no second chat pane in the tab: $(chat_panes_in "$SUB_TAB")"
sleep 2
card_shot "$SHOTS/card-subagent-pane.png"
echo "sub-agents: Open in pane put chat pane(s) $(chat_panes_in "$SUB_TAB") in the tab"
wait_for "the sub-agents turn to end" 120 grep -qF "$SUB_DONE" "$SUB_FILE" || sub_agents_fail "the sub-agents turn never wrote its final text"
wait_for "every sub-agent to end" 120 sub_agents_ended || sub_agents_fail "a sub-agent still runs after the turn ended"
sleep 3
# The first chat pane still shows the background sub-agent (card-subagents-before-esc.png); the keyboard is in the pane
# Open in pane made. pane.focus gives the first pane the focus, and the chat view, which watches focused() on each tick,
# gives its field the keyboard once the focus arrives at its own pane, so Esc reaches it. The app's accessibility tree
# goes empty for minutes at times, so the proof is the first pane's pixels: every sub-agent has ended, so nothing in it
# moves, and only the main conversation taking the sub-agent's place changes it. The tree's names are logged as well.
card_shot "$SHOTS/card-subagents-before-esc.png"
app_do pane.focus "{\"pane\":\"$SUB_CHAT_PANE\"}" > /dev/null
sleep 1
xdotool key Escape
sleep 1.5
card_shot "$SHOTS/card-subagents-done.png"
ESC_CHANGED=$(first_pane_differs "$SHOTS/card-subagents-before-esc.png" "$SHOTS/card-subagents-done.png")
if [ "${ESC_CHANGED:-0}" -lt "$ESC_PIXELS" ]; then
  sub_agents_fail "Esc after pane.focus of the first chat pane did not show its main conversation: only ${ESC_CHANGED:-0} pixels of the pane changed"
fi
echo "sub-agents: Esc after pane.focus of the first chat pane showed the main conversation again ($ESC_CHANGED pixels of the pane changed)"
if a11y_named "Open sub-agent general-purpose: Count the lines" 20 > /dev/null 2>&1 && a11y_gone "Back to main"; then
  echo "sub-agents: the tree agrees: the main conversation's rows are back and Back to main is gone"
else
  echo "sub-agents: the tree did not answer about the first pane after Esc (it goes empty at times); the pixels above are the proof"
fi
OTHER_CHAT_PANE=""
for pane in $(chat_panes_in "$SUB_TAB"); do
  [ "$pane" = "$SUB_CHAT_PANE" ] || OTHER_CHAT_PANE=$pane
done
[ -n "$OTHER_CHAT_PANE" ] || sub_agents_fail "the sub-agents tab lost the pane Open in pane made: $(chat_panes_in "$SUB_TAB")"
# The layout's chat-host block, the chat view's hidden copy at the end of the tab bar (zero pixels wide), is focusable as
# every copy of the chat view is. pane.go toward it from each chat pane, up toward the tab bar and right toward the
# window's edge, must leave the focus on a pane, never on that block: focused() then names no listed pane.
OFF_PANES=""
for pane in $SUB_CHAT_PANE $OTHER_CHAT_PANE; do
  for direction in up right; do
    app_do pane.focus "{\"pane\":\"$pane\"}" > /dev/null
    sleep 0.5
    app_do pane.go "{\"direction\":\"$direction\"}" > /dev/null
    sleep 1
    echo "sub-agents: pane.go $direction from chat pane $pane left the focus on: $(probe_now 'd.focused ? (d.focused.pane ?? "no pane") + " (terminal " + d.focused.terminal + ")" : "nothing"')"
    probe_holds 'd.focused && d.panes.some(p => p.pane === d.focused.pane)' || OFF_PANES="$OFF_PANES $pane:$direction"
  done
done
[ -z "$OFF_PANES" ] || sub_agents_fail "pane.go moved the focus off the panes, onto a layout block such as chat-host:$OFF_PANES"
echo "sub-agents: pane.go up and right from each chat pane kept the focus on a pane, never on the chat-host block"
app_do pane.focus "{\"pane\":\"$SUB_CHAT_PANE\"}" > /dev/null
sleep 0.5
# shellcheck disable=SC2086
choose_conversation_look cards $LOOK_CARDS_AT settings-look-subagents-done
sleep 1
card_shot "$SHOTS/card-subagents-done-cards.png"
# shellcheck disable=SC2086
choose_conversation_look terminal $LOOK_TERMINAL_AT settings-look-subagents-done-again
sleep 1
subagent_check "$SUB_FILE" --expect 3 || sub_agents_fail "the plugin's reader does not find the three sub-agents once they ended"
  return 0
}
unit "the chat lists the sub-agents of a turn and opens them" --needs "the tool views of an edit turn open, with diffs" --needs "the light theme, Medium width and the window's size are back after the dark header check" --needs "the chat's width and look chosen in Settings move the column" check_sub_agents

check_dark_appearance() {
# --- The dark appearance. Chosen in Settings > Look as a person chooses it, then: the sub-agents tab with the main
# conversation and the sub-agent's own view beside it, the list's highlight (↑ in the first pane's empty field), the
# same in the cards look, the edit tab's tool views with their diffs (its chat turned on again) in both looks, and the
# steered conversation of Claude Code's tab. The light appearance and the terminal's look are chosen again after.
echo "=== chat: the dark appearance"
choose_appearance Dark settings-appearance-subagents-dark-done
sleep 1
card_shot "$SHOTS/dark-subagent-view.png"
at_chat 560 606
sleep 0.3
xdotool click 1
sleep 0.5
xdotool key Down
sleep 0.8
card_shot "$SHOTS/dark-subagents-highlight.png"
xdotool key Escape
# The list follows the chat width: the pane Open in pane made is closed, so the main chat has the tab's whole width, and
# Small and then Full are chosen in Settings > Look and shot in the dark theme; Medium is chosen again after the light
# theme's shots below.
app_do pane.close "{\"pane\":\"$OTHER_CHAT_PANE\"}" > /dev/null
wait_for "one chat pane in the sub-agents tab" 15 one_chat_pane || sub_agents_fail "closing the pane Open in pane made left $(chat_panes_in "$SUB_TAB")"
choose_chat_width small settings-width-subagents-small-dark
width_shot dark-subagents-width-small
choose_chat_width full settings-width-subagents-full-dark
width_shot dark-subagents-width-full
echo "sub-agents: the list at Small and at Full differs by $(chat_differs "$SHOTS/dark-subagents-width-small.png" "$SHOTS/dark-subagents-width-full.png") pixels in the dark theme"
# shellcheck disable=SC2086
choose_conversation_look cards $LOOK_CARDS_AT settings-look-dark-cards
sleep 1
card_shot "$SHOTS/dark-subagents-cards.png"
app_do tab.select "{\"id\":\"$EDIT_TAB\"}" > /dev/null
wait_for "the edit tab to be selected" 10 status_is "s.tab === \"$EDIT_TAB\""
toggle_on "$EDIT_T" "$EDIT_TAB"
sleep 2
settled_shot "$SHOTS/dark-tool-views-cards.png"
echo "shot: dark-tool-views-cards.png"
# shellcheck disable=SC2086
choose_conversation_look terminal $LOOK_TERMINAL_AT settings-look-dark-terminal
sleep 1
settled_shot "$SHOTS/dark-tool-views.png"
echo "shot: dark-tool-views.png"
toggle_off "$EDIT_T" "$EDIT_TAB" "$(chat_panes_in "$EDIT_TAB")"
app_do tab.select "{\"id\":\"$CLAUDE_TAB\"}" > /dev/null
sleep 1.5
settled_shot "$SHOTS/dark-claude-chat.png"
echo "shot: dark-claude-chat.png"
# The request card in the dark theme: one question, answered in the person's own words from the card's field, which a click
# chooses. A click anywhere in the chat asks for the keyboard, so the words reach Claude Code only when the field keeps it.
chat_sends "$SINGLE_PROMPT"
request_dialog "Which color should the badge be?"
card_shot "$SHOTS/dark-request-question.png"
at_chat 560 776
sleep 0.3
xdotool click 1
sleep 0.8
at_chat 560 634
xdotool type --delay 60 -- "teal"
sleep 0.8
card_shot "$SHOTS/dark-request-own.png"
xdotool key Return
if ! wait_for "Claude Code to take the own words from the chat" 20 screen_has "$CLAUDE_T" "requests-single-ok"; then
  hc read "$CLAUDE_T" | tail -24 >&2
  echo "the own words typed in the request card never reached Claude Code" >&2
  exit 1
fi
wait_for "the own words in Claude Code's transcript" 30 grep -q 'teal' "$SECOND" || { echo "Claude Code's transcript holds no answer \"teal\"" >&2; exit 1; }
echo "transcript: the single question was answered in the person's own words from the chat's card: teal"
sleep 1.5
card_shot "$SHOTS/dark-request-answered.png"
echo "shot: dark-request-answered.png (the conversation's \"Asked 1 question\" row with the own words)"
settled_shot "$SHOTS/dark-claude-chat.png"
running_pill_done "$CLAUDE_T" "$SHOTS/dark-claude-chat.png" dark-pill "$SECOND"
choose_appearance Light settings-appearance-subagents-light-done
sleep 1
app_do tab.select "{\"id\":\"$SUB_TAB\"}" > /dev/null
wait_for "the sub-agents tab to be selected" 10 status_is "s.tab === \"$SUB_TAB\""
width_shot subagents-width-full
choose_chat_width small settings-width-subagents-small
width_shot subagents-width-small
echo "sub-agents: the list at Small and at Full differs by $(chat_differs "$SHOTS/subagents-width-small.png" "$SHOTS/subagents-width-full.png") pixels in the light theme"
choose_chat_width medium settings-width-subagents-medium
  return 0
}
unit "the dark appearance draws the chat, the sub-agents and the tool views" --needs "the chat lists the sub-agents of a turn and opens them" --needs "the tool views of an edit turn open, with diffs" --needs "Claude Code takes the prompt and shows its final text in a Herdr terminal" --needs "a draft that starts with ! is marked as a shell command in the card" --needs "the plugin's binding code answers Claude Code's terminal with the transcript Claude Code wrote, before and after /clear" --needs "the chat's width and look chosen in Settings move the column" --needs "the input card sends a two-line message, shows the pending bubble, stops a held turn and shows the running pill" --needs "the card queues and steers messages while the agent works" check_dark_appearance

# lower_differs <png> <png>: how many pixels of the chat pane's lower part, where the input card and the list sit, differ.
lower_differs() {
  local answer
  answer=$(compare -metric AE -fuzz 3% "$1[1140x330+285+540]" "$2[1140x330+285+540]" null: 2>&1 || true)
  echo "${answer%%[ .]*}"
}

# open_last_sub_agent: gives the chat's field the keyboard with a click on it (the card's field row, as for the keyboard
# step above), then opens the list's last sub-agent with ↓ and Enter; a click on its entry stands in when Enter showed
# no sub-agent's conversation.
open_last_sub_agent() {
  app_do pane.focus "{\"pane\":\"$SUB_CHAT_PANE\"}" > /dev/null
  at_chat 700 606
  sleep 0.3
  xdotool click 1
  sleep 0.5
  xdotool key Down
  sleep 0.4
  xdotool key Return
  # The tree is empty for minutes at times: then the pixel checks after this decide whether the conversation opened.
  a11y_named "Back to main" 10 > /dev/null 2>&1 || a11y_click "Show general-purpose: $BACKGROUND_TASK" ||
    echo "sub-agents: the tree named neither Back to main nor the background sub-agent's entry; the pixels decide"
  sleep 1.2
}

check_sub_agents_in_place() {
# --- Sub-agents in place of the pane, chosen in Settings > Look as a person chooses it. Every sub-agent has ended, so
# nothing in the pane moves but what the keys change. A sub-agent opened from the keyboard (a click on the chat's empty
# margin gives the field the keyboard, ↑ highlights the last sub-agent, Enter opens it) shows first in the chat, above
# the input card, then in place of the pane: the card is gone and the list sits at the pane's foot, so the pane's lower
# part changes by many pixels; Esc then shows the main conversation as it was. The same in the dark theme, where
# "‹ main" goes back. "In the chat" is chosen again last.
echo "=== chat: sub-agents in place of the pane"
PLACE_PIXELS=15000
OPEN_PIXELS=3000
PLACE_SAME_PIXELS=4000
card_shot "$SHOTS/subagents-place-main.png"
open_last_sub_agent
card_shot "$SHOTS/subagents-place-in-chat.png"
# The sub-agent's conversation replaces the main one in the chat, so most of the chat area is drawn again.
OPENED_PIXELS=$(chat_differs "$SHOTS/subagents-place-main.png" "$SHOTS/subagents-place-in-chat.png")
if [ "${OPENED_PIXELS:-0}" -lt "$OPEN_PIXELS" ]; then
  sub_agents_fail "the sub-agent's conversation did not open in the chat: only ${OPENED_PIXELS:-0} pixels of the chat changed"
fi
echo "sub-agents: the sub-agent's conversation opened in the chat ($OPENED_PIXELS pixels of the chat changed)"
xdotool key Escape
sleep 1
choose_subagents_view pane settings-subagents-pane
open_last_sub_agent
card_shot "$SHOTS/subagents-in-place.png"
PLACE_CHANGED=$(lower_differs "$SHOTS/subagents-place-in-chat.png" "$SHOTS/subagents-in-place.png")
if [ "${PLACE_CHANGED:-0}" -lt "$PLACE_PIXELS" ]; then
  sub_agents_fail "in place of the pane the sub-agent's view kept its input card: only ${PLACE_CHANGED:-0} pixels of the pane's lower part changed"
fi
echo "sub-agents: in place of the pane the input card is gone and the list sits at the foot ($PLACE_CHANGED pixels of the pane's lower part changed)"
xdotool key Escape
sleep 1.2
card_shot "$SHOTS/subagents-in-place-back.png"
BACK_SAME=$(chat_differs "$SHOTS/subagents-place-main.png" "$SHOTS/subagents-in-place-back.png")
BACK_MOVED=$(lower_differs "$SHOTS/subagents-in-place.png" "$SHOTS/subagents-in-place-back.png")
if [ "${BACK_SAME:-999999}" -ge "$PLACE_SAME_PIXELS" ] || [ "${BACK_MOVED:-0}" -lt "$PLACE_PIXELS" ]; then
  sub_agents_fail "Esc in place of the pane did not show the main conversation with its card again: ${BACK_SAME:-?} pixels differ from it, ${BACK_MOVED:-?} from the sub-agent's view"
fi
echo "sub-agents: Esc in place of the pane showed the main conversation with its card again ($BACK_SAME pixels differ from before, $BACK_MOVED from the sub-agent's view)"
choose_appearance Dark settings-appearance-subagents-place-dark
sleep 1
card_shot "$SHOTS/dark-subagents-place-main.png"
open_last_sub_agent
card_shot "$SHOTS/dark-subagents-in-place.png"
if a11y_click "Back to main"; then
  echo "sub-agents: clicked ‹ main in place of the pane"
else
  # The header's ‹ main sits at the chat pane's top left, left of the sub-agent's name (Herdr 0.1.21, 1440 x 900).
  echo "sub-agents: the tree named no Back to main (it goes empty at times); ‹ main is clicked where the header draws it"
  at_chat 322 101
  xdotool click 1
fi
sleep 1.2
card_shot "$SHOTS/dark-subagents-in-place-back.png"
DARK_BACK=$(lower_differs "$SHOTS/dark-subagents-in-place.png" "$SHOTS/dark-subagents-in-place-back.png")
if [ "${DARK_BACK:-0}" -lt "$PLACE_PIXELS" ]; then
  sub_agents_fail "‹ main in place of the pane did not bring the input card back: only ${DARK_BACK:-0} pixels of the pane's lower part changed"
fi
echo "sub-agents: ‹ main in place of the pane brought the main conversation and its card back in the dark theme ($DARK_BACK pixels changed)"
choose_appearance Light settings-appearance-subagents-place-light
  return 0
}
unit "a sub-agent opens in place of the pane and Esc brings the main conversation back" --needs "Claude Code takes the prompt and shows its final text in a Herdr terminal" --needs "the chat lists the sub-agents of a turn and opens them" --needs "the dark appearance draws the chat, the sub-agents and the tool views" --needs "the tool views of an edit turn open, with diffs" --needs "the chat's width and look chosen in Settings move the column" check_sub_agents_in_place

# a_transcript_has <text>: true once a user line of a transcript holds the text.
a_transcript_has() {
  grep -rhF --include='*.jsonl' '"type":"user"' "$HOME/.claude/projects" 2> /dev/null | grep -qF -- "$1"
}

check_conversation_over_sub_agent() {
# --- Another conversation started in the terminal while a sub-agent shows in place of the pane: the sub-agent is of the
# conversation that ended, so the chat shows the new one with its input card, and what is typed next, with no click, goes out.
echo "=== chat: another conversation starts over a sub-agent in place of the pane"
open_last_sub_agent
card_shot "$SHOTS/subagents-place-before-clear.png"
hc send "$SUB_T" "/clear" > /dev/null
sleep 3
hc send "$SUB_T" "first words of another conversation" > /dev/null
wait_for "Claude Code to write the other conversation" 60 a_transcript_has "first words of another conversation" || sub_agents_fail "Claude Code wrote no other conversation"
# The tree named no Send button here for 60 s though the card was drawn, so the typed text alone says whether it is there.
sleep 6
xdotool type --delay 80 -- "typed with no click"
sleep 1
card_shot "$SHOTS/subagents-place-other-conversation.png"
xdotool key Return
wait_for "the transcript to hold the typed text" 60 a_transcript_has "typed with no click" || sub_agents_fail "the text typed after another conversation started over a sub-agent did not go out"
echo "sub-agents: another conversation started over a sub-agent in place of the pane took what was typed next"
  return 0
}
unit "another conversation started over a sub-agent in place of the pane takes the keyboard" --needs "a sub-agent opens in place of the pane and Esc brings the main conversation back" check_conversation_over_sub_agent

restore_sub_agents_view() {
choose_subagents_view chat settings-subagents-chat
app_do tab.select "{\"id\":\"$CLAUDE_TAB\"}" > /dev/null
  return 0
}
unit "the sub-agents show in the chat again" --needs "a sub-agent opens in place of the pane and Esc brings the main conversation back" restore_sub_agents_view

# picture_pixels <png>: how many magenta pixels the chat holds in a shot (8% tolerance).
picture_pixels() {
  convert "$1[$(chat_area "$1")]" +repage -colorspace sRGB -fuzz 8% -fill black +opaque '#ff00ff' -fill white -opaque '#ff00ff' -colorspace Gray -format '%[fx:round(mean*w*h)]' info: 2> /dev/null || echo 0
}

# picture_center <png>: the window position, as "x y", of the middle of the picture's magenta half in a shot.
picture_center() {
  local area left top box width height rest
  area=$(chat_area "$1")
  left=${area#*+}
  left=${left%%+*}
  top=${area##*+}
  box=$(convert "$1" -crop "$area" +repage -colorspace sRGB -fuzz 8% -fill black +opaque '#ff00ff' -fill white -opaque '#ff00ff' -format '%@' info: 2> /dev/null)
  width=${box%%x*}
  rest=${box#*x}
  height=${rest%%+*}
  rest=${rest#*+}
  echo "$((left + ${rest%%+*} + width / 2)) $((top + ${rest#*+} + height / 2))"
}

# picture_in_transcript <transcript>: true once Claude Code wrote a user line whose tool result holds an image block. The
# picture the person attached earlier is a block of the message itself, and Claude Code's api-request-blob lines carry a
# copy of earlier results beside it, so neither counts.
picture_in_transcript() {
  node -e '
    const results = require("fs").readFileSync(process.argv[1], "utf8").split("\n").flatMap(line => {
      try { const entry = JSON.parse(line); return entry.type === "user" && Array.isArray(entry.message?.content) ? entry.message.content : []; } catch { return []; }
    });
    process.exit(results.some(block => block?.type === "tool_result" && Array.isArray(block.content) && block.content.some(part => part?.type === "image")) ? 0 : 1);
  ' "$1"
}

# picture_shot <png>: a shot of the window once the pointer rests in the middle of the chat and no dialog covers the window.
picture_shot() {
  at_chat $((WINDOW_W / 2)) 300
  sleep 1
  wait_for "no dialog over the window" 10 status_is 's.overlays.length === 0'
  $H shot "$1" > /dev/null
}

# picture_at_least <least>: true when a shot of the chat holds at least that many magenta pixels.
picture_at_least() {
  picture_shot /tmp/picture-probe.png
  [ "$(picture_pixels /tmp/picture-probe.png)" -ge "$1" ]
}

# click_picture <png>: clicks the middle of the picture's magenta half as the shot shows it.
click_picture() {
  local x y
  read -r x y <<< "$(picture_center "$1")"
  at_chat "$x" "$y"
  sleep 0.3
  xdotool click 1
}

# restart_log: quits the app with Claude Code's chat pane open, starts it again and logs what it restores: the panes, the
# chat pane, and whether the toggle on a restored chat pane gives Claude Code's terminal back. It fails nothing.
restart_log() {
  local chat_before probe_lines restored_chat
  chat_before=$(chat_panes_in "$CLAUDE_TAB")
  echo "before the restart: chat pane(s) [$chat_before] in Claude Code's tab $CLAUDE_TAB, terminal $CLAUDE_T parked behind them"
  pkill -f "^$H\$" || return 1
  wait_for "the app to quit" 30 bash -c "! $H status" || return 1
  echo "the core still lists $(hc ls 2> /dev/null | grep -c . || true) line(s) for its terminals after the app quit"
  setsid nohup "$H" >> /tmp/app.log 2>&1 &
  wait_for "the app window after the restart" 60 "$H" status || return 1
  WINDOW=$(xdotool search --onlyvisible --name Herdr | head -1)
  xdotool windowsize "$WINDOW" "$WINDOW_W" "$WINDOW_H"
  sleep 3
  echo "after the restart the app's status says: $($H status | node -e 'const s = JSON.parse(require("fs").readFileSync(0, "utf8")); console.log("layout " + s.layout + ", tab " + s.tab + ", focused pane " + s.focused_pane + ", errors " + JSON.stringify(s.errors))')"
  probe_lines=$(grep -c . "$PROBE_LOG" || true)
  app_do tab.new '{"name":"probe-after-restart","mod":"pane-probe"}' > /dev/null || return 1
  wait_for "the probe to log the restarted window" 30 bash -c "[ \"\$(grep -c '\"what\":\"state\"' $PROBE_LOG)\" -gt 0 ] && [ \"\$(grep -c . $PROBE_LOG)\" -gt $probe_lines ]" || return 1
  sleep 1.5
  echo "panes() after the restart:"
  probe_now 'd.panes.map(p => "    " + p.pane + " tab=" + p.tab + " terminal=" + p.terminal + " mod=" + p.mod).join("\n")'
  echo "agents() after the restart: $(probe_now "JSON.stringify(d.agents.filter(a => a.address === \"$CLAUDE_T\"))")"
  echo "the chat pane(s) [$chat_before] listed after the restart: $(probe_now "\"$chat_before\".split(\" \").filter(c => c && d.panes.some(p => p.pane === c)).join(\" \") || \"none\"")"
  echo "a pane shows Claude Code's terminal $CLAUDE_T after the restart: $(probe_now "(d.panes.find(p => p.terminal === \"$CLAUDE_T\") || {}).pane || \"none\"")"
  restored_chat=$(probe_now '(d.panes.find(p => p.mod === "chat-view") || {}).pane || ""')
  if [ -z "$restored_chat" ]; then
    echo "after the restart no pane shows a chat"
    return 0
  fi
  app_do tab.select "{\"id\":\"$(probe_now "d.panes.find(p => p.pane === \"$restored_chat\").tab")\"}" > /dev/null || true
  app_do pane.focus "{\"pane\":\"$restored_chat\"}" > /dev/null || true
  sleep 1
  app_do chat.toggle > /dev/null || true
  sleep 6
  echo "after the toggle on the restored chat pane $restored_chat: Claude Code's terminal shows in pane $(probe_now "(d.panes.find(p => p.terminal === \"$CLAUDE_T\") || {}).pane || \"none\""), the chat pane is $(probe_now "d.panes.some(p => p.pane === \"$restored_chat\") ? \"still listed\" : \"gone\"")"
  shot restart-after-toggle
}

check_images() {
# --- The chat's images. Claude Code reads a picture of flat colours through the fake model's Read tool, and the turn then
# waits for a permission, so it stays open and its tool group stays open too. The chat must show the Read result's
# picture as a thumbnail, a click must open it larger in place and a second click close it again. The shots are counted
# in magenta, the colour of the picture's left half, which nothing else in the window has: a thumbnail of the 600x400
# picture is 300x200 and holds 150x200 magenta pixels, the picture opened is 600x400 and holds four times as many.
echo "=== chat: images"
PICTURE=/work/picture.png
convert \( -size 300x400 xc:'#ff00ff' \) \( -size 300x400 xc:'#00ffff' \) +append -depth 8 "$PICTURE" || { echo "convert made no picture" >&2; exit 1; }
PICTURE_PROMPT=$(node -p 'require("/agents/replies.json").images.prompt')
# Claude Code's fake server is replaced by one that answers the picture prompt with a call of the Read tool on the picture
# and, once the result is back, with the held reply's call that waits for a permission; any other request gets the final
# text, as serve.mjs answers it. (The server's queue and rules cannot tell Claude Code's own side requests from these.)
cat > /opt/fake-server/read-picture-claude.mjs <<'SERVER'
import { readFileSync } from "node:fs";
import { startMockLLM } from "mock-llm-server";
const [port, file] = process.argv.slice(2);
const replies = JSON.parse(readFileSync(file, "utf8"));
const lastAskIndex = (req) => req.messages.findLastIndex((m) => m.role === "user" && JSON.stringify(m.content).includes(replies.images.prompt));
const asks = (req) => req.tools.length > 0 && lastAskIndex(req) >= 0;
const hasResult = (req) => req.messages.slice(lastAskIndex(req) + 1).some((m) => m.role === "tool");
const mock = await startMockLLM({ port: Number(port), fallback: replies.final });
mock.on((req) => asks(req) && !hasResult(req), { toolCalls: [replies.images.toolCalls.claude] });
mock.on((req) => asks(req) && hasResult(req), { toolCalls: [replies.held.toolCalls.claude] });
process.stdout.write("listening\n");
SERVER
pkill -f "serve.mjs claude ${PORT[claude]}" || { echo "Claude Code's fake server was not running" >&2; exit 1; }
sleep 1
(cd /opt/fake-server && exec node read-picture-claude.mjs "${PORT[claude]}" /agents/replies.json > /tmp/server-claude-picture.log 2>&1) &
wait_for "the picture server for Claude Code" 20 curl -sf "http://127.0.0.1:${PORT[claude]}/__mock/requests" || { cat /tmp/server-claude-picture.log >&2; exit 1; }
# The magenta pixels the picture's thumbnail holds when it is drawn whole; the thumbnail must hold at least two thirds of them.
THUMBNAIL_PIXELS=30000
THUMBNAIL_LEAST=$((THUMBNAIL_PIXELS * 2 / 3))







hc send "$CLAUDE_T" "$PICTURE_PROMPT" > /dev/null
wait_for "Claude Code's transcript to hold the picture the Read tool returned" 120 picture_in_transcript "$SECOND" || { cp "$SECOND" "$SHOTS/images-transcript.jsonl"; echo "the transcript holds no image block in a tool result:$(grep -c . "$SECOND") lines; the server saw $(curl -s "http://127.0.0.1:${PORT[claude]}/__mock/requests" | node -p 'JSON.parse(require("fs").readFileSync(0, "utf8")).length') requests" >&2; exit 1; }
wait_for "the chat to draw the thumbnail" 60 picture_at_least "$THUMBNAIL_LEAST" || { echo "the chat drew no thumbnail: $(picture_pixels /tmp/picture-probe.png) magenta pixels, at least $THUMBNAIL_LEAST expected" >&2; cp /tmp/picture-probe.png "$SHOTS/images-missing.png"; cp "$SECOND" "$SHOTS/images-transcript.jsonl"; exit 1; }
sleep 1
picture_shot "$SHOTS/images-thumbnail.png"
echo "shot: images-thumbnail.png"
THUMBNAIL=$(picture_pixels "$SHOTS/images-thumbnail.png")
echo "images: the thumbnail holds $THUMBNAIL magenta pixels (a whole thumbnail holds $THUMBNAIL_PIXELS)"
if [ "$THUMBNAIL" -lt "$THUMBNAIL_LEAST" ] || [ "$THUMBNAIL" -gt $((THUMBNAIL_PIXELS * 4 / 3)) ]; then
  echo "the thumbnail does not have the size of a thumbnail: $THUMBNAIL magenta pixels, between $THUMBNAIL_LEAST and $((THUMBNAIL_PIXELS * 4 / 3)) expected" >&2
  exit 1
fi
CACHED=$(find "$HERDR_APP_HOME/cache/chat-images" -type f -name '*.png' 2> /dev/null | wc -l)
PARTS_LEFT=$(find "$HERDR_APP_HOME/cache/chat-image-parts" -type f 2> /dev/null | wc -l)
echo "images: the app home's cache holds $CACHED picture(s) and $PARTS_LEFT text file(s) of a fetch in progress"
if [ "$CACHED" -lt 1 ] || [ "$PARTS_LEFT" -ne 0 ]; then
  echo "the cache is not as expected: $CACHED picture(s) and $PARTS_LEFT part file(s)" >&2
  exit 1
fi

click_picture "$SHOTS/images-thumbnail.png"
sleep 1.5
picture_shot "$SHOTS/images-open.png"
echo "shot: images-open.png"
OPENED=$(picture_pixels "$SHOTS/images-open.png")
echo "images: the picture opened holds $OPENED magenta pixels, the thumbnail held $THUMBNAIL"
if [ "$OPENED" -lt $((THUMBNAIL * 2)) ]; then
  echo "the click did not open the picture larger: $OPENED magenta pixels, over $((THUMBNAIL * 2)) expected" >&2
  exit 1
fi

click_picture "$SHOTS/images-open.png"
sleep 1.5
picture_shot "$SHOTS/images-closed.png"
echo "shot: images-closed.png"
CLOSED=$(picture_pixels "$SHOTS/images-closed.png")
echo "images: the picture closed again holds $CLOSED magenta pixels, the thumbnail held $THUMBNAIL"
DIFFERENCE=$((CLOSED > THUMBNAIL ? CLOSED - THUMBNAIL : THUMBNAIL - CLOSED))
if [ $((DIFFERENCE * 10)) -gt "$THUMBNAIL" ]; then
  echo "the second click did not close the picture back to its thumbnail: $CLOSED magenta pixels against $THUMBNAIL" >&2
  exit 1
fi

if ! status_is 'Array.isArray(s.errors) && s.errors.length === 0'; then
  echo "the window reports errors:" >&2
  $H status >&2
  exit 1
fi
echo 'errors: []'
  return 0
}
unit "the chat draws a picture a tool returned as a thumbnail that opens and closes" --needs "Claude Code takes the prompt and shows its final text in a Herdr terminal" --needs "the plugin's binding code answers Claude Code's terminal with the transcript Claude Code wrote, before and after /clear" --needs "the card queues and steers messages while the agent works" check_images

log_restart() {
echo "=== restart: what the app restores of a chat pane (logged, fails nothing)"
restart_log || echo "restart: a step of the restart log did not finish; see the lines above"
  return 0
}
unit "what the app restores of a chat pane after a restart is logged" --needs "Claude Code takes the prompt and shows its final text in a Herdr terminal" log_restart

report_end
