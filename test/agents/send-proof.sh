#!/bin/bash
# Inside the container: measures, in Herdr 0.1.21 with hc 0.1.23 (herdr-core), how long `hc send <terminal> -- <text>` (the
# command the chat's input card runs) takes against Claude Code in each of these states, one thing changed at a time:
#   S1  Claude Code idle, its prompt empty.
#   S2  Claude Code idle, a word typed at its prompt with `hc keys` and no Enter, then the send.
#   S3  Claude Code working on a turn the fake model server holds open (a `sleep 600` tool call), its prompt empty.
#   S4  as S3, a second send right after the first one returned.
#   S5  as S2, the send with `--force`.
#   S7  Claude Code idle, a word typed at its prompt through the window as a person types it (xdotool), no Enter, then
#       the send.
#   S6  after each send still blocked when it was stopped: what Claude Code's prompt shows, and whether the sent text
#       arrived later. It runs last, so it can look at S7 too.
# Each send runs under `timeout 45`, so a send that blocks is stopped and measured instead of waited out. S1, S2, S3, S5
# and S7 each start a Claude Code of their own in a tab of their own; S4 sends to S3's, and S6 starts none. Each scenario
# ends in an `Sn:` line with the seconds the send took (or "still blocked at 45 s"), its exit code and what it printed,
# and a shot of the window to /out/send/shots. What hc send does is the answer: the run fails only when its own setup
# breaks (no X display, the layout does not install or load, the app does not start, Claude Code does not take input,
# the held turn does not start working or stay open, the window does not take the typed draft). Run it under
# `dbus-run-session` (run.sh does). Each scenario is a check of the run's report (/out/report.md): it passes when the send was
# timed and looked at, and the Sn line it prints is the answer.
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
OUT=/out/send
SHOTS=$OUT/shots
# Herdr stops a mod's `herdr.hc` call after 30 s; a send still running at 45 s is blocked, not slow.
LIMIT=45
# `hc --help` (hc 0.1.23) says "draft_wait = 60: seconds a draft holds sends and notes after your last key", and the run
# prints that line and the config file, which this container does not have. S6 looks this long after a blocked send
# started, 15 s past that hold, so a held send has had its chance to arrive.
LATER=75
# A send stopped by `timeout` exits 124; one that ignored SIGTERM and was killed KILL_AFTER seconds later exits 137.
KILL_AFTER=5
# A point inside the shown tab's terminal pane in the 1440x900 window: right of the 268 px sidebar, below the tab bar and
# the pane header.
PANE_X=850
PANE_Y=450
# The held turn is checked to stay working this many seconds with nothing sent before S3's send.
HOLD_CHECK=20
HELD_PROMPT=$(node -p 'require("/agents/replies.json").held.prompt')
rm -rf "$OUT"; mkdir -p "$SHOTS" "$XDG_RUNTIME_DIR" "$HERDR_APP_HOME"; chmod 700 "$XDG_RUNTIME_DIR"
exec > >(tee "$OUT/send-proof.log") 2>&1
# The app's and the fake server's logs are kept beside the run's log.
trap 'cp /tmp/app.log "$OUT/app.log" 2> /dev/null; cp /tmp/server-claude.log "$OUT/server.log" 2> /dev/null' EXIT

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

# app_do <command> [json]: runs an app command (`<app> do ...`).
app_do() {
  "$H" "do" "$@"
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

# say <tag> <finding>: one scenario's line, tagged like S1, also kept in ANSWERS for the summary (called directly, never
# in a subshell, so the line is kept).
ANSWERS=""
say() {
  echo "$1: $2"
  ANSWERS+="$1: $2"$'\n'
}

# field <name>: the first value of a JSON string field (`"tab": "x"`) of the text on stdin.
field() {
  node -e 'const m = new RegExp("\"" + process.argv[1] + "\"\\s*:\\s*\"([^\"]*)\"").exec(require("fs").readFileSync(0, "utf8")); if (m) console.log(m[1])' "$1"
}

# now_ms: the time in milliseconds since the epoch.
now_ms() {
  echo $(($(date +%s%N) / 1000000))
}

# seconds_of <milliseconds>: the same time in seconds, with one decimal.
seconds_of() {
  awk -v ms="$1" 'BEGIN { printf "%.1f", ms / 1000 }'
}

# one_line: the text on stdin on one line, its runs of blanks squeezed.
one_line() {
  tr '\n' ' ' | tr -s ' ' | sed 's/^ //; s/ $//'
}

# status_of <terminal>: the state hc reports for the terminal's agent (`status.state`: idle, working, blocked, ...).
status_of() {
  hc get "$1" --json 2> /dev/null | node -e 'const d = JSON.parse(require("fs").readFileSync(0, "utf8")); console.log(d.status?.state ?? "none")' 2> /dev/null || echo unknown
}

# status_now_is <terminal> <status>: true when hc reports that status for the terminal.
# shellcheck disable=SC2329 # called through wait_for
status_now_is() {
  [ "$(status_of "$1")" = "$2" ]
}

# screen_has <terminal> <text>: true when the terminal's screen holds the text.
screen_has() {
  hc read "$1" 2> /dev/null | grep -qF -- "$2"
}

# prompt_shows <terminal>: the last non-blank lines of the terminal's screen, where Claude Code draws its prompt, joined
# with " | ".
prompt_shows() {
  hc read "$1" 2> /dev/null | grep -v '^[[:space:]]*$' | tail -6 | sed 's/[[:space:]]\{2,\}/ /g' | paste -sd'|' | sed 's/|/ | /g'
}

# transcript_kinds <text>: the kinds of the lines of Claude Code's transcripts that hold the text (a `user` message, a
# `queue-operation` with its operation, ...), each user message followed by its whole text, or "none".
transcript_kinds() {
  node -e '
    const fs = require("fs"), path = require("path");
    const [dir, text] = process.argv.slice(1);
    const kinds = [];
    const walk = (d) => {
      for (const entry of fs.readdirSync(d, { withFileTypes: true })) {
        const file = path.join(d, entry.name);
        if (entry.isDirectory()) { walk(file); continue; }
        if (!file.endsWith(".jsonl")) continue;
        for (const line of fs.readFileSync(file, "utf8").split("\n")) {
          if (!line.includes(text)) continue;
          let record;
          try { record = JSON.parse(line); } catch { continue; }
          const content = record.type === "user" && record.message ? record.message.content : undefined;
          const said = typeof content === "string" ? content : (content || []).map((b) => b.text || "").join(" ");
          kinds.push(record.type + (record.operation ? "/" + record.operation : "") + (said ? " " + JSON.stringify(said) : ""));
        }
      }
    };
    if (fs.existsSync(dir)) walk(dir);
    console.log(kinds.length > 0 ? kinds.join(", ") : "none");
  ' "$HOME/.claude/projects" "$1"
}

# shot <tab> <name> <what it shows>: shows the tab and saves a shot of the window once no dialog covers it.
shot() {
  app_do tab.select "{\"id\":\"$1\"}" > /dev/null 2>&1
  wait_for "the tab to be shown" 10 status_is "s.tab === \"$1\""
  wait_for "no dialog over the window" 10 status_is 's.overlays.length === 0'
  sleep 0.5
  $H shot "$SHOTS/$2.png" > /dev/null
  echo "shot: $SHOTS/$2.png ($3)"
}

# new_claude <name>: a tab running Claude Code in /work, once it takes input and hc reports it idle; sets $TAB and $TERM_ID.
new_claude() {
  local answer
  answer=$(app_do tab.new "{\"name\":\"$1\",\"argv\":[\"/tmp/claude-in-work\"]}" 2>&1)
  TAB=$(echo "$answer" | field tab)
  TERM_ID=$(echo "$answer" | field terminal)
  [ -n "$TAB" ] && [ -n "$TERM_ID" ] || harness_fails "tab.new answered no tab and terminal: $answer"
  app_do tab.select "{\"id\":\"$TAB\"}" > /dev/null 2>&1
  wait_for "Claude Code to take input in $TERM_ID" 60 screen_has "$TERM_ID" "shift+tab" || { hc read "$TERM_ID" >&2; harness_fails "Claude Code did not take input"; }
  wait_for "hc to report $TERM_ID idle" 30 status_now_is "$TERM_ID" idle || harness_fails "hc reports $TERM_ID $(status_of "$TERM_ID"), not idle, after Claude Code took input"
  echo "claude: tab $TAB, terminal $TERM_ID, status $(status_of "$TERM_ID")"
}

# type_draft <terminal> <word>: types the word at the prompt with `hc keys`, one key per letter, and no Enter.
type_draft() {
  local letters=() i
  for ((i = 0; i < ${#2}; i++)); do letters+=("${2:i:1}"); done
  hc keys "$1" "${letters[@]}" > /dev/null
  wait_for "the draft on $1's screen" 10 screen_has "$1" "$2" || echo "the draft \"$2\" is not on $1's screen: $(prompt_shows "$1")"
}

# type_in_window <terminal> <word>: clicks the shown terminal's pane, types the word with xdotool as a person types at
# the keyboard, with no Enter, and fails the run unless Claude Code's prompt then shows it.
type_in_window() {
  eval "$(xdotool getwindowgeometry --shell "$WINDOW")"
  xdotool windowfocus "$WINDOW"
  xdotool mousemove $((X + PANE_X)) $((Y + PANE_Y))
  sleep 0.3
  xdotool click 1
  sleep 0.5
  xdotool type --delay 120 -- "$2"
  wait_for "\"$2\" on $1's prompt line" 10 prompt_line_has "$1" "$2" || harness_fails "the window did not take the typed draft: $1's screen ends: $(prompt_shows "$1")"
}

# prompt_line_has <terminal> <text>: true when a line of the screen with Claude Code's prompt mark (❯) holds the text.
# The mark is matched apart from the text: the gap Claude Code draws after it is not always a plain space.
# shellcheck disable=SC2329 # called through wait_for
prompt_line_has() {
  hc read "$1" 2> /dev/null | grep '❯' | grep -qF -- "$2"
}

# timed_send <tag> <scenario> <terminal> <text> [hc send options...]: runs `hc send [options] <terminal> -- <text>`, as
# the chat's card does, under `timeout -k KILL_AFTER LIMIT`, and logs the tag's line: the seconds it took or that it was
# still blocked when stopped (exit 124, or 137 once killed), its exit code and what it printed. Sets SENT_AT (when it
# started, in ms) and BLOCKED (1 when stopped).
timed_send() {
  local tag=$1 scenario=$2 terminal=$3 text=$4 started code took out err
  shift 4
  started=$(now_ms)
  timeout -k "$KILL_AFTER" "$LIMIT" hc send "$@" "$terminal" -- "$text" > /tmp/send.out 2> /tmp/send.err
  code=$?
  took="$(seconds_of $(($(now_ms) - started))) s"
  BLOCKED=0
  if [ "$code" = 124 ] || [ "$code" = 137 ]; then
    took="still blocked at $LIMIT s"
    BLOCKED=1
  fi
  SENT_AT=$started
  out=$(one_line < /tmp/send.out)
  err=$(one_line < /tmp/send.err)
  say "$tag" "$scenario: $took, exit $code, stdout: ${out:-(empty)}, stderr: ${err:-(empty)}"
}

# follow_status <terminal> <seconds>: follows the state hc reports for the terminal for that long after a send, and
# prints each state it saw with the seconds since the send returned, like "working at +0.0 s, done at +5.5 s".
follow_status() {
  local started seen="" last="" now
  started=$(now_ms)
  while [ $(($(now_ms) - started)) -lt $(($2 * 1000)) ]; do
    now=$(status_of "$1")
    if [ "$now" != "$last" ]; then
      seen+="${seen:+, }$now at +$(seconds_of $(($(now_ms) - started))) s"
      last=$now
    fi
    sleep 0.5
  done
  echo "$seen"
}

# after_send <terminal> <text>: logs the states hc reports in the seconds after the send, what the terminal's prompt
# shows then and where the sent text is.
after_send() {
  echo "  after: hc states: $(follow_status "$1" 10)"
  local on_screen=no
  screen_has "$1" "$2" && on_screen=yes
  echo "  after: the sent text on the screen: $on_screen; transcript lines holding it: $(transcript_kinds "$2"); the screen ends: $(prompt_shows "$1")"
}

# Blocked sends, for S6: "tag|tab|terminal|text|started ms" per line.
BLOCKED_SENDS=()

# remember_if_blocked <tag> <tab> <terminal> <text>: keeps the send S6 looks at again when it was still blocked.
remember_if_blocked() {
  [ "$BLOCKED" = 1 ] && BLOCKED_SENDS+=("$1|$2|$3|$4|$SENT_AT")
}
# Each section below is a check of the run's report, run in order.
export REPORT_SHOT_DIR=$SHOTS
report_shot() { "$H" shot "$1"; }
report_start send
start_app() {

# --- The fake model server, Claude Code's config, and the app, as in herdr.sh.
serve claude || harness_fails "the fake model server did not start"
configure claude
skip_claude_first_run
mkdir -p /work
# Claude Code runs in /work, where claude.json trusts the folder. The held turn's tool call (`sleep 600`) is allowed on the
# command line, so the turn runs the tool instead of stopping on a permission dialog; settings.json allows only the
# canned turn's command.
printf '#!/bin/bash\ncd /work\nexec claude --allowedTools "Bash(sleep 600)"\n' > /tmp/claude-in-work
chmod +x /tmp/claude-in-work
Xvfb :99 -screen 0 1600x1000x24 > /tmp/xvfb.log 2>&1 &
wait_for "the X display" 30 xdotool getdisplaygeometry || harness_fails "no X display"
sh /repo/bin/install --without editor --without agents --without browser "$HERDR_APP_HOME" > /dev/null || harness_fails "the layout did not install"
node -e '
  const fs = require("fs"), file = process.argv[1];
  const shared = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : {};
  fs.writeFileSync(file, JSON.stringify({ ...shared, "frame.welcomed": "skipped" }));
' "$HERDR_APP_HOME/shared.json"
setsid nohup "$H" > /tmp/app.log 2>&1 &
wait_for "the app window" 60 "$H" status || harness_fails "the app did not start"
wait_for "a window with no dialog" 30 status_is 's.overlays.length === 0' || harness_fails "a dialog covers the window"
WINDOW=$(xdotool search --onlyvisible --name Herdr | head -1)
xdotool windowsize "$WINDOW" 1440 900
app_do layout.switch '{"name":"Workspaces"}' > /dev/null
wait_for "the Workspaces layout" 30 status_is 's.layout === "Workspaces" && s.errors.length === 0' || { $H status >&2; harness_fails "the layout did not load"; }
app_do space.new '{"name":"send","argv":["bash","-c","cd /work; exec sleep infinity"]}' > /dev/null
wait_for "the send space" 30 status_is 's.space !== null' || harness_fails "no space"
echo "app: Herdr $V, $(hc --version), $(claude --version), hc config: $(cat "$HOME/.config/herdr-core/config.toml" 2> /dev/null || echo "none (defaults)")"
echo "hc --help on the draft hold: $(hc --help | grep -A1 'draft_wait' | one_line)"
  return 0
}
setup "the fake model server, the X display, the Workspaces layout and the app start" start_app
check_installed_mods "$HERDR_APP_HOME" "the fake model server, the X display, the Workspaces layout and the app start"

scenario_s1() {

# --- S1: idle, empty prompt.
echo "=== S1"
new_claude idle-empty
S1_TEXT="First message, sent to an empty prompt."
timed_send S1 "Claude Code idle (hc status $(status_of "$TERM_ID")), empty prompt" "$TERM_ID" "$S1_TEXT"
remember_if_blocked S1 "$TAB" "$TERM_ID" "$S1_TEXT"
after_send "$TERM_ID" "$S1_TEXT"
shot "$TAB" s1-idle-empty "after the send to an idle Claude Code with an empty prompt"
  return 0
}
unit "S1: hc send to an idle Claude Code with an empty prompt is timed" --needs "the fake model server, the X display, the Workspaces layout and the app start" scenario_s1

scenario_s2() {

# --- S2: idle, a draft typed with hc keys.
echo "=== S2"
new_claude idle-draft
type_draft "$TERM_ID" hello
S2_TEXT="Second message, sent over a typed draft."
echo "draft: the screen ends: $(prompt_shows "$TERM_ID")"
shot "$TAB" s2-draft-before "the draft typed with hc keys, before the send"
timed_send S2 "Claude Code idle (hc status $(status_of "$TERM_ID")), \"hello\" typed at its prompt with hc keys, no Enter" "$TERM_ID" "$S2_TEXT"
remember_if_blocked S2 "$TAB" "$TERM_ID" "$S2_TEXT"
after_send "$TERM_ID" "$S2_TEXT"
shot "$TAB" s2-idle-draft "after the send over a draft typed with hc keys"
  return 0
}
unit "S2: hc send over a draft typed with hc keys is timed" --needs "the fake model server, the X display, the Workspaces layout and the app start" scenario_s2

scenario_s3() {

# --- S3 and S4: working on a held turn.
echo "=== S3"
new_claude working
WORKING_TAB=$TAB
WORKING_T=$TERM_ID
held_start=$(now_ms)
timeout -k "$KILL_AFTER" "$LIMIT" hc send "$WORKING_T" -- "$HELD_PROMPT" > /tmp/held.out 2>&1
echo "held prompt sent: exit $?, $(seconds_of $(($(now_ms) - held_start))) s, $(one_line < /tmp/held.out)"
wait_for "hc to report $WORKING_T working" 60 status_now_is "$WORKING_T" working || harness_fails "the held turn never showed as working: hc reports $(status_of "$WORKING_T"); the screen ends: $(prompt_shows "$WORKING_T")"
wait_for "the held tool call on the screen" 30 screen_has "$WORKING_T" "sleep 600" || harness_fails "the held tool call is not on the screen: $(prompt_shows "$WORKING_T")"
# The turn must stay open by itself: it is still working this long after the tool call showed, with nothing sent.
sleep "$HOLD_CHECK"
status_now_is "$WORKING_T" working || harness_fails "the held turn ended by itself within $HOLD_CHECK s: hc reports $(status_of "$WORKING_T"); the screen ends: $(prompt_shows "$WORKING_T")"
echo "working: hc status $(status_of "$WORKING_T") $HOLD_CHECK s after the held tool call showed, nothing sent; the screen ends: $(prompt_shows "$WORKING_T")"
shot "$WORKING_TAB" s3-working-before "Claude Code working on the held turn, before the send"
S3_TEXT="Third message, sent while the agent works."
timed_send S3 "Claude Code working on a held turn (hc status $(status_of "$WORKING_T")), empty prompt" "$WORKING_T" "$S3_TEXT"
remember_if_blocked S3 "$WORKING_TAB" "$WORKING_T" "$S3_TEXT"
  return 0
}
unit "S3: hc send to Claude Code working on a held turn is timed" --needs "the fake model server, the X display, the Workspaces layout and the app start" scenario_s3

scenario_s4() {
# S4 goes at once, while the turn S3 sent into may still be working; both are looked at afterwards.
echo "=== S4"
S4_TEXT="Fourth message, sent right after the third."
timed_send S4 "as S3, right after its send returned (hc status $(status_of "$WORKING_T"))" "$WORKING_T" "$S4_TEXT"
remember_if_blocked S4 "$WORKING_TAB" "$WORKING_T" "$S4_TEXT"
echo "S3's text:"
after_send "$WORKING_T" "$S3_TEXT"
shot "$WORKING_TAB" s3-working "after S3's send and S4's right after it"
echo "S4's text:"
after_send "$WORKING_T" "$S4_TEXT"
shot "$WORKING_TAB" s4-working-again "after S4's send, the second while Claude Code worked on the held turn"
  return 0
}
unit "S4: a second hc send right after the first, while Claude Code works, is timed" --needs "S3: hc send to Claude Code working on a held turn is timed" scenario_s4

scenario_s5() {

# --- S5: as S2, with --force.
echo "=== S5"
new_claude idle-draft-force
type_draft "$TERM_ID" hello
S5_TEXT="Fifth message, forced over a typed draft."
echo "draft: the screen ends: $(prompt_shows "$TERM_ID")"
shot "$TAB" s5-draft-before "the draft typed with hc keys, before the forced send"
timed_send S5 "as S2 with --force: Claude Code idle (hc status $(status_of "$TERM_ID")), \"hello\" typed with hc keys, no Enter" "$TERM_ID" "$S5_TEXT" --force
remember_if_blocked S5 "$TAB" "$TERM_ID" "$S5_TEXT"
after_send "$TERM_ID" "$S5_TEXT"
shot "$TAB" s5-idle-draft-force "after the forced send over a draft typed with hc keys"
  return 0
}
unit "S5: hc send --force over a draft typed with hc keys is timed" --needs "the fake model server, the X display, the Workspaces layout and the app start" scenario_s5

scenario_s7() {

# --- S7: idle, a draft typed through the window as a person types it.
echo "=== S7"
new_claude idle-draft-window
type_in_window "$TERM_ID" hello
S7_TEXT="Seventh message, sent over a draft typed in the window."
echo "draft: the screen ends: $(prompt_shows "$TERM_ID")"
shot "$TAB" s7-draft-before "the draft typed through the window, before the send"
timed_send S7 "Claude Code idle (hc status $(status_of "$TERM_ID")), \"hello\" typed at its prompt through the window (xdotool), no Enter" "$TERM_ID" "$S7_TEXT"
remember_if_blocked S7 "$TAB" "$TERM_ID" "$S7_TEXT"
after_send "$TERM_ID" "$S7_TEXT"
shot "$TAB" s7-idle-draft-window "after the send over a draft typed through the window"
  return 0
}
unit "S7: hc send over a draft typed through the window is timed" --needs "the fake model server, the X display, the Workspaces layout and the app start" scenario_s7

scenario_s6() {

# --- S6: each blocked send, looked at again once LATER seconds have passed since it started.
echo "=== S6"
if [ "${#BLOCKED_SENDS[@]}" = 0 ]; then
  say S6 "no send was still blocked at $LIMIT s, so there is nothing to look at again"
fi
for blocked in "${BLOCKED_SENDS[@]}"; do
  IFS='|' read -r tag tab terminal text started <<< "$blocked"
  wait_ms=$((started + LATER * 1000 - $(now_ms)))
  [ "$wait_ms" -gt 0 ] && sleep "$(seconds_of "$wait_ms")"
  on_screen=no
  screen_has "$terminal" "$text" && on_screen=yes
  name=$(echo "s6-after-$tag" | tr '[:upper:]' '[:lower:]')
  say S6 "after $tag (blocked, stopped at $LIMIT s), $(seconds_of $(($(now_ms) - started))) s after its send started: hc status $(status_of "$terminal"); the sent text on the screen: $on_screen; transcript lines holding it: $(transcript_kinds "$text"); the prompt shows: $(prompt_shows "$terminal")"
  shot "$tab" "$name" "Claude Code's prompt $LATER s after the blocked send of $tag started"
done
  return 0
}
unit "S6: each send still blocked when stopped is looked at again" --needs "the fake model server, the X display, the Workspaces layout and the app start" scenario_s6


if status_is 's.errors.length === 0'; then echo "window: no errors at the end"; else echo "window: errors at the end: $($H status | tr -d '\n ' | cut -c1-400)"; fi
# The summary prints the lines say kept, never the log, which tee is still writing.
echo "=== summary"
printf '%s' "$ANSWERS"
echo "log: $OUT/send-proof.log, shots: $SHOTS"
report_end
