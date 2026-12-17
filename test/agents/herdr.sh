#!/bin/bash
# Inside the container: installs this checkout into a scratch Herdr app home, starts Claude Code, Pi and OpenCode in
# Herdr terminals on their fake model servers, sends each the prompt with `hc send` and saves a shot of each finished
# turn to /out/shots. Then it binds Claude Code's terminal to its session with the plugin's own code (bind-check.mjs),
# clears the conversation and binds it again. It fails when a turn did not reach the tool result, a binding does not
# equal the transcript Claude Code wrote, or the window reports an error.
set -euo pipefail
# shellcheck source=agent-env.sh
. /agents/agent-env.sh
V=0.1.21
H=herdr-app-$V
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

for agent in claude pi opencode; do serve "$agent"; configure "$agent"; done
skip_claude_first_run

Xvfb :99 -screen 0 1600x1000x24 > /tmp/xvfb.log 2>&1 &
wait_for "the X display" 30 xdotool getdisplaygeometry
# The Workspaces layout and its mods only: the plugins need a build, and these turns need only the terminals.
sh /repo/bin/install --without editor --without agents "$HERDR_APP_HOME" > /dev/null
# A fresh app home opens with the welcome dialog over the window, and overlay.close does not close it. The app keeps
# "skipped" in its shared state once the dialog's close button is pressed; the scratch home starts with that.
node -e '
  const fs = require("fs"), file = process.argv[1];
  const shared = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : {};
  fs.writeFileSync(file, JSON.stringify({ ...shared, "frame.welcomed": "skipped" }));
' "$HERDR_APP_HOME/shared.json"
setsid nohup "$H" > /tmp/app.log 2>&1 &
wait_for "the app window" 60 "$H" status
wait_for "a window with no dialog" 30 status_is 's.overlays.length === 0'
$H do layout.switch '{"name":"Workspaces"}' > /dev/null
wait_for "the Workspaces layout" 30 status_is 's.layout === "Workspaces"'

terminal_of() { sed -n 's/.*"terminal": "\(t[0-9]*\)".*/\1/p'; }
declare -A COMMAND=(
  [claude]="claude"
  [pi]="pi --offline --no-context-files"
  [opencode]="opencode"
)
# What each agent shows once it takes input.
declare -A READY=(
  [claude]="shift+tab"
  [pi]="escape interrupt"
  [opencode]="ctrl+p commands"
)
FINAL=$(node -p 'require("/agents/replies.json").final.split("\n")[2]')
$H do space.new '{"name":"agents","argv":["bash","-c","cd /work; exec sleep infinity"]}' > /dev/null
wait_for "the agents space" 30 status_is 's.space !== null'
for agent in claude pi opencode; do
  echo "=== $agent"
  T=$($H do tab.new "{\"name\":\"$agent\",\"argv\":[\"bash\",\"-c\",\"cd /work; exec ${COMMAND[$agent]}\"]}" | terminal_of)
  [ "$agent" = claude ] && CLAUDE_T=$T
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
done

# bind_check <args...>: the plugin's own binding code asked about a terminal (bind-check.mjs); needs the helper that
# `sh plugins/agents/helper/bin/build` builds on the host, which this container reads from /repo/build.
bind_check() {
  REPO_ROOT=/repo node --experimental-strip-types --disable-warning=ExperimentalWarning /agents/bind-check.mjs "$@"
}

# cleared_turn_written <session id>: true once Claude Code has written a turn into a transcript of another session.
cleared_turn_written() {
  local file
  file=$(newest "$HOME/.claude/projects" '*.jsonl')
  [ "$(basename "$file" .jsonl)" != "$1" ] && node /agents/verify.mjs transcript claude "$file"
}

echo "=== bind: Claude Code's terminal $CLAUDE_T"
if [ ! -f /repo/build/agents/helper/manifest.json ]; then
  echo "no helper under /repo/build/agents/helper: run sh plugins/agents/helper/bin/build on the host first" >&2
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

if ! status_is 'Array.isArray(s.errors) && s.errors.length === 0'; then
  echo "the window reports errors:" >&2
  $H status >&2
  exit 1
fi
echo 'errors: []'
