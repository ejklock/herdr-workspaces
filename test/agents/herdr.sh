#!/bin/bash
# Inside the container: installs this checkout's Workspaces layout into a scratch Herdr app home, starts Claude Code,
# Pi and OpenCode in Herdr terminals on their fake model servers, sends each the prompt with `hc send` and saves a shot
# of each finished turn to /out/shots. Then it binds Claude Code's terminal to its session with the plugin's own code
# (bind-check.mjs), clears the conversation and binds it again. Then it builds and installs the agents plugin from a
# copy of the checkout, saves the chat toggle in the tab bar idle and hovered (toggle-idle.png, toggle-hover.png), finds
# the toggle in the window's accessibility tree as the one button named "Toggle chat" and presses it through that tree to
# swap Claude Code's tab to the chat, saves what the chat shows (claude-chat.png), sends a second prompt with `hc send`
# and saves the chat again (claude-chat-2.png), after timing how long the chat took to show the reply. After the press it
# hides and shows the chat once with the `chat.toggle` command. After a longer conversation it drives the chat's input
# card with the keyboard and the accessibility tree: a two-line message (Shift+Return between the lines, then Return),
# a held reply that the card's Stop button ends, and the shell-mode button, with a shot of each state (card-*.png). It fails when a
# turn did not reach the tool result, a binding does not equal the transcript Claude Code wrote, the tree does not hold
# exactly one such button, the chat does not follow Claude Code's transcript or does not draw the second turn, the typed
# message does not reach the transcript as one user line or is not drawn, Stop does not end the held turn, or the
# window reports an error. Run it under `dbus-run-session` (run.sh does): the app publishes its tree on that session bus.
set -euo pipefail
# shellcheck source=agent-env.sh
. /agents/agent-env.sh
V=0.1.21
H=herdr-app-$V
export DISPLAY=:99 XDG_RUNTIME_DIR=/tmp/xdg HERDR_APP_HOME=/tmp/herdr-home
export HC_SOCKET=$XDG_RUNTIME_DIR/herdr-core/default.sock
SHOTS=/out/shots
rm -rf "$SHOTS"; mkdir -p "$SHOTS" "$XDG_RUNTIME_DIR" "$HERDR_APP_HOME"; chmod 700 "$XDG_RUNTIME_DIR"

# wait_for <what> <seconds> <command...>: reruns the command each second until it succeeds, else fails naming it.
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

# screen_has <terminal> <text>: true when the terminal's screen or history holds the text.
screen_has() {
  hc read "$1" | grep -qF "$2"
}

for agent in claude pi opencode; do serve "$agent"; configure "$agent"; done
skip_claude_first_run
# The folder the agents run in is a git repository on a branch, which the card's status line names. Herdr learns a
# terminal's folder from the OSC 7 sequence its shell prints, which a plain bash does not, so each agent starts through a
# small launcher that prints it.
git init -q -b feat/input-card /work
printf '#!/bin/bash\nprintf "\\033]7;file://localhost/work\\007"\ncd /work\nexec "$@"\n' > /tmp/in-work
chmod +x /tmp/in-work

Xvfb :99 -screen 0 1600x1000x24 > /tmp/xvfb.log 2>&1 &
wait_for "the X display" 30 xdotool getdisplaygeometry
# The Workspaces layout and its mods only: these turns need only the terminals. The agents plugin needs the types the
# running app writes into its home, so it is built and installed below, once the app has started.
sh /repo/bin/install --without editor --without agents "$HERDR_APP_HOME" > /dev/null
# A fresh app home opens with the welcome dialog over the window, and overlay.close does not close it. The app keeps
# "skipped" in its shared state once the dialog's close button is pressed; the scratch home starts with that.
node -e '
  const fs = require("fs"), file = process.argv[1];
  const shared = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : {};
  fs.writeFileSync(file, JSON.stringify({ ...shared, "frame.welcomed": "skipped" }));
' "$HERDR_APP_HOME/shared.json"
# The app publishes its accessibility tree only while the session says assistive technology is on, and reads that when
# it starts.
timeout 30 python3 /agents/atspi.py enable
setsid nohup "$H" > /tmp/app.log 2>&1 &
wait_for "the app window" 60 "$H" status
wait_for "a window with no dialog" 30 status_is 's.overlays.length === 0'
# The window opens at 1280x820; the shots are taken at the size of a laptop screen.
WINDOW=$(xdotool search --onlyvisible --name Herdr | head -1)
xdotool windowsize "$WINDOW" 1440 900
WINDOW_W=1440
WINDOW_H=900
$H do layout.switch '{"name":"Workspaces"}' > /dev/null
wait_for "the Workspaces layout" 30 status_is 's.layout === "Workspaces"'

terminal_of() { sed -n 's/.*"terminal": "\(t[0-9]*\)".*/\1/p'; }
tab_of() { sed -n 's/.*"tab": "\([A-Za-z0-9]*\)".*/\1/p'; }
declare -A COMMAND=(
  [claude]="claude"
  [pi]="pi --offline --no-context-files"
  [opencode]="opencode"
)
# What each agent shows once it takes input.
declare -A READY=(
  [claude]="shift+tab"
  [pi]="escape interrupt"
  [opencode]="ctrl+p commands"
)
FINAL=$(node -p 'require("/agents/replies.json").final.split("\n")[2]')
$H do space.new '{"name":"agents","argv":["bash","-c","cd /work; exec sleep infinity"]}' > /dev/null
wait_for "the agents space" 30 status_is 's.space !== null'
for agent in claude pi opencode; do
  echo "=== $agent"
  MADE=$($H do tab.new "{\"name\":\"$agent\",\"argv\":[\"bash\",\"-c\",\"exec /tmp/in-work ${COMMAND[$agent]}\"]}")
  T=$(echo "$MADE" | terminal_of)
  if [ "$agent" = claude ]; then
    CLAUDE_T=$T
    CLAUDE_TAB=$(echo "$MADE" | tab_of)
  fi
  wait_for "$agent to take input" 60 screen_has "$T" "${READY[$agent]}"
  hc send "$T" "$PROMPT" > /dev/null
  # Herdr reports Claude Code's turns but not Pi's, so the turn is followed on the fake server, then on the screen.
  wait_for "$agent to send the tool result back" 120 server_got_tool_result "$agent"
  if ! wait_for "$agent to show the final text" 60 screen_has "$T" "$FINAL"; then
    hc read "$T" | tail -20 >&2
    exit 1
  fi
  wait_for "no dialog over the window" 10 status_is 's.overlays.length === 0'
  $H shot "$SHOTS/$agent.png" > /dev/null
  echo "shot: $agent.png"
done

# bind_check <args...>: the plugin's own binding code asked about a terminal (bind-check.mjs); needs the helper that
# `sh plugins/agents/helper/bin/build` builds on the host, which this container reads from /repo/build.
bind_check() {
  REPO_ROOT=/repo node --experimental-strip-types --disable-warning=ExperimentalWarning /agents/bind-check.mjs "$@"
}

# cleared_turn_written <session id>: true once Claude Code has written a turn into a transcript of another session.
cleared_turn_written() {
  local file
  file=$(newest "$HOME/.claude/projects" '*.jsonl')
  [ "$(basename "$file" .jsonl)" != "$1" ] && node /agents/verify.mjs transcript claude "$file"
}

echo "=== bind: Claude Code's terminal $CLAUDE_T"
if [ ! -f /repo/build/agents/helper/manifest.json ]; then
  echo "no helper under /repo/build/agents/helper: run sh plugins/agents/helper/bin/build on the host first" >&2
  exit 1
fi
FIRST=$(newest "$HOME/.claude/projects" '*.jsonl')
FIRST_ID=$(basename "$FIRST" .jsonl)
bind_check "$CLAUDE_T" "$FIRST" --after-turn 0 | tee /tmp/bind-first.log
FIRST_TURN=$(sed -n 's/.*turn \([0-9]*\)$/\1/p' /tmp/bind-first.log)
echo "=== bind: after /clear and one more turn"
hc send "$CLAUDE_T" "/clear" > /dev/null
sleep 3
hc send "$CLAUDE_T" "$PROMPT" > /dev/null
wait_for "Claude Code to write a turn of the cleared conversation" 120 cleared_turn_written "$FIRST_ID"
SECOND=$(newest "$HOME/.claude/projects" '*.jsonl')
bind_check "$CLAUDE_T" "$SECOND" --after-turn "$FIRST_TURN" --not "$FIRST_ID"

# --- The chat: the agents plugin built from a copy of this checkout and installed into the running app's home.
# /repo is read-only, and the build writes under the checkout, so it runs in a copy; node_modules stays the mounted one.
# The build reads the types the running app wrote into its home (the plugin's bin/copy-types).
echo "=== chat: build and install the agents plugin"
COPY=/tmp/repo-copy
rm -rf "$COPY"; mkdir -p "$COPY"
tar -C /repo --exclude=./.git --exclude=./node_modules --exclude=./plugins/agents/helper/target \
  --exclude=./build/agents/helper-target -cf - . | tar -C "$COPY" -xf -
ln -s /repo/node_modules "$COPY/node_modules"
sh "$COPY/bin/install" --without editor "$HERDR_APP_HOME" | sed 's/^/  /'
$H do layout.switch '{"name":"Workspaces"}' > /dev/null
wait_for "the Workspaces layout with the chat" 30 status_is 's.layout === "Workspaces" && s.errors.length === 0'

# reply_count_is <transcript> <n>: true once the transcript holds n of Claude Code's final replies.
reply_count_is() {
  [ "$(node -e 'const l = require("fs").readFileSync(process.argv[1], "utf8").split("\n").filter(x => x.includes("\"type\":\"assistant\"") && x.includes(process.argv[2])); console.log(l.length)' "$1" "$DONE_TEXT")" -ge "$2" ]
}

# helper_follows <session id>: true while the chat's reader helper follows that session's transcript.
helper_follows() {
  pgrep -f -- "reader-helper follow .*$1.jsonl" > /dev/null
}

# helper_stopped <session id>: true while no reader helper follows that session's transcript.
helper_stopped() {
  ! helper_follows "$1"
}

# now_ms: the time in milliseconds since the epoch.
now_ms() {
  echo $(( $(date +%s%N) / 1000000 ))
}

# chat_area <png>: the geometry of the chat in a shot: right of the sidebar, below the chat's header, above the toasts
# that come up in the window's bottom right corner, and left of the scrollbar, which shows only just after a scroll.
chat_area() {
  local width height
  width=$(identify -format %w "$1")
  height=$(identify -format %h "$1")
  echo "$((width * 75 / 100))x$((height * 73 / 100))+$((width * 22 / 100))+$((height * 12 / 100))"
}

# chat_differs <png> <png>: how many pixels of the chat differ between two shots (3% colour tolerance).
chat_differs() {
  local area answer
  area=$(chat_area "$1")
  answer=$(compare -metric AE -fuzz 3% "$1[$area]" "$2[$area]" null: 2>&1 || true)
  echo "${answer%%[ .]*}"
}

# The chat column's rows between the header and the input card, as the shots of a 1440x900 window place them.
CHAT_ROWS_Y=100
CHAT_ROWS_H=625
# The chat's content runs from x 474 to 1234: the user's bubbles sit at its right edge, the notices at its middle.
BUBBLE_EDGE_X=1228
BUBBLE_INSIDE_X=1000
# A one-line bubble is 42 px tall (31 at the column the check reads, for its rounded corners), a two-line one 66 (54).
TWO_LINE_BUBBLE=45
# The notice's line of text: its glyphs span about a dozen rows.
NOTICE_TEXT_ROWS=6

# column <png> <x> <y> <height>: the grey level (0 to 255) of each pixel of a column, one per line.
column() {
  convert "$1" -crop "1x$4+$2+$3" +repage -colorspace Gray -depth 8 txt:- 2>/dev/null | awk -F'[()]' 'NR > 1 { print $2 }'
}

# tallest_bubble <png>: the height in pixels of the tallest message bubble of the chat. A bubble is the rows where the
# column at the content's right edge is the bubble's grey and the column left of every one-line bubble is the page's white;
# a code block is grey there too but fills that second column, so it does not count.
tallest_bubble() {
  column "$1" "$BUBBLE_EDGE_X" "$CHAT_ROWS_Y" "$CHAT_ROWS_H" > /tmp/bubble-edge.txt
  column "$1" "$BUBBLE_INSIDE_X" "$CHAT_ROWS_Y" "$CHAT_ROWS_H" > /tmp/bubble-inside.txt
  paste /tmp/bubble-edge.txt /tmp/bubble-inside.txt |
    awk '$1 >= 244 && $1 <= 248 && $2 >= 253 { run++; if (run > best) best = run; next } { run = 0 } END { print best + 0 }'
}

# ink_rows <png> <x> <width>: the rows of the chat column that hold dark pixels between the two x positions.
ink_rows() {
  convert "$1" -crop "$3x$CHAT_ROWS_H+$2+$CHAT_ROWS_Y" +repage -colorspace Gray -threshold 55% -negate -scale "1x$CHAT_ROWS_H!" -threshold 0 -depth 8 txt:- 2>/dev/null |
    awk -v y0="$CHAT_ROWS_Y" -F'[,:]' 'NR > 1 && /#F+ / { print $2 + y0 }'
}

# notice_rows <png>: how many rows hold ink in the middle of the chat and none on either side of it: a centred notice,
# which no message, code block or bubble makes (they all start at the left edge or end at the right one).
notice_rows() {
  ink_rows "$1" 740 235 | sort > /tmp/ink-middle.txt
  ink_rows "$1" 474 262 > /tmp/ink-left.txt
  ink_rows "$1" 980 254 > /tmp/ink-right.txt
  sort -u /tmp/ink-left.txt /tmp/ink-right.txt | comm -23 /tmp/ink-middle.txt - | wc -l
}

# settled_shot <png>: saves a shot once the chat stopped changing between two shots 300 ms apart, with no dialog open.
settled_shot() {
  local before=/tmp/settle-before.png
  wait_for "no dialog over the window" 10 status_is 's.overlays.length === 0'
  $H shot "$before" > /dev/null
  for _ in $(seq 40); do
    sleep 0.3
    $H shot "$1" > /dev/null
    [ "$(chat_differs "$before" "$1")" = 0 ] && return 0
    cp "$1" "$before"
  done
  echo "the chat kept changing: $1 never settled" >&2
  return 1
}

# at_chat <x> <y>: moves the pointer to a place in the window (its position is read each time).
at_chat() {
  eval "$(xdotool getwindowgeometry --shell "$WINDOW")"
  xdotool mousemove $((X + $1)) $((Y + $2))
}

DONE_TEXT=$(node -p 'require("/agents/replies.json").final.split("\n")[0]')
CHAT_SESSION=$(basename "$SECOND" .jsonl)
echo "=== chat: the toggle in the tab bar"
$H do tab.select "{\"id\":\"$CLAUDE_TAB\"}" > /dev/null
wait_for "Claude Code's tab" 10 status_is "s.tab === \"$CLAUDE_TAB\""
# The toggle's centre: 22 px from the window's right edge and 20 px below its top. The shots show it idle, then hovered
# with its tooltip; the pointer waits in the middle of the window otherwise.
TOGGLE_X=$((WINDOW_W - 22))
TOGGLE_Y=20
wait_for "no dialog over the window" 10 status_is 's.overlays.length === 0'
at_chat $((WINDOW_W / 2)) $((WINDOW_H / 2))
sleep 1
$H shot "$SHOTS/toggle-idle.png" > /dev/null
echo "shot: toggle-idle.png"
at_chat "$TOGGLE_X" "$TOGGLE_Y"
sleep 1.5
$H shot "$SHOTS/toggle-hover.png" > /dev/null
echo "shot: toggle-hover.png"
at_chat $((WINDOW_W / 2)) $((WINDOW_H / 2))

echo "=== chat: Claude Code's tab shown as its conversation, by pressing the toggle in the accessibility tree"
# The tree must hold exactly one button named "Toggle chat", and the point the shots aimed at must lie on it.
if ! TOGGLE_BOX=$(timeout 30 python3 /agents/atspi.py find "Toggle chat"); then
  echo "the accessibility tree does not hold exactly one button named \"Toggle chat\"" >&2
  exit 1
fi
read -r BOX_X BOX_Y BOX_W BOX_H <<< "$TOGGLE_BOX"
echo "accessibility: one button named \"Toggle chat\" at ${BOX_W}x${BOX_H}+${BOX_X}+${BOX_Y}"
if [ "$TOGGLE_X" -lt "$BOX_X" ] || [ "$TOGGLE_X" -ge $((BOX_X + BOX_W)) ] || [ "$TOGGLE_Y" -lt "$BOX_Y" ] || [ "$TOGGLE_Y" -ge $((BOX_Y + BOX_H)) ]; then
  echo "the toggle shots aimed at $TOGGLE_X,$TOGGLE_Y, outside the button's box ${BOX_W}x${BOX_H}+${BOX_X}+${BOX_Y}" >&2
  exit 1
fi
timeout 30 python3 /agents/atspi.py press "Toggle chat"
wait_for "the chat to follow Claude Code's transcript" 30 helper_follows "$CHAT_SESSION"
# The toggle command is the other route to the same swap: it hides the chat, whose reader helper then stops following
# the transcript (the chat closes its follower when it hides), and shows it again.
$H do chat.toggle > /dev/null
wait_for "the chat to stop following Claude Code's transcript once hidden" 30 helper_stopped "$CHAT_SESSION"
$H do chat.toggle > /dev/null
wait_for "the chat to follow Claude Code's transcript again" 30 helper_follows "$CHAT_SESSION"
# The press leaves the window's idea of where the pointer is on the button, which keeps the button looking hovered
# until the pointer really moves.
at_chat $((WINDOW_W / 2 + 40)) $((WINDOW_H / 2))
settled_shot "$SHOTS/claude-chat.png"
echo "shot: claude-chat.png"

# The second prompt. The chat is timed from the moment the transcript got the reply to the first shot that equals the
# settled picture: a node loop polls the file every 2 ms for the reply's line and prints the time it first saw it, while
# shots are taken back to back (each takes about 40 ms) and each is stamped with the time it was asked for and the time
# it came back.
SECOND_PROMPT="Say it again."
BEFORE_LINES=$(grep -c "\"type\":\"assistant\".*$DONE_TEXT" "$SECOND" || true)
rm -rf /tmp/lat /tmp/line-ms; mkdir -p /tmp/lat
node -e '
  const fs = require("node:fs");
  const [file, text, have] = [process.argv[1], process.argv[2], Number(process.argv[3])];
  const lines = () => fs.readFileSync(file, "utf8").split("\n").filter(l => l.includes("\"type\":\"assistant\"") && l.includes(text)).length;
  const deadline = Date.now() + 120000;
  (function poll() {
    if (lines() > have) { console.log(Date.now()); return; }
    if (Date.now() > deadline) process.exit(1);
    setTimeout(poll, 2);
  })();
' "$SECOND" "$DONE_TEXT" "$BEFORE_LINES" > /tmp/line-ms &
WATCH=$!
hc send "$CLAUDE_T" "$SECOND_PROMPT" > /dev/null
STARTED=$(now_ms)
n=0
while :; do
  n=$((n + 1))
  name=$(printf '/tmp/lat/%04d' "$n")
  asked=$(now_ms)
  $H shot "$name.png" > /dev/null
  echo "$asked $(now_ms)" > "$name.ms"
  if [ -s /tmp/line-ms ] && [ $(( $(now_ms) - $(cat /tmp/line-ms) )) -gt 1500 ]; then break; fi
  if [ $(( $(now_ms) - STARTED )) -gt 90000 ]; then echo "Claude Code never wrote the second reply" >&2; exit 1; fi
done
wait "$WATCH"
settled_shot "$SHOTS/claude-chat-2.png"
echo "shot: claude-chat-2.png"

LINE_MS=$(cat /tmp/line-ms)
FIRST_SETTLED=
echo "latency: t0 is the moment the reply's line was first seen in the transcript; each shot, asked and answered at t0 +ms, and how many chat pixels differ from the settled chat:"
for png in /tmp/lat/*.png; do
  read -r asked answered < "${png%.png}.ms"
  [ "$answered" -ge $((LINE_MS - 400)) ] || continue
  [ "$asked" -le $((LINE_MS + 1000)) ] || continue
  differing=$(chat_differs "$png" "$SHOTS/claude-chat-2.png")
  printf '  asked %+d, answered %+d: %s\n' $((asked - LINE_MS)) $((answered - LINE_MS)) "$differing"
  if [ -z "$FIRST_SETTLED" ] && [ "$differing" = 0 ]; then FIRST_SETTLED=$((answered - LINE_MS)); fi
done
if [ -z "$FIRST_SETTLED" ]; then
  echo "no shot within a second of the reply's line showed the settled chat" >&2
  exit 1
fi
echo "latency: the first shot equal to the settled chat came back $FIRST_SETTLED ms after t0 (it includes the 150 ms fade of the new turn and the shot's own 40 ms)"

# The chat must have followed the transcript and drawn the second turn: the helper still follows it, and the chat holds
# more than it did after the first turn.
helper_follows "$CHAT_SESSION" || { echo "the chat's reader helper no longer follows $CHAT_SESSION" >&2; exit 1; }
DRAWN=$(chat_differs "$SHOTS/claude-chat.png" "$SHOTS/claude-chat-2.png")
if [ "$DRAWN" -lt 1000 ]; then
  echo "the chat did not draw the second turn: only $DRAWN pixels differ from the first shot" >&2
  exit 1
fi
echo "chat: $DRAWN pixels were added by the second turn"

# A longer conversation: five more turns, then the chat scrolled up with the mouse wheel, the first turn's folded work
# opened, and the jump button pressed. The first turn's "Worked for" row is found in the shot of the scrolled chat: it is
# the first row with a hairline left of the person's bubbles, in the column 600 px right of the window's left edge.
for number in 3 4 5 6 7; do
  hc send "$CLAUDE_T" "Question number $number: say it again." > /dev/null
  wait_for "reply $number in the transcript" 120 reply_count_is "$SECOND" "$number"
  sleep 1
done
settled_shot "$SHOTS/claude-chat-bottom.png"
# first_hairline_y <png>: the y of the first row below the chat's header that is not white in the column 600 px from the left.
first_hairline_y() {
  convert "$1" -crop 1x600+600+100 +repage -depth 8 txt:- | awk -F'[,:]' 'NR > 1 && $0 !~ /#FFFFFF/ { print $2 + 100; exit }'
}
at_chat 800 450
for _ in $(seq 100); do xdotool click 4; sleep 0.03; done
settled_shot "$SHOTS/claude-chat-scrolled.png"
if [ "$(chat_differs "$SHOTS/claude-chat-bottom.png" "$SHOTS/claude-chat-scrolled.png")" -lt 20000 ]; then
  echo "the wheel did not scroll the chat up (pointer: $(xdotool getmouselocation), window: $(xdotool getwindowgeometry --shell "$WINDOW" | tr '\n' ' '))" >&2
  exit 1
fi
WORKED_Y=$(first_hairline_y "$SHOTS/claude-chat-scrolled.png")
[ -n "$WORKED_Y" ] || { echo "no \"Worked for\" row in the scrolled chat" >&2; exit 1; }
at_chat 560 "$WORKED_Y"; xdotool click 1
sleep 0.6
at_chat 560 $((WORKED_Y + 30)); xdotool click 1
sleep 0.8
at_chat 800 450
settled_shot "$SHOTS/claude-chat-long.png"
echo "shot: claude-chat-long.png"
# The jump button sits at the bottom centre of the scroll area, 16 px above the input card, whose block (the card and the
# space around it) is CARD_BLOCK pixels high with one row in its field; the window's status bar takes the last 28 px.
CARD_BLOCK=148
at_chat $(( (WINDOW_W + 268) / 2 )) $((WINDOW_H - 28 - CARD_BLOCK - 32)); xdotool click 1
settled_shot "$SHOTS/claude-chat-jumped.png"
JUMPED=$(chat_differs "$SHOTS/claude-chat-bottom.png" "$SHOTS/claude-chat-jumped.png")
if [ "$JUMPED" != 0 ]; then
  echo "the jump button did not bring the chat back to its newest row: $JUMPED pixels differ from the bottom" >&2
  exit 1
fi
echo "chat: the jump button brought it back to the newest row"

# --- The input card, under the conversation. Everything goes through the keyboard and the accessibility tree, as a
# person or a screen reader would: the field has the keyboard when the chat is shown, and Send, Stop and Shell mode are
# buttons the tree names.
echo "=== chat: the input card"
TYPED_FIRST="Please read this first line,"
TYPED_SECOND="and then this second line."
HELD_PROMPT=$(node -p 'require("/agents/replies.json").held.prompt')

# card_shot <png>: a shot of the window once the card has been drawn for a moment (its caret blinks, so it never settles).
card_shot() {
  sleep 0.8
  wait_for "no dialog over the window" 10 status_is 's.overlays.length === 0'
  $H shot "$1" > /dev/null
  echo "shot: $(basename "$1")"
}

# user_texts <transcript>: the text of each user line of Claude Code's transcript, as a JSON list.
user_texts() {
  node -e '
    const texts = [];
    for (const line of require("fs").readFileSync(process.argv[1], "utf8").split("\n")) {
      let record;
      try { record = JSON.parse(line); } catch { continue; }
      if (record.type !== "user" || !record.message) continue;
      const content = record.message.content;
      texts.push(typeof content === "string" ? content : (content || []).map((b) => b.text || "").join("\n"));
    }
    console.log(JSON.stringify(texts));
  ' "$1"
}

# user_message_count_is <transcript> <text> <n>: true when exactly n user lines hold exactly that text.
user_message_count_is() {
  [ "$(user_texts "$1" | node -e 'const t = JSON.parse(require("fs").readFileSync(0, "utf8")); console.log(t.filter((x) => x === process.argv[1]).length)' "$2")" = "$3" ]
}

# card_button <name> [seconds]: the box of the one button of that name in the accessibility tree, or why there is not one.
# The app's tree goes empty for ten seconds or so at times, so a wait is long.
card_button() {
  timeout 90 python3 /agents/atspi.py find "$1" "${2:-60}"
}

# reply_count <transcript>: how many of Claude Code's final replies the transcript holds.
reply_count() {
  node -e 'const l = require("fs").readFileSync(process.argv[1], "utf8").split("\n").filter(x => x.includes("\"type\":\"assistant\"") && x.includes(process.argv[2])); console.log(l.length)' "$1" "$DONE_TEXT"
}

# reply_count_above <transcript> <n>: true once the transcript holds more than n of Claude Code's final replies.
reply_count_above() {
  [ "$(reply_count "$1")" -gt "$2" ]
}

# send_is_back: true once the accessibility tree holds a button named Send again and none named Stop.
send_is_back() {
  timeout 30 python3 /agents/atspi.py find "Send" 1 > /dev/null 2>&1 && ! timeout 30 python3 /agents/atspi.py find "Stop" 1 > /dev/null 2>&1
}

# The clicks above took the keyboard away from the field. Hiding the chat and showing it again gives the field the keyboard,
# as it has whenever the chat is shown.
$H do chat.toggle > /dev/null
wait_for "the chat to stop following Claude Code's transcript once hidden" 30 helper_stopped "$CHAT_SESSION"
$H do chat.toggle > /dev/null
wait_for "the chat to follow Claude Code's transcript again" 30 helper_follows "$CHAT_SESSION"
xdotool windowfocus "$WINDOW"
at_chat $((WINDOW_W / 2)) 300
sleep 3
card_button "Send" > /dev/null || { echo "the card has no Send button in the accessibility tree" >&2; exit 1; }
card_shot "$SHOTS/card-idle.png"

# A message of two lines, typed with the keyboard: the field has the keyboard without a click. (Pressing a button
# through the tree moves the keyboard to it, so the buttons are pressed after the typing.)
BEFORE_SEND=$(reply_count "$SECOND")
xdotool type --delay 40 -- "$TYPED_FIRST"
xdotool key shift+Return
xdotool type --delay 40 -- "$TYPED_SECOND"
card_shot "$SHOTS/card-draft.png"
settled_shot "$SHOTS/claude-chat-before-typed.png"
xdotool key Return
if ! wait_for "Claude Code's transcript to hold the typed message as one user line" 60 user_message_count_is "$SECOND" "$TYPED_FIRST"$'\n'"$TYPED_SECOND" 1; then
  echo "the transcript's user lines were: $(user_texts "$SECOND")" >&2
  exit 1
fi
echo "transcript: one user line holds both typed lines"
wait_for "Claude Code's reply to the typed message" 120 reply_count_above "$SECOND" "$BEFORE_SEND"
sleep 2
settled_shot "$SHOTS/claude-chat-typed.png"
echo "shot: claude-chat-typed.png"
# The typed message is drawn as a two-line bubble: the chat holds none before it, and one after. The reply alone, which
# adds text and a code block but no bubble, does not pass this.
BUBBLE_BEFORE=$(tallest_bubble "$SHOTS/claude-chat-before-typed.png")
BUBBLE_AFTER=$(tallest_bubble "$SHOTS/claude-chat-typed.png")
if [ "$BUBBLE_BEFORE" -ge "$TWO_LINE_BUBBLE" ] || [ "$BUBBLE_AFTER" -lt "$TWO_LINE_BUBBLE" ]; then
  echo "the chat did not draw the typed message as a two-line bubble: the tallest bubble is $BUBBLE_BEFORE px before it and $BUBBLE_AFTER px after, and a two-line one is at least $TWO_LINE_BUBBLE px" >&2
  exit 1
fi
echo "chat: the typed message is drawn as a bubble $BUBBLE_AFTER px tall (the tallest before it was $BUBBLE_BEFORE px)"
card_shot "$SHOTS/card-idle-after-send.png"
# The field is empty again once the message went: its first row (the placeholder, left of where the caret blinks)
# looks as it did before anything was typed, and as it did not with the draft in it.
FIELD_ROW="140x24+495+770"
FIELD_EMPTY=$(compare -metric AE -fuzz 5% "$SHOTS/card-idle.png[$FIELD_ROW]" "$SHOTS/card-idle-after-send.png[$FIELD_ROW]" null: 2>&1 || true)
FIELD_DRAFT=$(compare -metric AE -fuzz 5% "$SHOTS/card-idle.png[$FIELD_ROW]" "$SHOTS/card-draft.png[$FIELD_ROW]" null: 2>&1 || true)
if [ "${FIELD_EMPTY%%[ .]*}" != 0 ] || [ "${FIELD_DRAFT%%[ .]*}" -lt 100 ]; then
  echo "the field is not empty after the send: $FIELD_EMPTY pixels of its first row differ from the empty card, and $FIELD_DRAFT from the card with the draft" >&2
  exit 1
fi
echo "card: the field is empty after the send"

# A reply the fake server holds open: the card shows Stop, and pressing it ends the turn.
xdotool type --delay 40 -- "$HELD_PROMPT"
xdotool key Return
if ! wait_for "the card to show Stop while the agent works" 90 card_button "Stop" 1; then
  echo "the card never showed a button named Stop; the tree holds: $(timeout 30 python3 /agents/atspi.py find "Stop" 1 2>&1 || true)" >&2
  exit 1
fi
card_shot "$SHOTS/card-working.png"
timeout 90 python3 /agents/atspi.py press "Stop" 60
if ! wait_for "Claude Code's transcript to record the interrupt" 60 grep -q 'Request interrupted by user' "$SECOND"; then
  echo "the transcript holds no interrupt after Stop was pressed" >&2
  exit 1
fi
echo "transcript: the interrupt is recorded"
if ! wait_for "the card to show Send again in place of Stop" 30 send_is_back; then
  echo "the card did not go back from Stop to Send after the turn was interrupted" >&2
  exit 1
fi
sleep 1.5
settled_shot "$SHOTS/claude-chat-interrupted.png"
echo "shot: claude-chat-interrupted.png"
# The interrupt is drawn as a notice in the middle of the chat, which nothing before it is.
NOTICE_BEFORE=$(notice_rows "$SHOTS/claude-chat-typed.png")
NOTICE_AFTER=$(notice_rows "$SHOTS/claude-chat-interrupted.png")
if [ "$NOTICE_BEFORE" -gt 0 ] || [ "$NOTICE_AFTER" -lt "$NOTICE_TEXT_ROWS" ]; then
  echo "the chat did not draw the interrupt as a centred notice: $NOTICE_BEFORE centred rows before it and $NOTICE_AFTER after, and a line of text is at least $NOTICE_TEXT_ROWS rows" >&2
  exit 1
fi
echo "chat: the interrupt is drawn as a notice $NOTICE_AFTER rows tall"
card_shot "$SHOTS/card-after-stop.png"

# Shell mode: the button is found by its name and pressed through the tree (the tree goes empty for ten seconds or so at
# times, so the wait is long); the card marks the mode.
timeout 90 python3 /agents/atspi.py press "Shell mode" 60
card_shot "$SHOTS/card-shell.png"
timeout 90 python3 /agents/atspi.py press "Shell mode" 60

if ! status_is 'Array.isArray(s.errors) && s.errors.length === 0'; then
  echo "the window reports errors:" >&2
  $H status >&2
  exit 1
fi
echo 'errors: []'
