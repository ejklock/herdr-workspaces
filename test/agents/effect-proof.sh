#!/bin/bash
# Inside the container: finds out, in Herdr 0.1.21 with hc 0.1.23 (herdr-core), whether Effect 4 runs inside a mod. It installs
# this checkout's Workspaces layout and the probe mod (effect-probe/, bundled on the host by effect-probe/build.sh from a small
# Effect program) into a scratch app home, starts the app, opens a tab whose pane is the probe, and prints one `Qn:` line for
# each question from the probe's own log:
#   Q1  the runtime (answered by a control mod with no Effect in it, so it is answered even when the bundle cannot load):
#       whether setTimeout, clearTimeout, setInterval, queueMicrotask, setImmediate, performance.now, structuredClone and
#       AbortController exist, whether a resolved Promise's reaction runs before the next frame, and whether the runtime lets
#       a program assign `toString` on an object, as Effect's own objects do when the bundle loads.
#   Q2  load: the bundle's size in bytes and gzipped, how many sites of Effect's files the build's shim rewrote, and the time
#       from the tab's creation to the probe's `init` record.
#   Q3  timers: whether `Effect.sleep("200 millis")` completes on Effect's own clock and the measured delay; when it does
#       not, once on a clock backed by the mod's `cx.sleep`.
#   Q4  retry: `Effect.retry` with `Schedule.exponential("50 millis")` on an effect that fails three times: tries and gaps.
#   Q5  interruption: a fiber sleeping 5 s, interrupted after 100 ms: whether it stops, its finalizer runs, and how long.
#   Q6  one at a time: a one-permit Semaphore around three tasks of 100 ms started together: whether they ever overlap.
#   Q7  Schema: decoding a transcript-like line, and a line missing `message`, with Effect's parse error text.
#   Q8  the drawn view: a line of text computed by an Effect is drawn into the probe's element; the shot shows it, and the
#       run counts the pixels of the colour the line sits on.
# Shots go to /out/effect/shots, the probe's records to /out/effect/probe.log. What Herdr does is the answer: the run fails
# only when the harness's own setup breaks (no bundle, no X display, the layout does not install or load, the app does not
# start, the control mod never reports) or the probe never reports `init`, after printing every answer it could give, with the
# load error the app logged. Run it under `dbus-run-session` (run.sh does).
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
OUT=/out/effect
SHOTS=$OUT/shots
PROBE_LOG=/tmp/effect-probe.log
PROBE_MOD=effect-probe
CONTROL_MOD=effect-control
BUNDLE=/agents/effect-probe/dist/main.js
# The colour the probe's result line sits on; the result is drawn when it covers more pixels of the shot than DRAWN.
RESULT_COLOR=ff00ff
DRAWN=2000
# Seconds the probe gets to answer every question: the questions wait at most 8 s each, and Q5 and Q6 take under 1 s.
JOB_SECONDS=120
rm -rf "$OUT"; mkdir -p "$SHOTS" "$XDG_RUNTIME_DIR" "$HERDR_APP_HOME"; chmod 700 "$XDG_RUNTIME_DIR"
: > "$PROBE_LOG"
exec > >(tee "$OUT/effect-proof.log") 2>&1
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

# one_line: the text on stdin on one line, its runs of blanks squeezed.
one_line() {
  tr '\n' ' ' | tr -s ' ' | sed 's/^ //; s/ $//'
}

# now_ms: the time in milliseconds since the epoch.
now_ms() {
  echo $(($(date +%s%N) / 1000000))
}

# record_node <what> <js>: runs the JavaScript expression over the last record of that kind (`r`) and prints it; nothing when
# the probe logged none.
record_node() {
  node -e '
    const fs = require("fs");
    const lines = fs.readFileSync(process.argv[1], "utf8").split("\n").filter((l) => l.includes("\"what\":\"" + process.argv[2] + "\""));
    if (lines.length === 0) process.exit(0);
    const r = JSON.parse(lines[lines.length - 1]);
    console.log(eval(process.argv[3]));
  ' "$PROBE_LOG" "$1" "$2"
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

# answer_line <Qn> <record kind>: prints the question's line, the probe's own summary of its record, or says it logged none;
# the line is also kept in ANSWERS (called directly, never in a subshell) and the record's yes/no in VERDICTS.
ANSWERS=""
VERDICTS=""
answer_line() {
  local summary ok
  summary=$(record_node "$2" 'r.summary')
  ok=$(record_node "$2" 'r.ok ? "yes" : "no"')
  if [ -z "$summary" ]; then
    summary="the probe logged no $2 record"
    ok=no
  fi
  ANSWERS+="$1: $summary"$'\n'
  VERDICTS+="$1=$ok "
}
# Each section below is a check of the run's report, run in order.
export REPORT_SHOT_DIR=$SHOTS
report_shot() { "$H" shot "$1"; }
report_start effect
check_bundle() {

# --- The bundle the host built.
[ -s "$BUNDLE" ] || harness_fails "no bundle at $BUNDLE; run.sh builds it on the host first"
BUNDLE_BYTES=$(wc -c < "$BUNDLE")
BUNDLE_GZIPPED=$(gzip -9 -c "$BUNDLE" | wc -c)
echo "bundle: $BUNDLE_BYTES bytes, $BUNDLE_GZIPPED bytes gzipped"
# The sites the build's shim rewrote in Effect's files (effect-probe/build.sh lists them, one per line), so an Effect upgrade
# can be judged by that number.
SHIM_SITES_FILE=/agents/effect-probe/dist/shim-sites.txt
SHIM_LINE=$(grep -m1 '^# sites the shim rewrote' "$SHIM_SITES_FILE" 2> /dev/null | sed 's/^# //')
cp "$SHIM_SITES_FILE" "$OUT/shim-sites.txt" 2> /dev/null
echo "build: ${SHIM_LINE:-no shim-sites.txt beside the bundle}"
  return 0
}
setup "the bundle the host built is in the container" check_bundle

start_app() {

# --- The app, as in image-proof.sh: a scratch app home, the Workspaces layout and the probe mod.
Xvfb :99 -screen 0 1600x1000x24 > /tmp/xvfb.log 2>&1 &
wait_for "the X display" 30 xdotool getdisplaygeometry || harness_fails "no X display"
sh /repo/bin/install --without editor --without agents --without browser "$HERDR_APP_HOME" > /dev/null || harness_fails "the layout did not install"
mkdir -p "$APP_HOME/mods/$PROBE_MOD"
cp "$BUNDLE" "$APP_HOME/mods/$PROBE_MOD/main.js"
cp /agents/effect-probe/mod.json "$APP_HOME/mods/$PROBE_MOD/"
# The control mod holds no Effect, so it loads when the probe cannot, and answers Q1: what the runtime offers, and whether it
# lets a program assign `toString` on an object (Effect's own objects do, at load).
mkdir -p "$APP_HOME/mods/$CONTROL_MOD"
cp /agents/effect-probe/mod.json "$APP_HOME/mods/$CONTROL_MOD/"
cat > "$APP_HOME/mods/$CONTROL_MOD/main.js" <<'CONTROL'
import { View, div } from "gpui-kit";
import { v_flex } from "gpui-base";
import { exec } from "herdr";

const LOG = "/tmp/effect-probe.log";

function log(what, data) {
  const line = JSON.stringify({ at: Date.now(), copy: "control", what, ...data });
  return exec("sh", ["-c", 'printf "%s\\n" "$1" >> "$2"', "sh", line, LOG]);
}

/** What a call that may throw did: "ok", or the message it threw. */
function outcome(call) {
  try {
    call();
    return "ok";
  } catch (error) {
    return String(error && error.message ? error.message : error);
  }
}

export default class EffectControl extends View {
  renders = 0;

  init() {
    const g = globalThis;
    const facts = {
      setTimeout: typeof g.setTimeout,
      clearTimeout: typeof g.clearTimeout,
      setInterval: typeof g.setInterval,
      queueMicrotask: typeof g.queueMicrotask,
      setImmediate: typeof g.setImmediate,
      "performance.now": typeof (g.performance && g.performance.now),
      structuredClone: typeof g.structuredClone,
      AbortController: typeof g.AbortController,
      AbortSignal: typeof g.AbortSignal,
      MessageChannel: typeof g.MessageChannel,
      process: typeof g.process,
    };
    // What calling a timer function does (a function that exists may still refuse the call).
    const calls = {
      "setTimeout(fn, 0)": outcome(() => g.clearTimeout && g.clearTimeout(g.setTimeout(() => {}, 0))),
      "setInterval(fn, 1000)": outcome(() => g.clearInterval && g.clearInterval(g.setInterval(() => {}, 1000))),
      "queueMicrotask(fn)": outcome(() => g.queueMicrotask(() => {})),
    };
    const toString = Object.getOwnPropertyDescriptor(Object.prototype, "toString");
    const objects = {
      "Object.prototype frozen": Object.isFrozen(Object.prototype),
      "Object.prototype.toString writable": Boolean(toString && toString.writable),
      "Array.prototype frozen": Object.isFrozen(Array.prototype),
      "Function.prototype frozen": Object.isFrozen(Function.prototype),
      "Object.assign of a toString onto an object": outcome(() => Object.assign(Object.create({}), { toString() { return "x"; } })),
      "assignment of a toString to an object": outcome(() => { const o = {}; o.toString = () => "x"; }),
      "defineProperty of a toString on an object": outcome(() => Object.defineProperty({}, "toString", { value: () => "x", writable: true, configurable: true })),
    };
    // Which standard prototypes and constructors the runtime froze, by their global names.
    const names = ["Object", "Function", "Array", "String", "Number", "Boolean", "Symbol", "BigInt", "Error", "EvalError", "RangeError", "ReferenceError", "SyntaxError", "TypeError", "URIError", "AggregateError", "Promise", "Map", "Set", "WeakMap", "WeakSet", "WeakRef", "RegExp", "Date", "ArrayBuffer", "DataView", "Int8Array", "Uint8Array", "Uint8ClampedArray", "Int16Array", "Uint16Array", "Int32Array", "Uint32Array", "Float32Array", "Float64Array", "BigInt64Array", "BigUint64Array", "FinalizationRegistry"];
    const typedArray = typeof Int8Array === "function" ? Object.getPrototypeOf(Int8Array) : null;
    const iterator = Object.getPrototypeOf(Object.getPrototypeOf([][Symbol.iterator]()));
    const intrinsics = {
      frozenPrototypes: names.filter((name) => g[name] && Object.isFrozen(g[name].prototype)),
      openPrototypes: names.filter((name) => g[name] && !Object.isFrozen(g[name].prototype)),
      absent: names.filter((name) => !g[name]),
      frozenConstructors: names.filter((name) => g[name] && Object.isFrozen(g[name])),
      frozenNamespaces: ["JSON", "Math", "Reflect"].filter((name) => g[name] && Object.isFrozen(g[name])),
      "%TypedArray% and its prototype frozen": Boolean(typedArray && Object.isFrozen(typedArray) && Object.isFrozen(typedArray.prototype)),
      "%IteratorPrototype% frozen": Object.isFrozen(iterator),
      "globalThis frozen": Object.isFrozen(g),
      "globalThis extensible": Object.isExtensible(g),
    };
    // The web and Node globals a library may reach, and which of them the runtime lacks.
    const candidates = ["TextEncoder", "TextDecoder", "URL", "URLSearchParams", "Event", "EventTarget", "CustomEvent", "fetch", "Headers", "Request", "Response", "FormData", "Blob", "File", "ReadableStream", "WritableStream", "TransformStream", "crypto", "atob", "btoa", "console", "Intl", "DOMException", "BroadcastChannel", "navigator", "window", "document", "self", "global", "WebAssembly", "Atomics", "SharedArrayBuffer", "Iterator", "DisposableStack", "AsyncDisposableStack", "Buffer", "performance", "requestAnimationFrame", "cancelAnimationFrame", "scheduler", "Worker", "WeakRef", "FinalizationRegistry"];
    intrinsics.absentGlobals = candidates.filter((name) => typeof g[name] === "undefined");
    intrinsics["Symbol.dispose and Symbol.asyncDispose"] = `${typeof Symbol.dispose} ${typeof Symbol.asyncDispose}`;
    const rendersBefore = this.renders;
    const queuedAt = Date.now();
    // A Promise reaction queued here runs after init returns; rendersBetween says whether a frame was drawn before it.
    void Promise.resolve().then(() => {
      const promiseMs = Date.now() - queuedAt;
      const rendersBetween = this.renders - rendersBefore;
      const summary = Object.entries(facts).map(([name, type]) => `${name} ${type}`).join(", ")
        + `; calls: ${Object.entries(calls).map(([name, value]) => `${name}: ${value}`).join(", ")}`
        + `; a resolved Promise's reaction ran ${promiseMs} ms after it was queued, with ${rendersBetween} frame(s) drawn in between`
        + `; objects: ${Object.entries(objects).map(([name, value]) => `${name}: ${value}`).join(", ")}`
        + `; frozen: ${Object.entries(intrinsics).map(([name, value]) => `${name}: ${Array.isArray(value) ? value.join(" ") || "none" : value}`).join("; ")}`;
      void log("q1", { ok: calls["setTimeout(fn, 0)"] === "ok", summary, facts, calls, objects, intrinsics, promiseMs, rendersBetween });
    });
  }

  render() {
    this.renders += 1;
    return v_flex().id("effect-control").size_full().p(8).child(div().text_size(11).child("effect control"));
  }
}
CONTROL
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

# open_tab <name> <mod>: a tab whose only pane is that mod; selects it and waits until it is shown.
open_tab() {
  local answer tab
  answer=$(app_do tab.new "{\"name\":\"$1\",\"mod\":\"$2\",\"props\":{}}" 2>&1)
  tab=$(echo "$answer" | field tab)
  [ -n "$tab" ] || harness_fails "tab.new answered no tab: $answer"
  app_do tab.select "{\"id\":\"$tab\"}" > /dev/null 2>&1
  wait_for "the tab to be shown" 10 status_is "s.tab === \"$tab\""
}
  return 0
}
setup "the app starts with the Workspaces layout, the control mod and the probe mod" start_app
check_installed_mods "$HERDR_APP_HOME" "the app starts with the Workspaces layout, the control mod and the probe mod"

control_mod() {

# --- Q1, from the control mod, which holds no Effect: the harness works when it answers.
echo "=== the control mod"
open_tab control "$CONTROL_MOD"
wait_for "the control mod to answer" 30 grep -q '"what":"q1"' "$PROBE_LOG" || harness_fails "the control mod never logged q1; the app's log ends: $(tail -3 /tmp/app.log | tr '\n' ' ')"
  return 0
}
unit "the control mod, which holds no Effect, answers" --needs "the app starts with the Workspaces layout, the control mod and the probe mod" control_mod

probe_tab() {

# --- The probe's tab, and its answers.
echo "=== the probe"
CREATED_AT=$(now_ms)
open_tab effect "$PROBE_MOD"
PROBE_LOADED=yes
LOAD_ERROR=""
if ! wait_for "the probe to start" 30 grep -q '"what":"init"' "$PROBE_LOG"; then
  PROBE_LOADED=no
  # What Herdr logged when the bundle failed to load: the lines after "mod effect-probe failed to load".
  LOAD_ERROR=$(sed 's/\x1b\[[0-9;]*m//g' /tmp/app.log | grep -A2 "mod $PROBE_MOD failed to load" | head -3 | sed 's/^[0-9T:.-]*Z *//' | one_line)
  echo "the probe never logged init; the app's log says: ${LOAD_ERROR:-nothing about it} (its last lines: $(tail -3 /tmp/app.log | tr '\n' ' '))"
else
  wait_for "the probe to answer every question" "$JOB_SECONDS" grep -q '"what":"job-done"' "$PROBE_LOG" || echo "the probe did not finish in ${JOB_SECONDS}s; its records end: $(tail -2 "$PROBE_LOG" | cut -c1-300 | tr '\n' ' ')"
fi
sleep 1
shot q8-result "the probe's tab after Q8: the line an Effect computed, drawn on a $RESULT_COLOR background"
RESULT_PIXELS=$(pixels_of "$SHOTS/q8-result.png" "$RESULT_COLOR")
if [ "${RESULT_PIXELS:-0}" -gt "$DRAWN" ]; then RESULT_DRAWN=yes; else RESULT_DRAWN=no; fi
echo "window errors: $(window_errors)"
  return 0
}
unit "the Effect probe starts in its tab and its answers are read" --needs "the app starts with the Workspaces layout, the control mod and the probe mod" probe_tab

state_answers() {

# --- The answers.
answer_line Q1 q1
if [ "$PROBE_LOADED" = yes ]; then
  INIT_AT=$(record_node init 'r.at')
  BUNDLE_TO_INIT=$(record_node init 'r.bundleToInitMs')
  ANSWERS+="Q2: the bundle is $BUNDLE_BYTES bytes, $BUNDLE_GZIPPED bytes gzipped (build: ${SHIM_LINE:-no shim}); the probe's init record came $((INIT_AT - CREATED_AT)) ms after the tab was created (the bundle began to evaluate ${BUNDLE_TO_INIT:-unknown} ms before init ran)"$'\n'
  VERDICTS+="Q2=yes "
  answer_line Q3 q3
  answer_line Q4 q4
  answer_line Q5 q5
  answer_line Q6 q6
  answer_line Q7 q7
  Q8_SUMMARY=$(record_node q8 'r.summary')
  Q8_OK=$(record_node q8 'r.ok ? "yes" : "no"')
  if [ "${Q8_OK:-no}" = yes ] && [ "$RESULT_DRAWN" = yes ]; then Q8_VERDICT=yes; else Q8_VERDICT=no; fi
  ANSWERS+="Q8: ${Q8_SUMMARY:-the probe logged no q8 record}; its colour covers $RESULT_PIXELS px of the shot ($RESULT_DRAWN drawn), shot $SHOTS/q8-result.png"$'\n'
  VERDICTS+="Q8=$Q8_VERDICT "
  echo "clock Q4 to Q6 ran on: $(record_node job-done 'r.clock')"
else
  ANSWERS+="Q2: the bundle ($BUNDLE_BYTES bytes, $BUNDLE_GZIPPED bytes gzipped; build: ${SHIM_LINE:-no shim}) did not load: the app logged \"${LOAD_ERROR:-nothing}\", while the control mod, which holds no Effect, started in the same app"$'\n'
  VERDICTS+="Q2=no "
  for q in Q3 Q4 Q5 Q6 Q7 Q8; do
    ANSWERS+="$q: not answered, the bundle did not load (Q2)"$'\n'
    VERDICTS+="$q=no "
  done
fi
  return 0
}
unit "the answers of the control mod and the probe are stated" --needs "the app starts with the Workspaces layout, the control mod and the probe mod" state_answers


echo "=== end"
if status_is 's.errors.length === 0'; then echo "window: no errors at the end"; else echo "window: errors at the end: $($H status | tr -d '\n ' | cut -c1-400)"; fi
# The summary prints the lines answer_line kept, never the log, which tee is still writing.
echo "=== answers"
printf '%s' "$ANSWERS"
echo "verdicts: $VERDICTS"
echo "log: $OUT/effect-proof.log, probe records: $OUT/probe.log, shots: $SHOTS"
# A probe that never started is a failed run, as the run's contract says, after every answer it could give is printed.
probe_logged_init() {
  [ "$PROBE_LOADED" = yes ] || harness_fails "the probe never logged init"
  return 0
}
unit "the Effect probe logged init" probe_logged_init
report_end
