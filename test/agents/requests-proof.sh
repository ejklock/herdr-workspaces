#!/bin/bash
# Inside the container: what Claude Code 2.1.351 draws, in Herdr 0.1.21 with hc 0.1.23, while it waits for the person on
# a question (AskUserQuestion), a plan to approve (ExitPlanMode) or a permission (a Bash command no rule allows), and what
# each key sent with `hc keys` does there. Each case runs in a Claude Code of its own, in a tab of its own, on the fake
# model server's canned call (replies.json `requests`). After each step the run saves the screen as `hc read` prints it
# to /out/requests/screens/<case>-<step>.txt and logs the status hc reports and whether Claude Code's transcript already
# holds the open call. These screens are the fixtures of the chat's request cards. The run fails only when its own setup
# breaks or a case's dialog never shows; what a key does is the answer. Each case is a check of the run's report (/out/report.md).
# Run it under `dbus-run-session` (run.sh does).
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
OUT=/out/requests
SCREENS=$OUT/screens
rm -rf "$OUT"; mkdir -p "$SCREENS" "$XDG_RUNTIME_DIR" "$HERDR_APP_HOME"; chmod 700 "$XDG_RUNTIME_DIR"
exec > >(tee "$OUT/requests-proof.log") 2>&1
trap 'cp /tmp/app.log "$OUT/app.log" 2> /dev/null; cp /tmp/server-claude.log "$OUT/server.log" 2> /dev/null; cp -r "$HOME/.claude/projects" "$OUT/transcripts" 2> /dev/null' EXIT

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

app_do() {
  "$H" "do" "$@"
}

status_is() {
  $H status | node -e 'const s = JSON.parse(require("fs").readFileSync(0, "utf8")); process.exit(eval(process.argv[1]) ? 0 : 1)' "$1"
}

harness_fails() {
  echo "harness: $1" >&2
  exit 1
}

field() {
  node -e 'const m = new RegExp("\"" + process.argv[1] + "\"\\s*:\\s*\"([^\"]*)\"").exec(require("fs").readFileSync(0, "utf8")); if (m) console.log(m[1])' "$1"
}

status_of() {
  hc get "$1" --json 2> /dev/null | node -e 'const d = JSON.parse(require("fs").readFileSync(0, "utf8")); console.log(d.status?.state ?? "none")' 2> /dev/null || echo unknown
}

# shellcheck disable=SC2329 # called through wait_for
status_now_is() {
  [ "$(status_of "$1")" = "$2" ]
}

# shellcheck disable=SC2329 # called through wait_for
screen_has() {
  hc read "$1" 2> /dev/null | grep -qF -- "$2"
}

# takes_input <terminal>: true once Claude Code draws its prompt footer, whatever its permission mode.
# shellcheck disable=SC2329 # called through wait_for
takes_input() {
  hc read "$1" 2> /dev/null | grep -qE "shift\+tab|for shortcuts"
}

# open_call <tool>: "yes" when a transcript line holds a tool_use of that tool with no tool_result for it yet, "answered"
# when its result is there too, else "no".
open_call() {
  node -e '
    const fs = require("fs"), path = require("path");
    const [dir, tool] = process.argv.slice(1);
    const uses = new Set(), results = new Set();
    const walk = (d) => {
      for (const entry of fs.readdirSync(d, { withFileTypes: true })) {
        const file = path.join(d, entry.name);
        if (entry.isDirectory()) { walk(file); continue; }
        if (!file.endsWith(".jsonl")) continue;
        for (const line of fs.readFileSync(file, "utf8").split("\n")) {
          let record;
          try { record = JSON.parse(line); } catch { continue; }
          const content = record.message?.content;
          if (!Array.isArray(content)) continue;
          for (const block of content) {
            if (block.type === "tool_use" && block.name === tool) uses.add(block.id);
            if (block.type === "tool_result") results.add(block.tool_use_id);
          }
        }
      }
    };
    if (fs.existsSync(dir)) walk(dir);
    const open = [...uses].some((id) => !results.has(id));
    console.log(open ? "yes" : uses.size > 0 ? "answered" : "no");
  ' "$HOME/.claude/projects" "$1"
}

# save <case> <step> <tool>: the screen to SCREENS/<case>-<step>.txt, and a line with the status and the open call.
save() {
  hc read "$CASE_T" > "$SCREENS/$1-$2.txt" 2> /dev/null
  echo "$1/$2: hc status $(status_of "$CASE_T"), open $3 call in the transcript: $(open_call "$3"), screen $SCREENS/$1-$2.txt"
}

# press <case> <step> <tool> <keys...>: sends the keys, waits for the screen to settle and saves it.
press() {
  local name=$1 step=$2 tool=$3
  shift 3
  hc keys "$CASE_T" "$@" > /tmp/keys.out 2>&1 || echo "hc keys $* failed: $(cat /tmp/keys.out)"
  sleep 1.5
  save "$name" "$step" "$tool"
}

# start_case <name> <prompt> <marker> <tool> [claude options...]: a tab running Claude Code in /work, the prompt sent, and
# the dialog on its screen (the marker text); sets CASE_T.
start_case() {
  local name=$1 prompt=$2 marker=$3 tool=$4 answer
  shift 4
  printf '#!/bin/bash\ncd /work\nexec claude %s\n' "$*" > "/tmp/claude-$name"
  chmod +x "/tmp/claude-$name"
  answer=$(app_do tab.new "{\"name\":\"$name\",\"argv\":[\"/tmp/claude-$name\"]}" 2>&1)
  local tab
  tab=$(echo "$answer" | field tab)
  CASE_T=$(echo "$answer" | field terminal)
  [ -n "$tab" ] && [ -n "$CASE_T" ] || harness_fails "tab.new answered no tab and terminal: $answer"
  app_do tab.select "{\"id\":\"$tab\"}" > /dev/null 2>&1
  wait_for "Claude Code to take input in $name" 60 takes_input "$CASE_T" || { hc read "$CASE_T" >&2; harness_fails "Claude Code did not take input"; }
  hc send "$CASE_T" -- "$prompt" > /dev/null 2>&1
  if ! wait_for "the $name dialog" 60 screen_has "$CASE_T" "$marker"; then
    save "$name" "never" "$tool"
    harness_fails "the $name dialog never showed"
  fi
  sleep 1
  for second in 0 1 2; do
    sleep 1
    echo "$name: status $(status_of "$CASE_T") at +$second s after the dialog showed"
  done
  save "$name" 0-open "$tool"
}

# ends_with <case> <final text>: waits for the case's final text on the screen and logs it.
ends_with() {
  if wait_for "the $1 final text" 30 screen_has "$CASE_T" "$2"; then
    echo "$1: the turn ended with \"$2\", hc status $(status_of "$CASE_T")"
  else
    echo "$1: no \"$2\" on the screen 30 s after the last key"
  fi
}
# Each section below is a check of the run's report, run in order; a case that is not asked for in REQUEST_CASES is left out.
export REPORT_SHOT_DIR=$OUT/shots
report_shot() { mkdir -p "$REPORT_SHOT_DIR" && "$H" shot "$1"; }
report_start requests
start_app() {

serve claude || harness_fails "the fake model server did not start"
configure claude
skip_claude_first_run
mkdir -p /work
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
app_do space.new '{"name":"requests","argv":["bash","-c","cd /work; exec sleep infinity"]}' > /dev/null
wait_for "the requests space" 30 status_is 's.space !== null' || harness_fails "no space"
echo "app: Herdr $V, $(hc --version), $(claude --version)"
echo "hc keys --help:"
hc keys --help 2>&1 | head -40

# The cases to run, all by default; REQUEST_CASES names a few (`questions single own ownback permission denied plan`).
CASES=" ${REQUEST_CASES:-questions single own ownback permission denied plan} "
wanted() {
  [[ $CASES == *" $1 "* ]]
}

prompt_of() {
  node -p "require('/agents/replies.json').requests.find(r => r.name === '$1').prompt"
}
final_of() {
  node -p "require('/agents/replies.json').requests.find(r => r.name === '$1').final"
}
  return 0
}
setup "the fake model server, the X display, the Workspaces layout and the app start" start_app
check_installed_mods "$HERDR_APP_HOME" "the fake model server, the X display, the Workspaces layout and the app start"

case_questions() {

# --- Two questions, the first of several choices: toggle 1 and 3, move on, pick 2, submit.
if wanted questions; then
echo "=== questions"
start_case questions "$(prompt_of questions)" "Which suites should run?" AskUserQuestion
press questions 1-digit-1 AskUserQuestion 1
press questions 2-digit-3 AskUserQuestion 3
press questions 3-right AskUserQuestion right
if screen_has "$CASE_T" "Which suites should run?"; then
  echo "questions: right left the first question on screen; trying tab"
  press questions 3b-tab AskUserQuestion tab
fi
press questions 4-digit-2 AskUserQuestion 2
press questions 5-left AskUserQuestion left
press questions 6-right AskUserQuestion right
if screen_has "$CASE_T" "Where should I commit?"; then
  press questions 6b-digit-2 AskUserQuestion 2
fi
press questions 7-digit-1 AskUserQuestion 1
ends_with questions "$(final_of questions)"
save questions 8-after AskUserQuestion
fi
  return 0
}
wanted questions && unit "the questions case: toggling, moving on, picking and submitting two questions ends in the final text" case_questions

case_single() {

# --- One question of one choice: does a digit pick and submit at once?
if wanted single; then
echo "=== single"
start_case single "$(prompt_of single)" "Which color should the badge be?" AskUserQuestion
press single 1-digit-2 AskUserQuestion 2
if ! screen_has "$CASE_T" "$(final_of single)"; then
  press single 2-enter AskUserQuestion enter
fi
ends_with single "$(final_of single)"
save single 3-after AskUserQuestion
fi
  return 0
}
wanted single && unit "the single case: one question of one choice is answered by a digit" case_single

case_own() {

# --- One question answered in its own words: the last option opens a field, the words are typed, Enter sends them.
if wanted own; then
echo "=== own"
start_case own "$(prompt_of single)" "Which color should the badge be?" AskUserQuestion
press own 1-digit-4 AskUserQuestion 4
press own 2-typed AskUserQuestion t e a l
press own 3-enter AskUserQuestion enter
ends_with own "$(final_of single)"
save own 4-after AskUserQuestion
fi
  return 0
}
wanted own && unit "the own case: the last option opens a field and the typed words are sent" case_own

case_ownback() {

# --- Own words on the second of two questions, then back to it and other words: the field keeps the first words, so the
# keys the chat sends (the number opens the field, ctrl+e ctrl+u empty it, the words, Enter) must leave only the new ones.
if wanted ownback; then
echo "=== ownback"
start_case ownback "$(prompt_of questions)" "Which suites should run?" AskUserQuestion
press ownback 1-digit-1 AskUserQuestion 1
press ownback 2-right AskUserQuestion right
press ownback 3-digit-3 AskUserQuestion 3
press ownback 4-typed AskUserQuestion t e a l
press ownback 5-enter AskUserQuestion enter
press ownback 6-left AskUserQuestion left
press ownback 7-digit-3 AskUserQuestion 3
if screen_has "$CASE_T" "teal"; then echo "ownback: the field kept the old words"; else echo "ownback: the field came back empty"; fi
press ownback 8-cleared AskUserQuestion ctrl+e ctrl+u
press ownback 9-typed AskUserQuestion b l u e
press ownback 10-enter AskUserQuestion enter
save ownback 11-review AskUserQuestion
if screen_has "$CASE_T" "teal"; then echo "ownback: the old words are still on the screen"; fi
press ownback 12-digit-1 AskUserQuestion 1
ends_with ownback "$(final_of questions)"
save ownback 13-after AskUserQuestion
fi
  return 0
}
wanted ownback && unit "the ownback case: the field of the second question is emptied and refilled with new words" case_ownback

case_permission() {

# --- A permission allowed with its first option.
if wanted permission; then
echo "=== permission"
start_case permission "$(prompt_of permission)" "Do you want to proceed?" Bash --permission-mode default
press permission 1-digit-1 Bash 1
ends_with permission "$(final_of permission)"
save permission 2-after Bash
fi
  return 0
}
wanted permission && unit "the permission case: the first option allows the command" case_permission

case_denied() {

# --- A permission declined with Esc.
if wanted denied; then
echo "=== denied"
start_case denied "$(prompt_of denied)" "Do you want to proceed?" Bash --permission-mode default
press denied 1-escape Bash escape
save denied 2-after Bash
fi
  return 0
}
wanted denied && unit "the denied case: Escape declines the permission" case_denied

case_plan() {

# --- A plan in plan mode, approved with its first option.
if wanted plan; then
echo "=== plan"
start_case plan "$(prompt_of plan)" "Exit plan mode?" ExitPlanMode --permission-mode plan
press plan 1-digit-1 ExitPlanMode 1
ends_with plan "$(final_of plan)"
save plan 2-after ExitPlanMode
fi
  return 0
}
wanted plan && unit "the plan case: the first option approves the plan" case_plan


if status_is 's.errors.length === 0'; then echo "window: no errors at the end"; else echo "window: errors at the end: $($H status | tr -d '\n ' | cut -c1-400)"; fi
echo "log: $OUT/requests-proof.log, screens: $SCREENS"
report_end
