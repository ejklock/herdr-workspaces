#!/bin/bash
# Inside the container: finds out, in Herdr 0.1.21 with hc 0.1.23 (herdr-core), whether two copies of one mod share module
# state at once, and whether a layout block that names a mod with a prop and no size runs that mod's view and its own timer
# with no pane of the mod open. It installs this checkout's Workspaces layout with one extra block at the end of the root's
# children, `{"id":"probe-host","type":"block","content":{"mod":"host-probe","props":{"role":"host"}},"size":{"px":0}}`, and
# the probe mod (host-probe/) into a scratch app home, starts the app, and prints one `Qn:` line per question from the
# probe's own log:
#   Q1  the block's copy starts with `props().role === "host"` and its view-owned timer (every 250 ms) ticks for 60 s with no
#       other copy open: ticks per 10 s. When `px: 0` starts no copy at all within HOST_WAIT seconds, the app is restarted with
#       `px: 1` and the line says so.
#   Q2  two pane copies opened at once (`pane.split` of the probe twice) see each other's entry in the module's list and the
#       same load-time object, and the block's copy sees both.
#   Q3  after both pane copies close, the block's copy still ticks for 30 s.
#   Q4  after a new space and then a new tab are opened and focused, the block's copy still ticks (10 s after each).
#   Q5  whether `localStorage` is shared between the copies: the keys each copy lists after the others wrote theirs.
#   Q6  whether the block takes any visible space: the pixels of the block's colour (magenta) in a shot with the block alone
#       and in one after Q4, and the sizes its view reported.
# Shots go to /out/host-probe/shots, the probe's records to /out/host-probe/probe.log. What Herdr does is the answer: the run
# fails only when the harness's own setup breaks (no X display, the layout does not install or load, the app does not
# start, no space opens, a command that must give an id gives none). Run it under `dbus-run-session` (run.sh does).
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
OUT=/out/host-probe
SHOTS=$OUT/shots
PROBE_LOG=/tmp/host-probe.log
PROBE_MOD=host-probe
# The probe ticks every 250 ms, 40 times in 10 s; a window counts as ticking at the fraction of that below.
THRESH=20
export THRESH
# Seconds a copy of the block gets to start after the layout loads, and the windows the questions watch.
HOST_WAIT=25
Q1_SECONDS=60
Q3_SECONDS=30
Q4_SECONDS=10
# The colour the block's view is painted with (host-probe/main.js); more pixels of it than SEEN means the block shows.
HOST_COLOR=ff00ff
SEEN=20
rm -rf "$OUT"; mkdir -p "$SHOTS" "$XDG_RUNTIME_DIR" "$HERDR_APP_HOME"; chmod 700 "$XDG_RUNTIME_DIR"
: > "$PROBE_LOG"
exec > >(tee "$OUT/host-probe.log") 2>&1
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

# try <command> [json]: runs an app command, logs the call and what it answered; leaves the answer in $ANSWER and sets
# $REFUSED to 1 when the command exited non-zero.
try() {
  if ANSWER=$(app_do "$@" 2>&1); then REFUSED=0; else REFUSED=1; fi
  echo "  do $*: exit $REFUSED, answer: $(echo "$ANSWER" | tr '\n' ' ' | tr -s ' ')"
}

# now_ms: the time in milliseconds since the epoch (the probe stamps its records with the same clock).
now_ms() {
  echo $(($(date +%s%N) / 1000000))
}

# sleep_until <ms>: waits until the clock reaches that time in milliseconds.
sleep_until() {
  local left=$(($1 - $(now_ms)))
  [ "$left" -gt 0 ] && sleep "$((left / 1000)).$(printf '%03d' $((left % 1000)))"
  return 0
}

# log_node <js> [args...]: runs the JavaScript statements over the probe's records (`recs`, in the order logged) with `A`
# holding the arguments, and prints what they return. `ticks(copy, from, to)` counts a copy's ticks in a window of
# milliseconds, `buckets(copy, from, n)` counts them in n windows of 10 s, `lastOf(what, copy)` is a copy's newest record of
# that kind and `lastAfter(what, copy, at)` its newest one at or after a time.
log_node() {
  node -e '
    const fs = require("fs");
    const recs = fs.readFileSync(process.argv[1], "utf8").split("\n").filter(Boolean).flatMap((l) => { try { return [JSON.parse(l)]; } catch (e) { return []; } });
    const A = process.argv.slice(3);
    const THRESH = Number(process.env.THRESH);
    const ticks = (c, from, to) => recs.filter((r) => r.what === "tick" && r.copy === c && r.at >= from && r.at < to).length;
    const buckets = (c, from, n) => Array.from({ length: n }, (_, i) => ticks(c, from + i * 10000, from + (i + 1) * 10000));
    const lastOf = (what, c) => recs.filter((r) => r.what === what && r.copy === c).slice(-1)[0];
    const lastAfter = (what, c, at) => recs.filter((r) => r.what === what && r.copy === c && r.at >= at).slice(-1)[0];
    console.log(eval("(() => {" + process.argv[2] + "})()"));
  ' "$PROBE_LOG" "$1" "${@:2}"
}

# answer <Qn> <js> [args...]: the JavaScript statements return {ok, summary}; prints the question's line, which is also kept
# in ANSWERS (called directly, never in a subshell), and the yes or no in VERDICTS.
ANSWERS=""
VERDICTS=""
answer() {
  local out ok summary
  out=$(log_node "const r = (() => {$2})(); return (r.ok ? \"yes\" : \"no\") + \"\\n\" + r.summary;" "${@:3}")
  ok=${out%%$'\n'*}
  summary=${out#*$'\n'}
  [ -n "$ok" ] || { ok=no; summary="the probe's records could not be read"; }
  echo "$1: $summary"
  ANSWERS+="$1: $summary"$'\n'
  VERDICTS+="$1=$ok "
}

# shot <name> <what it shows>: saves a shot of the window once no dialog covers it.
shot() {
  wait_for "no dialog over the window" 10 status_is 's.overlays.length === 0'
  sleep 0.5
  $H shot "$SHOTS/$1.png" > /dev/null
  echo "shot: $SHOTS/$1.png ($2)"
}

# pixels_of <shot> <hex colour>: how many pixels of the shot are that colour.
pixels_of() {
  convert "$1" -colorspace sRGB -fuzz 8% -fill black +opaque "#$2" -fill white -opaque "#$2" -colorspace Gray -format '%[fx:round(mean*w*h)]' info: 2> /dev/null || echo 0
}

# window_errors: the errors the window's status lists, as JSON.
window_errors() {
  $H status | node -e 'console.log(JSON.stringify(JSON.parse(require("fs").readFileSync(0, "utf8")).errors))'
}

# host_copy: the id of the copy the layout block started, when it did.
host_copy() {
  log_node 'const r = recs.find((x) => x.what === "init" && x.role === "host"); return r ? r.copy : "";'
}
# Each section below is a check of the run's report, run in order.
export REPORT_SHOT_DIR=$SHOTS
report_shot() { "$H" shot "$1"; }
report_start host-probe
bring_up_app() {

# --- The app, as in effect-proof.sh: a scratch app home, the Workspaces layout and the probe mod.
Xvfb :99 -screen 0 1600x1000x24 > /tmp/xvfb.log 2>&1 &
wait_for "the X display" 30 xdotool getdisplaygeometry || harness_fails "no X display"
sh /repo/bin/install --without editor --without agents --without browser "$HERDR_APP_HOME" > /dev/null || harness_fails "the layout did not install"
mkdir -p "$APP_HOME/mods/$PROBE_MOD"
cp /agents/host-probe/main.js /agents/host-probe/mod.json "$APP_HOME/mods/$PROBE_MOD/"
node -e '
  const fs = require("fs"), file = process.argv[1];
  const shared = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : {};
  fs.writeFileSync(file, JSON.stringify({ ...shared, "frame.welcomed": "skipped" }));
' "$HERDR_APP_HOME/shared.json"
timeout 30 python3 /agents/atspi.py enable

# add_host_block <px>: puts the host block at the end of the root's children in the scratch app home's layout (the
# checkout's own layout file is not touched); a block of the same id from an earlier call is replaced.
add_host_block() {
  node -e '
    const fs = require("fs"), file = process.argv[1];
    const layout = JSON.parse(fs.readFileSync(file, "utf8"));
    layout.children = layout.children.filter((c) => c.id !== "probe-host");
    layout.children.push({ id: "probe-host", type: "block", content: { mod: "host-probe", props: { role: "host" } }, size: { px: Number(process.argv[2]) } });
    fs.writeFileSync(file, JSON.stringify(layout, null, 2));
  ' "$APP_HOME/layouts/Workspaces.json" "$1" || harness_fails "the host block was not added to the layout"
}

APP_PID=""
# start_app: starts the app, switches to the Workspaces layout and makes sure a space with a terminal is open.
start_app() {
  setsid nohup "$H" > /tmp/app.log 2>&1 &
  APP_PID=$!
  wait_for "the app window" 60 "$H" status || harness_fails "the app did not start"
  wait_for "a window with no dialog" 30 status_is 's.overlays.length === 0' || harness_fails "a dialog covers the window"
  local window
  window=$(xdotool search --onlyvisible --name Herdr | head -1)
  xdotool windowsize "$window" 1440 900
  app_do layout.switch '{"name":"Workspaces"}' > /dev/null
  wait_for "the Workspaces layout" 30 status_is 's.layout === "Workspaces" && s.errors.length === 0' || { $H status >&2; harness_fails "the layout with the host block did not load"; }
  if status_is 's.space === null'; then
    app_do space.new '{"name":"proof","argv":["bash","-c","exec sleep infinity"]}' > /dev/null
    wait_for "the proof space" 30 status_is 's.space !== null' || harness_fails "no space"
  fi
}

HOST_PX=0
add_host_block "$HOST_PX"
start_app
echo "app: Herdr $V, $(hc --version), app folder $APP_HOME, host block px $HOST_PX"
HOST_NOTE=""
if ! wait_for "a copy of the host block (px $HOST_PX)" "$HOST_WAIT" grep -q '"what":"init".*"role":"host"' "$PROBE_LOG"; then
  echo "px $HOST_PX started no copy of the host block in ${HOST_WAIT}s (window errors: $(window_errors)); the records so far: $(wc -l < "$PROBE_LOG") lines"
  cp "$PROBE_LOG" "$OUT/probe-px0.log"; cp /tmp/app.log "$OUT/app-px0.log"
  kill "$APP_PID" 2> /dev/null; wait_for "the app to stop" 30 bash -c "! $H status"
  : > "$PROBE_LOG"
  HOST_PX=1
  HOST_NOTE="px 0 started no copy within ${HOST_WAIT}s (its records: $OUT/probe-px0.log), so this answer is from a block of px 1. "
  add_host_block "$HOST_PX"
  start_app
  echo "app: restarted with host block px $HOST_PX"
  wait_for "a copy of the host block (px $HOST_PX)" "$HOST_WAIT" grep -q '"what":"init".*"role":"host"' "$PROBE_LOG" || echo "px $HOST_PX started no copy of the host block either"
fi
HOST=$(host_copy)
echo "host block copy: ${HOST:-none}; window errors: $(window_errors)"
  return 0
}
setup "the layout with the host block and the probe mod install, and the app starts" bring_up_app
check_installed_mods "$HERDR_APP_HOME" "the layout with the host block and the probe mod install, and the app starts"

question_alone() {

# --- Q1, and the shot of the block alone.
echo "=== Q1: the host block alone"
if [ -n "$HOST" ]; then
  Q1_FROM=$(log_node 'return recs.find((r) => r.what === "init" && r.role === "host").at;')
  sleep_until $((Q1_FROM + 5000))
  shot q6-host-block-alone "the proof space with the host block's copy running and no pane copy open"
  sleep_until $((Q1_FROM + Q1_SECONDS * 1000 + 1500))
  answer Q1 '
    const [host, px, note] = A;
    const init = recs.find((r) => r.what === "init" && r.copy === host);
    const from = init.at;
    const b = buckets(host, from, 6);
    const others = recs.filter((r) => r.what === "init" && r.copy !== host && r.at >= from && r.at < from + 60000).length;
    const ok = init.role === "host" && b.every((n) => n >= THRESH) && others === 0;
    return { ok, summary: note + "host copy " + host + " started with props().role === " + JSON.stringify(init.role) + " (props() " + JSON.stringify(init.props) + ", constructor props " + JSON.stringify(init.viewProps) + ", block px " + px + "), n=" + init.n + "; its view-owned timer ticked per 10 s over 60 s with no other copy open: " + b.join(", ") + " (a tick every 250 ms is 40 per 10 s; ticking means at least " + THRESH + " in each); other copies started in that time: " + others };
  ' "$HOST" "$HOST_PX" "$HOST_NOTE"
else
  shot q6-host-block-alone "the proof space with no host copy running"
  ANSWERS+="Q1: ${HOST_NOTE}no: no copy of the host block started with px $HOST_PX in ${HOST_WAIT}s; the probe's log holds $(wc -l < "$PROBE_LOG") lines"$'\n'
  VERDICTS+="Q1=no "
  echo "Q1: no host copy"
fi
ALONE_PIXELS=$(pixels_of "$SHOTS/q6-host-block-alone.png" "$HOST_COLOR")
  return 0
}
unit "Q1: the host block alone runs its view and its timer" --needs "the layout with the host block and the probe mod install, and the app starts" question_alone

question_two_copies() {

# --- Q2: two pane copies at once.
echo "=== Q2: two pane copies at once"
BASE_PANES=$(log_node 'const s = recs.filter((r) => r.what === "state").slice(-1)[0]; return s ? s.panes.filter((p) => p.mod === "host-probe").map((p) => p.pane).join(" ") : "";')
PANE_INITS_BEFORE=$(log_node 'return recs.filter((r) => r.what === "init" && r.role !== "host").length;')
try pane.split "{\"direction\":\"right\",\"mod\":\"$PROBE_MOD\",\"props\":{\"role\":\"pane\"}}"
SPLIT1=$ANSWER
wait_for "the first pane copy" 20 bash -c "[ \"\$(grep -c '\"what\":\"init\".*\"role\":\"pane\"' $PROBE_LOG)\" -gt $PANE_INITS_BEFORE ]" || echo "no pane copy started after the first pane.split (answer: $SPLIT1)"
try pane.split "{\"direction\":\"down\",\"mod\":\"$PROBE_MOD\",\"props\":{\"role\":\"pane\"}}"
SPLIT2=$ANSWER
wait_for "the second pane copy" 20 bash -c "[ \"\$(grep -c '\"what\":\"init\".*\"role\":\"pane\"' $PROBE_LOG)\" -gt $((PANE_INITS_BEFORE + 1)) ]" || echo "no second pane copy started after the second pane.split (answer: $SPLIT2)"
# Every copy writes a storage record every 20 ticks (5 s), so the wait lets each one list the others' keys.
sleep 7
shot q2-two-panes "two pane copies open beside the terminal (cyan), the host block's copy running"
answer Q2 '
  const [host, before] = A;
  const inits = recs.filter((r) => r.what === "init" && r.copy !== host).slice(Number(before));
  if (inits.length < 2) return { ok: false, summary: "only " + inits.length + " pane copy started after two pane.split calls, so the copies could not be compared" };
  const [p1, p2] = inits;
  const upAt = p2.at;
  const view = (c) => { const t = lastAfter("tick", c, upAt); return t ? { live: t.live, same: t.sameObject } : null; };
  const sees = (v, ids) => v !== null && ids.every((id) => v.live.indexOf(id) >= 0);
  const v1 = view(p1.copy), v2 = view(p2.copy), vh = host ? view(host) : null;
  const hostId = host ? [host] : [];
  const p1Sees = sees(v1, [p2.copy].concat(hostId)), p2Sees = sees(v2, [p1.copy].concat(hostId));
  const hostSees = host ? sees(vh, [p1.copy, p2.copy]) : null;
  const same = [v1, v2, vh].filter((v) => v !== null).every((v) => v.same);
  const tokens = [host ? recs.find((r) => r.what === "init" && r.copy === host).token : null, p1.token, p2.token].filter((t) => t !== null);
  const loads = recs.filter((r) => r.what === "load").length;
  const show = (v) => v === null ? "no tick" : "[" + v.live.join(" ") + "], same load-time object: " + (v.same ? "yes" : "no");
  const ok = p1Sees && p2Sees && same && hostSees !== false;
  return { ok, summary: "pane copy " + p1.copy + " (n=" + p1.n + ", saw [" + p1.seen.join(" ") + "] at init) lists " + show(v1) + " and sees " + p2.copy + (p1Sees ? ": yes" : ": no") + "; pane copy " + p2.copy + " (n=" + p2.n + ", saw [" + p2.seen.join(" ") + "] at init, same object at init: " + (p2.sameObject ? "yes" : "no") + ") lists " + show(v2) + " and sees " + p1.copy + (p2Sees ? ": yes" : ": no") + "; host copy " + (host || "none") + " lists " + show(vh) + (hostSees === null ? "" : " and sees both: " + (hostSees ? "yes" : "no")) + "; the module was evaluated " + loads + " time(s), its token per copy: " + tokens.join(" ") + " (" + (tokens.every((t) => t === tokens[0]) ? "one token" : "different tokens") + ")" };
' "$HOST" "$PANE_INITS_BEFORE"
  return 0
}
unit "Q2: two pane copies run at once" --needs "the layout with the host block and the probe mod install, and the app starts" question_two_copies

question_copies_close() {

# --- Q3: both pane copies close.
echo "=== Q3: after both pane copies close"
PANES_TO_CLOSE=$(BASE="$BASE_PANES" log_node 'const base = process.env.BASE.split(" "); const s = recs.filter((r) => r.what === "state").slice(-1)[0]; return s ? s.panes.filter((p) => p.mod === "host-probe" && base.indexOf(p.pane) < 0).map((p) => p.pane).join(" ") : "";')
echo "panes of the probe to close: ${PANES_TO_CLOSE:-none}"
for pane in $PANES_TO_CLOSE; do
  try pane.close "{\"pane\":\"$pane\"}"
done
Q3_FROM=$(now_ms)
if [ -n "$HOST" ]; then
  sleep_until $((Q3_FROM + Q3_SECONDS * 1000 + 1500))
  answer Q3 '
    const [host, from, closed] = A;
    const f = Number(from);
    const b = buckets(host, f, 3);
    const closes = recs.filter((r) => r.what === "close" && r.at >= f - 1000).map((r) => r.copy);
    const stray = recs.filter((r) => r.what === "tick" && r.copy !== host && r.at >= f + 2000).length;
    const t = lastOf("tick", host);
    const ok = b.every((n) => n >= THRESH);
    return { ok, summary: "after pane.close of " + (closed || "no pane") + ", host copy " + host + " ticked per 10 s over 30 s: " + b.join(", ") + " (ticking means at least " + THRESH + " in each); close records of copies: " + (closes.join(" ") || "none") + "; ticks of other copies from 2 s after: " + stray + "; the last tick of the host copy lists [" + t.live.join(" ") + "]" };
  ' "$HOST" "$Q3_FROM" "$PANES_TO_CLOSE"
else
  ANSWERS+="Q3: no: no host copy ran, so none ticked"$'\n'
  VERDICTS+="Q3=no "
  echo "Q3: no host copy"
fi
  return 0
}
unit "Q3: the host block after both pane copies close" --needs "Q2: two pane copies run at once" question_copies_close

question_new_space() {

# --- Q4: a new space, then a new tab, each focused.
echo "=== Q4: a new space and a new tab"
SPACE_BEFORE=$($H status | field space)
try space.new '{"name":"second","argv":["bash","-c","exec sleep infinity"],"focus":true}'
wait_for "the new space to be focused" 20 status_is "s.space !== \"$SPACE_BEFORE\"" || echo "the focused space is still $SPACE_BEFORE after space.new"
SPACE_NOW=$($H status | field space)
Q4_SPACE_FROM=$(now_ms)
sleep_until $((Q4_SPACE_FROM + Q4_SECONDS * 1000 + 1000))
TAB_BEFORE=$($H status | field tab)
try tab.new '{"name":"third","argv":["bash","-c","exec sleep infinity"],"focus":true}'
TAB_NEW=$(echo "$ANSWER" | field tab)
[ -n "$TAB_NEW" ] && app_do tab.select "{\"id\":\"$TAB_NEW\"}" > /dev/null 2>&1
wait_for "the new tab to be focused" 20 status_is "s.tab !== \"$TAB_BEFORE\"" || echo "the focused tab is still $TAB_BEFORE after tab.new"
TAB_NOW=$($H status | field tab)
Q4_TAB_FROM=$(now_ms)
sleep_until $((Q4_TAB_FROM + Q4_SECONDS * 1000 + 1000))
shot q6-host-block-after-new-tab "the new tab of the new space focused, the host block's copy running"
if [ -n "$HOST" ]; then
  answer Q4 '
    const [host, spaceFrom, tabFrom, space, tab] = A;
    const s = buckets(host, Number(spaceFrom), 1)[0], t = buckets(host, Number(tabFrom), 1)[0];
    const ok = s >= THRESH && t >= THRESH;
    return { ok, summary: "host copy " + host + " ticked " + s + " times in the 10 s after a new space was focused (space " + space + ") and " + t + " times in the 10 s after a new tab was focused (tab " + tab + ") (ticking means at least " + THRESH + " in 10 s)" };
  ' "$HOST" "$Q4_SPACE_FROM" "$Q4_TAB_FROM" "$SPACE_NOW" "$TAB_NOW"
else
  ANSWERS+="Q4: no: no host copy ran, so none ticked"$'\n'
  VERDICTS+="Q4=no "
  echo "Q4: no host copy"
fi
  return 0
}
unit "Q4: a new space and a new tab, each focused" --needs "the layout with the host block and the probe mod install, and the app starts" question_new_space

question_local_storage() {

# --- Q5: whether localStorage is shared between the copies.
echo "=== Q5: localStorage"
answer Q5 '
  const inits = recs.filter((r) => r.what === "init");
  const label = (i) => i.copy + " (" + i.role + ")";
  const pairs = [];
  inits.forEach((a) => inits.forEach((b) => {
    if (a.copy === b.copy) return;
    // The first record of a that was listed after b wrote its key (b init record, plus a margin), and what it listed.
    const s = recs.filter((r) => r.what === "storage" && r.copy === a.copy && r.at > b.at + 200)[0];
    pairs.push({ a, b, s });
  }));
  const seen = pairs.filter((p) => p.s !== undefined);
  const sees = (p) => p.s.keys.indexOf("host-probe." + p.b.copy) >= 0;
  const ok = seen.length > 0 && seen.every(sees);
  const lines = seen.map((p) => label(p.a) + " sees the key of " + label(p.b) + ": " + (sees(p) ? "yes" : "no"));
  const unchecked = pairs.filter((p) => p.s === undefined).length;
  return { ok, summary: (ok ? "shared between every pair of copies" : "not shared between every pair of copies") + " (each copy wrote host-probe.<its id> and host-probe.last-writer at init and listed its keys again every 5 s; a copy sees another when a listing taken after the other started holds the other key): " + lines.join("; ") + (unchecked ? "; pairs with no listing after the other started: " + unchecked : "") };
'
  return 0
}
unit "Q5: whether localStorage is shared between the copies" --needs "the layout with the host block and the probe mod install, and the app starts" question_local_storage

question_space() {

# --- Q6: whether the host block takes visible space.
echo "=== Q6: the host block's space"
AFTER_PIXELS=$(pixels_of "$SHOTS/q6-host-block-after-new-tab.png" "$HOST_COLOR")
if [ "${ALONE_PIXELS:-0}" -gt "$SEEN" ] || [ "${AFTER_PIXELS:-0}" -gt "$SEEN" ]; then Q6_VERDICT=yes; else Q6_VERDICT=no; fi
Q6_FACTS=$(log_node '
  const host = A[0];
  if (!host) return "no host copy ran";
  const sizes = recs.filter((r) => r.what === "size" && r.copy === host).map((r) => r.size);
  const t = lastOf("tick", host);
  return "the host copy reported sizes [" + (sizes.join(" ") || "none: its view never reported a size") + "] and had rendered " + (t ? t.renders : "?") + " time(s) at its last tick";
' "$HOST")
ANSWERS+="Q6: $Q6_VERDICT: with the block at px $HOST_PX its colour covers $ALONE_PIXELS px of the shot with no pane copy open ($SHOTS/q6-host-block-alone.png) and $AFTER_PIXELS px of the shot after the new tab ($SHOTS/q6-host-block-after-new-tab.png); more than $SEEN counts as visible; $Q6_FACTS"$'\n'
VERDICTS+="Q6=$Q6_VERDICT "
echo "Q6: $Q6_VERDICT"
  return 0
}
unit "Q6: whether the host block takes visible space" --needs "the layout with the host block and the probe mod install, and the app starts" question_space


echo "=== end"
echo "window errors: $(window_errors)"
# The summary prints the lines answer kept, never the log, which tee is still writing.
echo "=== answers"
printf '%s' "$ANSWERS"
echo "verdicts: $VERDICTS"
echo "log: $OUT/host-probe.log, probe records: $OUT/probe.log, shots: $SHOTS"
report_end
