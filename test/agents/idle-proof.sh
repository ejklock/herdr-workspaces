#!/bin/bash
# Runs in the chat's Docker harness (run.sh idle): four Claude Codes on the fake model server, each with one finished turn, in
# four tabs of one Herdr window behind a fifth tab that is shown. It reads the CPU time every process of the container used
# over IDLE_SECONDS (60) with the four terminals hidden, turns each pane into its chat, hides the four chats and reads again.
# The readings judge nothing: a run on this checkout is compared with a run on another one, on the same machine.
#   idle-cpu: <state>: <milliseconds of CPU per second> <process>, one line per process name, the app's first.
# With IDLE_TIMERS set, the installed chat counts how often each of its repeating timers fires, and the run logs, for the four
# hidden chats together, how many timers of each period that is; it reads no CPU time, which the counting changes.
# The log goes to /out/idle/idle-proof.log and a shot of each chat to /out/idle/shots.
# shellcheck disable=SC2329 # each check and its helpers run through unit and wait_for, which shellcheck cannot follow
set -uo pipefail
# shellcheck source=agent-env.sh disable=SC1091 # followed with shellcheck -x; the container path is not on the host
. /agents/agent-env.sh
# shellcheck source=report.sh disable=SC1091 # followed with shellcheck -x; the container path is not on the host
. /agents/report.sh
V=0.1.21
H=herdr-app-$V
export DISPLAY=:99 XDG_RUNTIME_DIR=/tmp/xdg HERDR_APP_HOME=/tmp/herdr-home
export HC_SOCKET=$XDG_RUNTIME_DIR/herdr-core/default.sock
OUT=/out/idle
SHOTS=$OUT/shots
SECONDS_READ=${IDLE_SECONDS:-60}
TIMER_LOG=/tmp/chat-timers.log
CHATS=4
rm -rf "$OUT"; mkdir -p "$SHOTS" "$XDG_RUNTIME_DIR" "$HERDR_APP_HOME"; chmod 700 "$XDG_RUNTIME_DIR"
exec > >(tee "$OUT/idle-proof.log") 2>&1
trap 'cp /tmp/app.log "$OUT/app.log" 2> /dev/null; cp "$TIMER_LOG" "$OUT/" 2> /dev/null' EXIT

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
app_do() { "$H" "do" "$@"; }
status_is() {
  $H status | node -e 'const s = JSON.parse(require("fs").readFileSync(0, "utf8")); process.exit(eval(process.argv[1]) ? 0 : 1)' "$1"
}
harness_fails() { echo "harness: $1" >&2; exit 1; }
field() {
  node -e 'const m = new RegExp("\"" + process.argv[1] + "\"\\s*:\\s*\"([^\"]*)\"").exec(require("fs").readFileSync(0, "utf8")); if (m) console.log(m[1])' "$1"
}
screen_has() { hc read "$1" 2> /dev/null | grep -qF -- "$2"; }
card_drawn() { timeout 21 python3 /agents/atspi.py find Send 1 > /dev/null 2>&1; }
select_tab() { app_do tab.select "{\"id\":\"$1\"}" > /dev/null; }

export REPORT_SHOT_DIR=$SHOTS
report_shot() { "$H" shot "$1"; }
report_start idle

start_app() {
  serve claude || harness_fails "the fake model server did not start"
  configure claude
  skip_claude_first_run
  git init -q -b main /work
  printf '#!/bin/bash\nprintf "\\033]7;file://localhost/work\\007"\ncd /work\nexec claude\n' > /tmp/claude-in-work
  chmod +x /tmp/claude-in-work
  Xvfb :99 -screen 0 1600x1000x24 > /tmp/xvfb.log 2>&1 &
  wait_for "the X display" 30 xdotool getdisplaygeometry || harness_fails "no X display"
  sh /repo/bin/install --without editor --without agents --without browser "$HERDR_APP_HOME" > /dev/null || harness_fails "the layout did not install"
  node -e '
    const fs = require("fs"), file = process.argv[1];
    const shared = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : {};
    fs.writeFileSync(file, JSON.stringify({ ...shared, "frame.welcomed": "skipped" }));
  ' "$HERDR_APP_HOME/shared.json"
  timeout 30 python3 /agents/atspi.py enable
  setsid nohup "$H" > /tmp/app.log 2>&1 &
  wait_for "the app window" 60 "$H" status || harness_fails "the app did not start"
  wait_for "a window with no dialog" 30 status_is 's.overlays.length === 0' || harness_fails "a dialog covers the window"
  xdotool windowsize "$(xdotool search --onlyvisible --name Herdr | head -1)" 1440 900
}
setup "the fake model server, the X display, the Workspaces layout and the app start" start_app

# count_timers <bundle>: makes the installed chat log how often its repeating timers fired, by period, every ten seconds. Each
# loaded copy of the bundle has a name of its own, so the counts add up whether or not the panes share one.
count_timers() {
  node -e '
    const fs = require("fs"), [file, log] = process.argv.slice(1);
    const source = fs.readFileSync(file, "utf8");
    const calls = source.match(/[\w$]+(?:\.[\w$]+)*\.timer\.every\(/g) ?? [];
    if (calls.length === 0) throw new Error("no timer call in " + file);
    const counted = source.replace(/([\w$]+(?:\.[\w$]+)*)\.timer\.every\(/g, "idleEvery($1, ");
    const append = "printf \"%s\\n\" \"$1\" >> \"$2\"";
    const counter = `
import { exec as idleExec } from "herdr";
const idleName = Math.random().toString(36).slice(2);
let idleFired = {};
let idleSince = Date.now();
function idleEvery(cx, ms, tick) {
  return cx.timer.every(ms, (...given) => {
    idleFired[ms] = (idleFired[ms] ?? 0) + 1;
    const now = Date.now();
    if (now - idleSince >= 10000) {
      const line = JSON.stringify({ at: now, name: idleName, over: now - idleSince, fired: idleFired });
      idleFired = {};
      idleSince = now;
      void idleExec("sh", ["-c", ${JSON.stringify(append)}, "sh", line, ${JSON.stringify(log)}]);
    }
    return tick(...given);
  });
}
`;
    fs.writeFileSync(file, counter + counted);
    console.log("timers: " + calls.length + " calls counted in " + file);
  ' "$1" "$TIMER_LOG"
}

install_chat() {
  local copy=/tmp/repo-copy
  [ -d /repo/node_modules ] || harness_fails "no node_modules at /repo for the plugin's build"
  mkdir -p "$copy"
  tar -C /repo --exclude=./.git --exclude=./node_modules --exclude=./src/plugins/agents/helper/target \
    --exclude=./build/agents/helper-target -cf - . | tar -C "$copy" -xf -
  ln -s /repo/node_modules "$copy/node_modules"
  sh "$copy/bin/install" --without editor "$HERDR_APP_HOME" > /tmp/install-agents.log 2>&1 || { tail -20 /tmp/install-agents.log >&2; harness_fails "the agents plugin did not build or install"; }
  if [ -n "${IDLE_TIMERS:-}" ]; then count_timers "$HERDR_APP_HOME/mods/chat-view/main.js" || harness_fails "the chat's timers cannot be counted"; fi
  app_do layout.switch '{"name":"Workspaces"}' > /dev/null
  wait_for "the Workspaces layout with the chat" 30 status_is 's.layout === "Workspaces" && s.errors.length === 0' || { $H status >&2; harness_fails "the layout did not load"; }
  app_do space.new '{"name":"idle","argv":["bash","-c","cd /work; exec sleep infinity"]}' > /dev/null
  wait_for "the space" 30 status_is 's.space !== null' || harness_fails "no space"
}
setup "the agents plugin builds and installs, and the Workspaces layout loads with the chat" install_chat

start_agents() {
  local answer index
  TABS=() TERMS=()
  for index in $(seq "$CHATS"); do
    answer=$(app_do tab.new "{\"name\":\"claude-$index\",\"folder\":\"/work\",\"argv\":[\"/tmp/claude-in-work\"]}")
    TABS+=("$(echo "$answer" | field tab)")
    TERMS+=("$(echo "$answer" | field terminal)")
  done
  for index in "${!TERMS[@]}"; do
    wait_for "Claude Code to take input in ${TERMS[$index]}" 60 screen_has "${TERMS[$index]}" "shift+tab" || harness_fails "Claude Code did not take input"
    hc send "${TERMS[$index]}" -- "$PROMPT" > /dev/null 2>&1
    wait_for "the turn to end" 90 screen_has "${TERMS[$index]}" "fake-tool-ok" || harness_fails "Claude Code did not finish its turn"
  done
  FRONT=$(app_do tab.new '{"name":"front","argv":["sleep","infinity"]}' | field tab)
  [ -n "$FRONT" ] || harness_fails "no tab to show in front"
}
setup "four Claude Codes finish a turn in four tabs, and a fifth tab is shown" start_agents

# cpu_ticks <file>: the CPU ticks each process of the container has used so far, as "pid name ticks" lines.
cpu_ticks() {
  local stat rest
  for stat in /proc/[0-9]*/stat; do
    rest=$(cat "$stat" 2> /dev/null) || continue
    echo "$rest" | sed -E 's/^([0-9]+) \((.*)\) /\1 \2\t/' | awk -F'\t' '{ split($1, who, " "); split($2, f, " "); print who[1], who[2], f[12] + f[13] }'
  done > "$1"
}

# read_cpu <state>: the CPU time per second each process name used while nothing is touched.
read_cpu() {
  sleep 10
  cpu_ticks /tmp/cpu-before
  sleep "$SECONDS_READ"
  cpu_ticks /tmp/cpu-after
  awk -v hz="$(getconf CLK_TCK)" -v over="$SECONDS_READ" -v state="$1" '
    NR == FNR { before[$1] = $3; next }
    { used[$2] += $3 - before[$1] }
    END { for (name in used) if (used[name] > 0) printf "idle-cpu: %s: %.2f %s\n", state, used[name] * 1000 / hz / over, name }
  ' /tmp/cpu-before /tmp/cpu-after | sort -t: -k3 -rn
}

read_terminals() { select_tab "$FRONT"; read_cpu "four hidden terminals"; }
if [ -z "${IDLE_TIMERS:-}" ]; then
  unit "the CPU time with four hidden terminals is read" --needs "four Claude Codes finish a turn in four tabs, and a fifth tab is shown" read_terminals
fi

turn_into_chats() {
  local index
  for index in "${!TABS[@]}"; do
    select_tab "${TABS[$index]}"
    sleep 2
    app_do chat.toggle > /dev/null
    wait_for "the chat's Send button in tab ${TABS[$index]}" 60 card_drawn || harness_fails "the chat shows no input card"
    sleep 2
    $H shot "$SHOTS/chat-$((index + 1)).png" > /dev/null
  done
  select_tab "$FRONT"
  sleep 1
  ! card_drawn || harness_fails "a chat is still drawn behind the front tab"
}
setup "each of the four panes is turned into its chat, and the front tab hides them" turn_into_chats

read_chats() { read_cpu "four hidden chats"; }
read_timers() {
  local from
  sleep 12
  from=$(date +%s%3N)
  sleep 45
  node -e '
    const [log, from] = process.argv.slice(1);
    const rate = {}, names = new Set();
    const rows = require("fs").readFileSync(log, "utf8").trim().split("\n").map(line => JSON.parse(line)).filter(row => row.at - row.over >= Number(from));
    const seen = {};
    for (const row of rows) (seen[row.name] ??= []).push(row);
    for (const [name, own] of Object.entries(seen)) {
      names.add(name);
      const over = own.reduce((sum, row) => sum + row.over, 0);
      for (const row of own) for (const [ms, fired] of Object.entries(row.fired)) rate[ms] = (rate[ms] ?? 0) + fired / over * Number(ms);
    }
    if (names.size === 0) throw new Error("no timer count was logged");
    for (const [ms, timers] of Object.entries(rate)) console.log(`idle-timers: four hidden chats: ${timers.toFixed(2)} timers of ${ms} ms (${names.size} loaded copies)`);
  ' "$TIMER_LOG" "$from"
}
if [ -n "${IDLE_TIMERS:-}" ]; then
  unit "the timers of four hidden chats are counted" --needs "each of the four panes is turned into its chat, and the front tab hides them" read_timers
else
  unit "the CPU time with four hidden chats is read" --needs "each of the four panes is turned into its chat, and the front tab hides them" read_chats
fi

still_there() {
  local tab
  for tab in "${TABS[@]}"; do
    select_tab "$tab"
    wait_for "the chat of tab $tab to be drawn again" 20 card_drawn || { echo "the chat of tab $tab is gone after the reading" >&2; exit 1; }
  done
}
unit "the four chats are drawn again once their tabs are shown" --needs "each of the four panes is turned into its chat, and the front tab hides them" still_there

report_end
