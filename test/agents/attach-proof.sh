#!/bin/bash
# Inside the container (run.sh attach): what Claude Code does with an image pasted into its prompt when the chat then sends text
# behind it, on the fake model server, with herdr-core's `hc` driving a terminal that runs Claude Code and an X display that
# holds an image on its clipboard (xclip). No app runs. Each experiment starts from an idle prompt and changes one thing; each
# prints one `E<n>:` result line with the user records the transcript gained, one per line: its place, whether it is a meta
# record, its parts (text, image) and the start of its text. The predictions are written before the runs:
#   E1  paste with ctrl+v, cut the line (ctrl+e, ctrl+u), yank it back (ctrl+y), send text: the image part is gone from the
#       record that holds the text and the token reads as plain text. The control, without the cut and yank, keeps an image part.
#   E2  after a ctrl+v sent with `hc keys`, `hc send` is held by Herdr's draft wait, up to 60 seconds since the last key.
#   E3  a sequence that releases the hold and changes neither the prompt's text nor its attachment: ctrl+a then ctrl+u (the
#       caret at the line's start, where ctrl+u deletes nothing), then ctrl+e.
# The run prints the facts and fails only when the terminal, Claude Code or an experiment's turn does not come up in time;
# each step is a check of the run's report, and an experiment waits on the one before it, which leaves the prompt idle.
# usage: bash attach-proof.sh      (run.sh attach starts it)
# shellcheck disable=SC2329 # each check and its helpers run through unit and wait_for, which shellcheck cannot follow
set -uo pipefail
# shellcheck source=agent-env.sh disable=SC1091 # followed with shellcheck -x; the container path is not on the host
. /agents/agent-env.sh
# shellcheck source=report.sh disable=SC1091 # followed with shellcheck -x; the container path is not on the host
. /agents/report.sh
OUT=/out/attach
rm -rf "$OUT"
mkdir -p "$OUT" /work
exec > >(tee "$OUT/attach-proof.log") 2>&1
export DISPLAY=:99

# shellcheck disable=SC2329 # runs as the EXIT trap
finish() {
  cp /tmp/server-claude.log "$OUT/server.log" 2> /dev/null
  [ -n "$(transcript)" ] && cp "$(transcript)" "$OUT/transcript.jsonl" 2> /dev/null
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
die() {
  echo "FAIL: $1" >&2
  [ -n "${T:-}" ] && hc read "$T" >&2 2> /dev/null
  exit 1
}
# shellcheck disable=SC2329 # called through wait_for
screen_has() { hc read "$T" 2> /dev/null | grep -qF -- "$1"; }
# shellcheck disable=SC2329 # called through wait_for
takes_input() { hc read "$T" 2> /dev/null | grep -qE -- "shift\+tab|for shortcuts"; }
transcript() { find /root/.claude/projects -name '*.jsonl' -type f -printf '%T@ %p\n' 2> /dev/null | sort -rn | head -1 | cut -d' ' -f2-; }
assistant_lines() { grep -c '"type":"assistant"' "$(transcript)" 2> /dev/null || true; }

# user_records <from>: the user records of the transcript from the <from>th (1 is the first) on, one line each.
user_records() {
  node -e '
    const fs = require("fs");
    let place = 0;
    for (const line of fs.readFileSync(process.argv[1], "utf8").split("\n")) {
      let record; try { record = JSON.parse(line); } catch { continue; }
      if (record.type !== "user" || !record.message) continue;
      place += 1;
      if (place < Number(process.argv[2])) continue;
      const content = record.message.content;
      const parts = typeof content === "string" ? [{ type: "text", text: content }] : content || [];
      const kinds = parts.map((part) => part.type).join("+");
      const text = parts.map((part) => part.text || "").join("").replace(/\n/g, "\\n").slice(0, 70);
      console.log("  record " + place + " meta=" + (record.isMeta === true) + " parts=" + kinds + " text=\"" + text + "\"");
    }' "$(transcript)" "$1"
}
user_count() { node -e 'const fs = require("fs"); let n = 0; for (const l of fs.readFileSync(process.argv[1], "utf8").split("\n")) { try { const r = JSON.parse(l); if (r.type === "user" && r.message) n += 1; } catch {} } console.log(n)' "$(transcript)"; }

# an_answer_after <count>: true once the transcript holds more assistant lines than <count>.
# shellcheck disable=SC2329 # called through wait_for
an_answer_after() { [ "$(assistant_lines)" -gt "$1" ]; }

# settle <assistant lines before>: waits for the turn the experiment sent to end and the prompt to take input again.
settle() {
  wait_for "the experiment's turn to end" 60 an_answer_after "$1" || die "no turn ended"
  wait_for "the prompt to take input again" 30 takes_input || die "the prompt does not take input"
  sleep 2
}

# experiment <name> <sent text> <keys before the send...>: ctrl+v, then the keys, then `hc send`; prints how long the send took.
experiment() {
  local name=$1 text=$2 before_assistant before_users start end status
  shift 2
  before_assistant=$(assistant_lines)
  before_users=$(user_count)
  hc keys "$T" ctrl+v > /dev/null 2>&1 || die "hc keys ctrl+v failed"
  wait_for "the image token" 20 screen_has "[Image #" || die "$name: no [Image #N] after ctrl+v"
  if [ "$#" -gt 0 ]; then
    hc keys "$T" "$@" > /dev/null 2>&1 || die "$name: hc keys $* failed"
    sleep 1
  fi
  echo "$name: the prompt before the send:"
  hc read "$T" | grep -A3 '^─' | head -6 | sed 's/^/    /'
  start=$(date +%s.%N)
  timeout 75 hc send "$T" -- "$text" > "$OUT/$name.send" 2>&1
  status=$?
  end=$(date +%s.%N)
  echo "$name: hc send exit $status after $(awk -v a="$start" -v b="$end" 'BEGIN { printf "%.1f", b - a }') s: $(tr '\n' ' ' < "$OUT/$name.send" | cut -c1-160)"
  settle "$before_assistant"
  echo "$name: the records the transcript gained:"
  user_records "$((before_users + 1))"
  echo "$name: $(verdict "${text#$'\n'}")"
}

# verdict <text>: whether the record that holds the text has an image part, and what the transcript's last user record is.
verdict() {
  node -e '
    const fs = require("fs");
    let holder, last;
    for (const line of fs.readFileSync(process.argv[1], "utf8").split("\n")) {
      let record; try { record = JSON.parse(line); } catch { continue; }
      if (record.type !== "user" || !record.message) continue;
      last = record;
      const content = record.message.content;
      const parts = typeof content === "string" ? [{ type: "text", text: content }] : content || [];
      if (parts.some((part) => (part.text || "").includes(process.argv[2]))) holder = parts;
    }
    const lastParts = typeof last.message.content === "string" ? ["text"] : last.message.content.map((part) => part.type);
    console.log("the record holding \"" + process.argv[2] + "\" " + (holder && holder.some((part) => part.type === "image") ? "HAS" : "has NO") + " an image part; the last user record is meta=" + (last.isMeta === true) + " with parts " + lastParts.join("+"));
  ' "$(transcript)" "$1"
}

# start_services: the fake model server, an X display with an image on its clipboard and herdr-core.
start_services() {
  serve claude || die "the fake model server did not start"
  configure claude
  skip_claude_first_run
  mkdir -p /work
  Xvfb :99 -screen 0 1280x800x24 > /tmp/xvfb.log 2>&1 &
  wait_for "the X display" 30 xdotool getdisplaygeometry || die "no X display"
  convert -size 40x40 xc:'#3366cc' /tmp/clipboard-image.png
  xclip -selection clipboard -t image/png -i /tmp/clipboard-image.png
  hc server start > /dev/null 2>&1 || die "herdr-core did not start"
  echo "app: $(hc --version), $(claude --version)"
  echo "--- hc send --help:"
  hc send --help 2>&1 | head -30
  echo "--- hc --skill, the lines that name the wait:"
  hc --skill 2>&1 | grep -i -B1 -A2 "wait\|draft" | head -30
  echo "---"
}

# start_claude: Claude Code in a herdr-core terminal, through its first turn and back to an idle prompt.
start_claude() {
  ANSWER=$(hc run --bg --name attach --cwd /work -- env DISPLAY=:99 bash -c 'cd /work; exec claude' 2>&1)
  T=$(node -p 'JSON.parse(process.argv[1]).address' "$ANSWER" 2> /dev/null) || die "hc run answered no address: $ANSWER"
  wait_for "Claude Code to take input" 60 takes_input || die "Claude Code did not take input"
  hc send "$T" -- "$PROMPT" > /dev/null 2>&1
  wait_for "the first turn to end" 90 screen_has "fake-tool-ok" || die "the first turn did not end"
  wait_for "the prompt to take input again" 30 takes_input || die "the prompt does not take input"
  sleep 2
}

report_start attach
setup "the fake model server, the X display with an image on its clipboard and herdr-core start" start_services
setup "Claude Code runs its first turn in a herdr-core terminal and shows an idle prompt" start_claude
unit "E1 control: the image, then the text, with no key between ends its turn" experiment E1-control "describe control"
unit "E1: the image, the line cut and yanked back, then the text ends its turn" --needs "E1 control: the image, then the text, with no key between ends its turn" experiment E1-cut-yank $'\ndescribe cut' ctrl+e ctrl+u ctrl+y
unit "E3: the image, ctrl+a then ctrl+u at the line's start, then the text ends its turn" --needs "E1: the image, the line cut and yanked back, then the text ends its turn" experiment E3-line-start "describe start" ctrl+a ctrl+u
unit "E3: the image, ctrl+e only, then the text ends its turn" --needs "E3: the image, ctrl+a then ctrl+u at the line's start, then the text ends its turn" experiment E3-line-end "describe end" ctrl+e
echo "attach proof: done"
report_end
