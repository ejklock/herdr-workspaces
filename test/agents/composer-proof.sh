#!/bin/bash
# Runs in the chat's Docker harness (run.sh composer): Claude Code on the fake model server in a Herdr terminal, in a
# scratch folder that holds two project commands (`hello-there`, and `hello-world` for the arrow to move to) and a file
# (`notes/plan.md`), with the chat shown beside it and the keyboard driven with xdotool, as a person types. It shows the
# composer's completion menu on screen and checks seven things.
#   0. The input card's bottom row shows a prompt line (an arrow, the folder's name, `git:(main)` and, when Claude Code's
#      answer carries one, the account's email) in the room between the Attach files button and the Send button: the shot
#      holds ink there that does not fill the room. Its look is read from 00-prompt-line.png.
#   1. A slash opens a menu of commands above the input card, with one row named `/hello-there` that sits higher in the
#      window than the card's Send button. A down arrow moves the highlight, so the shot changes. Escape closes the menu.
#   2. Typing again opens it, Enter picks the highlighted command and sends nothing, and a second Enter sends it. Claude
#      Code's transcript then holds the command's record, or the fake model server was sent the command's text.
#   3. An at sign opens a menu of the folder's files with a row named `notes/plan.md`, and Tab picks it. What is typed
#      after it goes out with it, so the transcript's user message reads `@notes/plan.md please`.
#   4. An image on the clipboard, pasted into the input (a paste with no text), is forwarded to Claude Code as Ctrl+V, so its
#      own prompt shows `[Image #1]`; text typed after it goes out behind it, and the transcript holds it.
#   5. A text typed after another tab was shown and the chat's again, with no click, goes out: before and after the mods are
#      installed again over the open chat, and right after they are.
#   6. A text typed after another conversation was started in the terminal (/clear), with no click, goes out.
# Shots go to /out/composer/shots, the log to /out/composer/composer-proof.log. Each of these is a check of the run's report
# (/out/report.md), with the shot a failed check left; a check that waits on another is skipped when it fails. What no check reads, because the window's accessibility tree names only buttons, is read from the
# shots: the placeholder (01-placeholder.png), which row is highlighted and the look of the rows.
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
OUT=/out/composer
SHOTS=$OUT/shots
rm -rf "$OUT"; mkdir -p "$SHOTS" "$XDG_RUNTIME_DIR" "$HERDR_APP_HOME"; chmod 700 "$XDG_RUNTIME_DIR"
exec > >(tee "$OUT/composer-proof.log") 2>&1
trap 'cp /tmp/app.log "$OUT/app.log" 2> /dev/null; cp /tmp/server-claude.log "$OUT/server.log" 2> /dev/null; cp /tmp/install-agents.log "$OUT/install-agents.log" 2> /dev/null' EXIT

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
# shellcheck disable=SC2329 # called through wait_for
status_is() {
  $H status | node -e 'const s = JSON.parse(require("fs").readFileSync(0, "utf8")); process.exit(eval(process.argv[1]) ? 0 : 1)' "$1"
}
harness_fails() { echo "harness: $1" >&2; exit 1; }
check_fails() { echo "FAIL: $1" >&2; exit 1; }
field() {
  node -e 'const m = new RegExp("\"" + process.argv[1] + "\"\\s*:\\s*\"([^\"]*)\"").exec(require("fs").readFileSync(0, "utf8")); if (m) console.log(m[1])' "$1"
}
# shellcheck disable=SC2329 # called through wait_for
screen_has() { hc read "$1" 2> /dev/null | grep -qF -- "$2"; }

# row_box <name> <seconds>: the extents "x y width height" of the one button of the tree with that name.
row_box() { timeout $(($2 + 20)) python3 /agents/atspi.py find "$1" "$2" 2> /dev/null; }
# row_shown <name>: true while the tree holds exactly one button with that name.
# shellcheck disable=SC2329 # called through wait_for
row_shown() { row_box "$1" 1 > /dev/null; }
# shellcheck disable=SC2329 # called through wait_for
row_gone() { ! row_shown "$1"; }
# shot <file>: a shot of the window once the chat has stopped moving.
shot() {
  sleep 1.2
  $H shot "$SHOTS/$1" > /dev/null || harness_fails "no shot $1"
  echo "shot: $1"
}
# differing <a> <b>: how many pixels of two shots differ.
differing() { compare -metric AE -fuzz 2% "$SHOTS/$1" "$SHOTS/$2" null: 2>&1 || true; }
transcript() { find /root/.claude/projects -name '*.jsonl' -type f -printf '%T@ %p\n' | sort -rn | head -1 | cut -d' ' -f2-; }
# user_texts: the text of each user line of Claude Code's transcript, one JSON string per line.
user_texts() {
  node -e '
    const fs = require("fs");
    for (const line of fs.readFileSync(process.argv[1], "utf8").split("\n")) {
      let record; try { record = JSON.parse(line); } catch { continue; }
      if (record.type !== "user" || !record.message) continue;
      const content = record.message.content;
      const text = typeof content === "string" ? content : (content || []).map(part => part.text || "").join("");
      console.log(JSON.stringify(text));
    }' "$(transcript)"
}
# user_text_has <needle>: true once a user line of the transcript holds the needle.
user_text_has() { user_texts | grep -qF -- "$1"; }
# last_user_has_image: true once the last user record of the transcript that is not a meta record holds an image part, which
# user_texts leaves out. Claude Code writes a text-only meta record ("[Image: source: ...]") after a message with an image.
# shellcheck disable=SC2329 # called through wait_for
last_user_has_image() {
  node -e '
    const fs = require("fs");
    let last;
    for (const line of fs.readFileSync(process.argv[1], "utf8").split("\n")) {
      let record; try { record = JSON.parse(line); } catch { continue; }
      if (record.type === "user" && record.message && record.isMeta !== true) last = record.message.content;
    }
    process.exit(Array.isArray(last) && last.some(part => part.type === "image") ? 0 : 1);' "$(transcript)"
}
# assistant_lines: how many assistant lines the transcript holds.
assistant_lines() { grep -c '"type":"assistant"' "$(transcript)" || true; }
# shellcheck disable=SC2329 # called through wait_for
card_idle() { row_box Send 1 > /dev/null; }
# Each section below is a check of the run's report, run in order; a section that waits on another is skipped when it fails.
export REPORT_SHOT_DIR=$SHOTS
report_shot() { "$H" shot "$1"; }
report_start composer

start_app() {

serve claude || harness_fails "the fake model server did not start"
configure claude
skip_claude_first_run
mkdir -p /work/.claude/commands /work/notes
printf -- '---\ndescription: Says hello there\n---\nSay hello.\n' > /work/.claude/commands/hello-there.md
printf -- '---\ndescription: Says hello to the world\n---\nSay hello to the world.\n' > /work/.claude/commands/hello-world.md
printf '# Plan\n' > /work/notes/plan.md
git init -q -b main /work
git -C /work add -A
git -C /work -c user.name=proof -c user.email=proof@example.invalid commit -q -m "start"
printf '#!/bin/bash\nprintf "\\033]7;file://localhost/work\\007"\ncd /work\nexec claude\n' > /tmp/claude-in-work
chmod +x /tmp/claude-in-work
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
xdotool windowsize "$WINDOW" 1440 900
  return 0
}
setup "the fake model server, the X display, the Workspaces layout and the app start" start_app

install_chat() {

# The agents plugin is built from a copy of this checkout, which the container sees read-only.
COPY=/tmp/repo-copy
NODE_MODULES=/repo/node_modules
[ -d "$NODE_MODULES" ] || harness_fails "no node_modules at /repo for the plugin's build"
rm -rf "$COPY"; mkdir -p "$COPY"
tar -C /repo --exclude=./.git --exclude=./node_modules --exclude=./src/plugins/agents/helper/target \
  --exclude=./build/agents/helper-target -cf - . | tar -C "$COPY" -xf -
ln -s "$NODE_MODULES" "$COPY/node_modules"
sh "$COPY/bin/install" --without editor "$HERDR_APP_HOME" > /tmp/install-agents.log 2>&1 || { tail -20 /tmp/install-agents.log >&2; harness_fails "the agents plugin did not build or install"; }
app_do layout.switch '{"name":"Workspaces"}' > /dev/null
wait_for "the Workspaces layout with the chat" 30 status_is 's.layout === "Workspaces" && s.errors.length === 0' || { $H status >&2; harness_fails "the layout did not load"; }
app_do space.new '{"name":"composer","argv":["bash","-c","cd /work; exec sleep infinity"]}' > /dev/null
wait_for "the space" 30 status_is 's.space !== null' || harness_fails "no space"
  return 0
}
setup "the agents plugin builds and installs, and the Workspaces layout loads with the chat" install_chat
check_installed_mods "$HERDR_APP_HOME" "the agents plugin builds and installs, and the Workspaces layout loads with the chat"

start_claude() {

answer=$(app_do tab.new '{"name":"claude","folder":"/work","argv":["/tmp/claude-in-work"]}' 2>&1)
TAB=$(echo "$answer" | field tab)
TERM_ID=$(echo "$answer" | field terminal)
[ -n "$TAB" ] && [ -n "$TERM_ID" ] || harness_fails "tab.new answered no tab and terminal: $answer"
wait_for "Claude Code to take input in $TERM_ID" 60 screen_has "$TERM_ID" "shift+tab" || harness_fails "Claude Code did not take input"
hc send "$TERM_ID" -- "$PROMPT" > /dev/null 2>&1
wait_for "the turn to end" 90 screen_has "$TERM_ID" "fake-tool-ok" || harness_fails "Claude Code did not finish its first turn"
app_do tab.select "{\"id\":\"$TAB\"}" > /dev/null
sleep 2
app_do chat.toggle > /dev/null
wait_for "the chat's Send button" 60 card_idle || harness_fails "the chat shows no input card"
xdotool windowfocus "$WINDOW"
sleep 2
  return 0
}
setup "Claude Code runs its first turn in a Herdr terminal and the chat shows its input card" start_claude

check_prompt_line() {

echo "=== the prompt line sits in the bottom row between the left buttons and Send"
# What the plugin's own commands read says about the account in this container, so the shot is read for the email part
# only when the account makes the answer carry one.
ACCOUNT_EMAIL=$(node --experimental-strip-types --disable-warning=ExperimentalWarning --input-type=module - << 'JS'
import { execFile } from "node:child_process";
import { readClaudeCodeCommands } from "/repo/src/agents/claude-code/src/commands.ts";
const exec = (command, args = [], options = {}) =>
  new Promise((resolve, reject) => {
    execFile(command, args, { timeout: options.timeout ?? 30000, maxBuffer: 8 * 1024 * 1024 }, (error, stdout, stderr) => {
      if (error && typeof error.code !== "number") reject(error);
      else resolve({ code: error ? error.code : 0, stdout, stderr });
    });
  });
const claude = { pid: 1, name: "claude", argv: ["claude"], cwd: "/work" };
const answer = await readClaudeCodeCommands(exec, { on: null, folder: "/work", foreground: claude });
console.log(answer.kind === "commands" && answer.email !== undefined ? answer.email : "");
JS
)
if [ -n "$ACCOUNT_EMAIL" ]; then echo "account: Claude Code's answer carries the email $ACCOUNT_EMAIL, so the line must end with it"; else echo "account: Claude Code's answer carries no email, so the line shows none"; fi
ATTACH_BOX=$(row_box "Attach files" 5) || check_fails "no Attach files button"
read -r ATTACH_X _ ATTACH_W _ <<< "$ATTACH_BOX"
SEND_BOX=$(row_box Send 5) || check_fails "no Send button"
read -r SEND_X ROW_Y SEND_W ROW_H <<< "$SEND_BOX"
# The tree's extents are counted in the shot's own pixels.
LINE_X=$((ATTACH_X + ATTACH_W + 8))
LINE_W=$((SEND_X - 8 - LINE_X))
LINE_Y=$ROW_Y
echo "prompt line: the room between the buttons is $LINE_W px wide at x $LINE_X, y $LINE_Y, $ROW_H px high (Send ends at $((SEND_X + SEND_W)))"
# ink_width <shot>: the width in pixels of what is drawn in that room, found by trimming the room's background away.
ink_width() { convert "$SHOTS/$1" -crop "${LINE_W}x${ROW_H}+${LINE_X}+${LINE_Y}" +repage -fuzz 3% -trim -format '%w' info:; }
shot 00-prompt-line.png
INK=$(ink_width 00-prompt-line.png)
[ "${INK:-0}" -gt 60 ] || check_fails "nothing is drawn between the left buttons and Send: its ink is ${INK:-0} px wide"
[ "$INK" -lt "$LINE_W" ] || check_fails "the prompt line fills the whole room ($INK of $LINE_W px) and may be cut"
echo "prompt line: $INK px of ink between the buttons, read from 00-prompt-line.png, which must show: ➜ work git:(main)${ACCOUNT_EMAIL:+ $ACCOUNT_EMAIL}"
  return 0
}
unit "the prompt line sits in the bottom row between the left buttons and Send" --needs "Claude Code runs its first turn in a Herdr terminal and the chat shows its input card" check_prompt_line

check_placeholder() {

echo "=== the empty field shows its placeholder"
shot 01-placeholder.png
echo "placeholder: read from 01-placeholder.png, which must show: Ask anything. @ files, / commands"
  return 0
}
unit "the empty field shows its placeholder" --needs "Claude Code runs its first turn in a Herdr terminal and the chat shows its input card" check_placeholder

check_slash_menu() {

echo "=== a slash opens the commands above the card"
SEND_BOX=$(row_box Send 5) || check_fails "no Send button"
read -r _ SEND_Y _ _ <<< "$SEND_BOX"
xdotool type --delay 80 -- "/hel"
wait_for "the menu's row for /hello-there" 30 row_shown "/hello-there" || check_fails "typing /hel opened no menu with a /hello-there row"
read -r _ ROW_Y _ _ <<< "$(row_box "/hello-there" 5)"
[ "$ROW_Y" -lt "$SEND_Y" ] || check_fails "the /hello-there row (y $ROW_Y) is not above the card's Send button (y $SEND_Y)"
echo "menu: /hello-there row at y $ROW_Y, above the Send button at y $SEND_Y"
shot 02-menu-commands.png
  return 0
}
unit "a slash opens the commands above the card" --needs "Claude Code runs its first turn in a Herdr terminal and the chat shows its input card" check_slash_menu

check_down_arrow() {

echo "=== the down arrow moves the highlight"
xdotool key Down
shot 03-menu-down.png
MOVED=$(differing 02-menu-commands.png 03-menu-down.png)
[ "${MOVED%%[ .]*}" -gt 100 ] || check_fails "the highlight did not move: only $MOVED pixels differ between the shots"
echo "highlight: $MOVED pixels differ after the down arrow"
  return 0
}
unit "the down arrow moves the highlight" --needs "a slash opens the commands above the card" check_down_arrow

check_escape() {

echo "=== Escape closes the menu"
xdotool key Escape
wait_for "the menu to close" 15 row_gone "/hello-there" || check_fails "Escape left the menu open"
shot 04-menu-closed.png
CLOSED=$(differing 03-menu-down.png 04-menu-closed.png)
[ "${CLOSED%%[ .]*}" -gt 100 ] || check_fails "the shot did not change when the menu closed ($CLOSED pixels)"
  return 0
}
unit "Escape closes the menu" --needs "the down arrow moves the highlight" check_escape

check_pick_command() {

echo "=== typing again opens it; Enter picks without sending, a second Enter sends the command"
xdotool key ctrl+a
xdotool key BackSpace
xdotool type --delay 80 -- "/hello-th"
wait_for "the menu to open again" 30 row_shown "/hello-there" || check_fails "typing a new slash did not open the menu again"
BEFORE=$(assistant_lines)
xdotool key Return
wait_for "the menu to close on the pick" 15 row_gone "/hello-there" || check_fails "Enter left the menu open"
shot 05-picked.png
sleep 2
user_text_has "command-name" && user_text_has "/hello-there" && check_fails "Enter on the open menu sent the command; it must only pick it"
echo "pick: Enter picked the command and nothing was sent"
xdotool key Return
if ! wait_for "Claude Code to run the command" 60 user_text_has "<command-name>/hello-there</command-name>"; then
  curl -sf "http://127.0.0.1:8787/__mock/requests" | grep -qF "Say hello" || check_fails "neither the transcript holds the command's record nor the model server its text; user lines: $(user_texts | head -5)"
fi
echo "send: Claude Code ran /hello-there; its transcript holds the command"
wait_for "the turn of the command to end" 90 test "$(assistant_lines)" -gt "$BEFORE" || check_fails "the command's turn did not end"
wait_for "the card to be idle" 60 card_idle || check_fails "the card did not go back to Send"
sleep 2
  return 0
}
unit "typing again opens the menu, Enter picks the command without sending and a second Enter sends it" --needs "Escape closes the menu" check_pick_command

check_pick_file() {

echo "=== an at sign opens the folder's files; Tab picks; what follows goes out with it"
xdotool type --delay 80 -- "@pla"
wait_for "the menu's row for notes/plan.md" 30 row_shown "notes/plan.md" || check_fails "typing @pla opened no menu with a notes/plan.md row"
read -r _ ROW_Y _ _ <<< "$(row_box "notes/plan.md" 5)"
[ "$ROW_Y" -lt "$SEND_Y" ] || check_fails "the notes/plan.md row (y $ROW_Y) is not above the card's Send button (y $SEND_Y)"
shot 06-menu-files.png
xdotool key Tab
wait_for "the menu to close on the pick" 15 row_gone "notes/plan.md" || check_fails "Tab left the menu open"
xdotool type --delay 80 -- "please"
shot 07-file-picked.png
xdotool key Return
wait_for "the transcript to hold the message with the file" 60 user_text_has '"@notes/plan.md please"' || check_fails "no user line reads exactly @notes/plan.md please; user lines: $(user_texts | tail -3)"
echo "send: the transcript's user message reads @notes/plan.md please"
shot 08-after-send.png
  return 0
}
unit "an at sign opens the folder's files, Tab picks one and what follows goes out with it" --needs "typing again opens the menu, Enter picks the command without sending and a second Enter sends it" check_pick_file

check_paste_image() {

echo "=== an image pasted into the input reaches Claude Code as its own attachment; what is typed after it goes out behind it"
command -v xclip > /dev/null || harness_fails "no xclip in the container: Claude Code reads the clipboard's image through it, and the image needs it to put one there"
wait_for "the card to be idle" 60 card_idle || check_fails "the card did not go back to Send"
convert -size 40x40 xc:'#3366cc' /tmp/clipboard-image.png
xclip -selection clipboard -t image/png -i /tmp/clipboard-image.png
xdotool windowfocus "$WINDOW"
sleep 1
xdotool key ctrl+v
wait_for "Claude Code to show its attachment" 30 screen_has "$TERM_ID" "[Image #1]" || check_fails "pasting an image into the input did not put [Image #1] in Claude Code's prompt; screen: $(hc read "$TERM_ID" 2> /dev/null | tail -8)"
echo "paste: Claude Code's prompt shows [Image #1]"
shot 09-image-pasted.png
xdotool type --delay 80 -- "describe it"
xdotool key Return
wait_for "the transcript to hold the text sent after the image" 60 user_text_has "describe it" || check_fails "no user line holds the text sent after the image; user lines: $(user_texts | tail -3)"
wait_for "the last user record to hold the image as an image part" 30 last_user_has_image || check_fails "the last user record holds no image part, so the attachment did not reach Claude Code; user lines: $(user_texts | tail -3)"
echo "send: the transcript's user message holds the text typed after the pasted image, and the image as its own part"
shot 10-after-image-send.png
  return 0
}
unit "an image pasted into the input reaches Claude Code as its own attachment and what is typed after it goes out behind it" --needs "an at sign opens the folder's files, Tab picks one and what follows goes out with it" check_paste_image

# claims: the panes the copies of the chat view claim and the panes the toggle opened, as the app keeps its shared values.
claims() {
  node -e '
    const shared = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"));
    console.log(JSON.stringify({ claims: shared["chat-view-panes"], chats: shared["chat.panes"] }));' "$HERDR_APP_HOME/shared.json" 2>&1 | tail -1
}

# types_after_a_tab <text>: another tab is shown, then the chat's again, and the text typed next, with no click, goes out.
types_after_a_tab() {
  app_do tab.select "{\"id\":\"$OTHER_TAB\"}" > /dev/null
  sleep 2
  app_do tab.select "{\"id\":\"$TAB\"}" > /dev/null
  sleep 2
  xdotool type --delay 80 -- "$1"
  shot "$2"
  xdotool key Return
  wait_for "the transcript to hold \"$1\"" 30 user_text_has "$1" || return 1
  wait_for "the card to be idle" 60 card_idle
}

check_tab_and_back() {

echo "=== another tab and back: what is typed next, with no click, goes out"
OTHER_TAB=$(app_do tab.new '{"name":"other","argv":["sleep","infinity"]}' | field tab)
[ -n "$OTHER_TAB" ] || harness_fails "no other tab"
types_after_a_tab "back again" 11-after-a-tab.png || check_fails "no user line holds the text typed after another tab was shown; $(claims); user lines: $(user_texts | tail -3)"
  return 0
}
unit "the chat takes the keyboard again when its tab is shown again" --needs "an image pasted into the input reaches Claude Code as its own attachment and what is typed after it goes out behind it" check_tab_and_back

check_mods_reload() {

echo "=== the mods are installed again over the open chat, four times; what is typed after each, with no click, goes out"
# Herdr loads the layout once or twice for an install, and twice makes two copies of the chat, so one install proves little.
local round
for round in 1 2 3 4; do
  sh "$COPY/bin/install" --without editor "$HERDR_APP_HOME" > /tmp/install-again.log 2>&1 || { tail -20 /tmp/install-again.log >&2; harness_fails "the mods did not install again"; }
  wait_for "the app to load the layout again" 60 status_is 's.layout === "Workspaces" && s.errors.length === 0' || check_fails "the layout did not load again"
  wait_for "the chat's Send button after the reload" 60 card_idle || check_fails "the chat shows no input card after the reload"
  sleep 5
  echo "reload $round: $(claims)"
  xdotool type --delay 80 -- "still here $round"
  shot "12-typed-after-reload-$round.png"
  xdotool key Return
  wait_for "the transcript to hold the text typed after the reload" 30 user_text_has "still here $round" || check_fails "no user line holds the text typed after install $round over the open chat; $(claims); user lines: $(user_texts | tail -3)"
  wait_for "the card to be idle" 60 card_idle
done
  return 0
}
unit "a chat open while the mods are installed again keeps the keyboard" --needs "the chat takes the keyboard again when its tab is shown again" check_mods_reload

check_tab_after_reload() {
types_after_a_tab "back after the reload" 13-after-reload-and-a-tab.png || check_fails "no user line holds the text typed after the mods were installed again and another tab was shown; $(claims); user lines: $(user_texts | tail -3)"
  return 0
}
unit "a chat open while the mods were installed again takes the keyboard when its tab is shown again" --needs "a chat open while the mods are installed again keeps the keyboard" check_tab_after_reload

check_clear() {

echo "=== another conversation started in the terminal, three times; what is typed after each, with no click, goes out"
# While the chat finds the other conversation it draws no field, and the kit takes the keyboard from one that is not drawn.
local round
for round in 1 2 3; do
  hc send "$TERM_ID" "/clear" > /dev/null
  sleep 3
  hc send "$TERM_ID" "another conversation $round" > /dev/null
  wait_for "the other conversation's transcript" 60 user_text_has "another conversation $round" || harness_fails "Claude Code wrote no other conversation"
  sleep 3
  wait_for "the card to be idle" 60 card_idle
  xdotool type --delay 80 -- "typed after clear $round"
  shot "14-typed-after-clear-$round.png"
  xdotool key Return
  wait_for "the transcript to hold the text typed after /clear" 30 user_text_has "typed after clear $round" || check_fails "no user line holds the text typed after /clear $round; user lines: $(user_texts | tail -3)"
  wait_for "the card to be idle" 60 card_idle
done
  return 0
}
unit "a chat keeps the keyboard when another conversation starts in its terminal" --needs "Claude Code runs its first turn in a Herdr terminal and the chat shows its input card" check_clear

report_end
