#!/bin/bash
# Inside the container: finds out, in Herdr 0.1.21, whether a mod pane can take a terminal pane's place in a tab and give
# it back, and what a mod sees. It installs this checkout's Workspaces layout and a probe mod (probe-mod/) into a scratch
# app home, starts the app and tries the sequence on tabs of two terminals, A and B, with A on the left (Q1 to Q3) and
# again with A on the right (Q1b to Q3b):
#   Q1  terminal.park on A's terminal, then pane.split {pane: B's pane, mod, props: {terminal: A}} in each direction:
#       where does the mod pane land, and what are the panes' order and widths?
#   Q2  pane.close on the mod pane and terminal.keep {terminal: A}: does A come back beside B on its side, the same width,
#       and is it the same process with its scrollback?
#   Q3  does the mod receive its props, and does focused() name the mod pane (terminal null) when it is clicked?
#   Q4  what does run("tab.new") resolve to inside a mod, and do terminals() rows carry `argv`?
#   Q5  can the mod pane take the place of a tab's only pane, which terminal.park may close the tab with?
# Each question ends in a `Qn:` line with the observed fact; `panes()` rows are logged before, during and after Q1 and Q2,
# and shots go to /out/pane/shots. A refusal by Herdr is an answer: the run fails only when the harness's own setup breaks
# (no X display, the layout does not install or load, the app does not start, the probe mod never reports, tab.new or
# terminal.open answers no id, or a terminal never prints its marker). Run it under `dbus-run-session` (run.sh does).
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
OUT=/out/pane
SHOTS=$OUT/shots
PROBE_LOG=/tmp/pane-probe.log
PROBE_MOD=probe-view
rm -rf "$OUT"; mkdir -p "$SHOTS" "$XDG_RUNTIME_DIR" "$HERDR_APP_HOME"; chmod 700 "$XDG_RUNTIME_DIR"
: > "$PROBE_LOG"
exec > >(tee "$OUT/pane-proof.log") 2>&1
# The probe's own records and the app's log are kept beside the run's log, so a refusal can be read back.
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

# say <tag> <finding>: one line of the answer to a question, tagged like Q1 or Q2b, also kept in ANSWERS for the summary
# (called directly, never in a subshell, so the line is kept).
ANSWERS=""
say() {
  echo "$1: $2"
  ANSWERS+="$1: $2"$'\n'
}

# probe_count <what>: how many records of that kind the probe mod has logged.
probe_count() {
  grep -c "\"what\":\"$1\"" "$PROBE_LOG" || true
}

# newest <what>: the newest record of that kind, as one JSON line.
newest_record() {
  grep "\"what\":\"$1\"" "$PROBE_LOG" | tail -1
}

# json_node <js>: runs a JavaScript expression over the JSON line on stdin (as `d`) and prints it.
json_node() {
  node -e 'const d = JSON.parse(require("fs").readFileSync(0, "utf8")); console.log(eval(process.argv[1]))' "$1"
}

# record_node <what> <js>: the same over the newest record of that kind, whichever copy of the probe wrote it.
record_node() {
  newest_record "$1" | json_node "$2"
}

# state_node <js>: the same over the probe's newest `state` record, the window as the probe saw it last. The probe
# checks every 300 ms, so a state that has not changed since is the state now once a second has passed.
state_node() {
  sleep 1.2
  record_node state "$1"
}

# panes_now <label>: logs the panes() rows of every tab as the probe sees them now, one line per pane, and the focus.
panes_now() {
  echo "panes() $1:"
  state_node 'd.panes.map(p => "    " + p.pane + " tab=" + p.tab + " terminal=" + p.terminal + " mod=" + p.mod + " focused=" + p.focused).join("\n")'
  echo "  focused(): $(record_node state 'JSON.stringify(d.focused)')"
}

# pane_of <terminal>: the pane id of a terminal.
pane_of() {
  state_node "(d.panes.find(p => p.terminal === \"$1\") || {}).pane || \"\""
}

# mod_panes <tab>: the pane ids of the mod panes in a tab.
mod_panes() {
  state_node "d.panes.filter(p => p.tab === \"$1\" && p.terminal === null).map(p => p.pane).join(\" \")"
}

# shot <name> <what it shows>: saves a shot of the window once no dialog covers it.
shot() {
  wait_for "no dialog over the window" 10 status_is 's.overlays.length === 0'
  sleep 0.5
  $H shot "$SHOTS/$1.png" > /dev/null
  echo "shot: $SHOTS/$1.png ($2)"
}

# click_window <x> <y>: clicks a place in the window (its position is read each time).
click_window() {
  eval "$(xdotool getwindowgeometry --shell "$WINDOW")"
  xdotool mousemove $((X + $1)) $((Y + $2))
  sleep 0.3
  xdotool click 1
  sleep 0.5
}

# Where a click lands on the left and the right pane of a two-pane tab in the 1440x900 window: the sidebar takes the left
# 268 px and the tab bar and the pane headers the top 100.
LEFT_X=520
RIGHT_X=1160
MID_Y=450

# what_is_at <x> <y> [mod pane]: clicks there and reports what focused() then names: the terminal's address, "mod pane"
# when it names the given mod pane with terminal null, or any other pane without a terminal by its id.
what_is_at() {
  click_window "$1" "$2"
  state_node "!d.focused ? \"nothing focused\" : d.focused.terminal !== null ? d.focused.terminal : d.focused.pane === \"${3:-}\" ? \"mod pane\" : \"pane \" + d.focused.pane + \" with no terminal\""
}

# order_now [mod pane]: what a click on the left half and then on the right half of the window's tab area focuses.
order_now() {
  local left right
  left=$(what_is_at $LEFT_X $MID_Y "${1:-}")
  right=$(what_is_at $RIGHT_X $MID_Y "${1:-}")
  echo "left: $left; right: $right"
}

# sizes_of <terminals...>: the columns and rows `hc get` gives each terminal, like "t2 67x42 t3 68x42".
sizes_of() {
  local t
  for t in "$@"; do
    hc get "$t" --json 2> /dev/null | node -e 'const d = JSON.parse(require("fs").readFileSync(0, "utf8")); process.stdout.write(process.argv[1] + " " + d.cols + "x" + d.rows + " ")' "$t"
  done
  echo
}

# A prints more lines than its terminal has rows, so the first ones are only in the history above the screen.
A_LINES=200
HISTORY_LINES=500

# text_of <terminal>: the terminal's screen and up to HISTORY_LINES lines of the history above it.
text_of() {
  hc read --lines "$HISTORY_LINES" "$1" 2> /dev/null
}

# marker_of <terminal>: the process id the terminal printed as its marker.
marker_of() {
  text_of "$1" | sed -n 's/.*marker \([0-9][0-9]*\).*/\1/p' | head -1
}

# scrollback_of <terminal>: how many of A's numbered lines the terminal's screen and history hold.
scrollback_of() {
  text_of "$1" | grep -c "^A scrollback line [0-9]" || true
}

# first_line_of <terminal>: "back" when A's first numbered line, long scrolled off the screen, is still there.
first_line_of() {
  text_of "$1" | grep -q "^A scrollback line 1 *$" && echo back || echo missing
}

# screen_has <terminal> <text>: true when the terminal's screen or history holds the text.
screen_has() {
  text_of "$1" | grep -qF "$2"
}

# make_tab <name> <argv words...>: a tab with one terminal running the command; sets $TAB and $TERM_ID, selects the tab.
make_tab() {
  local name=$1 argv
  shift
  argv=$(node -e 'console.log(JSON.stringify(process.argv.slice(1)))' "$@")
  try tab.new "{\"name\":\"$name\",\"argv\":$argv}"
  TAB=$(echo "$ANSWER" | field tab)
  TERM_ID=$(echo "$ANSWER" | field terminal)
  [ -n "$TAB" ] && [ -n "$TERM_ID" ] || harness_fails "tab.new answered no tab and terminal: $ANSWER"
  app_do tab.select "{\"id\":\"$TAB\"}" > /dev/null 2>&1
  wait_for "the tab to be selected" 10 status_is "s.tab === \"$TAB\""
}

# open_beside <argv words...>: a second terminal on the right of the focused pane; sets $TERM_ID.
open_beside() {
  local argv
  argv=$(node -e 'console.log(JSON.stringify(process.argv.slice(1)))' "$@")
  try terminal.open "{\"argv\":$argv,\"place\":\"right\"}"
  TERM_ID=$(echo "$ANSWER" | field terminal)
  [ -n "$TERM_ID" ] || harness_fails "terminal.open answered no terminal: $ANSWER"
}

A_COMMAND="echo \"A marker \$\$\"; seq 1 $A_LINES | sed \"s/^/A scrollback line /\"; exec sleep infinity"
B_COMMAND='echo "B marker $$"; exec sleep infinity'

# scenario <tag suffix> <left|right>: Q1 to Q3 with A on that side of B, on a tab of its own.
scenario() {
  local suffix=$1 a_side=$2 name="A-on-the-$2"
  local A B TAB_UNDER PANE_A PANE_B A_PID MODP landed=
  echo "=== $name"
  if [ "$a_side" = left ]; then
    make_tab "$name" bash -c "$A_COMMAND"; A=$TERM_ID; TAB_UNDER=$TAB
    wait_for "A's marker" 20 screen_has "$A" "A marker" || harness_fails "A printed no marker"
    open_beside bash -c "$B_COMMAND"; B=$TERM_ID
  else
    make_tab "$name" bash -c "$B_COMMAND"; B=$TERM_ID; TAB_UNDER=$TAB
    open_beside bash -c "$A_COMMAND"; A=$TERM_ID
    wait_for "A's marker" 20 screen_has "$A" "A marker" || harness_fails "A printed no marker"
  fi
  wait_for "B's marker" 20 screen_has "$B" "B marker" || harness_fails "B printed no marker"
  A_PID=$(marker_of "$A")
  panes_now "before ($name: A=$A, B=$B, tab $TAB_UNDER)"
  PANE_A=$(pane_of "$A")
  PANE_B=$(pane_of "$B")
  echo "ids: A terminal $A pane $PANE_A (process $A_PID, $(scrollback_of "$A") of $A_LINES lines readable, line 1 $(first_line_of "$A")), B terminal $B pane $PANE_B"
  shot "$name-1-before" "A on the $a_side, B beside it"
  local order_before
  order_before=$(order_now)
  echo "order before (a click on each side, then focused()): $order_before"
  local sizes_before
  sizes_before=$(sizes_of "$A" "$B")
  echo "terminal sizes before (columns x rows): $sizes_before"

  # Park A, then split B's pane with the mod, in each direction until the mod sits where A was.
  try terminal.park "{\"terminal\":\"$A\"}"
  panes_now "during, after terminal.park of A"
  shot "$name-2-parked" "A parked: B alone in the tab"
  local alive=no
  { [ -n "$A_PID" ] && kill -0 "$A_PID" 2> /dev/null; } && alive=yes
  # The first direction Herdr accepts is the one kept: its mod pane stays, on whichever side it landed.
  local attempts="" order_split="" landed="" init_before
  init_before=$(probe_count init)
  for direction in left right; do
    PANE_B=$(pane_of "$B")
    try pane.split "{\"direction\":\"$direction\",\"pane\":\"$PANE_B\",\"mod\":\"$PROBE_MOD\",\"props\":{\"terminal\":\"$A\"}}"
    local refused=$REFUSED
    MODP=$(mod_panes "$TAB_UNDER")
    panes_now "during, after pane.split $direction of B's pane with the mod"
    if [ "$refused" = 1 ] || [ -z "$MODP" ]; then
      attempts="$attempts split \"$direction\": refused, $(echo "$ANSWER" | tr '\n' ' ' | tr -s ' ');"
      continue
    fi
    landed=$direction
    break
  done
  if [ -z "$landed" ]; then
    say "Q1$suffix" "with A on the $a_side: terminal.park of A worked (its process alive: $alive) but pane.split of B's pane with the mod was refused in every direction:$attempts"
    say "Q2$suffix" "not tried: no mod pane took a place"
    say "Q3$suffix" "not tried: no mod pane took a place"
    return
  fi
  shot "$name-3-split-$landed" "pane.split $landed of B's pane with the mod, A parked"
  order_split=$(order_now "$MODP")
  echo "order after split $landed (a click on each side, then focused()): $order_split"
  # The copy the split made is the first one to start after it; the probe's own tab runs another copy.
  wait_for "the split copy's init record" 15 bash -c "[ \"\$(grep -c '\"what\":\"init\"' $PROBE_LOG)\" -gt $init_before ]"
  local split_init split_copy mod_size
  split_init=$(grep '"what":"init"' "$PROBE_LOG" | sed -n "$((init_before + 1))p")
  split_copy=$([ -n "$split_init" ] && echo "$split_init" | json_node 'd.copy')
  mod_size=$(grep "\"copy\":\"$split_copy\",\"what\":\"size\"" "$PROBE_LOG" | tail -1 | json_node 'd.size' 2> /dev/null)
  echo "mod pane size: $mod_size logical px (a copy's own width x height); terminal sizes during: $(sizes_of "$B")"
  local on_a_side=no where="landed on the other side of B"
  case $order_split in
    "left: mod pane"*) [ "$a_side" = left ] && on_a_side=yes ;;
    *"right: mod pane"*) [ "$a_side" = right ] && on_a_side=yes ;;
  esac
  local fixed=""
  if [ "$on_a_side" = yes ]; then
    where="landed where A was"
  else
    # The mod sits on B's other side: see whether pane.swap moves it to A's.
    try pane.swap "{\"pane\":\"$MODP\",\"direction\":\"$a_side\"}"
    local swap_refused=$REFUSED
    panes_now "after pane.swap of the mod pane toward $a_side"
    shot "$name-3-swap" "pane.swap of the mod pane toward $a_side"
    local order_swap
    order_swap=$(order_now "$MODP")
    echo "order after pane.swap (a click on each side, then focused()): $order_swap"
    fixed=" pane.swap {pane: the mod pane, direction: \"$a_side\"} then gave exit $swap_refused and the order $order_swap;"
  fi
  say "Q1$suffix" "with A on the $a_side (A's process alive while parked: $alive): terminal.park of A then pane.split \"$landed\" of B's pane with the mod:${attempts} the mod pane $where; order before: $order_before; order after the split: $order_split; mod pane $mod_size px, B $(sizes_of "$B");${fixed}"

  # The props the copy got, and the focus after the clicks on each pane (the order lines above).
  local props_line="no copy of the mod started after the split"
  if [ -n "$split_init" ]; then
    local given verdict=differs
    given=$(echo "$split_init" | json_node 'd.props && d.props.terminal')
    [ "$given" = "$A" ] && verdict=matches
    props_line="the copy the split made (copy $split_copy) logged at init $(echo "$split_init" | json_node 'JSON.stringify({viewProps: d.viewProps, props: d.props})'): props().terminal $given $verdict A's terminal $A"
  fi
  say "Q3$suffix" "$props_line; after a click on each pane focused() says: $order_split (\"mod pane\" means focused() named the pane pane.split made, $MODP, with terminal null)"

  # Close the mod pane, give A its terminal back; each place is tried until the order is the one before.
  MODP=$(mod_panes "$TAB_UNDER")
  try pane.close "{\"pane\":\"$MODP\"}"
  panes_now "during, after pane.close of the mod pane"
  shot "$name-4-closed" "the mod pane closed, A still parked"
  local places="" restored="" place order_kept kept_refused kept_tab where_kept
  local -a tries=(right "")
  [ "$a_side" = left ] && tries=(left "" right)
  for place in "${tries[@]}"; do
    # terminal.keep with a place goes beside the focused pane, so the tab and B's pane are focused first.
    app_do tab.select "{\"id\":\"$TAB_UNDER\"}" > /dev/null 2>&1
    app_do pane.focus "{\"pane\":\"$(pane_of "$B")\"}" > /dev/null 2>&1
    if [ -n "$place" ]; then try terminal.keep "{\"terminal\":\"$A\",\"place\":\"$place\"}"; else try terminal.keep "{\"terminal\":\"$A\"}"; fi
    kept_refused=$REFUSED
    kept_tab=$(echo "$ANSWER" | field tab)
    where_kept="in the tab of B"
    [ "$kept_tab" = "$TAB_UNDER" ] || where_kept="in another tab"
    sleep 2
    panes_now "after terminal.keep of A with place \"$place\""
    order_kept=$(order_now)
    echo "order after terminal.keep place \"$place\" (a click on each side, then focused()): $order_kept"
    places="$places place \"$place\": exit $kept_refused, A's pane $where_kept, order $order_kept;"
    if [ "$order_kept" = "$order_before" ]; then
      restored="place \"$place\""
      break
    fi
    if [ "$place" = right ] && [ "$where_kept" = "in the tab of B" ]; then
      # A sits on the other side of B: see whether pane.swap moves it to its side.
      try pane.swap "{\"pane\":\"$(pane_of "$A")\",\"direction\":\"$a_side\"}"
      panes_now "after pane.swap of A's pane toward $a_side"
      order_kept=$(order_now)
      echo "order after pane.swap of A's pane toward $a_side (a click on each side, then focused()): $order_kept"
      places="$places then pane.swap {pane: A's pane, direction: \"$a_side\"}: exit $REFUSED, order $order_kept;"
      if [ "$order_kept" = "$order_before" ]; then
        restored="place \"$place\" and then pane.swap toward $a_side"
        break
      fi
    fi
    # Not where A was: park it again and try the next place.
    try terminal.park "{\"terminal\":\"$A\"}"
    sleep 1
  done
  shot "$name-5-after" "after terminal.keep of A"
  local sizes_after after_pid after_lines still=no differing
  sizes_after=$(sizes_of "$A" "$B")
  after_pid=$(marker_of "$A")
  after_lines=$(scrollback_of "$A")
  local after_first after_rows history_note
  after_first=$(first_line_of "$A")
  after_rows=$(hc get "$A" --json 2> /dev/null | json_node 'd.rows')
  history_note="hc read --lines $HISTORY_LINES reached the history above the screen"
  [ "${after_lines:-0}" -gt "${after_rows:-0}" ] || history_note="hc read --lines $HISTORY_LINES reached no history, so this is screen content only"
  { [ -n "$A_PID" ] && kill -0 "$A_PID" 2> /dev/null; } && still=yes
  differing=$(compare -metric AE -fuzz 3% "$SHOTS/$name-1-before.png" "$SHOTS/$name-5-after.png" null: 2>&1 || true)
  say "Q2$suffix" "with A on the $a_side, after pane.close of the mod pane, terminal.keep of A:${places} A back where it was with ${restored:-none of those places}; terminal sizes before ${sizes_before}after ${sizes_after}; A's process $A_PID alive: $still, its screen and history show marker ${after_pid:-none}, $after_lines of the $A_LINES lines it printed and its first line $after_first ($history_note; the screen has ${after_rows:-?} rows); ${differing%%[ .]*} pixels differ between the shots before and after (3% tolerance, focus colour included)"
}
# Each section below is a check of the run's report, run in order.
export REPORT_SHOT_DIR=$SHOTS
report_shot() { "$H" shot "$1"; }
report_start pane
start_app() {

# --- The app, as in herdr.sh: a scratch app home, the Workspaces layout and the probe mod.
Xvfb :99 -screen 0 1600x1000x24 > /tmp/xvfb.log 2>&1 &
wait_for "the X display" 30 xdotool getdisplaygeometry || harness_fails "no X display"
sh /repo/bin/install --without editor --without agents --without browser "$HERDR_APP_HOME" > /dev/null || harness_fails "the layout did not install"
mkdir -p "$HERDR_APP_HOME/mods/$PROBE_MOD"
cp /agents/probe-mod/main.js /agents/probe-mod/mod.json "$HERDR_APP_HOME/mods/$PROBE_MOD/"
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
echo "app: Herdr $V, window $(xdotool getwindowgeometry "$WINDOW" | tr '\n' ' ')"

# The probe: a tab whose only pane is the probe mod. A mod starts only once its tab is shown, then keeps logging the window
# from a timer whichever tab is shown afterwards, so panes() and terminals() can be read whatever the tab under test holds.
app_do space.new '{"name":"proof","argv":["bash","-c","exec sleep infinity"]}' > /dev/null
wait_for "the proof space" 30 status_is 's.space !== null' || harness_fails "no space"
try tab.new "{\"name\":\"probe\",\"mod\":\"$PROBE_MOD\"}"
wait_for "the probe mod to report the window" 30 grep -q '"what":"state"' "$PROBE_LOG" || { $H status >&2; harness_fails "the probe mod never reported; the app's log ends: $(tail -3 /tmp/app.log | tr '\n' ' ')"; }
echo "probe: the mod reports, $(probe_count init) init records"
# The chat-view mod is not the one split in: this run installs no agents plugin, and chat-view ignores the props it is
# given and shows the focused terminal, so the probe stands in the terminal's place.
echo "mod in the terminal's place: $PROBE_MOD (the probe mod, not chat-view)"
echo "window errors: $($H status | node -e 'console.log(JSON.stringify(JSON.parse(require("fs").readFileSync(0, "utf8")).errors))')"
  return 0
}
setup "the scratch app home, the Workspaces layout, the probe mod and the app start" start_app
check_installed_mods "$HERDR_APP_HOME" "the scratch app home, the Workspaces layout, the probe mod and the app start"

questions_a_left() {

# --- Q1 to Q3, with A on each side.
scenario "" left
  return 0
}
unit "Q1 to Q3 with A on the left: a mod pane takes the terminal pane's place and gives it back" --needs "the scratch app home, the Workspaces layout, the probe mod and the app start" questions_a_left

questions_a_right() {
scenario b right
  return 0
}
unit "Q1b to Q3b with A on the right: a mod pane takes the terminal pane's place and gives it back" --needs "the scratch app home, the Workspaces layout, the probe mod and the app start" questions_a_right

question_tab_new() {

# --- Q4: what a mod's run("tab.new") resolves to, and what terminals() rows carry.
echo "=== a mod calls run(\"tab.new\")"
INIT_BEFORE_ASK=$(probe_count init)
try tab.new "{\"name\":\"probe-asks\",\"mod\":\"$PROBE_MOD\"}"
wait_for "the second probe copy" 20 bash -c "[ \"\$(grep -c '\"what\":\"init\"' $PROBE_LOG)\" -gt $INIT_BEFORE_ASK ]" || harness_fails "the probe tab's copy never started"
TABS_BEFORE=$(state_node 'new Set(d.panes.map(p => p.tab)).size')
tab_new_before=$(probe_count tab-new)
app_do "$PROBE_MOD.tab-new" > /dev/null 2>&1
wait_for "the probe's tab-new record" 15 bash -c "[ \"\$(grep -c '\"what\":\"tab-new\"' $PROBE_LOG)\" -gt $tab_new_before ]"
sleep 2.5
TABS_AFTER=$(state_node 'new Set(d.panes.map(p => p.tab)).size')
echo "tab-new records: $(newest_record tab-new)"
echo "tab-new terminals: $(newest_record tab-new-terminals | cut -c1-700)"
CLI_ANSWER=$(app_do tab.new '{"name":"cli-tab","argv":["sleep","infinity"],"focus":false}' 2>&1 | tr '\n' ' ' | tr -s ' ')
HC_KEYS=$(hc ls --json 2> /dev/null | node -e 'const d = JSON.parse(require("fs").readFileSync(0, "utf8")); const rows = Array.isArray(d) ? d : d.terminals || []; console.log(rows[0] ? Object.keys(rows[0]).sort().join(",") : "no rows")' 2>&1)
say Q4 "in a mod run(\"tab.new\", {argv, focus: true}) returned $(record_node tab-new 'JSON.stringify(d.result) + " (typeof " + d.type + ")"'), and the window went from $TABS_BEFORE to $TABS_AFTER tabs with panes; terminals() rows carry keys [$(record_node tab-new-terminals 'd.terminals[0].keys.join(",")')], argv present on $(record_node tab-new-terminals 'd.terminals.filter(t => t.argv !== null).length') of $(record_node tab-new-terminals 'd.terminals.length') rows (the rows of the sleeping terminals this run started with their argv: $(record_node tab-new-terminals 'd.terminals.filter(t => t.argv && t.argv.includes("sleep")).map(t => t.address + " " + JSON.stringify(t.argv)).join(" | ")')); the CLI answers the same command with: $CLI_ANSWER; hc ls --json rows carry [$HC_KEYS]"
  return 0
}
unit "Q4: what a mod's run of tab.new resolves to and what terminals() rows carry" --needs "the scratch app home, the Workspaces layout, the probe mod and the app start" question_tab_new

question_one_pane() {

# --- Q5: a tab with one pane.
echo "=== a tab with one pane"
make_tab single bash -c "$B_COMMAND"
SINGLE=$TERM_ID
SINGLE_TAB=$TAB
wait_for "the terminal's marker" 20 screen_has "$SINGLE" "B marker" || harness_fails "the single terminal printed no marker"
SINGLE_PID=$(marker_of "$SINGLE")
SINGLE_PANE=$(pane_of "$SINGLE")
panes_now "before (one pane: terminal $SINGLE, pane $SINGLE_PANE, tab $SINGLE_TAB)"
shot single-1-before "one pane in the tab"
try terminal.park "{\"terminal\":\"$SINGLE\"}"
sleep 2
panes_now "during, after terminal.park of the only pane"
SINGLE_PANES=$(state_node "d.panes.filter(p => p.tab === \"$SINGLE_TAB\").length")
# Kept: terminals() still lists it; running: the process that printed the marker is still alive.
SINGLE_FATE="no longer in terminals()"
if [ "$(state_node "d.terminals.includes(\"$SINGLE\") ? \"listed\" : \"\"")" = listed ]; then
  SINGLE_FATE="kept, process gone"
  { [ -n "$SINGLE_PID" ] && kill -0 "$SINGLE_PID" 2> /dev/null; } && SINGLE_FATE="kept and running (process $SINGLE_PID)"
fi
echo "status after the park: $($H status | tr -d '\n ' | cut -c1-300)"
shot single-2-parked "after terminal.park of the tab's only pane"
try pane.split "{\"direction\":\"right\",\"pane\":\"$SINGLE_PANE\",\"mod\":\"$PROBE_MOD\",\"props\":{\"terminal\":\"$SINGLE\"}}"
SPLIT_REFUSED=$REFUSED
SPLIT_ANSWER=$ANSWER
panes_now "after pane.split of the parked pane's id with the mod"
shot single-3-split "after pane.split with the mod on the parked pane's id"
SINGLE_LISTED=$(state_node "d.tabs.includes(\"$SINGLE_TAB\") ? \"still listed\" : \"gone from the space's tabs\"")
say Q5 "terminal.park of the only pane of a tab left $SINGLE_PANES panes in the tab, and the tab is $SINGLE_LISTED (the window then shows tab $($H status | field tab), not $SINGLE_TAB); the terminal is $SINGLE_FATE; pane.split of the parked pane's id with the mod: exit $SPLIT_REFUSED, $(echo "$SPLIT_ANSWER" | tr '\n' ' ' | tr -s ' ')"
  return 0
}
unit "Q5: what the mod pane does to a tab with one pane" --needs "the scratch app home, the Workspaces layout, the probe mod and the app start" question_one_pane


if status_is 's.errors.length === 0'; then echo "window: no errors at the end"; else echo "window: errors at the end: $($H status | tr -d '\n ' | cut -c1-400)"; fi
# The summary prints the lines say kept, never the log, which tee is still writing.
echo "=== answers"
printf '%s' "$ANSWERS"
echo "log: $OUT/pane-proof.log, shots: $SHOTS"
report_end
