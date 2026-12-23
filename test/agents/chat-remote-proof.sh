#!/bin/bash
# Runs in the chat's Docker harness (run.sh chat-remote): shows, in the real app, what happens to a Claude Code's agent card,
# its row under the sidebar's "Unplaced" and the chat toggle when its pane turns into its chat and back, on this computer
# (the Default workspace) and on a second herdr-core reached as another machine (`hc machine add --via`, as paste-proof.sh
# does), there with a workspace whose core is that machine active, as a person who works on it has. Claude Code runs on the
# fake model server in a tab with a second pane (a `sleep` terminal on its right). The mode observes: it changes no file of
# the checkout.
#
# For each place the pane is turned into its chat and back with `chat.toggle` five times while Claude Code is idle (no prompt
# sent), twice after one finished turn, and once while a turn runs (the fake server's held prompt, a `sleep 600` tool call,
# which Escape then stops). On the second core the toggle that turns the pane back is then pressed while `bin/install`
# installs the mods over the running app: a `cp` first on the install's PATH presses it as the install is about to write the
# chat toggle's mod. The pane is then turned into its chat and back five more times.
#
# Last, a reload cuts the toggle while it turns the second core's pane into its chat, between terminal.park and pane.split:
# the same `cp` writes the chat toggle's manifest, waits for almost as long as the app takes to reload the mod (measured
# first, by writing the manifest over itself), presses the toggle and holds the install until the reload is over. Up to three
# installs move the press until the cut falls there; the one that does, or the third, is recorded with the window right after
# the reload and after the next instance's repair. The pane is then turned into its chat and back five more times.
#
# The workspace: no harness mode makes one active, so the run writes the store the sidebar follows
# (<app home>/workspaces/workspaces.json) with one workspace whose core is the machine, and chooses it in the workspace
# popup with the pointer, after this computer's runs.
#
# After each toggle, once it has ended in its log (or 20 s passed) and the probe mod has logged the window (probe-lib.sh),
# one record is written to /out/chat-remote/states.jsonl and printed:
#   - the active workspace, the shared chat.panes pairs, and whether one names the terminal with the address terminals()
#     gives it
#   - the terminal's terminals() row (address as written, status, state, labels) and the rows whose address ends in the same
#     terminal id but is not that address
#   - agents() for it
#   - the sidebar's agent card for it, two ways. By the rule: visibleAgents over withChatAgents, the checkout's functions the
#     Agents list runs, with the window's agents(), terminals(), panes(), spaces(), the shared pairs, the app's store and the
#     active workspace. Drawn: a shot of the sidebar is searched for the card's last line (the space's badge and name)
#   - whether the terminal is under Unplaced, two ways: the sidebar's own rule (unplacedTerminals, over the same window data),
#     and the drawn header, searched in the same shot, since the accessibility tree names only buttons
#   - the toggle's `chat-toggle:` lines of every <app home>/logs/*.log that were not printed before
#   - how long the toggle took to show in panes(): the probe looks every 300 ms and the poll every 0.2 s, so a time is good
#     to about half a second
# The pixels are cut from control shots and the oracles checked before any toggle: the Unplaced header from a shot taken
# while a terminal no space holds exists, and each place's card from the two shots whose only difference is the card's
# focus highlight (its pane focused, the other pane focused), which the rule says hold the card.
#
# Each line of the report names its place and phase; a check that does not hold is a finding and stays failed, with the facts
# recorded at that state in its message, and a fact that could not be read (a shot, a record, a log line, the judge itself)
# fails its check. For each place and phase:
#   - no Unplaced row names the terminal, by the rule and as drawn
#   - the terminal keeps its agent card, by the rule and as drawn
#   - each toggle shows within 5 s, and its log lines start it, land every step and end it, with no override
#   - in the working phase, the terminal reports working
#   - in the five idle round trips and the five after the reinstall, no line says an earlier toggle was overridden and every
#     toggle that started has its end line before the next press
#   - during the reinstall, the mods were written between the toggle's start and end lines
#   - for the cut turn into the chat, the reload fell between park and split, the window showed the terminal in no pane and
#     its tab no chat pane right after it, and the repair put the terminal back in its tab
# Shots go to /out/chat-remote/shots, the log to /out/chat-remote/chat-remote-proof.log, the records to
# /out/chat-remote/states.jsonl, and the app's logs, the probe's log and the installs' output beside them. Run it under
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
STORE=$HERDR_APP_HOME/workspaces/workspaces.json
REMOTE_WORKSPACE=remote
HELD_PROMPT=$(node -p 'require("/agents/replies.json").held.prompt')
# Where the sidebar's workspace header is drawn in the 1440x900 window, and where the popup it opens draws its second row,
# the first workspace after Default.
HEADER_X=57
HEADER_Y=77
ROW_X=150
ROW_Y=130
# How many times the pane is turned into its chat and back while Claude Code is idle, after a finished turn, while a turn
# runs, after the reinstall, and after the repair of a cut toggle.
IDLE_CYCLES=5
TURN_CYCLES=2
WORKING_CYCLES=1
REINSTALLED_CYCLES=5
REPAIRED_CYCLES=5
# How long before the measured reload the toggle is pressed to cut it, in ms: time for the app to hear the command and
# run the park, and less than the park takes to show, which the toggle waits for before it splits.
CUT_MARGIN_MS=70
# How long the install is held after that press, so no later write of it moves the reload or reloads the mod again.
CUT_HOLD_S=2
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
# say about it (its agent card and whether it is under Unplaced), with the app's store and active workspace, and what the
# window lists for it. One JSON line. It exits non-zero when a fact it needs is missing.
cat > "$SCRATCH/state.mjs" <<'STATE'
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";

const [rowsFile, terminal, tab, place, phase, label, parked, toggleMs, landed, drawn, linesFile, pressedAt, storeFile, cardDrawn, extra] =
  process.argv.slice(2);
const { withChatAgents, visibleAgents, unplacedTerminals } = await import(rowsFile);
const { parseStore } = await import(join(dirname(rowsFile), "store.ts"));
const d = JSON.parse(readFileSync(0, "utf8"));
if (d.active === undefined) throw new Error("the window record names no active workspace");
const { store, error } = parseStore(existsSync(storeFile) ? readFileSync(storeFile, "utf8") : "");
if (error !== undefined) throw new Error(`the workspace store ${storeFile} is unreadable: ${error}`);
const workspace = store.workspaces.find((w) => w.id === d.active);
const idOf = (address) => String(address).split("/").pop();
const all = withChatAgents(d.agents, d.terminals, d.panes, d.spaces, d.chatPanes);
const sidebar = visibleAgents(store, d.active, all, d.spaces).filter((a) => a.address === terminal);
const unplaced = unplacedTerminals(store, d.active, d.terminals, d.spaces, d.machines, d.chatPanes, d.panes).map((t) => t.address);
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
  window_at: d.at,
  terminal,
  active_workspace: workspace === undefined ? "Default" : `${workspace.name} (core ${workspace.machine ?? "none"})`,
  pairs,
  pair_names_terminal: pairs === null ? null : pairs.some((p) => p[1] === terminal),
  terminal_row: row && { address: row.address, status: row.status, state: row.state, labels: row.labels },
  other_rows_with_its_id: d.terminals.filter((t) => t.address !== terminal && idOf(t.address) === idOf(terminal)).map((t) => ({ address: t.address, status: t.status, state: t.state })),
  agents_rows: d.agents.filter((a) => idOf(a.address) === idOf(terminal)),
  agent_in_data: all.filter((a) => a.address === terminal).map((a) => ({ space: a.space, pane: a.pane, status: a.status, chat: a.chat ?? false })),
  sidebar_rows: sidebar.map((a) => ({ address: a.address, space: a.space, pane: a.pane, status: a.status, chat: a.chat ?? false })),
  card_listed: sidebar.length === 1,
  card_drawn: cardDrawn,
  unplaced,
  unplaced_by_rule: unplaced.includes(terminal),
  unplaced_drawn: drawn,
  panes_of_tab: d.panes.filter((p) => p.tab === tab).map((p) => p.mod ?? p.terminal),
  toggle_lines: lines,
  ...JSON.parse(extra),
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

# The agent card in a shot of the sidebar, all images raw 8-bit grey, W wide and HGT tall:
#   calibrate <focused> <unfocused> <template> <blanked>  the card is what changes between the shot with its pane focused
#     and the shot with the other pane focused; the pixels of its last line (the space's badge and name) are cut from the
#     first into <template>, and <blanked> is that shot with the card painted over
#   find <shot> <template>   whether those pixels are anywhere in a shot, by correlation, so the card's highlight does not
#     change the answer
cat > "$SCRATCH/card.mjs" <<'CARD'
import { readFileSync, writeFileSync } from "node:fs";

const [mode, ...args] = process.argv.slice(2);
const width = Number(process.env.W);
const height = Number(process.env.HGT);
const CHANGED = 6;
const INK = 30;
const WORD_GAP = 14;
const SAME = 0.9;
// The sidebar ends here; past it the crop holds the edge of the first pane, whose outline changes with the focus too.
const EDGE = 267;

// The box of the pixels of the sidebar that differ between two images; undefined when none does.
function changed(a, b) {
  let [x0, y0, x1, y1] = [width, height, -1, -1];
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < Math.min(width, EDGE); x += 1) {
      if (Math.abs(a[y * width + x] - b[y * width + x]) <= CHANGED) continue;
      [x0, y0, x1, y1] = [Math.min(x0, x), Math.min(y0, y), Math.max(x1, x), Math.max(y1, y)];
    }
  }
  return x1 < 0 ? undefined : { x0, y0, x1, y1 };
}

// The most frequent grey level of a box.
function background(image, { x0, y0, x1, y1 }) {
  const count = new Array(256).fill(0);
  for (let y = y0; y <= y1; y += 1) for (let x = x0; x <= x1; x += 1) count[image[y * width + x]] += 1;
  return count.indexOf(Math.max(...count));
}

// The closest match of a template in an image: the correlation (1 is the same pixels up to brightness and contrast) and where.
function closest(image, { w, h, pixels }) {
  const mean = pixels.reduce((s, p) => s + p, 0) / pixels.length;
  const centred = pixels.map((p) => p - mean);
  const norm = Math.sqrt(centred.reduce((s, p) => s + p * p, 0));
  const sums = new Float64Array((width + 1) * (height + 1));
  const squares = new Float64Array((width + 1) * (height + 1));
  for (let y = 0; y < height; y += 1) {
    let [row, rowSquare] = [0, 0];
    for (let x = 0; x < width; x += 1) {
      const p = image[y * width + x];
      [row, rowSquare] = [row + p, rowSquare + p * p];
      sums[(y + 1) * (width + 1) + x + 1] = sums[y * (width + 1) + x + 1] + row;
      squares[(y + 1) * (width + 1) + x + 1] = squares[y * (width + 1) + x + 1] + rowSquare;
    }
  }
  const within = (table, x, y) =>
    table[(y + h) * (width + 1) + x + w] - table[y * (width + 1) + x + w] - table[(y + h) * (width + 1) + x] + table[y * (width + 1) + x];
  let [best, at] = [0, "nowhere"];
  for (let y = 0; y + h <= height; y += 1) {
    for (let x = 0; x + w <= width; x += 1) {
      const sum = within(sums, x, y);
      const spread = within(squares, x, y) - (sum * sum) / (w * h);
      // A flat part of the sidebar holds no line of text.
      if (spread < w * h * 4) continue;
      let cross = 0;
      for (let j = 0; j < h; j += 1) for (let i = 0; i < w; i += 1) cross += image[(y + j) * width + x + i] * centred[j * w + i];
      const same = cross / (Math.sqrt(spread) * norm);
      if (same > best) [best, at] = [same, `${x},${y}`];
    }
  }
  return { best, at };
}

function calibrate(focusedFile, unfocusedFile, templateFile, blankedFile) {
  const a = readFileSync(focusedFile);
  const card = changed(a, readFileSync(unfocusedFile));
  if (card === undefined) throw new Error("the two shots do not differ");
  const size = `x ${card.x0}..${card.x1}, y ${card.y0}..${card.y1}`;
  console.log(`the shots differ in ${size}`);
  if (card.x1 - card.x0 < 200 || card.y1 - card.y0 < 40 || card.y1 - card.y0 > 140) throw new Error(`${size} is not the size of a card`);
  const paper = background(a, card);
  const inked = (x, y) => Math.abs(a[y * width + x] - paper) > INK;
  const inkedRow = (y) => {
    for (let x = card.x0 + 6; x <= card.x1 - 6; x += 1) if (inked(x, y)) return true;
    return false;
  };
  let bottom = card.y1 - 2;
  while (bottom > card.y0 && !inkedRow(bottom)) bottom -= 1;
  let top = bottom;
  while (top > card.y0 && inkedRow(top - 1)) top -= 1;
  const inkedColumn = (x) => {
    for (let y = top; y <= bottom; y += 1) if (inked(x, y)) return true;
    return false;
  };
  let left = card.x0 + 6;
  while (left < card.x1 && !inkedColumn(left)) left += 1;
  let right = left;
  for (let x = left; x < card.x1 - 6 && x - right < WORD_GAP; x += 1) if (inkedColumn(x)) right = x;
  if (bottom - top < 7 || right - left < 30) throw new Error(`no line of text at the foot of the card (${right - left + 1}x${bottom - top + 1})`);
  const [x, y, w, h] = [left - 1, top - 1, right - left + 3, bottom - top + 3];
  const pixels = [];
  for (let j = y; j < y + h; j += 1) pixels.push(...a.subarray(j * width + x, j * width + x + w));
  writeFileSync(templateFile, JSON.stringify({ w, h, pixels }));
  const blanked = Buffer.from(a);
  const around = background(a, { x0: 0, y0: 0, x1: width - 1, y1: height - 1 });
  for (let j = card.y0; j <= card.y1; j += 1) blanked.fill(around, j * width + card.x0, j * width + card.x1 + 1);
  writeFileSync(blankedFile, blanked);
  console.log(`the card's last line is cut from x ${x}, y ${y}, ${w}x${h}`);
}

if (mode === "calibrate") calibrate(...args);
else {
  const [shot, templateFile] = args;
  const { best, at } = closest(readFileSync(shot), JSON.parse(readFileSync(templateFile, "utf8")));
  console.log(`${best >= SAME ? "yes" : "no"} (closest match ${best.toFixed(2)} correlation at ${at})`);
}
CARD

# sidebar_gray <png> <raw file>: the sidebar's crop of a shot as raw 8-bit grey; sets W and HGT for unplaced.mjs.
sidebar_gray() {
  HGT=$(identify -format %h "$1")
  convert "$1" -crop "${SIDEBAR_W}x${HGT}+0+0" +repage -colorspace Gray -depth 8 "gray:$2"
}

# read_sidebar <shot name> <card template>: in one new shot of the sidebar, sets DRAWN, whether the header "Unplaced" is
# drawn, and CARD_DRAWN, whether the card's pixels are: yes, no, or unknown when there is no shot or no template.
read_sidebar() {
  local png=$SHOTS/$1.png card=$2 answer
  DRAWN=unknown
  CARD_DRAWN=unknown
  "$H" shot "$png" > /dev/null 2>&1 || return 0
  sidebar_gray "$png" "$SCRATCH/now.gray" || return 0
  if [ -s "$TEMPLATE" ]; then
    answer=$(W=$SIDEBAR_W HGT=$HGT node "$SCRATCH/unplaced.mjs" find "$SCRATCH/now.gray" "$TEMPLATE") || return 0
    echo "Unplaced header drawn: $1: $answer"
    DRAWN=${answer%% *}
  fi
  if [ -s "$card" ]; then
    answer=$(W=$SIDEBAR_W HGT=$HGT node "$SCRATCH/card.mjs" find "$SCRATCH/now.gray" "$card") || return 0
    echo "agent card drawn: $1: $answer"
    CARD_DRAWN=${answer%% *}
  fi
  return 0
}

# new_toggle_lines: the `chat-toggle:` lines of every log of the app home that were not printed before, in time order, into
# $SCRATCH/toggle-lines.now.
new_toggle_lines() {
  local all=$SCRATCH/toggle-lines.all
  cat "$HERDR_APP_HOME"/logs/*.log 2> /dev/null | grep -F ' chat-toggle: ' | sort -u > "$all" || true
  grep -vxFf "$SEEN_LINES" "$all" > "$SCRATCH/toggle-lines.now" || true
  cat "$SCRATCH/toggle-lines.now" >> "$SEEN_LINES"
}

# window_record <terminal> <tab> <place> <phase> <label> <parked yes|no> <toggle ms> <landed yes|no> <drawn> <toggle lines
# file> <press time in ms> <card drawn> [<more fields as JSON>]: state.mjs over the probe's newest record of the window.
window_record() {
  local terminal=$1 tab=$2 place=$3 phase=$4 label=$5 parked=$6 ms=$7 landed=$8 drawn=$9 lines=${10} pressed=${11} card=${12} extra=${13:-}
  [ -n "$extra" ] || extra='{}'
  grep '"what":"state"' "$PROBE_LOG" | tail -1 | node --experimental-strip-types --disable-warning=ExperimentalWarning "$SCRATCH/state.mjs" \
    "$COPY/src/plugins/workspaces/src/kernel/rows.ts" "$terminal" "$tab" "$place" "$phase" "$label" "$parked" "$ms" "$landed" "$drawn" "$lines" "$pressed" "$STORE" "$card" "$extra"
}

# record_state <place> <phase> <label> <tab> <terminal> <parked yes|no> <toggle ms> <landed yes|no> <press time in ms>
# [<more fields as JSON>]: one record of the window as it is now, appended to the records and printed. It fails when the
# probe has logged nothing since the press, so no record holds the window as it was before.
record_state() {
  local place=$1 phase=$2 label=$3 tab=$4 terminal=$5 parked=$6 ms=$7 landed=$8 pressed=$9 extra=${10:-} record
  sleep 1.5
  at_chat $((WINDOW_W - 60)) $((WINDOW_H / 2))
  wait_for "the probe to log the window after the press" 15 probe_holds "d.at > $pressed" || return 1
  read_sidebar "$(_report_slug "$place-$phase-$label")" "$SCRATCH/card-$place.json"
  new_toggle_lines
  record=$(window_record "$terminal" "$tab" "$place" "$phase" "$label" "$parked" "$ms" "$landed" "$DRAWN" "$SCRATCH/toggle-lines.now" "$pressed" "$CARD_DRAWN" "$extra")
  echo "$record" >> "$RECORDS"
  echo "state: $record"
}

# toggle_log: the `chat-toggle:` lines of every log of the app home.
toggle_log() {
  cat "$HERDR_APP_HOME"/logs/*.log 2> /dev/null | grep -F ' chat-toggle: ' || true
}

# toggle_times <since, ms>: "<start> <end>", the times in ms of the start and end lines of the first toggle that started
# at or after that time; a 0 for a line that is not there.
toggle_times() {
  toggle_log | node -e '
    const since = Number(process.argv[1]) - 50;
    const lines = require("fs").readFileSync(0, "utf8").split("\n").flatMap((line) => {
      const m = /^(\S+) chat-toggle: #(\d+) (.*)$/.exec(line);
      return m === null || Date.parse(m[1]) < since ? [] : [{ at: Date.parse(m[1]), n: m[2], text: m[3] }];
    }).sort((a, b) => a.at - b.at);
    const start = lines.find((l) => l.text.startsWith("started"));
    const end = start && lines.find((l) => l.n === start.n && l.at >= start.at && l.text.startsWith("ended after"));
    console.log((start ? start.at : 0) + " " + (end ? end.at : 0));
  ' "$1"
}

# toggle_ended <since, ms>: true once the toggle pressed at that time has written its end line.
toggle_ended() {
  local times
  times=$(toggle_times "$1")
  [ "${times#* }" != 0 ]
}

# toggle_to <on|back> <tab> <terminal>: focuses the terminal's pane (on) or the tab's chat pane (back), runs `chat.toggle` and
# waits for the tab to show the result, then for the toggle's end line, each for at most LAND_WAIT_S seconds: the tab shows a
# chat pane in the terminal's place before the last step has landed. Sets TOGGLE_MS, the time to show, TOGGLE_LANDED, yes or
# no, and TOGGLE_PRESSED_AT, the time of the press in milliseconds since the epoch.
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
  while ! toggle_ended "$started" && [ $(( $(now_ms) - started )) -lt $((LAND_WAIT_S * 1000)) ]; do
    sleep 0.2
  done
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

# Each check below reads the records of one place and its phases, and names them.
cat > "$SCRATCH/judge.mjs" <<'JUDGE'
import { readFileSync } from "node:fs";

const [file, place, phases, kind, expected, limit] = process.argv.slice(2);
const wanted = phases.split(",");
const placeRows = readFileSync(file, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line)).filter((r) => r.place === place);
const rows = placeRows.filter((r) => wanted.includes(r.phase));
// The states whose terminal has to show nowhere as Unplaced and keep its card: parked behind its chat, and the states a
// toggle pressed during the reinstall and a cut toggle's repair left, whatever they are.
const heldRows = rows.filter((r) => r.parked || r.phase === "install-inflight" || r.phase === "on-cut");
const PLACES = { "this-computer": "this computer", "second-core": "second core" };
const PHASES = {
  idle: "idle",
  turn: "after a finished turn",
  working: "while a turn runs",
  "install-open": "before the reinstall",
  "install-inflight": "pressed during the reinstall",
  reinstalled: "after the reinstall",
  "on-cut": "cut while it turns into its chat",
  repaired: "after the repair",
};
const where = `${PLACES[place] ?? place}, ${wanted.map((p) => PHASES[p] ?? p).join(" and ")}`;
const short = (value) => JSON.stringify(value);
const toggleLog = (r) => (r.toggle_lines.length === 0 ? "no chat-toggle line" : r.toggle_lines.map((l) => l.replace(/^\S+ chat-toggle: /, "")).join(" | "));
const out = (verdict, text, detail) => console.log([verdict, `${where}: ${text}`, ...(detail === undefined ? [] : [detail])].join("\t"));
const number = (r) => rows.indexOf(r) + 1;

// The toggle's lines are `<ISO time> chat-toggle: #<n> <message>`. A line says an earlier toggle was overridden when it says the
// earlier one never finished and the press started anyway.
const TOGGLE_LINE = /^(\S+) chat-toggle: #(\d+) (.*)$/;
const OVERRIDE = /never finished|starts anyway|overrid/i;
// A step that did not show, a toggle that gave up or threw, what it undid, and a press over a toggle that never ended.
const FAULT = /did not land|^stopped:|^error:|^recovery:|never finished/;

// The toggle a record's press started: the first start line written from the press on, or the first of those `picks` takes,
// and the lines of its number up to the next start of that number (a mod loaded again counts its toggles from 1).
const allLines = placeRows.flatMap((r) => r.toggle_lines).flatMap((line) => {
  const m = TOGGLE_LINE.exec(line);
  return m === null ? [] : [{ at: Date.parse(m[1]), n: m[2], message: m[3] }];
}).sort((a, b) => a.at - b.at);
function toggleOf(r, picks = () => true) {
  const next = placeRows[placeRows.indexOf(r) + 1]?.pressed_at ?? Infinity;
  const start = allLines.find((l) => l.message.startsWith("started") && picks(l.message) && l.at >= r.pressed_at - 50 && l.at < next);
  if (start === undefined) return undefined;
  const again = allLines.find((l) => l.n === start.n && l.message.startsWith("started") && l.at > start.at);
  const lines = allLines.filter((l) => l.n === start.n && l.at >= start.at && l.at < (again?.at ?? Infinity));
  return { n: start.n, start, lines, end: lines.find((l) => l.message.startsWith("ended after")) };
}

// The steps a toggle's start line names with fewer `landed` lines than it names them.
function unlanded(toggle) {
  const named = /steps (.*)$/.exec(toggle.start.message)?.[1].split(", ") ?? [];
  const shown = toggle.lines.flatMap((l) => /^(\S+) landed after /.exec(l.message)?.[1] ?? []);
  const count = (list, name) => list.filter((item) => item === name).length;
  if (named.length === 0) return [`#${toggle.n} names no step`];
  return [...new Set(named)]
    .filter((name) => count(shown, name) < count(named, name))
    .map((name) => `#${toggle.n} names ${name} ${count(named, name)} time(s) and logs it landed ${count(shown, name)}`);
}

// What is wrong with a toggle's log: a fault line, a named step with no landed line, or no end line.
function logFaults(toggle) {
  const wrong = toggle.lines.filter((l) => FAULT.test(l.message)).map((l) => `#${l.n} ${l.message}`);
  wrong.push(...unlanded(toggle));
  if (toggle.end === undefined) wrong.push(`#${toggle.n} has no end line`);
  return wrong;
}

// What is wrong with a record's toggle; nothing when it showed in time and its log starts it, lands every step and ends it.
function faults(r) {
  const wrong = [];
  if (!r.landed) wrong.push(`did not show after ${r.toggle_ms} ms`);
  else if (r.toggle_ms > Number(limit)) wrong.push(`showed after ${r.toggle_ms} ms`);
  const toggle = toggleOf(r);
  if (toggle === undefined) return [...wrong, "no start line for this press"];
  return [...wrong, ...logFaults(toggle)];
}

const repairSaid = (r) => r.toggle_lines.some((l) => l.includes(`chat-toggle: repair: terminal ${r.terminal} `));
const chatPaneStands = (r) => r.panes_of_tab.includes("chat-view");

// What keeps a record from showing a reload that cut the toggle after its park and before its split: the next instance says
// it repairs the terminal only when it found it in no pane and in no chat pane of the toggle's.
function cutFaults(r) {
  const wrong = [];
  if (!repairSaid(r)) wrong.push("no repair line names the terminal");
  if (r.toggle_lines.some((l) => l.includes(" pane.split landed "))) wrong.push("the split landed before the cut");
  if (chatPaneStands(r)) wrong.push("the tab holds a chat pane, so the split ran");
  return wrong;
}

// What is wrong with the window and the log a repair left.
function repairFaults(r) {
  const wrong = [];
  if (!r.panes_of_tab.includes(r.terminal)) wrong.push("no pane of its tab shows the terminal");
  if (chatPaneStands(r)) wrong.push("the tab holds a chat pane");
  const repair = toggleOf(r, (message) => message.includes("terminal.keep") && !message.includes("terminal.park"));
  if (repair === undefined) return [...wrong, "no toggle of a repair started"];
  return [...wrong, ...logFaults(repair)];
}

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
  verdict("no Unplaced row names the terminal, by the sidebar's own rule with the active workspace", heldRows.filter((r) => r.unplaced_by_rule),
    (r) => `unplacedTerminals lists ${short(r.unplaced)} in ${r.active_workspace}; terminals() row ${short(r.terminal_row)}`, wantedCount, heldRows);
} else if (kind === "unplaced-drawn") {
  verdict("no Unplaced row is drawn for the terminal, in a shot of the sidebar", heldRows.filter((r) => r.unplaced_drawn !== "no"),
    (r) => (r.unplaced_drawn === "unknown" ? "the header could not be read (no shot, or no template)" : `the shot holds the Unplaced header; the rule lists ${short(r.unplaced)}`), wantedCount, heldRows);
} else if (kind === "card") {
  verdict("the Agents list lists the terminal's card once, by visibleAgents over withChatAgents with the active workspace", heldRows.filter((r) => !r.card_listed || (r.parked && r.sidebar_rows[0].chat !== true)),
    (r) => `active workspace ${r.active_workspace}; terminals() row ${short(r.terminal_row)}; agents() ${short(r.agents_rows)}; before the workspace's filter ${short(r.agent_in_data)}; listed ${short(r.sidebar_rows)}; shared pairs ${short(r.pairs)}${r.other_rows_with_its_id.length > 0 ? `; other rows with its id ${short(r.other_rows_with_its_id)}` : ""}`, wantedCount, heldRows);
} else if (kind === "card-drawn") {
  verdict("the terminal's card is drawn in a shot of the sidebar", heldRows.filter((r) => r.card_drawn !== "yes"),
    (r) => `${r.card_drawn === "unknown" ? "the card could not be read (no shot, or no template)" : "the shot does not hold the card's pixels"}; the rule lists ${short(r.sidebar_rows)} in ${r.active_workspace}`, wantedCount, heldRows);
} else if (kind === "landing") {
  verdict(`each toggle shows within ${Number(limit) / 1000} s and its log starts it, lands every step and ends it`, rows.filter((r) => faults(r).length > 0),
    (r) => `${faults(r).join(", ")}; panes of the tab ${short(r.panes_of_tab)}; toggle log: ${toggleLog(r)}`, wantedCount, rows);
} else if (kind === "working") {
  verdict("the terminal reports working", rows.filter((r) => r.terminal_row?.status !== "working"),
    (r) => `terminals() row ${short(r.terminal_row)}`, wantedCount, rows);
} else if (kind === "cut") {
  verdict("the reload cut the toggle after terminal.park and before pane.split", rows.filter((r) => cutFaults(r).length > 0),
    (r) => `attempt ${r.attempt}: ${cutFaults(r).join(", ")}; panes of the tab ${short(r.panes_of_tab)}; toggle log: ${toggleLog(r)}`, wantedCount, rows);
} else if (kind === "parked") {
  verdict("right after the reload the window showed the terminal in no pane and its tab no chat pane", rows.filter((r) => r.after_reload === null),
    (r) => `attempt ${r.attempt}: no record of the window from the reload on shows that; toggle log: ${toggleLog(r)}`, wantedCount, rows);
} else if (kind === "repaired") {
  verdict("the repair put the terminal back in its tab with no chat pane, landing every step and ending", rows.filter((r) => repairFaults(r).length > 0),
    (r) => `attempt ${r.attempt}: ${repairFaults(r).join(", ")}; panes of the tab ${short(r.panes_of_tab)}; toggle log: ${toggleLog(r)}`, wantedCount, rows);
} else if (kind === "in-flight") {
  const during = (r) => {
    const toggle = toggleOf(r);
    return toggle !== undefined && Number.isFinite(r.write_at) && toggle.start.at <= r.write_at && (toggle.end === undefined || r.write_at < toggle.end.at);
  };
  verdict("the install wrote the chat toggle's mod between the toggle's start and end lines", rows.filter((r) => !during(r)),
    (r) => `written at ${r.write_at ?? "no time"}, the toggle's lines from ${toggleOf(r)?.start.at ?? "none"} to ${toggleOf(r)?.end?.at ?? "none"}`, wantedCount, rows);
}
JUDGE

# judge <place> <phases> <kind> <how many states to expect> [limit]: facts and failed checks from the records. A judge that
# exits non-zero or says nothing is a failed check of its own.
judge() {
  local verdict text detail status=0 said=0
  node "$SCRATCH/judge.mjs" "$RECORDS" "$1" "$2" "$3" "$4" "${5:-$LAND_LIMIT_MS}" > "$SCRATCH/judge.out" 2> "$SCRATCH/judge.err" || status=$?
  while IFS=$'\t' read -r verdict text detail; do
    case $verdict in
      fact) fact "$text" ;;
      unmet) unmet "$text" "$detail" ;;
      *) continue ;;
    esac
    said=$((said + 1))
  done < "$SCRATCH/judge.out"
  if [ "$status" -ne 0 ] || [ "$said" -eq 0 ]; then
    cat "$SCRATCH/judge.err" >&2
    unmet "$1, $2: the $3 check is judged" "judge.mjs exited $status with $said verdicts: $(tail -c 300 "$SCRATCH/judge.err")"
  fi
}

# judge_phase <place> <phase> <parked states> <toggles>: the facts every place and phase is judged on.
judge_phase() {
  judge "$1" "$2" unplaced-rule "$3"
  judge "$1" "$2" unplaced-drawn "$3"
  judge "$1" "$2" card "$3"
  judge "$1" "$2" card-drawn "$3"
  judge "$1" "$2" landing "$4"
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
# Claude Code allowed to run the held prompt's command, so that turn runs its tool instead of asking.
printf '#!/bin/bash\nexec /tmp/in-work claude --allowedTools "Bash(sleep 600)"\n' > /tmp/claude-may-wait
chmod +x /tmp/claude-may-wait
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
# The probe looks more often here: after a cut toggle the window holds the state to record only until the repair lands.
sed -i 's/cx\.timer\.every(300,/cx.timer.every(100,/' "$HERDR_APP_HOME/mods/pane-probe/main.js"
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
CONTROL="this computer, before the first toggle"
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
  : > "$SCRATCH/no-lines"
  answer=$(window_record "$address" none control control control no 0 no unknown "$SCRATCH/no-lines" 0 unknown)
  if [ "$(node -p 'JSON.parse(process.argv[1]).unplaced_by_rule' "$answer")" = true ]; then
    fact "$CONTROL: the sidebar's rule lists a terminal no space holds under Unplaced"
  else
    unmet "$CONTROL: the sidebar's rule lists a terminal no space holds under Unplaced" "unplacedTerminals lists $(node -p 'JSON.stringify(JSON.parse(process.argv[1]).unplaced)' "$answer") for $address"
  fi
  sidebar_gray "$before" "$SCRATCH/without.gray"
  sidebar_gray "$after" "$SCRATCH/with.gray"
  cp "$before" "$SHOTS/control-without.png"
  cp "$after" "$SHOTS/control-with.png"
  W=$SIDEBAR_W HGT=$HGT node "$SCRATCH/unplaced.mjs" calibrate "$SCRATCH/without.gray" "$SCRATCH/with.gray" "$TEMPLATE" || unmet "$CONTROL: the shots with and without the control terminal differ by a header and a row" "they do not; the log above has the box"
  hc kill unplaced-control > /dev/null 2>&1 || true
  wait_for "the control terminal to end" 30 probe_holds '!d.terminals.some(t => t.name === "unplaced-control" && t.state === "live")' || true
  hc rm unplaced-control > /dev/null 2>&1 || true
  return 0
}
unit "the control: a terminal no space holds is under Unplaced by the sidebar's rule and its header is found in a shot" --needs "the agents plugin builds and installs, and the probe mod logs the window" check_unplaced_control

# A header template that fails its oracle is removed, so every drawn Unplaced check reads unknown and fails.
check_drawn_oracle() {
  sidebar_gray "$SCRATCH/control-with.png" "$SCRATCH/with.gray"
  sidebar_gray "$SCRATCH/control-without.png" "$SCRATCH/without.gray"
  local with without
  with=$(W=$SIDEBAR_W HGT=$HGT node "$SCRATCH/unplaced.mjs" find "$SCRATCH/with.gray" "$TEMPLATE")
  without=$(W=$SIDEBAR_W HGT=$HGT node "$SCRATCH/unplaced.mjs" find "$SCRATCH/without.gray" "$TEMPLATE")
  echo "the shot with the control terminal: $with"
  echo "the shot without it: $without"
  case $with in yes*) fact "$CONTROL: the Unplaced header is found in the shot taken with the control terminal" ;; *) unmet "$CONTROL: the Unplaced header is found in the shot taken with the control terminal" "$with"; rm -f "$TEMPLATE" ;; esac
  case $without in no*) fact "$CONTROL: the Unplaced header is not found in the shot taken without it" ;; *) unmet "$CONTROL: the Unplaced header is not found in the shot taken without it" "$without"; rm -f "$TEMPLATE" ;; esac
  return 0
}
unit "the drawn oracle finds the Unplaced header only in the shot with the control terminal" --needs "the control: a terminal no space holds is under Unplaced by the sidebar's rule and its header is found in a shot" check_drawn_oracle

# control_shot <pane> <png>: the window with that pane focused.
control_shot() {
  app_do pane.focus "{\"pane\":\"$1\"}" > /dev/null
  wait_for "the pane $1 to be focused" 15 probe_holds "d.focused !== null && d.focused.pane === \"$1\"" || harness_fails "the pane $1 did not take the focus"
  at_chat $((WINDOW_W - 60)) $((WINDOW_H / 2))
  sleep 2
  "$H" shot "$2" > /dev/null || harness_fails "no shot"
}

# card_found <yes|no> <gray shot> <template> <what>: one fact of the card's oracle.
card_found() {
  local answer
  answer=$(W=$SIDEBAR_W HGT=$HGT node "$SCRATCH/card.mjs" find "$2" "$3")
  echo "$4: $answer"
  case $answer in "$1 "*) fact "$4" ;; *) unmet "$4" "$answer"; rm -f "$3" ;; esac
}

# check_card_oracle <place> <place name> <tab> <terminal>: the card is known to be drawn (the rule with the active
# workspace lists it) in the two control shots; its pixels are cut from what the focus changes, found in both, and found
# nowhere once the card is painted over. A template that fails this is removed, so every drawn card check reads unknown.
check_card_oracle() {
  local place=$1 control="$2, before the first toggle" tab=$3 terminal=$4 agent other answer
  local focused=$SHOTS/card-control-$1-focused.png unfocused=$SHOTS/card-control-$1-unfocused.png template=$SCRATCH/card-$1.json
  app_do tab.select "{\"id\":\"$tab\"}" > /dev/null
  agent=$(pane_of "$terminal")
  other=$(probe_now "(d.panes.find(p => p.tab === \"$tab\" && p.pane !== \"$agent\") || {}).pane || \"\"")
  [ -n "$agent" ] && [ -n "$other" ] || { echo "tab $tab lists no pane of $terminal beside a second one: $(probe_now 'JSON.stringify(d.panes)')" >&2; return 1; }
  control_shot "$other" "$unfocused"
  control_shot "$agent" "$focused"
  : > "$SCRATCH/no-lines"
  answer=$(window_record "$terminal" "$tab" "$place" control control no 0 no unknown "$SCRATCH/no-lines" 0 unknown)
  if [ "$(node -p 'JSON.parse(process.argv[1]).card_listed' "$answer")" = true ]; then
    fact "$control: the sidebar's rule with the active workspace lists the terminal's card, in $(node -p 'JSON.parse(process.argv[1]).active_workspace' "$answer")"
  else
    unmet "$control: the sidebar's rule with the active workspace lists the terminal's card" "$answer"
  fi
  sidebar_gray "$unfocused" "$SCRATCH/unfocused.gray"
  sidebar_gray "$focused" "$SCRATCH/focused.gray"
  W=$SIDEBAR_W HGT=$HGT node "$SCRATCH/card.mjs" calibrate "$SCRATCH/focused.gray" "$SCRATCH/unfocused.gray" "$template" "$SCRATCH/blanked.gray" || { unmet "$control: the shots with the card's pane focused and not focused differ by a card" "they do not; the log above has the box"; return 0; }
  card_found yes "$SCRATCH/focused.gray" "$template" "$control: the card's pixels are found in the shot with its pane focused"
  [ ! -s "$template" ] || card_found yes "$SCRATCH/unfocused.gray" "$template" "$control: the card's pixels are found in the shot with the other pane focused"
  [ ! -s "$template" ] || card_found no "$SCRATCH/blanked.gray" "$template" "$control: the card's pixels are nowhere else in the sidebar"
  return 0
}

# --- This computer.
start_local_claude() {
  local answer
  answer=$(app_do tab.new '{"name":"idle-local","argv":["bash","-c","exec /tmp/claude-may-wait"]}')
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

check_local_card_oracle() { check_card_oracle this-computer "this computer" "$LOCAL_TAB" "$LOCAL_TERM"; }
unit "this computer: the drawn oracle finds the terminal's card only where it is drawn" --needs "this computer: Claude Code starts idle in a tab with a second pane" check_local_card_oracle

drive_local_idle() {
  run_cycles this-computer idle "$IDLE_CYCLES" "$LOCAL_TAB" "$LOCAL_TERM"
  return 0
}
unit "this computer: an idle Claude Code's pane is turned into its chat and back five times" --needs "this computer: Claude Code starts idle in a tab with a second pane" drive_local_idle

check_local_idle() {
  judge_phase this-computer idle "$IDLE_CYCLES" $((IDLE_CYCLES * 2))
  judge this-computer idle overrides "$IDLE_CYCLES"
  judge this-computer idle lock-released "$IDLE_CYCLES"
}
unit "this computer: the facts of each idle state" --needs "this computer: Claude Code starts idle in a tab with a second pane" check_local_idle

# finish_turn <place name> <tab> <terminal>: one prompt, answered to its end.
finish_turn() {
  app_do tab.select "{\"id\":\"$2\"}" > /dev/null
  hc send "$3" -- "$PROMPT" > /dev/null 2>&1
  wait_for "the turn to end" 90 screen_has "$3" "Done: fake-tool-ok" || { hc read "$3" >&2; harness_fails "Claude Code did not finish its turn on $1"; }
  sleep 4
  echo "Claude Code on $1 after one finished turn: terminals() row $(probe_now "JSON.stringify(d.terminals.find(t => t.address === \"$3\"))")"
}

finish_local_turn() { finish_turn "this computer" "$LOCAL_TAB" "$LOCAL_TERM"; }
unit "this computer: Claude Code finishes one turn" --needs "this computer: Claude Code starts idle in a tab with a second pane" finish_local_turn

drive_local_turn() {
  run_cycles this-computer turn "$TURN_CYCLES" "$LOCAL_TAB" "$LOCAL_TERM"
  return 0
}
unit "this computer: a pane after a finished turn is turned into its chat and back twice" --needs "this computer: Claude Code finishes one turn" drive_local_turn

check_local_turn() { judge_phase this-computer turn "$TURN_CYCLES" $((TURN_CYCLES * 2)); }
unit "this computer: the facts of each state after a finished turn" --needs "this computer: Claude Code finishes one turn" check_local_turn

# toggle_while_working <place> <tab> <terminal>: a turn that runs until it is stopped, the pane turned into its chat and
# back meanwhile, then Escape.
toggle_while_working() {
  local place=$1 tab=$2 terminal=$3
  app_do tab.select "{\"id\":\"$tab\"}" > /dev/null
  hc send "$terminal" -- "$HELD_PROMPT" > /dev/null 2>&1
  wait_for "the held tool call on the screen" 60 screen_has "$terminal" "sleep 600" || { hc read "$terminal" >&2; harness_fails "the held turn did not start"; }
  wait_for "the window to report $terminal working" 30 probe_holds "d.terminals.some(t => t.address === \"$terminal\" && t.status === \"working\")" || echo "note: terminals() does not report $terminal working: $(probe_now "JSON.stringify(d.terminals.find(t => t.address === \"$terminal\"))")" >&2
  run_cycles "$place" working "$WORKING_CYCLES" "$tab" "$terminal"
  hc keys "$terminal" escape > /dev/null
  wait_for "the held turn to stop" 30 probe_holds "!d.terminals.some(t => t.address === \"$terminal\" && t.status === \"working\")" || { hc read "$terminal" >&2; echo "the held turn did not stop after Escape" >&2; return 1; }
}

drive_local_working() { toggle_while_working this-computer "$LOCAL_TAB" "$LOCAL_TERM"; }
unit "this computer: a pane is turned into its chat and back while a turn runs" --needs "this computer: Claude Code starts idle in a tab with a second pane" drive_local_working

check_local_working() {
  judge_phase this-computer working "$WORKING_CYCLES" $((WORKING_CYCLES * 2))
  judge this-computer working working $((WORKING_CYCLES * 2))
}
unit "this computer: the facts of each state while a turn runs" --needs "this computer: Claude Code starts idle in a tab with a second pane" check_local_working

# --- The second core, in the workspace whose core it is.
# The store the sidebar follows gets one workspace whose core is the machine; the workspace popup, opened from the
# sidebar's header, lists it under Default, and a click on it makes it the active one.
choose_machine_workspace() {
  mkdir -p "${STORE%/*}"
  printf '{"version":1,"workspaces":[{"id":"%s","name":"Remote core","icon":"layers","color":"accent","machine":"%s"}],"assign":{}}\n' "$REMOTE_WORKSPACE" "$MACHINE" > "$STORE"
  # The sidebar follows the store's folder.
  sleep 3
  at_chat "$HEADER_X" "$HEADER_Y"
  xdotool click 1
  sleep 2
  "$H" shot "$SHOTS/workspace-popup.png" > /dev/null || harness_fails "no shot"
  at_chat "$ROW_X" "$ROW_Y"
  xdotool click 1
  at_chat $((WINDOW_W - 60)) $((WINDOW_H / 2))
  wait_for "the workspace to be the active one" 30 probe_holds "d.active === \"$REMOTE_WORKSPACE\"" || harness_fails "the click did not choose the workspace: the active one is $(probe_now 'JSON.stringify(d.active)')"
  sleep 1
  "$H" shot "$SHOTS/workspace-chosen.png" > /dev/null || harness_fails "no shot"
  return 0
}
unit "the second core: a workspace whose core is it is chosen in the workspace popup and is the active one" --needs "a second herdr-core answers as the machine $MACHINE with its own home" --needs "the agents plugin builds and installs, and the probe mod logs the window" choose_machine_workspace

start_machine_claude() {
  local args answer
  args="{\"name\":\"idle-remote\",\"machine\":\"$MACHINE\",\"folder\":\"/work\",\"argv\":[\"/tmp/claude-may-wait\"]}"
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
unit "the second core: Claude Code starts idle in a tab with a second pane" --needs "the second core: a workspace whose core is it is chosen in the workspace popup and is the active one" start_machine_claude

check_machine_card_oracle() { check_card_oracle second-core "second core" "$MACHINE_TAB" "$MACHINE_TERM"; }
unit "the second core: the drawn oracle finds the terminal's card only where it is drawn" --needs "the second core: Claude Code starts idle in a tab with a second pane" check_machine_card_oracle

drive_machine_idle() {
  run_cycles second-core idle "$IDLE_CYCLES" "$MACHINE_TAB" "$MACHINE_TERM"
  return 0
}
unit "the second core: an idle Claude Code's pane is turned into its chat and back five times" --needs "the second core: Claude Code starts idle in a tab with a second pane" drive_machine_idle

check_machine_idle() {
  judge_phase second-core idle "$IDLE_CYCLES" $((IDLE_CYCLES * 2))
  judge second-core idle overrides "$IDLE_CYCLES"
  judge second-core idle lock-released "$IDLE_CYCLES"
}
unit "the second core: the facts of each idle state" --needs "the second core: Claude Code starts idle in a tab with a second pane" check_machine_idle

finish_machine_turn() { finish_turn "the second core" "$MACHINE_TAB" "$MACHINE_TERM"; }
unit "the second core: Claude Code finishes one turn" --needs "the second core: Claude Code starts idle in a tab with a second pane" finish_machine_turn

drive_machine_turn() {
  run_cycles second-core turn "$TURN_CYCLES" "$MACHINE_TAB" "$MACHINE_TERM"
  return 0
}
unit "the second core: a pane after a finished turn is turned into its chat and back twice" --needs "the second core: Claude Code finishes one turn" drive_machine_turn

check_machine_turn() { judge_phase second-core turn "$TURN_CYCLES" $((TURN_CYCLES * 2)); }
unit "the second core: the facts of each state after a finished turn" --needs "the second core: Claude Code finishes one turn" check_machine_turn

drive_machine_working() { toggle_while_working second-core "$MACHINE_TAB" "$MACHINE_TERM"; }
unit "the second core: a pane is turned into its chat and back while a turn runs" --needs "the second core: Claude Code starts idle in a tab with a second pane" drive_machine_working

check_machine_working() {
  judge_phase second-core working "$WORKING_CYCLES" $((WORKING_CYCLES * 2))
  judge second-core working working $((WORKING_CYCLES * 2))
}
unit "the second core: the facts of each state while a turn runs" --needs "the second core: Claude Code starts idle in a tab with a second pane" check_machine_working

# --- The mods installed again over the running app while a toggle runs on the second core.
# A cp first on the install's PATH. With $PRESS_DIR/armed, as the install is about to write the chat toggle's mod it presses
# the toggle, waits PRESS_LEAD_S seconds for the toggle to start its steps, notes the time and copies. With $PRESS_DIR/cut,
# it writes the mod's manifest, the last of its files, notes the time, waits PRESS_LEAD_S seconds, presses the toggle and
# holds the install PRESS_HOLD_S seconds more.
write_cp_shim() {
  mkdir -p "$SCRATCH/shim"
  cat > "$SCRATCH/shim/cp" <<'SHIM'
#!/bin/sh
for last; do :; done
case $last in
  */mods/chat/)
    if [ -e "$PRESS_DIR/armed" ]; then
      rm "$PRESS_DIR/armed"
      date +%s%3N > "$PRESS_DIR/pressed_at"
      "$APP" do chat.toggle > /dev/null
      sleep "$PRESS_LEAD_S"
      date +%s%3N > "$PRESS_DIR/write_at"
    fi
    if [ -e "$PRESS_DIR/cut" ] && [ "${1##*/}" = mod.json ]; then
      rm "$PRESS_DIR/cut"
      /bin/cp "$@" || exit
      date +%s%3N > "$PRESS_DIR/write_at"
      sleep "$PRESS_LEAD_S"
      date +%s%3N > "$PRESS_DIR/pressed_at"
      "$APP" do chat.toggle > /dev/null
      sleep "$PRESS_HOLD_S"
      exit 0
    fi ;;
esac
exec /bin/cp "$@"
SHIM
  chmod +x "$SCRATCH/shim/cp"
}

# app_log_between <from, ms> <to, ms>: the lines of the app's log written between the two times, as a JSON list.
app_log_between() {
  sed 's/\x1b\[[0-9;]*m//g' /tmp/app.log | node -e '
    const [from, to] = process.argv.slice(1).map(Number);
    const lines = require("fs").readFileSync(0, "utf8").split("\n").filter((line) => {
      const at = Date.parse(line.split(" ")[0]);
      return at >= from && at <= to;
    });
    console.log(JSON.stringify(lines.map((line) => line.slice(0, 260))));
  ' "$1" "$2"
}

# in_flight <start, ms> <end, ms> <written, ms>: the mod was written after the toggle's start line and before its end line.
in_flight() {
  [ "$1" -ne 0 ] && [ "$1" -le "$3" ] && { [ "$2" -eq 0 ] || [ "$3" -lt "$2" ]; }
}

# reinstall_during_toggle <attempt> <lead seconds>: the chat pane open, the install run over the running app with the
# toggle back pressed inside it. Sets PRESSED_AT, WRITE_AT, TOGGLE_START, TOGGLE_END (0 for a line that is not there).
reinstall_during_toggle() {
  local attempt=$1 lead=$2 pane times dir=$SCRATCH/press-$1
  app_do tab.select "{\"id\":\"$MACHINE_TAB\"}" > /dev/null
  if [ -z "$(chat_panes_in "$MACHINE_TAB")" ]; then
    toggle_and_record on install-open "turned into its chat before the reinstall $attempt" second-core "$MACHINE_TAB" "$MACHINE_TERM"
  fi
  pane=$(chat_panes_in "$MACHINE_TAB")
  pane=${pane%% *}
  [ -n "$pane" ] || { echo "no chat pane to press the toggle back from: $(probe_now 'JSON.stringify(d.panes)')" >&2; return 1; }
  app_do pane.focus "{\"pane\":\"$pane\"}" > /dev/null
  sleep 0.5
  mkdir -p "$dir"
  : > "$dir/armed"
  echo "install: attempt $attempt, bin/install over the running app with the chat pane $pane open"
  PATH="$SCRATCH/shim:$PATH" PRESS_DIR=$dir APP=$H PRESS_LEAD_S=$lead sh "$COPY/bin/install" --without editor "$HERDR_APP_HOME" > "$OUT/install-over-running-app.log" 2>&1 || { tail -20 "$OUT/install-over-running-app.log" >&2; harness_fails "bin/install failed over the running app"; }
  [ -s "$dir/write_at" ] || { echo "the install never wrote the chat toggle's mod through cp, so the toggle was not pressed" >&2; return 1; }
  PRESSED_AT=$(cat "$dir/pressed_at")
  WRITE_AT=$(cat "$dir/write_at")
  wait_for "the app to load the layout again" 60 status_is 's.layout === "Workspaces" && s.errors.length === 0' || echo "note: the layout shows errors after the install: $($H status | tr '\n' ' ' | cut -c1-400)" >&2
  while ! toggle_ended "$PRESSED_AT" && [ $(( $(now_ms) - PRESSED_AT )) -lt $((LAND_WAIT_S * 1000)) ]; do
    sleep 0.2
  done
  times=$(toggle_times "$PRESSED_AT")
  TOGGLE_START=${times% *}
  TOGGLE_END=${times#* }
  echo "install: attempt $attempt, toggle pressed at $PRESSED_AT, mod written at $WRITE_AT, start line at $TOGGLE_START, end line at $TOGGLE_END (0: no such line)"
  echo "install: app.log from the press: $(app_log_between $((PRESSED_AT - 500)) $((PRESSED_AT + 5000)))"
  echo "install: chat-toggle lines from the press: $(toggle_log | awk -v since="$(date -u -d "@$((PRESSED_AT / 1000))" +%Y-%m-%dT%H:%M:%S)" '$1 >= since' | tr '\n' '|')"
}

# record_inflight <attempt>: the state the toggle pressed during the reinstall left.
record_inflight() {
  local parked=no landed=no ms=0 extra
  if terminal_back_in "$MACHINE_TERM" "$MACHINE_TAB"; then landed=yes; fi
  if [ -n "$(chat_panes_in "$MACHINE_TAB")" ] && [ -z "$(pane_of "$MACHINE_TERM")" ]; then parked=yes; fi
  if [ "$TOGGLE_END" -ne 0 ]; then ms=$((TOGGLE_END - PRESSED_AT)); fi
  extra=$(node -e 'console.log(JSON.stringify({ attempt: Number(process.argv[1]), write_at: Number(process.argv[2]), app_log: JSON.parse(process.argv[3]) }))' \
    "$1" "$WRITE_AT" "$(app_log_between $((PRESSED_AT - 500)) $((PRESSED_AT + 5000)))")
  record_state second-core install-inflight "toggle back pressed during the reinstall" "$MACHINE_TAB" "$MACHINE_TERM" "$parked" "$ms" "$landed" "$PRESSED_AT" "$extra"
}

# The toggle is shorter than the install, so up to three reinstalls move the press against the write until the write falls
# between the toggle's start and end lines; the last attempt is recorded either way. Then the five round trips.
reinstall_over_running_app() {
  local attempt=0 lead
  write_cp_shim
  for lead in 0 0.03 0.1; do
    attempt=$((attempt + 1))
    reinstall_during_toggle "$attempt" "$lead"
    if in_flight "$TOGGLE_START" "$TOGGLE_END" "$WRITE_AT"; then break; fi
    echo "install: attempt $attempt did not write the mod while the toggle ran"
  done
  record_inflight "$attempt"
  if [ -n "$(chat_panes_in "$MACHINE_TAB")" ]; then
    toggle_and_record back reinstalled "turned back before the round trips" second-core "$MACHINE_TAB" "$MACHINE_TERM"
  fi
  run_cycles second-core reinstalled "$REINSTALLED_CYCLES" "$MACHINE_TAB" "$MACHINE_TERM"
  return 0
}
unit "the second core: the mods are installed again over the running app while a toggle runs, then the pane is turned into its chat and back five times" --needs "the second core: Claude Code starts idle in a tab with a second pane" reinstall_over_running_app

check_reinstall() {
  judge_phase second-core install-open 1 1
  judge second-core install-inflight in-flight 1
  judge_phase second-core install-inflight 1 1
  judge_phase second-core reinstalled "$REINSTALLED_CYCLES" $((REINSTALLED_CYCLES * 2))
  judge second-core reinstalled overrides "$REINSTALLED_CYCLES"
  judge second-core reinstalled lock-released "$REINSTALLED_CYCLES"
}
unit "the second core: the facts of the toggle pressed during the reinstall and of each state after it" --needs "the second core: Claude Code starts idle in a tab with a second pane" check_reinstall

# --- A reload that cuts the toggle while it turns the second core's pane into its chat.
# reload_after <since, ms>: the time, in ms, of the app's first warning from then on that a reload stranded script tasks, within
# three seconds; empty when there is none.
reload_after() {
  app_log_between "$1" $(($1 + 3000)) | node -e '
    const line = JSON.parse(require("fs").readFileSync(0, "utf8")).find((l) => l.includes("a reload stranded script tasks"));
    if (line !== undefined) console.log(Date.parse(line.split(" ")[0]));
  '
}

# reload_delay_ms: how long after the chat toggle's manifest is written the app reloads the mod: the middle one of three
# writes of the same bytes over it; empty when no write was followed by a warning. Each delay is printed to stderr.
reload_delay_ms() {
  local mod=$HERDR_APP_HOME/mods/chat/mod.json copy=$SCRATCH/mod.json since at delays=""
  for _ in 1 2 3; do
    /bin/cp "$mod" "$copy"
    since=$(now_ms)
    /bin/cp "$copy" "$mod"
    sleep 3
    at=$(reload_after "$since")
    echo "cut: the manifest written at $since, the reload's warning at ${at:-never}" >&2
    [ -z "$at" ] || delays="$delays $((at - since))"
  done
  node -p 'const d = process.argv[1].trim().split(/\s+/).filter(Boolean).map(Number).sort((a, b) => a - b); d.length === 0 ? "" : d[Math.floor(d.length / 2)]' "$delays"
}

# toggle_log_since <ms>: the `chat-toggle:` lines written from then on.
toggle_log_since() {
  toggle_log | node -e '
    const since = Number(process.argv[1]) - 50;
    const lines = require("fs").readFileSync(0, "utf8").split("\n").filter((l) => Date.parse(l.split(" ")[0]) >= since);
    console.log(lines.sort().join("\n"));
  ' "$1"
}

# parked_state <tab> <terminal> <since, ms>: the first record of the window from then on in which no pane shows the terminal
# and its tab holds no chat pane, as {at, panes}; null when there is none.
parked_state() {
  grep '"what":"state"' "$PROBE_LOG" | node -e '
    const [tab, terminal, since] = process.argv.slice(1);
    const found = require("fs").readFileSync(0, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)).find((d) =>
      d.at >= Number(since) && !d.panes.some((p) => p.terminal === terminal) && !d.panes.some((p) => p.tab === tab && p.mod === "chat-view"));
    console.log(JSON.stringify(found === undefined ? null : { at: found.at, panes: found.panes.filter((p) => p.tab === tab).map((p) => p.mod ?? p.terminal) }));
  ' "$1" "$2" "$3"
}

# cut_outcome <pressed, ms> <reload, ms or empty>: what the press of a cut attempt came to:
#   cut          the next instance repaired the terminal and the tab holds no chat pane
#   unrepaired   the terminal is in no pane, the tab holds no chat pane and no repair was logged
#   split-ran    a repair was logged, but the split had already been run, so its chat pane stands too
#   before-park  the terminal kept its pane: the reload came before the park
#   late         the turn into the chat started after the reload, so the next instance ran it whole
#   early        the pane turned into its chat before the reload
cut_outcome() {
  local lines times
  lines=$(toggle_log_since "$1")
  if grep -qF "chat-toggle: repair: terminal $MACHINE_TERM " <<< "$lines"; then
    if [ -n "$(chat_panes_in "$MACHINE_TAB")" ]; then echo split-ran; else echo cut; fi
    return 0
  fi
  if [ -n "$(pane_of "$MACHINE_TERM")" ]; then echo before-park; return 0; fi
  if [ -z "$(chat_panes_in "$MACHINE_TAB")" ]; then echo unrepaired; return 0; fi
  times=$(toggle_times "$1")
  if [ -n "$2" ] && [ "${times% *}" -ge "$2" ]; then echo late; else echo early; fi
}

# press_to_cut <attempt> <lead seconds>: the install run over the running app with the toggle pressed that long after the
# chat toggle's manifest is written, the Claude Code pane focused. Sets PRESSED_AT, WRITE_AT and RELOAD_AT (empty when the
# app warned of no reload).
press_to_cut() {
  local attempt=$1 lead=$2 pane dir=$SCRATCH/cut-$1
  new_toggle_lines
  app_do tab.select "{\"id\":\"$MACHINE_TAB\"}" > /dev/null
  pane=$(pane_of "$MACHINE_TERM")
  [ -n "$pane" ] || { echo "no pane shows $MACHINE_TERM to turn into its chat: $(probe_now 'JSON.stringify(d.panes)')" >&2; return 1; }
  app_do pane.focus "{\"pane\":\"$pane\"}" > /dev/null
  sleep 0.5
  mkdir -p "$dir"
  : > "$dir/cut"
  PATH="$SCRATCH/shim:$PATH" PRESS_DIR=$dir APP=$H PRESS_LEAD_S=$lead PRESS_HOLD_S=$CUT_HOLD_S sh "$COPY/bin/install" --without editor "$HERDR_APP_HOME" > "$OUT/install-cut-$attempt.log" 2>&1 || { tail -20 "$OUT/install-cut-$attempt.log" >&2; harness_fails "bin/install failed over the running app"; }
  [ -s "$dir/pressed_at" ] || { echo "the install never wrote the chat toggle's manifest through cp, so the toggle was not pressed" >&2; return 1; }
  PRESSED_AT=$(cat "$dir/pressed_at")
  WRITE_AT=$(cat "$dir/write_at")
  wait_for "the app to load the layout again" 60 status_is 's.layout === "Workspaces" && s.errors.length === 0' || echo "note: the layout shows errors after the install: $($H status | tr '\n' ' ' | cut -c1-400)" >&2
  sleep 4
  RELOAD_AT=$(reload_after "$WRITE_AT")
}

# Cuts the turn into the chat, records the window it left, and turns the pane into its chat and back five times more.
cut_while_turning_on() {
  local attempt delay lead_ms outcome="" step pane extra
  write_cp_shim
  [ -z "$(chat_panes_in "$MACHINE_TAB")" ] || toggle_to back "$MACHINE_TAB" "$MACHINE_TERM"
  delay=$(reload_delay_ms)
  echo "cut: the app reloads the chat mod ${delay:-an unmeasured number of} ms after its manifest is written"
  lead_ms=$((${delay:-450} - CUT_MARGIN_MS))
  for attempt in 1 2 3; do
    [ "$lead_ms" -ge 0 ] || lead_ms=0
    press_to_cut "$attempt" "$(node -p '(Number(process.argv[1]) / 1000).toFixed(3)' "$lead_ms")"
    outcome=$(cut_outcome "$PRESSED_AT" "$RELOAD_AT")
    echo "cut: attempt $attempt, pressed $lead_ms ms after the write at $WRITE_AT (at $PRESSED_AT), reload's warning at ${RELOAD_AT:-never}: $outcome"
    echo "cut: app.log from the press: $(app_log_between $((PRESSED_AT - 100)) $((PRESSED_AT + 2000)))"
    echo "cut: chat-toggle lines from the press: $(toggle_log_since "$PRESSED_AT" | tr '\n' '|')"
    case $outcome in
      cut | unrepaired) break ;;
      split-ran | early) step=60 ;;
      late | before-park) step=-60 ;;
    esac
    [ "$attempt" -lt 3 ] || break
    lead_ms=$((lead_ms + step))
    if [ "$outcome" = split-ran ]; then
      pane=$(chat_panes_in "$MACHINE_TAB")
      app_do pane.close "{\"pane\":\"${pane%% *}\"}" > /dev/null
      sleep 1
    elif [ -n "$(chat_panes_in "$MACHINE_TAB")" ]; then
      toggle_to back "$MACHINE_TAB" "$MACHINE_TERM"
    fi
  done
  extra=$(node -e 'const [attempt, lead, outcome, writeAt, reloadAt, state, appLog] = process.argv.slice(1); console.log(JSON.stringify({ attempt: Number(attempt), lead_ms: Number(lead), outcome, write_at: Number(writeAt), reload_at: reloadAt === "" ? null : Number(reloadAt), after_reload: JSON.parse(state), app_log: JSON.parse(appLog) }))' \
    "$attempt" "$lead_ms" "$outcome" "$WRITE_AT" "$RELOAD_AT" "$(parked_state "$MACHINE_TAB" "$MACHINE_TERM" "${RELOAD_AT:-$((WRITE_AT + ${delay:-450}))}")" "$(app_log_between $((PRESSED_AT - 100)) $((PRESSED_AT + 2000)))")
  record_state second-core on-cut "cut while turning into its chat, after the repair" "$MACHINE_TAB" "$MACHINE_TERM" no 0 no "$PRESSED_AT" "$extra"
  # The record holds what the cut left; the round trips start from the terminal in its pane. A chat pane whose split ran
  # before the cut is one the toggle does not know, so only closing it takes it away.
  pane=$(chat_panes_in "$MACHINE_TAB")
  if [ "$outcome" = split-ran ]; then
    app_do pane.close "{\"pane\":\"${pane%% *}\"}" > /dev/null
    sleep 1
  elif [ -n "$pane" ]; then
    toggle_to back "$MACHINE_TAB" "$MACHINE_TERM"
  fi
  run_cycles second-core repaired "$REPAIRED_CYCLES" "$MACHINE_TAB" "$MACHINE_TERM"
  return 0
}
unit "the second core: a reload cuts the toggle while it turns the pane into its chat, then the pane is turned into its chat and back five times" --needs "the second core: Claude Code starts idle in a tab with a second pane" cut_while_turning_on

check_cut() {
  local kind
  for kind in cut parked repaired unplaced-rule unplaced-drawn card card-drawn; do
    judge second-core on-cut "$kind" 1
  done
  judge_phase second-core repaired "$REPAIRED_CYCLES" $((REPAIRED_CYCLES * 2))
  judge second-core repaired overrides "$REPAIRED_CYCLES"
  judge second-core repaired lock-released "$REPAIRED_CYCLES"
}
unit "the second core: the facts of the cut toggle, its repair and each state after it" --needs "the second core: Claude Code starts idle in a tab with a second pane" check_cut

echo "chat-remote proof: done"
report_end
