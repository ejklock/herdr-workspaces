#!/bin/bash
# Runs in the chat's Docker harness (run.sh chat-remote): shows, in the real app, what happens to an idle Claude Code's agent
# card, its row under the sidebar's "Unplaced" and the chat toggle when its pane turns into its chat and back, on this
# computer and on a second herdr-core reached as another machine (`hc machine add --via`, as paste-proof.sh does), and after
# the mods are installed over the running app. Claude Code runs on the fake model server in a tab with a second pane (a
# `sleep` terminal on its right); no prompt is sent until the idle runs are done, then one turn finishes and the toggle runs
# again. The mode observes: it changes no file of the checkout.
#
# For each place the pane is turned into its chat and back five times with `chat.toggle` while Claude Code is idle, then two
# more times after one finished turn; the second core is then given the same mods again (`bin/install` over the running app)
# with its chat pane open, and its pane is turned back and on again. After each toggle, once the probe mod has logged the
# window (probe-lib.sh), one record is written to /out/chat-remote/states.jsonl and printed:
#   - the shared chat.panes pairs, and whether one names the terminal with the address terminals() gives it
#   - the parked terminal's terminals() row (address as written, status, state, labels) and the rows whose address ends in
#     the same terminal id but is not that address
#   - agents() for it
#   - the sidebar's agent card for it: withChatAgents of the checkout's workspaces plugin over the window's own agents(),
#     terminals(), panes(), spaces() and the shared pairs (the function the sidebar runs; herdr.sh checks the card so)
#   - whether the terminal is under Unplaced, two ways: the sidebar's own rule (unplacedTerminals, the function the spaces
#     list runs, over the same window data), and the drawn row: the accessibility tree names only buttons, so a shot of the
#     sidebar is searched for the pixels of the "Unplaced" header. The template of those pixels is cut from a control shot,
#     taken while a terminal that no space holds exists, and the run checks that the shot without it does not hold them.
#   - the toggle's `chat-toggle:` lines of every <app home>/logs/*.log that were not printed before (the toggle writes them to
#     agents.log, or to chat-toggle.log once it has a file of its own)
#   - how long the toggle took to land: from `chat.toggle` to the probe showing the chat pane in the terminal's place (or the
#     terminal back in its tab). The probe looks every 300 ms and the poll every 0.2 s, so a time is good to about half a
#     second. A toggle that has not landed after 20 s is recorded as not landed and ends that run of toggles.
# Each fact of the list below is a check of the run's report (/out/report.md), for this computer and for the second core; a
# check that does not hold is a finding: it stays failed, with the facts recorded at that state in its message.
#   - no Unplaced row names the parked terminal while it is idle and after a finished turn (the rule, and the drawn row)
#   - the parked terminal keeps its agent card while it is idle and after a finished turn
#   - each toggle lands within 5 s (ten idle ones, then four after the turn)
#   - in each of the five idle round trips (a toggle into the chat and the toggle back), from the `chat-toggle:` lines: no line
#     says an earlier toggle was overridden, and every toggle that started has its end line before the next press
#   - on the second core, after the install over the running app: the toggle turns the chat back and on again within 5 s,
#     and the parked terminal shows in no Unplaced row and keeps its card
# Shots go to /out/chat-remote/shots, the log to /out/chat-remote/chat-remote-proof.log, the records to
# /out/chat-remote/states.jsonl, and the app's logs, the probe's log and the install's output beside them. Run it under
# `dbus-run-session` (run.sh does).
# shellcheck disable=SC2329 # each check and its helpers run through unit and wait_for, which shellcheck cannot follow
set -euo pipefail
# shellcheck source=agent-env.sh disable=SC1091 # followed with shellcheck -x; the container path is not on the host
. /agents/agent-env.sh
# shellcheck source=report.sh disable=SC1091 # followed with shellcheck -x; the container path is not on the host
. /agents/report.sh
# shellcheck source=probe-lib.sh disable=SC1091 # followed with shellcheck -x; the container path is not on the host
. /agents/probe-lib.sh
V=0.1.21
H=herdr-app-$V
export DISPLAY=:99 XDG_RUNTIME_DIR=/tmp/xdg HERDR_APP_HOME=/tmp/herdr-home
export HC_SOCKET=$XDG_RUNTIME_DIR/herdr-core/default.sock
OUT=/out/chat-remote
SHOTS=$OUT/shots
RECORDS=$OUT/states.jsonl
MACHINE=other
MACHINE_HOME=/tmp/machine-b
MACHINE_RUNTIME=/tmp/xdg-b
PROBE_LOG=/tmp/pane-probe.log
SCRATCH=$(mktemp -d /tmp/chat-remote.XXXXXX)
# How many times the pane is turned into its chat and back while Claude Code is idle, and after a finished turn.
IDLE_CYCLES=5
TURN_CYCLES=2
# A toggle must land within this many milliseconds; one that has not landed after LAND_WAIT_S seconds is recorded as lost.
LAND_LIMIT_MS=5000
LAND_WAIT_S=20
# The width of the sidebar's crop in a shot (the sidebar takes the left 268 px of the 1440x900 window).
SIDEBAR_W=300
WINDOW_W=1440
WINDOW_H=900
TEMPLATE=$SCRATCH/unplaced-header.json
SEEN_LINES=$SCRATCH/toggle-lines.seen
rm -rf "$OUT"; mkdir -p "$SHOTS" "$XDG_RUNTIME_DIR" "$HERDR_APP_HOME" "$MACHINE_HOME/.claude" "$MACHINE_RUNTIME" /work
chmod 700 "$XDG_RUNTIME_DIR" "$MACHINE_RUNTIME"
: > "$RECORDS"
: > "$SEEN_LINES"
exec > >(tee "$OUT/chat-remote-proof.log") 2>&1
# shellcheck disable=SC2329 # runs as the EXIT trap
finish() {
  cp /tmp/app.log "$OUT/app.log" 2> /dev/null || true
  cp "$PROBE_LOG" "$OUT/pane-probe.log" 2> /dev/null || true
  cp /tmp/server-claude.log "$OUT/server.log" 2> /dev/null || true
  rm -rf "$OUT/app-logs"
  cp -R "$HERDR_APP_HOME/logs" "$OUT/app-logs" 2> /dev/null || true
  rm -rf "$SCRATCH"
  return 0
}
trap finish EXIT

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
now_ms() { echo $(( $(date +%s%N) / 1000000 )); }
# at_chat <x> <y>: moves the pointer to a place in the window, so no row of the sidebar looks hovered in a shot.
at_chat() {
  eval "$(xdotool getwindowgeometry --shell "$WINDOW")"
  xdotool mousemove $((X + $1)) $((Y + $2))
}
export REPORT_SHOT_DIR=$SHOTS
report_shot() { "$H" shot "$1"; }

# The state of one terminal at one moment, from the probe's newest record of the window: what the sidebar's own functions
# say about it (its agent card and whether it is under Unplaced) and what the window lists for it. One JSON line.
cat > "$SCRATCH/state.mjs" <<'STATE'
import { readFileSync } from "node:fs";

const [rowsFile, terminal, tab, place, phase, label, parked, toggleMs, landed, drawn, linesFile, pressedAt] = process.argv.slice(2);
const { withChatAgents, unplacedTerminals } = await import(rowsFile);
const d = JSON.parse(readFileSync(0, "utf8"));
const idOf = (address) => String(address).split("/").pop();
const store = { version: 1, workspaces: [], assign: {} };
const sidebar = withChatAgents(d.agents, d.terminals, d.panes, d.spaces, d.chatPanes).filter((a) => a.address === terminal);
const unplaced = unplacedTerminals(store, null, d.terminals, d.spaces, d.machines, d.chatPanes, d.panes).map((t) => t.address);
const row = d.terminals.find((t) => t.address === terminal) ?? null;
const pairs = Array.isArray(d.chatPanes) ? d.chatPanes : null;
const lines = readFileSync(linesFile, "utf8").split("\n").filter(Boolean);
console.log(JSON.stringify({
  place,
  phase,
  label,
  parked: parked === "yes",
  landed: landed === "yes",
  toggle_ms: Number(toggleMs),
  pressed_at: Number(pressedAt),
  terminal,
  pairs,
  pair_names_terminal: pairs === null ? null : pairs.some((p) => p[1] === terminal),
  terminal_row: row && { address: row.address, status: row.status, state: row.state, labels: row.labels },
  other_rows_with_its_id: d.terminals.filter((t) => t.address !== terminal && idOf(t.address) === idOf(terminal)).map((t) => ({ address: t.address, status: t.status, state: t.state })),
  agents_rows: d.agents.filter((a) => idOf(a.address) === idOf(terminal)),
  sidebar_rows: sidebar.map((a) => ({ address: a.address, pane: a.pane, status: a.status, chat: a.chat ?? false })),
  card_listed: sidebar.length === 1,
  unplaced,
  unplaced_by_rule: unplaced.includes(terminal),
  unplaced_drawn: drawn,
  panes_of_tab: d.panes.filter((p) => p.tab === tab).map((p) => p.mod ?? p.terminal),
  toggle_lines: lines,
}));
STATE

# The "Unplaced" header in a shot of the sidebar: `calibrate <without> <with> <template>` cuts the header's pixels out of
# the shot taken with a terminal no space holds, where it differs from the shot without it (both as raw 8-bit grey, W wide and
# HGT tall), and `find <shot> <template>` says whether those pixels are anywhere in a shot.
cat > "$SCRATCH/unplaced.mjs" <<'HEADER'
import { readFileSync, writeFileSync } from "node:fs";

const [mode, ...args] = process.argv.slice(2);
const width = Number(process.env.W);
const height = Number(process.env.HGT);
const CHANGED = 24;
const TEXT_WIDTH = 54;
const TEXT_HEIGHT = 16;

if (mode === "calibrate") {
  const [without, withIt, templateFile] = args;
  const a = readFileSync(without);
  const b = readFileSync(withIt);
  let [x0, y0, x1, y1] = [width, height, -1, -1];
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (Math.abs(a[y * width + x] - b[y * width + x]) <= CHANGED) continue;
      [x0, y0, x1, y1] = [Math.min(x0, x), Math.min(y0, y), Math.max(x1, x), Math.max(y1, y)];
    }
  }
  console.log(`the shots differ in x ${x0}..${x1}, y ${y0}..${y1}`);
  // The header (26 px) and one row (28 px) are what a terminal no space holds adds, and their ink spans the header's text to
  // the row's text (37 px in a 1440x900 window): a difference far smaller or larger is not that.
  if (x1 < x0 + 40 || y1 - y0 + 1 < 30 || y1 - y0 + 1 > 62) {
    console.log("that is not the size of a header and one row");
    process.exit(1);
  }
  const left = Math.max(0, x0 - 2);
  const top = Math.max(0, y0 - 1);
  const pixels = [];
  for (let y = top; y < top + TEXT_HEIGHT; y += 1) pixels.push(...b.subarray(y * width + left, y * width + left + TEXT_WIDTH));
  writeFileSync(templateFile, JSON.stringify({ w: TEXT_WIDTH, h: TEXT_HEIGHT, pixels }));
  console.log(`the header's pixels are cut from x ${left}, y ${top}`);
} else {
  const [shot, templateFile] = args;
  const raw = readFileSync(shot);
  const { w, h, pixels } = JSON.parse(readFileSync(templateFile, "utf8"));
  let best = Infinity;
  let at = "";
  for (let y = 0; y + h <= height; y += 1) {
    for (let x = 0; x + w <= width; x += 1) {
      let sum = 0;
      for (let j = 0; j < h && sum < best; j += 1) {
        for (let i = 0; i < w; i += 1) sum += Math.abs(raw[(y + j) * width + x + i] - pixels[j * w + i]);
      }
      if (sum < best) [best, at] = [sum, `${x},${y}`];
    }
  }
  // A drawn header matches to within a few grey levels per pixel; any other part of the sidebar is far from it.
  const mean = best / (w * h);
  console.log(`${mean <= 3 ? "yes" : "no"} (closest match ${mean.toFixed(1)} grey levels per pixel at ${at})`);
}
HEADER

# sidebar_gray <png> <raw file>: the sidebar's crop of a shot as raw 8-bit grey; sets W and HGT for unplaced.mjs.
sidebar_gray() {
  HGT=$(identify -format %h "$1")
  convert "$1" -crop "${SIDEBAR_W}x${HGT}+0+0" +repage -colorspace Gray -depth 8 "gray:$2"
}

# unplaced_drawn <shot name>: yes when the sidebar's header "Unplaced" is drawn in a new shot, no when it is not, unknown
# when there is no template to look for.
unplaced_drawn() {
  local png=$SHOTS/$1.png answer
  [ -s "$TEMPLATE" ] || { echo unknown; return 0; }
  "$H" shot "$png" > /dev/null 2>&1 || { echo unknown; return 0; }
  sidebar_gray "$png" "$SCRATCH/now.gray"
  answer=$(W=$SIDEBAR_W HGT=$HGT node "$SCRATCH/unplaced.mjs" find "$SCRATCH/now.gray" "$TEMPLATE")
  echo "drawn: $1: $answer" >&2
  echo "${answer%% *}"
}

# new_toggle_lines: the `chat-toggle:` lines of every log of the app home that were not printed before, in time order, into
# $SCRATCH/toggle-lines.now.
new_toggle_lines() {
  local all=$SCRATCH/toggle-lines.all
  cat "$HERDR_APP_HOME"/logs/*.log 2> /dev/null | grep -F ' chat-toggle: ' | sort -u > "$all" || true
  grep -vxFf "$SEEN_LINES" "$all" > "$SCRATCH/toggle-lines.now" || true
  cat "$SCRATCH/toggle-lines.now" >> "$SEEN_LINES"
}

# record_state <place> <phase> <label> <tab> <terminal> <parked yes|no> <toggle ms> <landed yes|no> <press time in ms>: one record
# of the window as it is now, appended to the records and printed.
record_state() {
  local place=$1 phase=$2 label=$3 tab=$4 terminal=$5 parked=$6 ms=$7 landed=$8 pressed=$9 drawn record
  sleep 1.5
  at_chat $((WINDOW_W - 60)) $((WINDOW_H / 2))
  drawn=$(unplaced_drawn "$(_report_slug "$place-$phase-$label")")
  new_toggle_lines
  record=$(grep '"what":"state"' "$PROBE_LOG" | tail -1 | node --experimental-strip-types --disable-warning=ExperimentalWarning "$SCRATCH/state.mjs" \
    "$COPY/src/plugins/workspaces/src/kernel/rows.ts" "$terminal" "$tab" "$place" "$phase" "$label" "$parked" "$ms" "$landed" "$drawn" "$SCRATCH/toggle-lines.now" "$pressed")
  echo "$record" >> "$RECORDS"
  echo "state: $record"
}

# toggle_to <on|back> <tab> <terminal>: focuses the terminal's pane (on) or the tab's chat pane (back), runs `chat.toggle` and
# waits for the tab to show the result. Sets TOGGLE_MS, the time to land, TOGGLE_LANDED, yes or no, and TOGGLE_PRESSED_AT, the
# time of the press in milliseconds since the epoch.
toggle_to() {
  local direction=$1 tab=$2 terminal=$3 pane started
  TOGGLE_MS=0
  TOGGLE_LANDED=no
  TOGGLE_PRESSED_AT=$(now_ms)
  app_do tab.select "{\"id\":\"$tab\"}" > /dev/null
  if [ "$direction" = on ]; then
    pane=$(pane_of "$terminal")
  else
    pane=$(chat_panes_in "$tab")
    pane=${pane%% *}
  fi
  if [ -z "$pane" ]; then
    echo "toggle $direction of $terminal in tab $tab: the window lists no pane to focus ($(probe_now 'JSON.stringify(d.panes)'))" >&2
    return 0
  fi
  app_do pane.focus "{\"pane\":\"$pane\"}" > /dev/null
  sleep 0.5
  started=$(now_ms)
  TOGGLE_PRESSED_AT=$started
  app_do chat.toggle > /dev/null || echo "chat.toggle answered an error" >&2
  while [ $(( $(now_ms) - started )) -lt $((LAND_WAIT_S * 1000)) ]; do
    if [ "$direction" = on ]; then
      if chat_in_place_of "$terminal" "$tab"; then TOGGLE_LANDED=yes; break; fi
    elif terminal_back_in "$terminal" "$tab"; then
      TOGGLE_LANDED=yes
      break
    fi
    sleep 0.2
  done
  TOGGLE_MS=$(( $(now_ms) - started ))
  echo "toggle $direction of $terminal: landed=$TOGGLE_LANDED after $TOGGLE_MS ms"
}

# toggle_and_record <on|back> <phase> <label> <place> <tab> <terminal>: one toggle and the record of the state it leaves.
toggle_and_record() {
  local direction=$1 phase=$2 label=$3 place=$4 tab=$5 terminal=$6 parked=no
  toggle_to "$direction" "$tab" "$terminal"
  [ "$direction" = on ] && parked=yes
  record_state "$place" "$phase" "$label" "$tab" "$terminal" "$parked" "$TOGGLE_MS" "$TOGGLE_LANDED" "$TOGGLE_PRESSED_AT"
}

# run_cycles <place> <phase> <times> <tab> <terminal>: the pane turned into its chat and back that many times, a record after
# each toggle; a toggle that did not land ends the run of toggles, which the checks report.
run_cycles() {
  local place=$1 phase=$2 times=$3 tab=$4 terminal=$5 round
  for round in $(seq "$times"); do
    toggle_and_record on "$phase" "cycle $round, turned into its chat" "$place" "$tab" "$terminal"
    [ "$TOGGLE_LANDED" = yes ] || return 0
    toggle_and_record back "$phase" "cycle $round, turned back" "$place" "$tab" "$terminal"
    [ "$TOGGLE_LANDED" = yes ] || return 0
  done
}

# Each check below reads the records of one place and phase.
cat > "$SCRATCH/judge.mjs" <<'JUDGE'
import { readFileSync } from "node:fs";

const [file, place, phases, kind, expected, limit] = process.argv.slice(2);
const wanted = phases.split(",");
const placeRows = readFileSync(file, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line)).filter((r) => r.place === place);
const rows = placeRows.filter((r) => wanted.includes(r.phase));
const parkedRows = rows.filter((r) => r.parked);
const short = (value) => JSON.stringify(value);
const toggleLog = (r) => (r.toggle_lines.length === 0 ? "no chat-toggle line" : r.toggle_lines.map((l) => l.replace(/^\S+ chat-toggle: /, "")).join(" | "));
const out = (...columns) => console.log(columns.join("\t"));
const number = (r) => rows.indexOf(r) + 1;

// verdict <text>, <records that broke it>, <how one breaks it>, <how many records the run should have>, <the records judged>
function verdict(text, broken, describe, wantedCount, judged) {
  if (judged.length < wantedCount) {
    out("unmet", text, `only ${judged.length} of ${wantedCount} states were reached: ${rows.length === 0 ? "no record" : `the last is "${rows.at(-1).label}", landed=${rows.at(-1).landed}`}; ${rows.length === 0 ? "" : toggleLog(rows.at(-1))}`);
    return;
  }
  if (broken.length === 0) out("fact", `${text} (${judged.length} states)`);
  else out("unmet", text, `${broken.length} of ${judged.length} states: ${sameFacts(broken, describe)}`);
}

// States that left the same facts are named together: `states 1, 3, 5: <facts>`.
function sameFacts(broken, describe) {
  const groups = new Map();
  for (const r of broken) groups.set(describe(r), [...(groups.get(describe(r)) ?? []), number(r)]);
  return [...groups].map(([facts, numbers]) => `state${numbers.length > 1 ? "s" : ""} ${numbers.join(", ")}: ${facts}`).join("; ");
}

// The toggle's lines are `<ISO time> chat-toggle: #<n> <message>`. A line says an earlier toggle was overridden when it says the
// earlier one never finished and the press started anyway.
const TOGGLE_LINE = /^(\S+) chat-toggle: #(\d+) (.*)$/;
const OVERRIDE = /never finished|starts anyway|overrid/i;

// Each round trip (a toggle into the chat and the toggle back) is judged on its own: the lines of its two records, and the
// lines of the toggles those records started, which may land in a later record.
function roundTrips(wantedRounds) {
  const started = new Map();
  const ended = new Map();
  const linesOf = new Map();
  for (const row of rows) {
    for (const line of row.toggle_lines) {
      const m = TOGGLE_LINE.exec(line);
      if (m === null) continue;
      const n = Number(m[2]);
      linesOf.set(n, [...(linesOf.get(n) ?? []), line]);
      if (m[3].startsWith("started")) started.set(n, { at: Date.parse(m[1]), row });
      if (/^ended after/.test(m[3])) ended.set(n, Date.parse(m[1]));
    }
  }
  const nextPress = (row) => placeRows[placeRows.indexOf(row) + 1]?.pressed_at;
  for (let round = 1; round <= wantedRounds; round += 1) {
    const mine = rows.filter((r) => r.label.startsWith(`cycle ${round}, `));
    const name = `round trip ${round}`;
    const own = [...started].filter(([, s]) => mine.includes(s.row));
    if (mine.length < 2) {
      out("unmet", `${name}: ${kind === "overrides" ? "no chat-toggle line says an earlier toggle was overridden" : "every toggle that started has its end line before the next press"}`, `only ${mine.length} of 2 toggles of the round trip ran`);
      continue;
    }
    if (kind === "overrides") {
      const considered = [...new Set([...mine.flatMap((r) => r.toggle_lines), ...own.flatMap(([n]) => linesOf.get(n) ?? [])])];
      const said = considered.filter((l) => OVERRIDE.test(l));
      const text = `${name}: no chat-toggle line says an earlier toggle was overridden`;
      if (considered.length === 0) out("unmet", text, "the app wrote no chat-toggle line for this round trip, so an override cannot be excluded");
      else if (said.length > 0) out("unmet", text, said.join(" | "));
      else out("fact", `${text} (${considered.length} lines)`);
    } else {
      const broken = [];
      for (const row of mine) {
        const starts = own.filter(([, s]) => s.row === row);
        if (starts.length === 0) broken.push(`no start line for the toggle "${row.label}"`);
        for (const [n] of starts) {
          const end = ended.get(n);
          const next = nextPress(row);
          if (end === undefined) broken.push(`toggle #${n} has no end line (${(linesOf.get(n) ?? []).map((l) => l.replace(/^\S+ chat-toggle: #\d+ /, "")).join(" | ")})`);
          else if (next !== undefined && end > next) broken.push(`toggle #${n} ended ${end - next} ms after the next press`);
        }
      }
      const text = `${name}: every toggle that started has its end line before the next press`;
      if (broken.length === 0) out("fact", text);
      else out("unmet", text, broken.join("; "));
    }
  }
}

const wantedCount = Number(expected);
if (kind === "overrides" || kind === "lock-released") {
  roundTrips(wantedCount);
} else if (kind === "unplaced-rule") {
  verdict("no Unplaced row names the parked terminal, by the sidebar's own rule over the window's data", parkedRows.filter((r) => r.unplaced_by_rule),
    (r) => `unplacedTerminals lists ${short(r.unplaced)}; terminals() row ${short(r.terminal_row)}`, wantedCount, parkedRows);
} else if (kind === "unplaced-drawn") {
  const unknown = parkedRows.filter((r) => r.unplaced_drawn === "unknown");
  if (parkedRows.length > 0 && unknown.length === parkedRows.length) out("skip", "no Unplaced row is drawn for the parked terminal, in a shot of the sidebar", "the Unplaced header is found in a shot of the sidebar");
  else verdict("no Unplaced row is drawn for the parked terminal, in a shot of the sidebar", parkedRows.filter((r) => r.unplaced_drawn === "yes"),
    (r) => `the shot holds the Unplaced header; the rule lists ${short(r.unplaced)}`, wantedCount, parkedRows);
} else if (kind === "card") {
  verdict("the parked terminal keeps its agent card, listed once on its chat pane", parkedRows.filter((r) => !r.card_listed || r.sidebar_rows[0].chat !== true),
    (r) => `terminals() row ${short(r.terminal_row)}; agents() ${short(r.agents_rows)}; sidebar ${short(r.sidebar_rows)}; shared pairs ${short(r.pairs)}${r.other_rows_with_its_id.length > 0 ? `; other rows with its id ${short(r.other_rows_with_its_id)}` : ""}`, wantedCount, parkedRows);
} else if (kind === "landing") {
  verdict(`each toggle lands within ${Number(limit) / 1000} s`, rows.filter((r) => !r.landed || r.toggle_ms > Number(limit)),
    (r) => `${r.landed ? "landed" : "did not land"} after ${r.toggle_ms} ms; panes of the tab ${short(r.panes_of_tab)}; toggle log: ${toggleLog(r)}`, wantedCount, rows);
}
JUDGE

# judge <place> <phases> <kind> <how many states to expect> [limit]: one fact, one failed check or one skipped check from the records.
judge() {
  local verdict text detail
  while IFS=$'\t' read -r verdict text detail; do
    case $verdict in
      fact) fact "$text" ;;
      unmet) unmet "$text" "$detail" ;;
      skip) skipped_check "$text" "$detail" ;;
    esac
  done < <(node "$SCRATCH/judge.mjs" "$RECORDS" "$1" "$2" "$3" "$4" "${5:-$LAND_LIMIT_MS}")
}

# --- The app, the fake model server and the second core.
report_start chat-remote

start_app() {
echo "=== the fake model server, the X display, the Workspaces layout and the app"
serve claude || harness_fails "the fake model server did not start"
configure claude
skip_claude_first_run
# Claude Code on the second core reads that core's HOME, so its provider config and first-run state go there.
cp /agents/claude/settings.json "$MACHINE_HOME/.claude/settings.json"
cp /agents/claude/claude.json "$MACHINE_HOME/.claude.json"
git init -q -b main /work
# Herdr learns a terminal's folder from the OSC 7 sequence its shell prints, which a plain bash does not.
printf '#!/bin/bash\nprintf "\\033]7;file://localhost/work\\007"\ncd /work\nexec "$@"\n' > /tmp/in-work
chmod +x /tmp/in-work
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
WINDOW=$(xdotool search --onlyvisible --name Herdr | head -1)
xdotool windowsize "$WINDOW" "$WINDOW_W" "$WINDOW_H"
app_do layout.switch '{"name":"Workspaces"}' > /dev/null
wait_for "the Workspaces layout" 30 status_is 's.layout === "Workspaces"' || harness_fails "the Workspaces layout did not load"
# A tab needs a space to open in.
app_do space.new '{"name":"agents","argv":["bash","-c","cd /work; exec sleep infinity"]}' > /dev/null
wait_for "the agents space" 30 status_is 's.space !== null' || harness_fails "no space opened"
  return 0
}
setup "the fake model server, the X display, the Workspaces layout and the app start" start_app

add_machine() {
# The machine is a second hc core reached by a command that passes bytes both ways, as the owner's machines with a `sh -c`
# target are; its target is not a plain `sh -c`, so the chat does not take its files for this computer's.
local added
added=$(hc machine add --json --name "$MACHINE" --session machine-b --via "env -u HC_SOCKET HOME=$MACHINE_HOME XDG_RUNTIME_DIR=$MACHINE_RUNTIME sh -c" 2>&1 | tr -d '\n')
echo "hc machine add: $added"
# shellcheck disable=SC2016 # the machine's shell expands $HOME, not this one
wait_for "the machine to answer" 60 bash -c "hc exec --on $MACHINE sh -c 'echo home=\$HOME' | grep -qF home=$MACHINE_HOME" || harness_fails "the machine did not answer with its own home: $(hc machine ls --json 2>&1 | tr -d '\n' | cut -c1-400)"
  return 0
}
setup "a second herdr-core answers as the machine $MACHINE with its own home" --needs "the fake model server, the X display, the Workspaces layout and the app start" add_machine

install_chat() {
# The agents plugin is built from a copy of this checkout, which the container sees read-only. The probe mod goes into the
# app home before the install, as herdr.sh does it.
COPY=/tmp/repo-copy
[ -d /repo/node_modules ] || harness_fails "no node_modules at /repo for the plugin's build"
rm -rf "$COPY"; mkdir -p "$COPY"
tar -C /repo --exclude=./.git --exclude=./.claude --exclude=./node_modules --exclude=./src/plugins/agents/helper/target \
  --exclude=./build/agents/helper-target -cf - . | tar -C "$COPY" -xf -
ln -s /repo/node_modules "$COPY/node_modules"
: > "$PROBE_LOG"
install_pane_probe "$HERDR_APP_HOME"
sh "$COPY/bin/install" --without editor "$HERDR_APP_HOME" > "$OUT/install.log" 2>&1 || { tail -20 "$OUT/install.log" >&2; harness_fails "the agents plugin did not build or install"; }
app_do layout.switch '{"name":"Workspaces"}' > /dev/null
wait_for "the Workspaces layout with the chat" 30 status_is 's.layout === "Workspaces" && s.errors.length === 0' || { $H status >&2; harness_fails "the layout did not load"; }
app_do tab.new '{"name":"probe","mod":"pane-probe"}' > /dev/null
wait_for "the probe to log the window" 30 grep -q '"what":"state"' "$PROBE_LOG" || harness_fails "the probe mod never reported"
  return 0
}
setup "the agents plugin builds and installs, and the probe mod logs the window" --needs "a second herdr-core answers as the machine $MACHINE with its own home" install_chat
check_installed_mods "$HERDR_APP_HOME" "the agents plugin builds and installs, and the probe mod logs the window"

# --- The oracle for the drawn row: one terminal that no space holds, which has to be under Unplaced.
check_unplaced_control() {
local before=$SCRATCH/control-without.png after=$SCRATCH/control-with.png address answer
at_chat $((WINDOW_W - 60)) $((WINDOW_H / 2))
sleep 1.5
"$H" shot "$before" > /dev/null || harness_fails "no shot"
if timeout 30 python3 /agents/atspi.py named Unplaced 3 > /dev/null 2>&1; then
  echo "note: the accessibility tree names a node Unplaced before the control terminal exists"
else
  echo "note: the accessibility tree names no node Unplaced; the drawn row is read from shots"
fi
hc run --bg --json --no-parent --name unplaced-control sleep infinity > /dev/null 2>&1 || harness_fails "hc run could not start the control terminal"
wait_for "the window to list the control terminal" 30 probe_holds 'd.terminals.some(t => t.name === "unplaced-control" && t.state === "live")' || harness_fails "the window never listed the control terminal"
address=$(probe_now 'd.terminals.find(t => t.name === "unplaced-control").address')
sleep 2.5
"$H" shot "$after" > /dev/null || harness_fails "no shot"
echo "" > "$SCRATCH/no-lines"
answer=$(grep '"what":"state"' "$PROBE_LOG" | tail -1 | node --experimental-strip-types --disable-warning=ExperimentalWarning "$SCRATCH/state.mjs" \
  "$COPY/src/plugins/workspaces/src/kernel/rows.ts" "$address" none control control control no 0 no unknown "$SCRATCH/no-lines" 0)
if [ "$(node -p 'JSON.parse(process.argv[1]).unplaced_by_rule' "$answer")" = true ]; then
  fact "the sidebar's rule lists a terminal no space holds under Unplaced"
else
  unmet "the sidebar's rule lists a terminal no space holds under Unplaced" "unplacedTerminals lists $(node -p 'JSON.stringify(JSON.parse(process.argv[1]).unplaced)' "$answer") for $address"
fi
sidebar_gray "$before" "$SCRATCH/without.gray"
sidebar_gray "$after" "$SCRATCH/with.gray"
W=$SIDEBAR_W HGT=$HGT node "$SCRATCH/unplaced.mjs" calibrate "$SCRATCH/without.gray" "$SCRATCH/with.gray" "$TEMPLATE" || { cp "$before" "$SHOTS/control-without.png"; cp "$after" "$SHOTS/control-with.png"; unmet_here "the shots with and without the control terminal do not differ by a header and a row"; }
cp "$before" "$SHOTS/control-without.png"
cp "$after" "$SHOTS/control-with.png"
hc kill unplaced-control > /dev/null 2>&1 || true
wait_for "the control terminal to end" 30 probe_holds '!d.terminals.some(t => t.name === "unplaced-control" && t.state === "live")' || true
hc rm unplaced-control > /dev/null 2>&1 || true
return 0
}
unit "the control: a terminal no space holds is under Unplaced by the sidebar's rule and its header is found in a shot" --needs "the agents plugin builds and installs, and the probe mod logs the window" check_unplaced_control

check_drawn_oracle() {
sidebar_gray "$SCRATCH/control-with.png" "$SCRATCH/with.gray"
sidebar_gray "$SCRATCH/control-without.png" "$SCRATCH/without.gray"
local with without
with=$(W=$SIDEBAR_W HGT=$HGT node "$SCRATCH/unplaced.mjs" find "$SCRATCH/with.gray" "$TEMPLATE")
without=$(W=$SIDEBAR_W HGT=$HGT node "$SCRATCH/unplaced.mjs" find "$SCRATCH/without.gray" "$TEMPLATE")
echo "the shot with the control terminal: $with"
echo "the shot without it: $without"
case $with in yes*) fact "the Unplaced header is found in the shot taken with the control terminal" ;; *) unmet "the Unplaced header is found in the shot taken with the control terminal" "$with" ;; esac
case $without in no*) fact "the Unplaced header is not found in the shot taken without it" ;; *) unmet "the Unplaced header is not found in the shot taken without it" "$without" ;; esac
return 0
}
unit "the drawn oracle finds the Unplaced header only in the shot with the control terminal" --needs "the control: a terminal no space holds is under Unplaced by the sidebar's rule and its header is found in a shot" check_drawn_oracle

# --- This computer.
start_local_claude() {
local answer
answer=$(app_do tab.new '{"name":"idle-local","argv":["bash","-c","exec /tmp/in-work claude"]}')
LOCAL_TAB=$(echo "$answer" | field tab)
LOCAL_TERM=$(echo "$answer" | field terminal)
[ -n "$LOCAL_TAB" ] && [ -n "$LOCAL_TERM" ] || harness_fails "tab.new answered no tab and terminal: $answer"
app_do tab.select "{\"id\":\"$LOCAL_TAB\"}" > /dev/null
wait_for "Claude Code to take input in $LOCAL_TERM" 90 screen_has "$LOCAL_TERM" "shift+tab" || { hc read "$LOCAL_TERM" >&2; harness_fails "Claude Code did not take input"; }
answer=$(app_do terminal.open '{"argv":["sleep","infinity"],"place":"right"}')
echo "terminal.open beside Claude Code answered: $answer"
wait_for "the tab to list two panes" 15 probe_holds "d.panes.filter(p => p.tab === \"$LOCAL_TAB\").length === 2" || harness_fails "the tab $LOCAL_TAB does not list two panes: $(probe_now 'JSON.stringify(d.panes)')"
# Idle: no prompt is sent. Herdr takes a few seconds to report the agent's status.
wait_for "the window to give $LOCAL_TERM an agent status" 30 probe_holds "d.terminals.some(t => t.address === \"$LOCAL_TERM\" && t.status)" || echo "note: terminals() gave $LOCAL_TERM no status within 30 s: $(probe_now "JSON.stringify(d.terminals.find(t => t.address === \"$LOCAL_TERM\"))")"
echo "idle Claude Code on this computer: terminal $LOCAL_TERM in tab $LOCAL_TAB; terminals() row $(probe_now "JSON.stringify(d.terminals.find(t => t.address === \"$LOCAL_TERM\"))"), agents() $(probe_now "JSON.stringify(d.agents.filter(a => a.address === \"$LOCAL_TERM\"))")"
return 0
}
unit "this computer: Claude Code starts idle in a tab with a second pane" --needs "the agents plugin builds and installs, and the probe mod logs the window" start_local_claude

drive_local_idle() {
run_cycles this-computer idle "$IDLE_CYCLES" "$LOCAL_TAB" "$LOCAL_TERM"
return 0
}
unit "this computer: an idle Claude Code's pane is turned into its chat and back five times" --needs "this computer: Claude Code starts idle in a tab with a second pane" drive_local_idle

check_local_idle_rule() { judge this-computer idle unplaced-rule "$IDLE_CYCLES"; }
unit "this computer: an idle terminal turned into its chat is under no Unplaced row, by the sidebar's rule" --needs "this computer: Claude Code starts idle in a tab with a second pane" check_local_idle_rule
check_local_idle_drawn() { judge this-computer idle unplaced-drawn "$IDLE_CYCLES"; }
unit "this computer: an idle terminal turned into its chat is under no drawn Unplaced row" --needs "this computer: Claude Code starts idle in a tab with a second pane" --needs "the drawn oracle finds the Unplaced header only in the shot with the control terminal" check_local_idle_drawn
check_local_idle_card() { judge this-computer idle card "$IDLE_CYCLES"; }
unit "this computer: an idle terminal turned into its chat keeps its agent card" --needs "this computer: Claude Code starts idle in a tab with a second pane" check_local_idle_card
check_local_idle_landing() { judge this-computer idle landing $((IDLE_CYCLES * 2)); }
unit "this computer: each of the ten toggles of an idle terminal lands within 5 s" --needs "this computer: Claude Code starts idle in a tab with a second pane" check_local_idle_landing
check_local_idle_overrides() { judge this-computer idle overrides "$IDLE_CYCLES"; }
unit "this computer: in each of the five round trips no chat-toggle line says an earlier toggle was overridden" --needs "this computer: Claude Code starts idle in a tab with a second pane" check_local_idle_overrides
check_local_idle_lock() { judge this-computer idle lock-released "$IDLE_CYCLES"; }
unit "this computer: in each of the five round trips every toggle that started has its end line before the next press" --needs "this computer: Claude Code starts idle in a tab with a second pane" check_local_idle_lock

finish_local_turn() {
app_do tab.select "{\"id\":\"$LOCAL_TAB\"}" > /dev/null
hc send "$LOCAL_TERM" -- "$PROMPT" > /dev/null 2>&1
wait_for "the turn to end" 90 screen_has "$LOCAL_TERM" "Done: fake-tool-ok" || { hc read "$LOCAL_TERM" >&2; harness_fails "Claude Code did not finish its turn"; }
sleep 4
echo "Claude Code on this computer after one finished turn: terminals() row $(probe_now "JSON.stringify(d.terminals.find(t => t.address === \"$LOCAL_TERM\"))")"
return 0
}
unit "this computer: Claude Code finishes one turn" --needs "this computer: Claude Code starts idle in a tab with a second pane" finish_local_turn

drive_local_turn() {
run_cycles this-computer turn "$TURN_CYCLES" "$LOCAL_TAB" "$LOCAL_TERM"
return 0
}
unit "this computer: a pane after a finished turn is turned into its chat and back twice" --needs "this computer: Claude Code finishes one turn" drive_local_turn

check_local_turn_rule() { judge this-computer turn unplaced-rule "$TURN_CYCLES"; }
unit "this computer: after a finished turn the terminal turned into its chat is under no Unplaced row, by the sidebar's rule" --needs "this computer: Claude Code finishes one turn" check_local_turn_rule
check_local_turn_drawn() { judge this-computer turn unplaced-drawn "$TURN_CYCLES"; }
unit "this computer: after a finished turn the terminal turned into its chat is under no drawn Unplaced row" --needs "this computer: Claude Code finishes one turn" --needs "the drawn oracle finds the Unplaced header only in the shot with the control terminal" check_local_turn_drawn
check_local_turn_card() { judge this-computer turn card "$TURN_CYCLES"; }
unit "this computer: after a finished turn the terminal turned into its chat keeps its agent card" --needs "this computer: Claude Code finishes one turn" check_local_turn_card
check_local_turn_landing() { judge this-computer turn landing $((TURN_CYCLES * 2)); }
unit "this computer: each of the four toggles after a finished turn lands within 5 s" --needs "this computer: Claude Code finishes one turn" check_local_turn_landing

# --- The second core.
start_machine_claude() {
local args answer
args="{\"name\":\"idle-remote\",\"machine\":\"$MACHINE\",\"folder\":\"/work\",\"argv\":[\"/tmp/in-work\",\"claude\"]}"
space_on_machine() { answer=$(app_do space.new "$args" 2>&1) && echo "$answer" | grep -q '"terminal"'; }
wait_for "a space on the machine" 60 space_on_machine || harness_fails "space.new on $MACHINE answered: $answer"
MACHINE_TAB=$(echo "$answer" | field tab)
MACHINE_TERM=$(echo "$answer" | field terminal)
[ -n "$MACHINE_TAB" ] && [ -n "$MACHINE_TERM" ] || harness_fails "space.new answered no tab and terminal: $answer"
case $MACHINE_TERM in "$MACHINE"/*) ;; *) harness_fails "the terminal $MACHINE_TERM is not on the machine $MACHINE" ;; esac
app_do tab.select "{\"id\":\"$MACHINE_TAB\"}" > /dev/null
wait_for "Claude Code to take input in $MACHINE_TERM" 90 screen_has "$MACHINE_TERM" "shift+tab" || { hc read "$MACHINE_TERM" >&2; harness_fails "Claude Code did not take input on the machine"; }
answer=$(app_do terminal.open '{"argv":["sleep","infinity"],"place":"right"}')
echo "terminal.open beside Claude Code answered: $answer"
wait_for "the tab to list two panes" 15 probe_holds "d.panes.filter(p => p.tab === \"$MACHINE_TAB\").length === 2" || harness_fails "the tab $MACHINE_TAB does not list two panes: $(probe_now 'JSON.stringify(d.panes)')"
wait_for "the window to give $MACHINE_TERM an agent status" 30 probe_holds "d.terminals.some(t => t.address === \"$MACHINE_TERM\" && t.status)" || echo "note: terminals() gave $MACHINE_TERM no status within 30 s: $(probe_now "JSON.stringify(d.terminals.find(t => t.address === \"$MACHINE_TERM\"))")"
echo "idle Claude Code on the second core: terminal $MACHINE_TERM in tab $MACHINE_TAB; terminals() row $(probe_now "JSON.stringify(d.terminals.find(t => t.address === \"$MACHINE_TERM\"))"), agents() $(probe_now "JSON.stringify(d.agents.filter(a => a.address === \"$MACHINE_TERM\"))")"
return 0
}
unit "the second core: Claude Code starts idle in a tab with a second pane" --needs "a second herdr-core answers as the machine $MACHINE with its own home" --needs "the agents plugin builds and installs, and the probe mod logs the window" start_machine_claude

drive_machine_idle() {
run_cycles second-core idle "$IDLE_CYCLES" "$MACHINE_TAB" "$MACHINE_TERM"
return 0
}
unit "the second core: an idle Claude Code's pane is turned into its chat and back five times" --needs "the second core: Claude Code starts idle in a tab with a second pane" drive_machine_idle

check_machine_idle_rule() { judge second-core idle unplaced-rule "$IDLE_CYCLES"; }
unit "the second core: an idle terminal turned into its chat is under no Unplaced row, by the sidebar's rule" --needs "the second core: Claude Code starts idle in a tab with a second pane" check_machine_idle_rule
check_machine_idle_drawn() { judge second-core idle unplaced-drawn "$IDLE_CYCLES"; }
unit "the second core: an idle terminal turned into its chat is under no drawn Unplaced row" --needs "the second core: Claude Code starts idle in a tab with a second pane" --needs "the drawn oracle finds the Unplaced header only in the shot with the control terminal" check_machine_idle_drawn
check_machine_idle_card() { judge second-core idle card "$IDLE_CYCLES"; }
unit "the second core: an idle terminal turned into its chat keeps its agent card" --needs "the second core: Claude Code starts idle in a tab with a second pane" check_machine_idle_card
check_machine_idle_landing() { judge second-core idle landing $((IDLE_CYCLES * 2)); }
unit "the second core: each of the ten toggles of an idle terminal lands within 5 s" --needs "the second core: Claude Code starts idle in a tab with a second pane" check_machine_idle_landing
check_machine_idle_overrides() { judge second-core idle overrides "$IDLE_CYCLES"; }
unit "the second core: in each of the five round trips no chat-toggle line says an earlier toggle was overridden" --needs "the second core: Claude Code starts idle in a tab with a second pane" check_machine_idle_overrides
check_machine_idle_lock() { judge second-core idle lock-released "$IDLE_CYCLES"; }
unit "the second core: in each of the five round trips every toggle that started has its end line before the next press" --needs "the second core: Claude Code starts idle in a tab with a second pane" check_machine_idle_lock

finish_machine_turn() {
app_do tab.select "{\"id\":\"$MACHINE_TAB\"}" > /dev/null
hc send "$MACHINE_TERM" -- "$PROMPT" > /dev/null 2>&1
wait_for "the turn to end" 90 screen_has "$MACHINE_TERM" "Done: fake-tool-ok" || { hc read "$MACHINE_TERM" >&2; harness_fails "Claude Code did not finish its turn on the machine"; }
sleep 4
echo "Claude Code on the second core after one finished turn: terminals() row $(probe_now "JSON.stringify(d.terminals.find(t => t.address === \"$MACHINE_TERM\"))")"
return 0
}
unit "the second core: Claude Code finishes one turn" --needs "the second core: Claude Code starts idle in a tab with a second pane" finish_machine_turn

drive_machine_turn() {
run_cycles second-core turn "$TURN_CYCLES" "$MACHINE_TAB" "$MACHINE_TERM"
return 0
}
unit "the second core: a pane after a finished turn is turned into its chat and back twice" --needs "the second core: Claude Code finishes one turn" drive_machine_turn

check_machine_turn_rule() { judge second-core turn unplaced-rule "$TURN_CYCLES"; }
unit "the second core: after a finished turn the terminal turned into its chat is under no Unplaced row, by the sidebar's rule" --needs "the second core: Claude Code finishes one turn" check_machine_turn_rule
check_machine_turn_drawn() { judge second-core turn unplaced-drawn "$TURN_CYCLES"; }
unit "the second core: after a finished turn the terminal turned into its chat is under no drawn Unplaced row" --needs "the second core: Claude Code finishes one turn" --needs "the drawn oracle finds the Unplaced header only in the shot with the control terminal" check_machine_turn_drawn
check_machine_turn_card() { judge second-core turn card "$TURN_CYCLES"; }
unit "the second core: after a finished turn the terminal turned into its chat keeps its agent card" --needs "the second core: Claude Code finishes one turn" check_machine_turn_card
check_machine_turn_landing() { judge second-core turn landing $((TURN_CYCLES * 2)); }
unit "the second core: each of the four toggles after a finished turn lands within 5 s" --needs "the second core: Claude Code finishes one turn" check_machine_turn_landing

# --- The mods installed again over the running app, with a chat pane open on the second core.
install_over_running_app() {
local installed_at
toggle_and_record on install-open "turned into its chat before the install" second-core "$MACHINE_TAB" "$MACHINE_TERM"
[ "$TOGGLE_LANDED" = yes ] || echo "note: the chat pane did not open before the install, so the install runs with the terminal shown" >&2
echo "install: bin/install over the running app, with the chat pane $(chat_panes_in "$MACHINE_TAB") open"
sh "$COPY/bin/install" --without editor "$HERDR_APP_HOME" > "$OUT/install-over-running-app.log" 2>&1 || { tail -20 "$OUT/install-over-running-app.log" >&2; harness_fails "bin/install failed over the running app"; }
installed_at=$(now_ms)
echo "install: done at $installed_at; the layout says $($H status | node -p 'const s = JSON.parse(require("fs").readFileSync(0, "utf8")); s.layout + ", errors " + JSON.stringify(s.errors)')"
wait_for "the app to load the layout again" 60 status_is 's.layout === "Workspaces" && s.errors.length === 0' || echo "note: the layout shows errors after the install: $($H status | tr '\n' ' ' | cut -c1-400)" >&2
wait_for "the probe to log the window again" 60 probe_holds "d.at > $installed_at" || echo "note: the probe logged nothing after the install" >&2
sleep 5
toggle_and_record back install-after "turned back after the install" second-core "$MACHINE_TAB" "$MACHINE_TERM"
[ "$TOGGLE_LANDED" = yes ] || return 0
toggle_and_record on install-after "turned into its chat again after the install" second-core "$MACHINE_TAB" "$MACHINE_TERM"
return 0
}
unit "the second core: the mods are installed again over the running app with a chat pane open, then the pane is turned back and on again" --needs "the second core: Claude Code finishes one turn" install_over_running_app

check_install_landing() { judge second-core install-after landing 2; }
unit "the second core: after the install over the running app the toggle turns the pane back and on again within 5 s" --needs "the second core: Claude Code finishes one turn" check_install_landing
check_install_rule() { judge second-core install-open,install-after unplaced-rule 2; }
unit "the second core: around the install over the running app the terminal turned into its chat is under no Unplaced row, by the sidebar's rule" --needs "the second core: Claude Code finishes one turn" check_install_rule
check_install_drawn() { judge second-core install-open,install-after unplaced-drawn 2; }
unit "the second core: around the install over the running app the terminal turned into its chat is under no drawn Unplaced row" --needs "the second core: Claude Code finishes one turn" --needs "the drawn oracle finds the Unplaced header only in the shot with the control terminal" check_install_drawn
check_install_card() { judge second-core install-open,install-after card 2; }
unit "the second core: around the install over the running app the terminal turned into its chat keeps its agent card" --needs "the second core: Claude Code finishes one turn" check_install_card

echo "chat-remote proof: done"
report_end
