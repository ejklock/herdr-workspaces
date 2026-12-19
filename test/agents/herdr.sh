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
# a held reply that the card's Stop button ends, and the shell-mode button, with a shot of each state (card-*.png). Last it
# opens a tab with only a shell, presses the chat's "Start Claude Code" button there and checks that a terminal runs Claude
# Code with a --session-id the plugin chose, that the first message typed in the chat's waiting card is answered, that the
# chat then binds the session and draws the reply, that a second message typed in the card is answered too, and that the
# transcript is named for the id; the chat-view.start-claude-code command must start another. The run fails when a
# turn did not reach the tool result, a binding does not equal the transcript Claude Code wrote, the tree does not hold
# exactly one such button, the chat does not follow Claude Code's transcript or does not draw the second turn, the typed
# message does not reach the transcript as one user line or is not drawn, Stop does not end the held turn, no terminal
# starts with a --session-id or a message typed in the started tab's card gets no reply, or the window reports an error. Run it under `dbus-run-session` (run.sh does): the app publishes its tree on that session bus.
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
# The button's place at the card's right end, which holds Stop while the agent works and a disabled Send once it is idle
# and the field is empty: the same pixels as in card-idle.png for Send, and others for Stop.
BUTTON_AREA="50x50+1178+791"
BUTTON_NOISE=50
BUTTON_PIXELS=200
SWAP_IN_PIXELS=false
if wait_for "the card to show Send again in place of Stop" 30 send_is_back; then
  echo "card: Send is back in place of Stop, found in the accessibility tree"
else
  # An empty tree (no Send and no Stop) says nothing about the card, so only a Stop that is still there fails here; the
  # pixels of the button's place are compared with the shots below, once card-after-stop.png is taken.
  if timeout 30 python3 /agents/atspi.py find "Stop" 1 > /dev/null 2>&1; then
    echo "the card did not go back from Stop to Send after the turn was interrupted" >&2
    exit 1
  fi
  echo "card: the accessibility tree was empty, so the swap from Stop to Send is checked in the pixels of the button"
  SWAP_IN_PIXELS=true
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
# area_pixels <png> <png> <area>: how many pixels of the area differ between two shots (5% colour tolerance).
area_pixels() {
  local answer
  answer=$(compare -metric AE -fuzz 5% "$1[$3]" "$2[$3]" null: 2>&1 || true)
  echo "${answer%%[ .]*}"
}
if [ "$SWAP_IN_PIXELS" = true ]; then
  SEND_LOOKS_IDLE=$(area_pixels "$SHOTS/card-idle.png" "$SHOTS/card-after-stop.png" "$BUTTON_AREA")
  STOP_GONE=$(area_pixels "$SHOTS/card-working.png" "$SHOTS/card-after-stop.png" "$BUTTON_AREA")
  if [ "$SEND_LOOKS_IDLE" -gt "$BUTTON_NOISE" ] || [ "$STOP_GONE" -lt "$BUTTON_PIXELS" ]; then
    echo "the card's button did not go back from Stop to Send: its place differs in $SEND_LOOKS_IDLE pixels from the idle card (at most $BUTTON_NOISE) and in $STOP_GONE from the card while the agent worked (at least $BUTTON_PIXELS)" >&2
    exit 1
  fi
  echo "card: the button reads as Send again: $SEND_LOOKS_IDLE pixels differ from the idle card and $STOP_GONE from the card while the agent worked"
fi

# press_card_button <label> <button name> <x> <y>: the button is found by its name and pressed through the tree, as a screen
# reader does (the tree goes empty for ten seconds or so at times, and at others for minutes after a press, so the wait is
# 30 s); when the tree stays empty the button is clicked at x, y where the shots place it, and the log says which way it went.
press_card_button() {
  if timeout 60 python3 /agents/atspi.py press "$2" 30; then
    PRESS_ROUTE=tree
    echo "$1: pressed through the accessibility tree"
  else
    PRESS_ROUTE=click
    echo "$1: the accessibility tree was empty, so the button was clicked"
    at_chat "$3" "$4"
    sleep 0.5
    xdotool click 1
    sleep 1
    at_chat $((WINDOW_W / 2)) 300
  fi
}

# SHELL_X, SHELL_Y: the centre of the Shell mode button, the second of the card's bottom row.
SHELL_X=545
SHELL_Y=817
# The status line, which carries the mode: with it on, the line differs in at least SHELL_PIXELS pixels (runs measured 65 to 345).
STATUS_LINE="300x24+489+741"
SHELL_PIXELS=30
press_shell_mode() {
  press_card_button "shell mode" "Shell mode" "$SHELL_X" "$SHELL_Y"
}
press_shell_mode
card_shot "$SHOTS/card-shell.png"
# A click proves nothing by itself, so after one the card must show the mode: its status line differs from the one after Stop.
SHELL_ON=$(area_pixels "$SHOTS/card-after-stop.png" "$SHOTS/card-shell.png" "$STATUS_LINE")
if [ "$PRESS_ROUTE" = click ] && [ "$SHELL_ON" -lt "$SHELL_PIXELS" ]; then
  echo "shell mode did not come on: the status line differs in only $SHELL_ON pixels from the card before the click, and the mode changes at least $SHELL_PIXELS" >&2
  exit 1
fi
echo "card: shell mode changes $SHELL_ON pixels of the status line"
press_shell_mode

# --- Attaching a file. The "Attach files" button is pressed (by its name in the accessibility tree, else clicked where the
# shots place it) and opens Herdr's own file picker, which
# asks the desktop's FileChooser portal. The container has no desktop, so a small stand-in takes the portal's place on the
# session bus at that moment and answers the picker with the one file (an image) the harness made; everything on this
# side of the portal is the app's and the plugin's own code. The chip is checked in a shot by the pixels it adds to the
# card, the file goes with typed text, and the transcript shows what Claude Code received.
echo "=== chat: attaching a file"
ATTACH_DIR=/tmp/attach
ATTACH_NAME=photo.png
ATTACH_FILE=$ATTACH_DIR/$ATTACH_NAME
ATTACH_TEXT="Here is the picture."
# The lower part of the card as the shots of a 1440x900 window place it: with no chip it holds the status line and the
# field's first row; a chip, which sits above the field, pushes both of them up and covers the place they were in.
CHIP_AREA="271x65+489+735"
# A chip changes at least this many pixels of that area, and an empty card as it was changes at most MARK_NOISE.
CHIP_PIXELS=400
MARK_NOISE=100
# The centre of the Attach button, the first of the card's bottom row, with one row in the field and no chip.
ATTACH_X=505
ATTACH_Y=817
rm -rf "$ATTACH_DIR"; mkdir -p "$ATTACH_DIR"
convert -size 200x120 xc:'#dd3333' -fill '#3366cc' -draw 'rectangle 100,0 199,119' "$ATTACH_FILE"

# area_differs <png> <png>: how many pixels of the card's lower part differ between two shots (5% colour tolerance).
area_differs() {
  area_pixels "$1" "$2" "$CHIP_AREA"
}

# portal_is_up: true while the stand-in owns the portal's name on the session bus.
portal_is_up() {
  dbus-send --session --print-reply --dest=org.freedesktop.DBus /org/freedesktop/DBus org.freedesktop.DBus.NameHasOwner string:org.freedesktop.portal.Desktop | grep -q 'boolean true'
}

# attached_user_entry <transcript> <text> <name>: true when the transcript holds a user line with that text; prints what
# the line holds: whether the file's name is in its text and how many image blocks it has.
attached_user_entry() {
  node -e '
    const [file, text, name] = process.argv.slice(1);
    let found;
    for (const line of require("fs").readFileSync(file, "utf8").split("\n")) {
      let record;
      try { record = JSON.parse(line); } catch { continue; }
      if (record.type !== "user" || !record.message) continue;
      const content = record.message.content;
      const blocks = typeof content === "string" ? [{ type: "text", text: content }] : content || [];
      const whole = blocks.filter((b) => b.type === "text").map((b) => b.text).join("\n");
      if (whole.includes(text)) found = { whole, blocks: blocks.map((b) => b.type), images: blocks.filter((b) => b.type === "image").length, path: whole.includes(name) };
    }
    if (!found) process.exit(1);
    console.log(JSON.stringify(found));
  ' "$1" "$2" "$3"
}

cat > /tmp/portal.py <<'PORTAL'
"""A stand-in for the desktop's FileChooser portal: answers OpenFile with the files named on its command line."""
import ctypes
import sys
import threading
import urllib.parse

import dbus
import dbus.service
from dbus.mainloop.glib import DBusGMainLoop, threads_init

PATHS = sys.argv[1:]
threads_init()
DBusGMainLoop(set_as_default=True)
bus = dbus.SessionBus()
glib = ctypes.CDLL("libglib-2.0.so.0")


class Request(dbus.service.Object):
    @dbus.service.signal("org.freedesktop.portal.Request", signature="ua{sv}")
    def Response(self, code, results):
        pass


class FileChooser(dbus.service.Object):
    @dbus.service.method(dbus.PROPERTIES_IFACE, in_signature="ss", out_signature="v")
    def Get(self, interface, name):
        return dbus.UInt32(4)

    @dbus.service.method(dbus.PROPERTIES_IFACE, in_signature="s", out_signature="a{sv}")
    def GetAll(self, interface):
        return {"version": dbus.UInt32(4)}

    @dbus.service.method("org.freedesktop.portal.FileChooser", in_signature="ssa{sv}", out_signature="o", sender_keyword="sender")
    def OpenFile(self, parent, title, options, sender=None):
        token = str(options.get("handle_token", "t"))
        path = "/org/freedesktop/portal/desktop/request/%s/%s" % (sender[1:].replace(".", "_"), token)
        print("OpenFile: title %r, options %s" % (str(title), dict(options)), flush=True)
        request = Request(bus, path)
        uris = dbus.Array(["file://" + urllib.parse.quote(p) for p in PATHS], signature="s")
        threading.Timer(0.3, lambda: request.Response(dbus.UInt32(0), {"uris": uris})).start()
        return dbus.ObjectPath(path)


name = dbus.service.BusName("org.freedesktop.portal.Desktop", bus)
FileChooser(bus, "/org/freedesktop/portal/desktop")
print("portal ready", flush=True)
glib.g_main_loop_run(glib.g_main_loop_new(None, False))
PORTAL

# The chat shown with the field empty and no chip: the baseline for the chip.
card_shot "$SHOTS/card-before-attach.png"
# Shell mode is off again: the status line reads as it did before the mode was pressed on.
SHELL_OFF=$(compare -metric AE -fuzz 5% "$SHOTS/card-after-stop.png[$STATUS_LINE]" "$SHOTS/card-before-attach.png[$STATUS_LINE]" null: 2>&1 || true)
if [ "${SHELL_OFF%%[ .]*}" -gt 20 ]; then
  echo "shell mode is still on before the file is attached: $SHELL_OFF pixels of the status line differ from the card before the mode was pressed" >&2
  exit 1
fi
python3 /tmp/portal.py "$ATTACH_FILE" > /tmp/portal.log 2>&1 &
PORTAL_PID=$!
wait_for "the portal stand-in on the session bus" 20 portal_is_up

# picker_requests: how many file chooser requests the stand-in has logged so far.
picker_requests() {
  grep -c '^OpenFile' /tmp/portal.log || true
}

# picker_asked_again <n>: true once the stand-in has logged more than n file chooser requests.
picker_asked_again() {
  [ "$(picker_requests)" -gt "$1" ]
}

# attach_through_card <png>: presses the Attach button (by name in the tree, else by a click), waits for the picker's
# request to the portal and for the chip, and takes the shot; the chip must change at least CHIP_PIXELS of the card.
attach_through_card() {
  local asked
  asked=$(picker_requests)
  press_card_button "attach" "Attach files" "$ATTACH_X" "$ATTACH_Y"
  wait_for "the picker to ask the portal for a file chooser" 30 picker_asked_again "$asked" || { echo "the picker never asked the portal to open a file chooser; the stand-in logged:" >&2; cat /tmp/portal.log >&2; exit 1; }
  echo "portal: $(grep '^OpenFile' /tmp/portal.log | tail -n 1)"
  sleep 3
  at_chat $((WINDOW_W / 2)) 300
  card_shot "$1"
  CHIP_DRAWN=$(area_differs "$SHOTS/card-before-attach.png" "$1")
  if [ "$CHIP_DRAWN" -lt "$CHIP_PIXELS" ]; then
    echo "the chip is not drawn: only $CHIP_DRAWN pixels of the card's lower part differ from the card without it, and a chip changes at least $CHIP_PIXELS" >&2
    exit 1
  fi
  echo "card: the chip changes $CHIP_DRAWN pixels of the card's lower part"
}
attach_through_card "$SHOTS/card-attached.png"

# The chip's × removes it: pressed by the name "Remove photo.png" in the tree, else clicked where the shots place it (the
# right end of the chip's first row). The card reads as it did before the file was attached, and nothing was sent.
REMOVE_X=614
REMOVE_Y=736
press_card_button "remove chip" "Remove $ATTACH_NAME" "$REMOVE_X" "$REMOVE_Y"
sleep 1
at_chat $((WINDOW_W / 2)) 300
card_shot "$SHOTS/card-detached.png"
CHIP_LEFT=$(area_differs "$SHOTS/card-before-attach.png" "$SHOTS/card-detached.png")
if [ "$CHIP_LEFT" -gt "$MARK_NOISE" ]; then
  echo "the chip is still drawn after its × was pressed: $CHIP_LEFT pixels of the card's lower part differ from the card before it was attached" >&2
  exit 1
fi
echo "card: the chip is gone after it was removed: $CHIP_LEFT pixels of the card's lower part differ from the card before it was attached"
attach_through_card "$SHOTS/card-attached-again.png"

# The Attach button took the keyboard; hiding the chat and showing it again gives it back to the field, and the chip stays.
$H do chat.toggle > /dev/null
wait_for "the chat to stop following Claude Code's transcript once hidden" 30 helper_stopped "$CHAT_SESSION"
$H do chat.toggle > /dev/null
wait_for "the chat to follow Claude Code's transcript again" 30 helper_follows "$CHAT_SESSION"
xdotool windowfocus "$WINDOW"
at_chat $((WINDOW_W / 2)) 300
sleep 3
BEFORE_ATTACHED=$(reply_count "$SECOND")
xdotool type --delay 40 -- "$ATTACH_TEXT"
card_shot "$SHOTS/card-attached-draft.png"
if [ "$(area_differs "$SHOTS/card-before-attach.png" "$SHOTS/card-attached-draft.png")" -lt "$CHIP_PIXELS" ]; then
  echo "the chip did not survive hiding and showing the chat: it is not drawn in card-attached-draft.png" >&2
  exit 1
fi
xdotool key Return
if ! wait_for "Claude Code's transcript to hold the message with the file" 60 attached_user_entry "$SECOND" "$ATTACH_TEXT" "$ATTACH_NAME"; then
  echo "the transcript's user lines were: $(user_texts "$SECOND")" >&2
  exit 1
fi
ENTRY=$(attached_user_entry "$SECOND" "$ATTACH_TEXT" "$ATTACH_NAME")
echo "transcript: the user entry is $ENTRY"
if [ "$(node -p 'const e = JSON.parse(process.argv[1]); e.path || e.images > 0' "$ENTRY")" != true ]; then
  echo "the transcript's user entry holds neither the file's path nor an image block" >&2
  exit 1
fi
node -e '
  const e = JSON.parse(process.argv[1]);
  const images = e.images > 0 ? e.images + " image block(s)" : "no image block";
  const path = e.path ? "the path as text" : "no path in the text";
  console.log("transcript: Claude Code kept " + images + " and " + path + " for an image path in a message sent with hc send");
' "$ENTRY"
wait_for "Claude Code's reply to the message with the file" 120 reply_count_above "$SECOND" "$BEFORE_ATTACHED"
sleep 2
settled_shot "$SHOTS/claude-chat-attached.png"
echo "shot: claude-chat-attached.png"
card_shot "$SHOTS/card-after-attached-send.png"
CHIP_LEFT=$(area_differs "$SHOTS/card-before-attach.png" "$SHOTS/card-after-attached-send.png")
if [ "$CHIP_LEFT" -gt "$MARK_NOISE" ]; then
  echo "the chip is still drawn after the send: $CHIP_LEFT pixels of the card's lower part differ from the card before it was attached" >&2
  exit 1
fi
echo "card: the chip is gone after the send"
kill "$PORTAL_PID" 2>/dev/null || true

# --- Starting Claude Code from the chat. A tab that runs only a shell has no agent, so its chat offers "Start Claude Code":
# pressing it (by its name in the accessibility tree, else clicked where the shots place it) opens a tab running Claude Code
# with a session id the plugin chose, and the chat binds that tab. The key command `chat-view.start-claude-code` does the same.
echo "=== chat: starting Claude Code from a tab with no agent"
START_X=854
START_Y=453
START_TEXT="Hello from the started session."
START_CARD_TEXT="Hello again, typed in the card."

# started_terminals: "<terminal> <session id>" for each terminal that runs a program with --session-id in its argv, one per line,
# oldest first. `hc ls --json` lists no argv, so each terminal is asked with `hc get <terminal> --json`.
started_terminals() {
  local address
  for address in $(hc ls --json | node -e 'for (const t of JSON.parse(require("fs").readFileSync(0, "utf8")).terminals) console.log(t.address)'); do
    hc get "$address" --json | node -e '
      const walk = (value) => {
        if (Array.isArray(value)) {
          const at = value.indexOf("--session-id");
          if (at >= 0 && typeof value[at + 1] === "string") console.log(process.argv[1] + " " + value[at + 1]);
          value.forEach(walk);
        } else if (value && typeof value === "object") Object.values(value).forEach(walk);
      };
      walk(JSON.parse(require("fs").readFileSync(0, "utf8")));
    ' "$address"
  done | awk '!seen[$0]++'
}

# started_count_above <n>: true once more than n terminals run with a --session-id in their argv.
started_count_above() {
  [ "$(started_terminals | grep -c .)" -gt "$1" ]
}

# newest_started: the last line of started_terminals, "<terminal> <session id>".
newest_started() {
  started_terminals | tail -n 1
}

# The tab holds a shell and nothing else: its chat says "No agent in this tab" and offers the start button, which is drawn
# once the app has listed the known agents.
MADE=$($H do tab.new '{"name":"shell","argv":["bash","-c","exec /tmp/in-work bash"]}')
SHELL_TAB=$(echo "$MADE" | tab_of)
wait_for "the shell tab" 10 status_is "s.tab === \"$SHELL_TAB\""
$H do chat.toggle > /dev/null
xdotool windowfocus "$WINDOW"
at_chat $((WINDOW_W / 2)) 300
if timeout 60 python3 /agents/atspi.py find "Start Claude Code" 30 > /dev/null 2>&1; then
  echo "start: the accessibility tree holds a button named \"Start Claude Code\""
else
  echo "start: the accessibility tree was empty, so the button is looked for in the shot"
fi
card_shot "$SHOTS/start-button.png"
STARTED_BEFORE=$(started_terminals | grep -c . || true)
press_card_button "start claude" "Start Claude Code" "$START_X" "$START_Y"
if ! wait_for "a terminal started with a session id" 60 started_count_above "$STARTED_BEFORE"; then
  echo "pressing Start Claude Code opened no terminal with --session-id in its argv; the terminals were:" >&2
  hc ls --json >&2
  exit 1
fi
read -r STARTED_T STARTED_ID <<< "$(newest_started)"
echo "start: terminal $STARTED_T runs Claude Code with --session-id $STARTED_ID"
if ! echo "$STARTED_ID" | grep -Eq '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'; then
  echo "the session id $STARTED_ID is not a version 4 UUID" >&2
  exit 1
fi
wait_for "Claude Code to take input in the started tab" 60 screen_has "$STARTED_T" "${READY[claude]}"
# The chat is toggled on for the new tab by the plugin, without a press.
STARTED_FILE=$HOME/.claude/projects/-work/$STARTED_ID.jsonl
settled_shot "$SHOTS/claude-chat-started-empty.png"
echo "shot: claude-chat-started-empty.png"
# A session Claude Code has just started has no transcript until its first message, and the binding names a session only
# once its transcript exists. The chat started this one, so it shows an empty conversation waiting for the first message,
# with the input card; the first message is typed there, and the chat binds the session once its transcript is written.
xdotool windowfocus "$WINDOW"
at_chat $((WINDOW_W / 2)) 300
sleep 3
xdotool type --delay 40 -- "$START_TEXT"
xdotool key Return
if ! wait_for "Claude Code's reply in the transcript named for the chosen session id" 120 reply_count_above "$STARTED_FILE" 0; then
  echo "no reply in $STARTED_FILE; the transcripts are: $(ls "$HOME"/.claude/projects/-work)" >&2
  echo "the started terminal says: $(hc get "$STARTED_T" --json)" >&2
  echo "its screen: $(hc read "$STARTED_T" | tail -n 12)" >&2
  exit 1
fi
echo "transcript: $STARTED_ID.jsonl holds the reply to the first message typed in the card"
STARTED_USER_LINES=$(user_texts "$STARTED_FILE")
if [[ "$STARTED_USER_LINES" != *"$START_TEXT"* ]]; then
  echo "the first message typed in the card is not among the transcript's user lines: $STARTED_USER_LINES" >&2
  exit 1
fi
if ! wait_for "the chat to follow the started session's transcript" 60 helper_follows "$STARTED_ID"; then
  echo "the chat never bound the started session $STARTED_ID" >&2
  exit 1
fi
echo "chat: the reader helper follows $STARTED_ID.jsonl"
sleep 2
settled_shot "$SHOTS/claude-chat-started.png"
echo "shot: claude-chat-started.png"
STARTED_DRAWN=$(chat_differs "$SHOTS/claude-chat-started-empty.png" "$SHOTS/claude-chat-started.png")
if [ "$STARTED_DRAWN" -lt 1000 ]; then
  echo "the chat did not draw the reply of the started session: only $STARTED_DRAWN pixels differ from the chat before the message" >&2
  exit 1
fi
echo "chat: $STARTED_DRAWN pixels were added by the started session's first reply"
# Now the chat shows the conversation and its card: a message typed there gets a reply too.
STARTED_REPLIES=$(reply_count "$STARTED_FILE")
xdotool windowfocus "$WINDOW"
at_chat $((WINDOW_W / 2)) 300
sleep 3
xdotool type --delay 40 -- "$START_CARD_TEXT"
card_shot "$SHOTS/claude-chat-started-draft.png"
xdotool key Return
if ! wait_for "Claude Code's reply to the message typed in the card of the started session" 120 reply_count_above "$STARTED_FILE" "$STARTED_REPLIES"; then
  echo "the message typed in the started tab's card got no reply; the user lines were: $(user_texts "$STARTED_FILE")" >&2
  card_shot "$SHOTS/claude-chat-started-unanswered.png"
  echo "its screen: $(hc read "$STARTED_T" | tail -n 12)" >&2
  exit 1
fi
sleep 2
settled_shot "$SHOTS/claude-chat-started-typed.png"
echo "shot: claude-chat-started-typed.png"
echo "transcript: the message typed in the started tab's card was answered in $STARTED_ID.jsonl"

# The key command starts Claude Code the same way from the shell tab, with a session id of its own.
$H do tab.select "{\"id\":\"$SHELL_TAB\"}" > /dev/null
wait_for "the shell tab" 10 status_is "s.tab === \"$SHELL_TAB\""
STARTED_BEFORE=$(started_terminals | grep -c . || true)
$H do chat-view.start-claude-code > /dev/null
if ! wait_for "a second terminal started with a session id" 60 started_count_above "$STARTED_BEFORE"; then
  echo "the key command opened no terminal with --session-id in its argv; the terminals were:" >&2
  hc ls --json >&2
  exit 1
fi
read -r KEYED_T KEYED_ID <<< "$(newest_started)"
if [ "$KEYED_ID" = "$STARTED_ID" ]; then
  echo "the key command reused the session id $STARTED_ID" >&2
  exit 1
fi
echo "start: the key command opened terminal $KEYED_T with --session-id $KEYED_ID"

if ! status_is 'Array.isArray(s.errors) && s.errors.length === 0'; then
  echo "the window reports errors:" >&2
  $H status >&2
  exit 1
fi
echo 'errors: []'
