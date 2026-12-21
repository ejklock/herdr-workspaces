#!/bin/bash
# Inside the container: measures, in Herdr 0.1.21 with hc 0.1.23 (herdr-core), the same sidebar-sized view (twelve agent cards,
# each a row with a title, a status line and two actions, one card's status line changing once a second) drawn by two mods:
# one on a plain view loop and one on a loop whose engine is Effect (commands as Effects, the timer as a Stream, the stored pins
# decoded by a Schema, the ports in a Layer). The two bundles are built on the host by engine-probe/build.sh (the container is
# offline) and installed, with this checkout's Workspaces layout, into a scratch app home. The app is started, and each mod is
# opened in a tab of its own ROUNDS times, alternating which goes first, while the probe's own log records when each copy
# started and drew. It prints one `Qn:` line for each question:
#   Q1  size: each bundle's bytes and gzipped bytes (readable, as the product's bundles are, and minified), beside today's
#       Workspaces sidebar bundle (build/workspaces/mods/workspaces/main.js as the container sees it under /repo/build).
#   Q2  time to first draw: from the call that created the tab to the copy's `init`, to the first `render` and to the first
#       time the root reports its size (`on_size_change`; the typings say only that it reports the size, so this first layout
#       stands in for the first paint), per bundle, every round's value with the median, the smallest and the largest; the
#       first round of each is the cold one. A throwaway mod is opened and closed before the first round, so the cost of the first mod
#       opened after the app starts falls on neither bundle.
#   Q3  alive: whether each loop keeps drawing from its timer (the `live` records: the render count every 3 seconds of the
#       timer) over the 7 s the last round waits, and how many pixels differ between the two bundles' shots of the same list.
# Shots go to /out/engine/shots, the probe's records to /out/engine/probe.log. What Herdr does is the answer: the run fails only
# when the harness's own setup breaks (no bundle, no X display, the layout does not install or load, the app does not start,
# a tab does not open). Run it under `dbus-run-session` (run.sh does).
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
APP_HOME=$HERDR_APP_HOME
OUT=/out/engine
SHOTS=$OUT/shots
PROBE_LOG=/tmp/engine-probe.log
DIST=/agents/engine-probe/dist
SIDEBAR_BUNDLE=/repo/build/workspaces/mods/workspaces/main.js
VARIANTS=(plain effect)
# How many times each mod is opened, the first being the cold one; and how long the last round of each waits for the timer.
ROUNDS=5
LIVE_SECONDS=7
# Seconds a copy gets to start and to lay out its root after its tab is created.
DRAW_SECONDS=30
rm -rf "$OUT"; mkdir -p "$SHOTS" "$XDG_RUNTIME_DIR" "$HERDR_APP_HOME"; chmod 700 "$XDG_RUNTIME_DIR"
: > "$PROBE_LOG"
exec > >(tee "$OUT/engine-proof.log") 2>&1
trap 'cp "$PROBE_LOG" "$OUT/probe.log" 2> /dev/null; cp /tmp/app.log "$OUT/app.log" 2> /dev/null' EXIT

# wait_for <what> <seconds> <command...>: reruns the command each second until it succeeds, else says so and fails.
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
# shellcheck disable=SC2329 # called through wait_for
status_is() {
  $H status | node -e 'const s = JSON.parse(require("fs").readFileSync(0, "utf8")); process.exit(eval(process.argv[1]) ? 0 : 1)' "$1"
}

# harness_fails <message>: the harness itself broke, which is the one thing that fails the run.
harness_fails() {
  echo "harness: $1" >&2
  exit 1
}

# field <name>: the first value of a JSON string field (`"tab": "x"`) of the text on stdin.
field() {
  node -e 'const m = new RegExp("\"" + process.argv[1] + "\"\\s*:\\s*\"([^\"]*)\"").exec(require("fs").readFileSync(0, "utf8")); if (m) console.log(m[1])' "$1"
}

# app_do <command> [json]: runs an app command (`<app> do ...`).
app_do() {
  "$H" "do" "$@"
}

# now_ms: the time in milliseconds since the epoch (the probe stamps its records with the same clock).
now_ms() {
  echo $(($(date +%s%N) / 1000000))
}

# log_node <js> [args...]: runs the JavaScript statements over the probe's records (`recs`, in the order logged) with `A`
# holding the arguments, and prints what they return.
log_node() {
  node -e '
    const fs = require("fs");
    const recs = fs.readFileSync(process.argv[1], "utf8").split("\n").filter(Boolean).flatMap((l) => { try { return [JSON.parse(l)]; } catch (e) { return []; } });
    const A = process.argv.slice(3);
    console.log(eval("(() => {" + process.argv[2] + "})()"));
  ' "$PROBE_LOG" "$1" "${@:2}"
}

# has_record <variant> <what> <since ms>: true when the bundle logged that record at or after that time.
# shellcheck disable=SC2329 # called through wait_for
has_record() {
  [ "$(log_node 'const [v, w, s] = A; return recs.filter((r) => r.variant === v && r.what === w && r.at >= Number(s)).length;' "$1" "$2" "$3")" -gt 0 ]
}

# shot <name> <what it shows>: saves a shot of the window once no dialog covers it.
shot() {
  wait_for "no dialog over the window" 10 status_is 's.overlays.length === 0'
  sleep 0.5
  $H shot "$SHOTS/$1.png" > /dev/null
  echo "shot: $SHOTS/$1.png ($2)"
}

# window_errors: the errors the window's status lists, as JSON.
window_errors() {
  $H status | node -e 'console.log(JSON.stringify(JSON.parse(require("fs").readFileSync(0, "utf8")).errors))'
}

# gzipped <file>: the file's size in bytes gzipped at gzip's default level.
gzipped() {
  gzip -c "$1" | wc -c
}

# size_text <file>: "<bytes> bytes, <bytes> gzipped", or "absent".
size_text() {
  if [ -s "$1" ]; then echo "$(wc -c < "$1") bytes, $(gzipped "$1") gzipped"; else echo "absent"; fi
}

ANSWERS=""
VERDICTS=""
# Each section below is a check of the run's report, run in order.
export REPORT_SHOT_DIR=$SHOTS
report_shot() { "$H" shot "$1"; }
report_start engine
check_bundles() {

# --- The bundles the host built.
for variant in "${VARIANTS[@]}"; do
  [ -s "$DIST/$variant/main.js" ] || harness_fails "no bundle at $DIST/$variant/main.js; run.sh builds it on the host first"
done
Q1_TEXT="plain loop $(size_text "$DIST/plain/main.js") (minified $(size_text "$DIST/minified/plain.js")); Effect loop $(size_text "$DIST/effect/main.js") (minified $(size_text "$DIST/minified/effect.js")); today's Workspaces sidebar bundle $(size_text "$SIDEBAR_BUNDLE") (as $SIDEBAR_BUNDLE, readable)"
ANSWERS+="Q1: $Q1_TEXT"$'\n'
VERDICTS+="Q1=yes "
echo "Q1: $Q1_TEXT"
  return 0
}
setup "the bundles the host built are in the container" check_bundles

start_app() {

# --- The app, as in effect-proof.sh: a scratch app home, the Workspaces layout and the two mods.
Xvfb :99 -screen 0 1600x1000x24 > /tmp/xvfb.log 2>&1 &
wait_for "the X display" 30 xdotool getdisplaygeometry || harness_fails "no X display"
sh /repo/bin/install --without editor --without agents --without browser "$HERDR_APP_HOME" > /dev/null || harness_fails "the layout did not install"
for variant in "${VARIANTS[@]}"; do
  mkdir -p "$APP_HOME/mods/engine-$variant"
  cp "$DIST/$variant/main.js" "$DIST/$variant/mod.json" "$APP_HOME/mods/engine-$variant/"
done
mkdir -p "$APP_HOME/mods/engine-warmup"
cp "$DIST/plain/mod.json" "$APP_HOME/mods/engine-warmup/"
cat > "$APP_HOME/mods/engine-warmup/main.js" <<'WARMUP'
import { View, div } from "gpui-kit";

export default class EngineWarmup extends View {
  render() {
    return div().id("engine-warmup").size_full().child("warm-up");
  }
}
WARMUP
node -e '
  const fs = require("fs"), file = process.argv[1];
  const shared = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : {};
  fs.writeFileSync(file, JSON.stringify({ ...shared, "frame.welcomed": "skipped" }));
' "$HERDR_APP_HOME/shared.json"
timeout 30 python3 /agents/atspi.py enable
setsid nohup "$H" > /tmp/app.log 2>&1 &
wait_for "the app window" 60 "$H" status || harness_fails "the app did not start"
wait_for "a window with no dialog" 30 status_is 's.overlays.length === 0' || harness_fails "a dialog covers the window"
WINDOW=$(xdotool search --onlyvisible --name Herdr | head -1)
xdotool windowsize "$WINDOW" 1440 900
app_do layout.switch '{"name":"Workspaces"}' > /dev/null
wait_for "the Workspaces layout" 30 status_is 's.layout === "Workspaces" && s.errors.length === 0' || { $H status >&2; harness_fails "the layout did not load"; }
app_do space.new '{"name":"proof","argv":["bash","-c","exec sleep infinity"]}' > /dev/null
wait_for "the proof space" 30 status_is 's.space !== null' || harness_fails "no space"
echo "app: Herdr $V, $(hc --version), app folder $APP_HOME"

# open_tab <name> <mod>: a tab whose only pane is that mod; selects it and waits until it is shown; sets $TAB.
TAB=""
open_tab() {
  local answer
  answer=$(app_do tab.new "{\"name\":\"$1\",\"mod\":\"$2\",\"props\":{}}" 2>&1)
  TAB=$(echo "$answer" | field tab)
  [ -n "$TAB" ] || harness_fails "tab.new answered no tab: $answer"
  app_do tab.select "{\"id\":\"$TAB\"}" > /dev/null 2>&1
  wait_for "the tab to be shown" 10 status_is "s.tab === \"$TAB\""
}
  return 0
}
setup "the app starts with the Workspaces layout and the two mods" start_app
check_installed_mods "$HERDR_APP_HOME" "the app starts with the Workspaces layout and the two mods"

run_rounds() {

# --- The rounds. Each opens the mod's tab, waits for the copy to lay out its root, and closes the tab. The order of the two
# mods flips each round, so neither always runs first. Each trial's variant and the time just before its tab was created go to
# trials.txt.
TRIALS=$OUT/trials.txt
: > "$TRIALS"
# The first mod a started app opens may cost more than the later ones, and the first round opens plain first: a throwaway mod that draws
# one line is opened and closed first, so that cost falls on it. It is installed before the app starts, like the two bundles.
echo "=== a throwaway mod first"
open_tab warmup engine-warmup
sleep 2
app_do tab.close "{\"id\":\"$TAB\"}" > /dev/null 2>&1
sleep 1
echo "=== $ROUNDS rounds of the two mods"
for round in $(seq "$ROUNDS"); do
  if [ $((round % 2)) -eq 1 ]; then ORDER=(plain effect); else ORDER=(effect plain); fi
  for variant in "${ORDER[@]}"; do
    CREATED_AT=$(now_ms)
    open_tab "engine-$variant" "engine-$variant"
    echo "$variant $CREATED_AT" >> "$TRIALS"
    if ! wait_for "the $variant copy to lay out its root" "$DRAW_SECONDS" has_record "$variant" first-layout "$CREATED_AT"; then
      echo "round $round, $variant: no first-layout record in ${DRAW_SECONDS}s after the tab was created; the app's log ends: $(tail -3 /tmp/app.log | tr '\n' ' ')"
    fi
    if [ "$round" -eq 1 ] || [ "$round" -eq "$ROUNDS" ]; then
      shot "$variant-round-$round" "the $variant bundle's list in round $round"
    fi
    # The last round waits for the timer, to see the loop draw from it.
    [ "$round" -eq "$ROUNDS" ] && sleep "$LIVE_SECONDS"
    app_do tab.close "{\"id\":\"$TAB\"}" > /dev/null 2>&1
    sleep 1
  done
done
sleep 1
  return 0
}
unit "the rounds open each mod's tab, wait for its first draw and close it" --needs "the app starts with the Workspaces layout and the two mods" run_rounds

question_times() {

# --- Q2: the times, per bundle.
# times_of <variant>: one line of values for that bundle: for each moment, every round's milliseconds from the call that created
# its tab, then their median, smallest and largest. A trial's records are those logged from its creation to the next trial's
# creation, whichever bundle that one is, since the trials run one after another.
times_of() {
  local variant=$1
  node -e '
    const fs = require("fs");
    const rows = fs.readFileSync(process.argv[1], "utf8").split("\n").filter(Boolean).map((l) => l.split(" ")).map((t) => ({ variant: t[0], at: Number(t[1]) })).sort((a, b) => a.at - b.at);
    const recs = fs.readFileSync(process.argv[2], "utf8").split("\n").filter(Boolean).flatMap((l) => { try { return [JSON.parse(l)]; } catch (e) { return []; } });
    const variant = process.argv[3];
    const moments = [["first-render", "first render"], ["first-layout", "first layout"]];
    const median = (values) => {
      const sorted = values.slice().sort((a, b) => a - b);
      if (sorted.length === 0) return "n/a";
      return sorted.length % 2 ? sorted[(sorted.length - 1) / 2] : (sorted[sorted.length / 2 - 1] + sorted[sorted.length / 2]) / 2;
    };
    const mine = rows.map((row, i) => ({ ...row, next: i + 1 < rows.length ? rows[i + 1].at : Infinity })).filter((row) => row.variant === variant);
    const at = (what, row) => recs.find((r) => r.variant === variant && r.what === what && r.at >= row.at && r.at < row.next);
    const parts = [["init", "init"], ...moments].map(([what, label]) => {
      const values = mine.map((row) => { const r = at(what, row); return r ? r.at - row.at : null; });
      const got = values.filter((v) => v !== null);
      return "to " + label + " [" + values.map((v) => (v === null ? "none" : v)).join(", ") + "] ms, median " + median(got) + ", smallest " + (got.length ? Math.min(...got) : "n/a") + ", largest " + (got.length ? Math.max(...got) : "n/a");
    });
    const evals = mine.map((row) => { const r = at("init", row); return r ? r.bundleToInitMs : "none"; });
    console.log(variant + ": " + parts.join("; ") + "; milliseconds from the bundle starting to evaluate to init [" + evals.join(", ") + "]");
  ' "$TRIALS" "$PROBE_LOG" "$variant"
}
Q2_PLAIN=$(times_of plain)
Q2_EFFECT=$(times_of effect)
Q2_TEXT="from the call that created the tab, in ${ROUNDS} rounds, the first of each the cold one: $Q2_PLAIN | $Q2_EFFECT"
ANSWERS+="Q2: $Q2_TEXT"$'\n'
if grep -q 'first layout \[.*[0-9]\]' <<< "$Q2_PLAIN" && grep -q 'first layout \[.*[0-9]\]' <<< "$Q2_EFFECT"; then VERDICTS+="Q2=yes "; else VERDICTS+="Q2=no "; fi
echo "Q2: $Q2_TEXT"
  return 0
}
unit "Q2: the bytes and the time to first draw of each bundle are stated" --needs "the app starts with the Workspaces layout and the two mods" question_times

question_timer() {

# --- Q3: whether each loop keeps drawing from its timer, and whether the two shots show the same list.
live_of() {
  log_node '
    const v = A[0];
    const live = recs.filter((r) => r.variant === v && r.what === "live");
    if (live.length === 0) return v + ": no live record, so its timer never reached a multiple of 3 s";
    return v + ": " + live.map((r) => "renders " + r.renders + " at timer second " + r.seconds).join(", ");
  ' "$1"
}
LIVE_PLAIN=$(live_of plain)
LIVE_EFFECT=$(live_of effect)
PIXELS_DIFF=$(compare -metric AE -fuzz 5% "$SHOTS/plain-round-1.png" "$SHOTS/effect-round-1.png" null: 2>&1 | grep -oE '^[0-9.e+]+' | head -1)
PIXELS_ALL=$(identify -format '%[fx:w*h]' "$SHOTS/plain-round-1.png" 2> /dev/null)
Q3_TEXT="$LIVE_PLAIN | $LIVE_EFFECT; the round-1 shots of the two bundles differ in ${PIXELS_DIFF:-unknown} of ${PIXELS_ALL:-unknown} pixels (5% fuzz), shots $SHOTS/plain-round-1.png and $SHOTS/effect-round-1.png"
ANSWERS+="Q3: $Q3_TEXT"$'\n'
if [ "$(log_node 'return ["plain", "effect"].every((v) => recs.some((r) => r.variant === v && r.what === "live"));')" = true ]; then VERDICTS+="Q3=yes "; else VERDICTS+="Q3=no "; fi
echo "Q3: $Q3_TEXT"
  return 0
}
unit "Q3: whether each loop keeps drawing from its timer and whether the two shots show the same list" --needs "the app starts with the Workspaces layout and the two mods" question_timer


echo "=== end"
echo "window errors: $(window_errors)"
# The summary prints the lines kept above, never the log, which tee is still writing.
echo "=== answers"
printf '%s' "$ANSWERS"
echo "verdicts: $VERDICTS"
echo "log: $OUT/engine-proof.log, probe records: $OUT/probe.log, trials: $TRIALS, shots: $SHOTS"
report_end
