#!/bin/bash
# Inside the container: finds out, in Herdr 0.1.21 with hc 0.1.23 (herdr-core), five things a shared view loop is built on. It
# installs this checkout's Workspaces layout and the probe mod (loop-probe/) into a scratch app home, starts the app, and prints
# one `Qn:` line for each question from the probe's own log:
#   Q1  a promise resolved inside `render` and a task awaiting it (`cx.spawn`): whether the task resumes, how long after the
#       resolve, and how many frames were drawn before it did, while a timer invalidated the view every 8 ms; with a promise
#       resolved in a `cx.timer.after` callback as the comparison.
#   Q2  `entity.set_props` on a retained child, from each place the typings give a call phase (`cx.phase()`: render, event, task,
#       layout, none): init, a promise continuation in init, a task before and after an await, a timer callback, a setTimeout
#       callback, `render`, an `on_click` handler (the proof clicks the probe's view with xdotool) and an `on_size_change`
#       callback; for each the phase `cx.phase()` reported, whether the call threw (the message) and whether the child's
#       `update(props)` ran with the props given.
#   Q3  which readings re-render a mod's root: seven copies of the probe in one tab, each reading one thing in `render` (agents(),
#       panes(), terminals(), focused(), spaces(), the shared value, nothing), beside a driver copy that reads nothing in `render`
#       and does the harness's own reading and writing in its timer, so no counted copy does either, while the proof causes one change at a time and
#       counts each copy's renders in the seconds after it: a stand-in agent's state (`hc send` to a terminal that reports over
#       OSC 7501), a label on a plain terminal (`hc label`), a new terminal (`hc run --bg`), a pane's name, the focused pane, a
#       space's name (the app's own commands), and a `setShared` write by the driver copy; a quiet window first (every copy's 250 ms timer ticks in it, without a notify).
#       A change can touch more than one reading (focusing a pane changes panes() and focused()); the line credits a reading
#       with the causes whose window held more of its renders than the reads-nothing copy's in the same window (that copy against
#       its own quiet window), marks a cause whose command answered an error, and the matrix line under it holds every count.
#       Without a reads-nothing copy that logged its init and drew at least once the counts have no baseline, and the verdict is
#       no with that reason.
#   Q4  `cx.timer.after(0, callback)` and `cx.spawn(task)`, each called once from inside `render` (a copy of its own, in its own
#       tab): the phase `cx.phase()` reported there, whether the call threw (the message), and whether its callback or task ran
#       later, in which phase and how long after.
#   Q5  a copy in a hidden tab: a probe copy notifies itself from its own timer every 100 ms; the proof opens and selects another
#       tab so the copy's tab is hidden, checks the window's tab every 0.5 s while the copy stays hidden, counts the copy's timer
#       callbacks and its renders in that window, then selects the copy's tab again (`tab.select`) and gives the time of its first
#       render after that. The gap between each select and the status that confirms it is in neither window.
# A verdict says yes only when the measure held: Q1 needs a trial whose promise a render resolved (a timer's resolve does not
# count), Q2 every place exercised, Q3 the reads-nothing copy, having drawn, Q4 both calls made in a render, Q5 renders before the
# hide, timer callbacks while hidden and a window that stayed on the other tab at every check.
# Shots go to /out/loops/shots, the probe's records to /out/loops/probe.log. What Herdr does is the answer: the run fails only
# when the harness's own setup breaks (no X display, the layout does not install or load, the app does not start, no space or
# tab opens, the first copy of the probe never reports). Run it under `dbus-run-session` (run.sh does).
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
OUT=/out/loops
SHOTS=$OUT/shots
PROBE_LOG=/tmp/loop-probe.log
TRIGGER=/tmp/loop-probe.trigger
PROBE_MOD=loop-probe
# Seconds Q1 and Q2 get to be answered after the phases copy starts (Q2 waits up to 15 s for the click, then answers).
PHASES_SECONDS=60
# The window the 1440x900 app shows: the sidebar takes the left 268 px, so a click at the middle of what is left lands on the
# probe's view in a tab of its own.
WINDOW_WIDTH=1440
WINDOW_HEIGHT=900
SIDEBAR_PX=268
# Seconds Q3 watches after each cause.
CAUSE_SECONDS=4
# Seconds Q4 waits for the render-calls copy's record (it logs 1.5 s after its first render), and Q5's copy stays hidden.
RENDER_CALLS_SECONDS=20
HIDDEN_SECONDS=3
rm -rf "$OUT"; mkdir -p "$SHOTS" "$XDG_RUNTIME_DIR" "$HERDR_APP_HOME"; chmod 700 "$XDG_RUNTIME_DIR"
: > "$PROBE_LOG"
echo 0 > "$TRIGGER"
exec > >(tee "$OUT/loop-proof.log") 2>&1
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

# one_line: the text on stdin on one line, its runs of blanks squeezed.
one_line() {
  tr '\n' ' ' | tr -s ' ' | sed 's/^ //; s/ $//'
}

ANSWERS=""
VERDICTS=""

# answer_line <Qn> <record kind>: prints the question's line, the probe's own summary of its record, or says it logged none;
# the line is also kept in ANSWERS (called directly, never in a subshell) and the record's yes/no in VERDICTS.
answer_line() {
  local summary ok
  summary=$(log_node 'const r = recs.filter((x) => x.what === A[0]).slice(-1)[0]; return r ? r.summary : "";' "$2")
  ok=$(log_node 'const r = recs.filter((x) => x.what === A[0]).slice(-1)[0]; return r && r.ok ? "yes" : "no";' "$2")
  if [ -z "$summary" ]; then
    summary="the probe logged no $2 record"
    ok=no
  fi
  echo "$1: $summary"
  ANSWERS+="$1: $summary"$'\n'
  VERDICTS+="$1=$ok "
}
# Each section below is a check of the run's report, run in order.
export REPORT_SHOT_DIR=$SHOTS
report_shot() { "$H" shot "$1"; }
report_start loops
start_app() {

# --- The app, as in effect-proof.sh: a scratch app home, the Workspaces layout and the probe mod.
Xvfb :99 -screen 0 1600x1000x24 > /tmp/xvfb.log 2>&1 &
wait_for "the X display" 30 xdotool getdisplaygeometry || harness_fails "no X display"
sh /repo/bin/install --without editor --without agents --without browser "$HERDR_APP_HOME" > /dev/null || harness_fails "the layout did not install"
mkdir -p "$APP_HOME/mods/$PROBE_MOD"
cp /agents/loop-probe/main.js /agents/loop-probe/mod.json "$APP_HOME/mods/$PROBE_MOD/"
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
xdotool windowsize "$WINDOW" "$WINDOW_WIDTH" "$WINDOW_HEIGHT"
app_do layout.switch '{"name":"Workspaces"}' > /dev/null
wait_for "the Workspaces layout" 30 status_is 's.layout === "Workspaces" && s.errors.length === 0' || { $H status >&2; harness_fails "the layout did not load"; }
app_do space.new '{"name":"proof","argv":["bash","-c","exec sleep infinity"]}' > /dev/null
wait_for "the proof space" 30 status_is 's.space !== null' || harness_fails "no space"
echo "app: Herdr $V, $(hc --version), app folder $APP_HOME"

# open_tab <name> <props json>: a tab whose only pane is the probe with those props; selects it and waits until it is shown; sets
# $TAB.
TAB=""
open_tab() {
  local answer
  answer=$(app_do tab.new "{\"name\":\"$1\",\"mod\":\"$PROBE_MOD\",\"props\":$2}" 2>&1)
  TAB=$(echo "$answer" | field tab)
  [ -n "$TAB" ] || harness_fails "tab.new answered no tab: $answer"
  app_do tab.select "{\"id\":\"$TAB\"}" > /dev/null 2>&1
  wait_for "the tab to be shown" 10 status_is "s.tab === \"$TAB\""
}
  return 0
}
setup "the app starts with the Workspaces layout and the probe mod" start_app
check_installed_mods "$HERDR_APP_HOME" "the app starts with the Workspaces layout and the probe mod"

question_phases() {

# --- Q1 and Q2: the phases copy, alone in its tab, clicked once it has started.
echo "=== Q1 and Q2: the phases copy"
open_tab phases '{"role":"phases"}'
wait_for "the phases copy to start" 30 grep -q '"role":"phases","what":"init"' "$PROBE_LOG" || harness_fails "the phases copy never logged init; the app's log ends: $(tail -3 /tmp/app.log | tr '\n' ' ')"
# click_view: moves the pointer to the middle of the tab area and clicks, as a person would.
click_view() {
  local geometry x y
  geometry=$(xdotool getwindowgeometry --shell "$WINDOW")
  x=$(sed -n 's/^X=//p' <<< "$geometry")
  y=$(sed -n 's/^Y=//p' <<< "$geometry")
  xdotool mousemove $((x + SIDEBAR_PX + (WINDOW_WIDTH - SIDEBAR_PX) / 2)) $((y + WINDOW_HEIGHT / 2))
  sleep 0.3
  xdotool click 1
}
# The probe ignores a click until its resume trials are over (it logs its answer to the first question then) and takes the first
# one after that. The proof leaves the view alone until that record is there, so no pointer event lands inside a trial, then
# clicks once a second until the probe has logged its answer to the second question, or PHASES_SECONDS pass.
wait_for "the probe to answer Q1" "$PHASES_SECONDS" grep -q '"what":"q1"' "$PROBE_LOG" || echo "the probe did not answer Q1 in ${PHASES_SECONDS}s"
for _ in $(seq "$PHASES_SECONDS"); do
  grep -q '"what":"q2"' "$PROBE_LOG" && break
  click_view
  sleep 1
done
shot phases "the phases copy's tab after the clicks"
wait_for "the probe to answer Q1 and Q2" "$PHASES_SECONDS" grep -q '"what":"q2"' "$PROBE_LOG" || echo "the probe did not answer Q2 in ${PHASES_SECONDS}s; its records end: $(tail -2 "$PROBE_LOG" | cut -c1-300 | tr '\n' ' ')"
answer_line Q1 q1
answer_line Q2 q2
app_do tab.close "{\"id\":\"$TAB\"}" > /dev/null 2>&1
sleep 1
  return 0
}
unit "Q1 and Q2: whether a promise resolved in render resumes a task and where set_props on a retained child is accepted" --needs "the app starts with the Workspaces layout and the probe mod" question_phases

question_render_calls() {

# --- Q4: the render-calls copy, alone in its tab.
echo "=== Q4: cx.timer.after and cx.spawn called from inside render"
open_tab render-calls '{"role":"render-calls"}' || harness_fails "the render-calls tab was not shown"
wait_for "the render-calls copy to start" 30 grep -q '"role":"render-calls","what":"init"' "$PROBE_LOG" || harness_fails "the render-calls copy never logged init"
wait_for "the probe to answer Q4" "$RENDER_CALLS_SECONDS" grep -q '"what":"q4"' "$PROBE_LOG" || echo "the probe did not answer Q4 in ${RENDER_CALLS_SECONDS}s"
answer_line Q4 q4
app_do tab.close "{\"id\":\"$TAB\"}" > /dev/null 2>&1
sleep 1
  return 0
}
unit "Q4: what cx.timer.after and cx.spawn called from inside render do" --needs "the app starts with the Workspaces layout and the probe mod" question_render_calls

question_readings() {

# --- Q3: seven copies in one tab, each reading one thing, and a driver.
echo "=== Q3: which readings re-render a root"
# The stand-in agent has a tab of its own that does not take the focus; hc sends it the state words it reports.
STANDIN_ANSWER=$(app_do tab.new '{"name":"standin","argv":["bash","/agents/loop-probe/standin.sh"],"focus":false}' 2>&1)
AGENT_T=$(echo "$STANDIN_ANSWER" | field terminal)
[ -n "$AGENT_T" ] || harness_fails "tab.new of the stand-in agent answered no terminal: $STANDIN_ANSWER"
# A plain terminal with no pane, for the label and for the count of terminals.
PLAIN_ANSWER=$(hc run --bg --name plain -- sleep infinity 2>&1)
PLAIN_T=$(echo "$PLAIN_ANSWER" | field address)
[ -n "$PLAIN_T" ] || harness_fails "hc run --bg answered no address: $PLAIN_ANSWER"
# status_of <terminal>: the state hc reports for the terminal's agent.
status_of() {
  hc get "$1" --json 2> /dev/null | node -e 'const d = JSON.parse(require("fs").readFileSync(0, "utf8")); console.log(d.status?.state ?? "none")' 2> /dev/null || echo unknown
}
# shellcheck disable=SC2329 # called through wait_for
standin_is() {
  [ "$(status_of "$AGENT_T")" = "$1" ]
}
wait_for "hc to report the stand-in agent idle" 20 standin_is idle || echo "hc reports the stand-in $AGENT_T as $(status_of "$AGENT_T"), not idle: the agents() cause may change nothing"

open_tab readings '{"role":"reading","reading":"driver","driver":true}'
READINGS_TAB=$TAB
wait_for "the driver copy to start" 30 grep -q '"driver":true' "$PROBE_LOG" || harness_fails "the driver copy never logged init"

# mod_panes: the ids of the panes of the probe the driver last listed, one per line.
mod_panes() {
  log_node 'const s = recs.filter((r) => r.what === "state").slice(-1)[0]; return s ? s.panes.filter((p) => p.mod === "loop-probe").map((p) => p.pane).join("\n") : "";'
}
# copy_started <reading>: true once a copy of that reading logged init.
# shellcheck disable=SC2329 # called through wait_for
copy_started() {
  [ "$(log_node 'return recs.filter((r) => r.what === "init" && r.role === "reading" && r.reading === A[0]).length;' "$1")" -gt 0 ]
}
# pane_listed <pane>: true once the driver's list of panes names it.
# shellcheck disable=SC2329 # called through wait_for
pane_listed() {
  mod_panes | grep -qx "$1"
}
# split_with <direction> <pane> <reading>: opens a copy of that reading beside the pane; sets $NEW_PANE to the pane it made, or
# nothing when no new pane was listed.
NEW_PANE=""
split_with() {
  local before answer
  before=$(mod_panes)
  answer=$(app_do pane.split "{\"direction\":\"$1\",\"pane\":\"$2\",\"mod\":\"$PROBE_MOD\",\"props\":{\"role\":\"reading\",\"reading\":\"$3\"}}" 2>&1)
  NEW_PANE=""
  for _ in $(seq 20); do
    NEW_PANE=$(comm -13 <(echo "$before" | sort) <(mod_panes | sort) | head -1)
    [ -n "$NEW_PANE" ] && break
    sleep 1
  done
  if [ -z "$NEW_PANE" ]; then
    echo "pane.split $1 of $2 for $3 listed no new pane; it answered: $(echo "$answer" | one_line)"
    return 1
  fi
  wait_for "the $3 copy to start" 20 copy_started "$3" || echo "the $3 copy never logged init in its pane $NEW_PANE"
  echo "copy $3: pane $NEW_PANE"
}
# driver_listed: true once the driver has listed a pane of the probe.
# shellcheck disable=SC2329 # called through wait_for
driver_listed() {
  [ -n "$(mod_panes)" ]
}
wait_for "the driver's pane list" 10 driver_listed || true
P0=$(mod_panes | head -1)
[ -n "$P0" ] || harness_fails "the driver copy listed no pane of the probe"
# A grid: the driver on the left of the top row, agents and panes to its right, terminals, focused and spaces under each
# of them, shared under spaces, and the copy that reads nothing beside spaces.
split_with right "$P0" agents && P1=$NEW_PANE || P1=""
split_with right "${P1:-$P0}" panes && P2=$NEW_PANE || P2=""
split_with down "$P0" terminals || true
split_with down "${P1:-$P0}" focused || true
split_with down "${P2:-$P0}" spaces && P5=$NEW_PANE || P5=""
split_with down "${P5:-$P0}" shared || true
split_with right "${P5:-$P0}" none || true
echo "panes of the probe now: $(mod_panes | one_line); window errors: $(window_errors)"
sleep 2
shot readings "the copies of the probe in one tab"

# cause <name> <description> <command...>: lets the window settle, runs the command, watches CAUSE_SECONDS and keeps the window's
# start and end in WINDOWS (one `name start end ok|failed` per line, failed when the command exited non-zero or its answer holds
# an error) with the description in CAUSES.
WINDOWS=$OUT/windows.txt
CAUSES=$OUT/causes.txt
: > "$WINDOWS"
: > "$CAUSES"
cause() {
  local name=$1 description=$2 started ended answer code status=ok note
  shift 2
  sleep 1.5
  started=$(now_ms)
  answer=$("$@" 2>&1)
  code=$?
  note=$(one_line <<< "$answer")
  if [ "$code" -ne 0 ] || grep -qi '"error"' <<< "$answer"; then status=failed; fi
  sleep "$CAUSE_SECONDS"
  ended=$(now_ms)
  echo "$name $started $ended $status" >> "$WINDOWS"
  echo "$name: $description${note:+; it answered: $note}${status:+ ($status, exit $code)}" >> "$CAUSES"
  echo "cause $name: $description${note:+; it answered: $note} ($status, exit $code)"
}
# shellcheck disable=SC2329 # called through cause
set_trigger() {
  echo "$1" > "$TRIGGER"
}
# shellcheck disable=SC2329 # called through cause
send_agent_state() {
  local answer
  answer=$(hc send "$AGENT_T" -- working 2>&1)
  local code=$?
  sleep 0.5
  echo "hc send answered: $answer; hc reports the stand-in as $(status_of "$AGENT_T")"
  return "$code"
}
cause quiet "nothing is changed" true
cause agent-state "hc send makes the stand-in agent report working (idle before)" send_agent_state
cause terminal-label "hc label sets a label on a plain terminal" hc label "$PLAIN_T" probe=one
cause new-terminal "hc run --bg starts another plain terminal" hc run --bg --name extra -- sleep infinity
if [ -n "$P2" ]; then
  cause pane-name "pane.rename names the probe's pane $P2" app_do pane.rename "{\"pane\":\"$P2\",\"name\":\"renamed\"}"
else
  echo "pane-name: skipped, no pane for the panes() copy was opened" >> "$CAUSES"
fi
if [ -n "$P1" ]; then
  app_do pane.focus "{\"pane\":\"$P0\"}" > /dev/null 2>&1
  cause pane-focus "pane.focus moves the focus from the driver's pane $P0 to pane $P1" app_do pane.focus "{\"pane\":\"$P1\"}"
else
  echo "pane-focus: skipped, no second pane was opened" >> "$CAUSES"
fi
cause space-name "space.rename renames the shown space" app_do space.rename '{"name":"proof-renamed"}'
cause shared-write "the driver copy calls setShared after the trigger file changed" set_trigger 1
sleep 1
  return 0
}
unit "Q3: which readings re-render a mod's root" --needs "the app starts with the Workspaces layout and the probe mod" question_readings

question_counts() {

# --- Q3's counts: per window, each copy's renders (the `stamps` it logged) from the cause to the end of the window.
Q3_MATRIX=$(node -e '
  const fs = require("fs");
  const recs = fs.readFileSync(process.argv[1], "utf8").split("\n").filter(Boolean).flatMap((l) => { try { return [JSON.parse(l)]; } catch (e) { return []; } });
  const windows = fs.readFileSync(process.argv[2], "utf8").split("\n").filter(Boolean).map((l) => { const [name, from, to, status] = l.split(" "); return { name, from: Number(from), to: Number(to), failed: status === "failed" }; });
  const copies = recs.filter((r) => r.what === "init" && r.role === "reading" && !r.driver).map((r) => ({ copy: r.copy, reading: r.reading }));
  // A reading may have more than one copy only if a pane was opened twice; the counts are summed per reading.
  const readings = [...new Set(copies.map((c) => c.reading))];
  const rendersIn = (reading, from, to) => recs.filter((r) => r.what === "renders" && copies.some((c) => c.copy === r.copy && c.reading === reading)).flatMap((r) => r.stamps).filter((t) => t >= from && t < to).length;
  const digestAt = (reading, at) => { const r = recs.filter((x) => x.what === "renders" && copies.some((c) => c.copy === x.copy && c.reading === reading) && x.at <= at).slice(-1)[0]; return r ? r.digest : "none"; };
  const rows = windows.map((w) => ({ name: w.name, failed: w.failed, counts: Object.fromEntries(readings.map((r) => [r, rendersIn(r, w.from, w.to)])), newValue: Object.fromEntries(readings.map((r) => [r, digestAt(r, w.from) !== digestAt(r, w.to + 600)])) }));
  const quiet = rows.find((r) => r.name === "quiet");
  const mark = (row) => (row.failed ? " [its command answered an error]" : "");
  const matrix = rows.map((row) => row.name + mark(row) + ": " + readings.map((r) => r + " " + row.counts[r] + (row.newValue[r] ? "*" : "")).join(", ")).join(" | ");
  // A reading is credited with a re-render in a window only for the renders the reads-nothing copy did not also make there: a
  // change that re-renders every mod (a setShared write, a space rename) shows in that copy too. The reads-nothing copy itself is
  // compared with its own quiet window.
  const per = readings.map((reading) => {
    const own = reading === "none";
    const against = (row) => (own ? (quiet ? quiet.counts.none : 0) : (row.counts.none ?? 0));
    const causes = rows.filter((row) => row.name !== "quiet");
    const by = causes.filter((row) => row.counts[reading] > against(row)).map((row) => row.name + " (" + row.counts[reading] + " against " + against(row) + ")" + mark(row));
    const not = causes.filter((row) => row.counts[reading] <= against(row)).map((row) => row.name + mark(row));
    const label = own ? "a copy that reads nothing (against its own quiet window)" : reading + "() (against the reads-nothing copy in the same window)";
    return label + " " + (by.length ? "re-rendered its root after " + by.join(", ") : "re-rendered its root after no cause") + (not.length ? "; it did not after " + not.join(", ") : "");
  });
  console.log(JSON.stringify({ line: per.join(" | "), matrix, quiet: quiet ? readings.map((r) => r + " " + quiet.counts[r]).join(", ") : "no quiet window", readings: readings.length, hasBaseline: readings.includes("none") && Boolean(quiet) && recs.some((r) => r.what === "renders" && r.stamps.length > 0 && copies.some((c) => c.copy === r.copy && c.reading === "none")) }));
' "$PROBE_LOG" "$WINDOWS" 2> /dev/null || echo '{}')
Q3_LINE=$(node -p 'JSON.parse(process.argv[1]).line ?? ""' "$Q3_MATRIX" 2> /dev/null)
Q3_DETAIL=$(node -p 'const d = JSON.parse(process.argv[1]); d.matrix ? "quiet window " + d.quiet + " | counts per window (renders in " + process.argv[2] + " s, * where the last render read a new value): " + d.matrix : ""' "$Q3_MATRIX" "$CAUSE_SECONDS" 2> /dev/null)
Q3_BASELINE=$(node -p 'JSON.parse(process.argv[1]).hasBaseline === true ? "yes" : "no"' "$Q3_MATRIX" 2> /dev/null || echo no)
if [ -n "$Q3_LINE" ] && [ "$Q3_BASELINE" = yes ]; then
  ANSWERS+="Q3: $Q3_LINE; $Q3_DETAIL; causes: $(one_line < "$CAUSES")"$'\n'
  VERDICTS+="Q3=yes "
  echo "Q3: $Q3_LINE"
  echo "Q3 matrix: $Q3_DETAIL"
elif [ -n "$Q3_LINE" ]; then
  Q3_REASON="no copy that reads nothing logged its init and drew at least once (no render of it is in the log), so the other counts have no baseline to be compared with; counts per window: $Q3_DETAIL"
  ANSWERS+="Q3: $Q3_REASON"$'\n'
  VERDICTS+="Q3=no "
  echo "Q3: $Q3_REASON"
else
  ANSWERS+="Q3: the probe's records could not be read into counts"$'\n'
  VERDICTS+="Q3=no "
  echo "Q3: the probe's records could not be read into counts"
fi
app_do tab.close "{\"id\":\"$READINGS_TAB\"}" > /dev/null 2>&1
  return 0
}
unit "Q3's counts: each copy's renders per window" --needs "Q3: which readings re-render a mod's root" question_counts

question_hidden() {

# --- Q5: a copy in a tab that is hidden by opening another tab, then shown again.
echo "=== Q5: a copy in a hidden tab"
open_tab hidden '{"role":"hidden"}' || harness_fails "the hidden-copy tab was not shown"
HIDDEN_TAB=$TAB
wait_for "the hidden copy to start" 30 grep -q '"role":"hidden","what":"init"' "$PROBE_LOG" || harness_fails "the hidden copy never logged init"
sleep 2
OPEN_AT=$(now_ms)
open_tab away '{"role":"idle"}' || harness_fails "the tab that hides the copy was not shown"
AWAY_TAB=$TAB
HIDE_AT=$(now_ms)
# keep_hidden <seconds> <tab>: for that long, checks every 0.5 s (and once more at the end) that the window still shows <tab>, and
# sets STAYED_HIDDEN to no on any miss.
keep_hidden() {
  local until=$(($(now_ms) + $1 * 1000))
  STAYED_HIDDEN=yes
  while [ "$(now_ms)" -lt "$until" ]; do
    status_is "s.tab === \"$2\"" || STAYED_HIDDEN=no
    sleep 0.5
  done
  status_is "s.tab === \"$2\"" || STAYED_HIDDEN=no
}
keep_hidden "$HIDDEN_SECONDS" "$AWAY_TAB"
BACK_AT=$(now_ms)
shot hidden "the tab that hides the copy"
SELECT_AT=$(now_ms)
app_do tab.select "{\"id\":\"$HIDDEN_TAB\"}" > /dev/null 2>&1
wait_for "the hidden copy's tab to be shown again" 10 status_is "s.tab === \"$HIDDEN_TAB\"" || echo "the hidden copy's tab was not shown again"
SHOWN_AT=$(now_ms)
sleep 2
END_AT=$(now_ms)
sleep 1
Q5_JSON=$(log_node '
  const [openAt, hideAt, backAt, selectAt, shownAt, endAt] = A.slice(0, 6).map(Number);
  const own = recs.find((r) => r.what === "init" && r.role === "hidden");
  if (!own) return JSON.stringify({ ok: false, line: "the probe logged no init record for the hidden copy" });
  const mine = recs.filter((r) => r.what === "renders" && r.copy === own.copy);
  const stamps = mine.flatMap((r) => r.stamps);
  const notifies = mine.flatMap((r) => r.notifies ?? []);
  const within = (list, from, to) => list.filter((t) => t >= from && t < to);
  const before = within(stamps, openAt - 2000, openAt).length;
  const hiddenNotifies = within(notifies, hideAt, backAt).length;
  const hiddenRenders = within(stamps, hideAt, backAt);
  const after = stamps.filter((t) => t >= selectAt);
  const first = after.length ? after[0] - selectAt : null;
  const shownRenders = within(stamps, shownAt, endAt).length;
  const problems = [];
  if (A[6] !== "yes") problems.push("the window was not on the other tab at every check across the hidden time");
  if (before === 0) problems.push("the copy drew nothing in the 2 s before its tab was hidden");
  if (hiddenNotifies === 0) problems.push("its timer ran no callback while it was hidden");
  const ran = hiddenRenders.length
    ? "render ran " + hiddenRenders.length + " times while it was hidden (the first " + (hiddenRenders[0] - hideAt) + " ms after the other tab was shown)"
    : "render did not run while it was hidden";
  const line = "a copy in a hidden tab, notifying itself from its own timer every 100 ms: it drew " + before + " times in the 2 s before it was hidden; in the " + Math.round((backAt - hideAt) / 100) / 10 + " s it was hidden its timer called notify " + hiddenNotifies + " times and " + ran + "; after its tab was selected again the first render came " + (first === null ? "never within the next 2 s" : first + " ms after the select command") + ", and " + shownRenders + " renders ran in the 2 s after the select was confirmed; the " + (hideAt - openAt) + " ms between opening the other tab and its confirmed status and the " + (shownAt - selectAt) + " ms between the select and its confirmed status are in neither window" + (problems.length ? "; the measure did not hold: " + problems.join(", ") : "");
  return JSON.stringify({ ok: problems.length === 0, line });
' "$OPEN_AT" "$HIDE_AT" "$BACK_AT" "$SELECT_AT" "$SHOWN_AT" "$END_AT" "$STAYED_HIDDEN" 2> /dev/null || echo '{}')
Q5_LINE=$(node -p 'JSON.parse(process.argv[1]).line ?? ""' "$Q5_JSON" 2> /dev/null)
Q5_OK=$(node -p 'JSON.parse(process.argv[1]).ok === true ? "yes" : "no"' "$Q5_JSON" 2> /dev/null || echo no)
[ -n "$Q5_LINE" ] || Q5_LINE="the probe's records could not be read into counts"
echo "Q5: $Q5_LINE"
ANSWERS+="Q5: $Q5_LINE"$'\n'
VERDICTS+="Q5=$Q5_OK "
app_do tab.close "{\"id\":\"$AWAY_TAB\"}" > /dev/null 2>&1
app_do tab.close "{\"id\":\"$HIDDEN_TAB\"}" > /dev/null 2>&1
  return 0
}
unit "Q5: a copy in a hidden tab" --needs "the app starts with the Workspaces layout and the probe mod" question_hidden


echo "=== end"
if status_is 's.errors.length === 0'; then echo "window: no errors at the end"; else echo "window: errors at the end: $($H status | tr -d '\n ' | cut -c1-400)"; fi
# The summary prints the lines kept above, never the log, which tee is still writing.
echo "=== answers"
printf '%s' "$ANSWERS"
echo "verdicts: $VERDICTS"
echo "log: $OUT/loop-proof.log, probe records: $OUT/probe.log, shots: $SHOTS"
report_end
