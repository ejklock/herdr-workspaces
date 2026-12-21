#!/bin/bash
# Runs in the chat's Docker harness (run.sh paste): a paste with no text in the chat's field for an agent on another
# machine. The other machine is a second herdr-core (its own session, HOME and runtime folder) that hc reaches through
# `hc machine add --via`, because the image has no ssh; Claude Code runs in a terminal on it, on the fake model server,
# and the chat is shown beside that terminal. The X display's clipboard is this computer's clipboard, and xclip fills it.
# Each fact prints one `fact:` line and is a check of the run's report (/out/report.md); a fact that does not hold prints `FAIL:`
# and fails its section, which skips the sections that wait on it. The predictions, written before the first run:
#   1. The terminal's address starts with the machine's name, and `hc machine ls` lists the machine with a target that is
#      not a plain `sh -c`, so the chat takes the terminal for one on another machine.
#   2. With a PNG on the clipboard, ctrl+v in the chat's empty field draws one chip named like the file under the app
#      home's tmp/chat-paste/, and sends no ctrl+v to the terminal: Claude Code's prompt, which would read this display's
#      clipboard if it were pressed, shows no [Image #1].
#   3. A message sent with that chip reaches Claude Code on the machine with the picture as an image part of the last
#      user record that is not a meta record, equal to the PNG's bytes, and the picture under tmp/chat-paste/ is gone.
#   4. With two files on the clipboard as a file manager puts them (text/uri-list beside the file's icon as image/png, which
#      only clipboard-owner.py can serve at once), ctrl+v draws two chips, one per file name, no chip for the icon, and sends
#      no key. A clipboard with text/uri-list alone, which xclip serves, raises no paste in Herdr's field: the run notes it.
#   5. The send copies both beside the terminal on the machine (hc put), and the message the transcript holds names each
#      landed path, where the file holds the bytes of its source.
# Shots go to /out/paste/shots, the log to /out/paste/paste-proof.log. The report ends with the count of passed, failed and
# skipped checks.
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
OUT=/out/paste
SHOTS=$OUT/shots
MACHINE=other
MACHINE_HOME=/tmp/machine-b
MACHINE_RUNTIME=/tmp/xdg-b
PASTES=$HERDR_APP_HOME/tmp/chat-paste
rm -rf "$OUT"; mkdir -p "$SHOTS" "$XDG_RUNTIME_DIR" "$HERDR_APP_HOME" "$MACHINE_HOME/.claude" "$MACHINE_RUNTIME"
chmod 700 "$XDG_RUNTIME_DIR" "$MACHINE_RUNTIME"
exec > >(tee "$OUT/paste-proof.log") 2>&1
# shellcheck disable=SC2329 # runs as the EXIT trap
finish() {
  cp /tmp/app.log "$OUT/app.log" 2> /dev/null
  cp /tmp/server-claude.log "$OUT/server.log" 2> /dev/null
  cp /tmp/install-agents.log "$OUT/install-agents.log" 2> /dev/null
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
# shellcheck disable=SC2329 # called through row_shown and card_idle
row_box() { timeout $(($2 + 20)) python3 /agents/atspi.py find "$1" "$2" 2> /dev/null; }
# shellcheck disable=SC2329 # called through wait_for
row_shown() { row_box "$1" 1 > /dev/null; }
# images_on_screen: how many times the terminal's screen shows an attached image, which Claude Code writes as [Image #n].
images_on_screen() { hc read "$TERM_ID" 2> /dev/null | grep -cF -- "[Image #" || true; }
# shellcheck disable=SC2329 # called through wait_for
row_gone() { ! row_shown "$1"; }
# shellcheck disable=SC2329 # called through wait_for
card_idle() { row_box Send 1 > /dev/null; }
shot() {
  sleep 1.2
  $H shot "$SHOTS/$1" > /dev/null || harness_fails "no shot $1"
  echo "shot: $1"
}

# The transcripts are the machine's own: Claude Code runs with the machine's HOME.
transcript() { find "$MACHINE_HOME/.claude/projects" -name '*.jsonl' -type f -printf '%T@ %p\n' 2> /dev/null | sort -rn | head -1 | cut -d' ' -f2-; }
# shellcheck disable=SC2329 # called through wait_for
has_transcript() { [ -n "$(transcript)" ]; }
# last_user_record: the last user record of the transcript that is not a meta record, as JSON.
last_user_record() {
  node -e '
    const fs = require("fs");
    let last;
    for (const line of fs.readFileSync(process.argv[1], "utf8").split("\n")) {
      let record; try { record = JSON.parse(line); } catch { continue; }
      if (record.type === "user" && record.message && record.isMeta !== true) last = record.message.content;
    }
    if (last === undefined) process.exit(1);
    console.log(JSON.stringify(last));' "$(transcript)"
}
# last_user_has_image: true once that record holds an image part.
# shellcheck disable=SC2329 # called through wait_for
last_user_has_image() {
  last_user_record | node -e 'const c = JSON.parse(require("fs").readFileSync(0, "utf8")); process.exit(Array.isArray(c) && c.some((part) => part.type === "image") ? 0 : 1)'
}
# last_user_image_sha: the sha256 of the bytes of the last user record's first image part.
last_user_image_sha() {
  last_user_record | node -e '
    const c = JSON.parse(require("fs").readFileSync(0, "utf8"));
    const part = c.find((one) => one.type === "image");
    console.log(require("crypto").createHash("sha256").update(Buffer.from(part.source.data, "base64")).digest("hex"));'
}
# last_user_text: the text parts of that record, joined by a line break.
last_user_text() {
  last_user_record | node -e '
    const c = JSON.parse(require("fs").readFileSync(0, "utf8"));
    console.log(typeof c === "string" ? c : c.filter((one) => one.type === "text").map((one) => one.text).join("\n"));'
}
# last_user_text_has <needle>: true once that record's text holds the needle.
# shellcheck disable=SC2329 # called through wait_for
last_user_text_has() { last_user_text | grep -qF -- "$1"; }
sha_of() { sha256sum "$1" | cut -d' ' -f1; }
# Each section below is a check of the run's report, run in order; a section that waits on another is skipped when it fails.
export REPORT_SHOT_DIR=$SHOTS
report_shot() { "$H" shot "$1"; }
report_start paste

start_app() {

echo "=== the second machine and Claude Code on it"
serve claude || harness_fails "the fake model server did not start"
# Claude Code on the machine reads the machine's HOME, so its provider config and first-run state go there.
cp /agents/claude/settings.json "$MACHINE_HOME/.claude/settings.json"
cp /agents/claude/claude.json "$MACHINE_HOME/.claude.json"
mkdir -p /work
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
setup "the second machine's fake model server, the X display, the Workspaces layout and the app start" start_app

add_machine() {

# The machine is a second hc core reached by a command that passes bytes both ways, as the owner's machines with a `sh -c`
# target are; its target is not a plain `sh -c`, so the chat does not take its files for this computer's.
MACHINE_ADD=$(hc machine add --json --name "$MACHINE" --session machine-b --via "env -u HC_SOCKET HOME=$MACHINE_HOME XDG_RUNTIME_DIR=$MACHINE_RUNTIME sh -c" 2>&1 | tr -d '\n')
echo "hc machine add: $MACHINE_ADD"
# shellcheck disable=SC2016 # the machine's shell expands $HOME, not this one
wait_for "the machine to answer" 60 bash -c "hc exec --on $MACHINE sh -c 'echo home=\$HOME' | grep -qF home=$MACHINE_HOME" || harness_fails "the machine did not answer with its own home: $(hc machine ls --json 2>&1 | tr -d '\n' | cut -c1-400)"
  return 0
}
setup "the second machine answers with its own home" add_machine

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
  return 0
}
setup "the agents plugin builds and installs, and the Workspaces layout loads with the chat" install_chat
check_installed_mods "$HERDR_APP_HOME" "the agents plugin builds and installs, and the Workspaces layout loads with the chat"

start_claude() {

SPACE_ARGS="{\"name\":\"paste\",\"machine\":\"$MACHINE\",\"folder\":\"/work\",\"argv\":[\"/tmp/claude-in-work\"]}"
# shellcheck disable=SC2329 # called through wait_for
space_on_machine() { ANSWER=$(app_do space.new "$SPACE_ARGS" 2>&1) && echo "$ANSWER" | grep -q '"terminal"'; }
wait_for "a space on the machine" 60 space_on_machine || harness_fails "space.new on $MACHINE answered: $ANSWER"
TAB=$(echo "$ANSWER" | field tab)
TERM_ID=$(echo "$ANSWER" | field terminal)
[ -n "$TAB" ] && [ -n "$TERM_ID" ] || harness_fails "space.new answered no tab and terminal: $ANSWER"
case "$TERM_ID" in "$MACHINE"/*) ;; *) check_fails "the terminal $TERM_ID is not on the machine $MACHINE" ;; esac
hc machine ls --json | grep -q '"target": *"sh -c"' && check_fails "a machine with a plain sh -c target would be taken for this computer"
fact "Claude Code runs in the terminal $TERM_ID on the machine $MACHINE, a second core whose target is not a plain sh -c"
wait_for "Claude Code to take input in $TERM_ID" 90 screen_has "$TERM_ID" "shift+tab" || { hc read "$TERM_ID" >&2; harness_fails "Claude Code did not take input on the machine"; }
hc send "$TERM_ID" -- "$PROMPT" > /dev/null 2>&1
# The prompt's own text holds the tool's output, so the turn's end is the final text, which the prompt does not.
wait_for "the turn to end" 90 screen_has "$TERM_ID" "Done: fake-tool-ok" || harness_fails "Claude Code did not finish its first turn on the machine"
wait_for "the machine's transcript" 30 has_transcript || check_fails "the machine's Claude Code wrote no transcript under $MACHINE_HOME/.claude/projects"
  return 0
}
setup "Claude Code runs a first turn in a terminal on the machine" start_claude

open_chat() {
app_do tab.select "{\"id\":\"$TAB\"}" > /dev/null
sleep 2
app_do chat.toggle > /dev/null
wait_for "the chat's Send button" 90 card_idle || { shot 00-no-card.png; harness_fails "the chat shows no input card for the terminal on the machine"; }
xdotool windowfocus "$WINDOW"
sleep 2
shot 01-chat-before-paste.png
  return 0
}
setup "the chat shows its input card for the terminal on the machine" open_chat

check_picture_chip() {

echo "=== a picture on the clipboard, ctrl+v in the empty field"
convert -size 48x32 xc:'#3366cc' -fill '#dd3333' -draw 'rectangle 0,0 23,15' /tmp/clipboard-image.png
PICTURE_SHA=$(sha_of /tmp/clipboard-image.png)
xclip -selection clipboard -t image/png -i /tmp/clipboard-image.png
sleep 1
# The control for the no-key check below: a program on the machine, started the way Claude Code is, reads this clipboard's
# picture through xclip, so a ctrl+v that reached Claude Code would have attached it.
MACHINE_SEES=$(hc exec --on "$MACHINE" xclip -o -selection clipboard -t TARGETS 2>&1 | tr '\n' ' ')
case "$MACHINE_SEES" in *image/png*) ;; *) harness_fails "a program on the machine does not see the clipboard's picture ($MACHINE_SEES), so a ctrl+v that reached Claude Code there would attach nothing" ;; esac
echo "control: a program on the machine reads the clipboard's targets through xclip: $MACHINE_SEES"
IMAGES_BEFORE=$(images_on_screen)
xdotool windowfocus "$WINDOW"
xdotool key ctrl+v
wait_for "the picture's file under the app's paste folder" 30 bash -c "ls $PASTES/paste-*.png" || check_fails "ctrl+v with a picture on the clipboard wrote no file under $PASTES"
PASTED=$(ls "$PASTES"/paste-*.png)
PASTED_NAME=${PASTED##*/}
[ "$(echo "$PASTED" | wc -l)" = 1 ] || check_fails "more than one picture file under $PASTES: $PASTED"
[ "$(sha_of "$PASTED")" = "$PICTURE_SHA" ] || check_fails "the file under $PASTES is not the clipboard's picture"
wait_for "the chip of $PASTED_NAME" 30 row_shown "Remove $PASTED_NAME" || { shot 02-no-chip.png; check_fails "no chip named $PASTED_NAME is drawn after ctrl+v"; }
shot 02-picture-chip.png
fact "ctrl+v with a PNG on this computer's clipboard drew the chip $PASTED_NAME, whose file under tmp/chat-paste holds the clipboard's bytes"
sleep 2
[ "$(images_on_screen)" = "$IMAGES_BEFORE" ] || check_fails "the terminal shows an image the paste did not attach to the chat: a ctrl+v reached Claude Code on the machine; screen: $(hc read "$TERM_ID" 2> /dev/null | tail -6)"
fact "no ctrl+v reached the terminal on the machine: Claude Code's prompt shows no [Image #1]"
  return 0
}
unit "ctrl+v with a PNG on the clipboard draws a chip and sends no key to the terminal" --needs "the chat shows its input card for the terminal on the machine" check_picture_chip

check_picture_send() {

echo "=== the send delivers the picture to the agent"
xdotool type --delay 80 -- "describe it"
xdotool key Return
wait_for "the machine's transcript to hold the message" 90 last_user_text_has "describe it" || check_fails "the machine's transcript holds no user message with the typed text; it ends with: $(last_user_text 2> /dev/null | tail -3)"
if wait_for "the message to hold an image part" 30 last_user_has_image; then
  SENT_SHA=$(last_user_image_sha)
  [ "$SENT_SHA" = "$PICTURE_SHA" ] || check_fails "the image part is not the clipboard's picture: its sha256 is $SENT_SHA, the picture's $PICTURE_SHA"
  fact "the message on the machine's transcript holds the clipboard's picture as an image part (sha256 $PICTURE_SHA)"
else
  check_fails "the machine's transcript message holds no image part; its text is: $(last_user_text)"
fi
wait_for "the card to be idle" 60 card_idle || check_fails "the card did not go back to Send"
wait_for "the picture file to go" 30 bash -c "! ls $PASTES/paste-*.png" || check_fails "the picture file is still under $PASTES after the send: $(ls "$PASTES")"
fact "the picture file under tmp/chat-paste is gone after the send"
shot 03-after-picture-send.png
  return 0
}
unit "the send delivers the picture to the agent on the machine" --needs "ctrl+v with a PNG on the clipboard draws a chip and sends no key to the terminal" check_picture_send

check_file_chips() {

echo "=== two files copied in a file manager, ctrl+v in the empty field"
IMAGES_BEFORE=$(images_on_screen)
mkdir -p /tmp/copied
printf 'first file\n' > /tmp/copied/proof-a.txt
printf 'second file, a little longer\n' > /tmp/copied/proof-b.txt
printf 'file:///tmp/copied/proof-a.txt\nfile:///tmp/copied/proof-b.txt\n' > /tmp/copied/list.txt
# A clipboard that holds only text/uri-list: Herdr's field takes it for neither text nor a paste with no text, so the card
# shows nothing. Noted, not asserted: it is Herdr's behavior, not the chat's.
xclip -selection clipboard -t text/uri-list -i /tmp/copied/list.txt
sleep 1
xdotool windowfocus "$WINDOW"
xdotool key ctrl+v
sleep 3
if row_shown "Remove proof-a.txt"; then echo "note: a clipboard with text/uri-list alone drew a chip"; else echo "note: a clipboard with text/uri-list alone reaches no paste event in Herdr's field, so no chip is drawn"; fi
# What a file manager's copy holds: the files' addresses and the file's icon as a picture, which the field takes for a paste
# with no text. The files win over the picture.
python3 /agents/clipboard-owner.py image/png=/tmp/clipboard-image.png text/uri-list=/tmp/copied/list.txt > /tmp/clipboard-owner.log 2>&1 &
wait_for "the clipboard owner" 15 grep -q owning /tmp/clipboard-owner.log || harness_fails "the clipboard owner did not take the selection: $(cat /tmp/clipboard-owner.log)"
sleep 1
xdotool windowfocus "$WINDOW"
xdotool key ctrl+v
wait_for "the chip of proof-a.txt" 30 row_shown "Remove proof-a.txt" || { shot 04-no-file-chips.png; check_fails "no chip named proof-a.txt after ctrl+v with two files on the clipboard"; }
wait_for "the chip of proof-b.txt" 30 row_shown "Remove proof-b.txt" || check_fails "no chip named proof-b.txt after ctrl+v with two files on the clipboard"
shot 04-file-chips.png
fact "ctrl+v with two files and their icon on this computer's clipboard drew the chips proof-a.txt and proof-b.txt, and none for the icon"
ls "$PASTES"/paste-*.png > /dev/null 2>&1 && check_fails "a picture file was written for a clipboard that holds files: $(ls "$PASTES")"
sleep 1
[ "$(images_on_screen)" = "$IMAGES_BEFORE" ] || check_fails "the terminal shows an image the files' paste did not attach to the chat; screen: $(hc read "$TERM_ID" 2> /dev/null | tail -6)"
  return 0
}
unit "ctrl+v with two files on the clipboard draws one chip per file and sends no key" --needs "the send delivers the picture to the agent on the machine" check_file_chips

check_files_send() {

echo "=== the send copies the files beside the terminal"
xdotool type --delay 80 -- "read these"
xdotool key Return
wait_for "the machine's transcript to hold the files' message" 90 last_user_text_has "read these" || check_fails "the machine's transcript holds no user message with the typed text; it ends with: $(last_user_text 2> /dev/null | tail -3)"
TEXT=$(last_user_text)
for name in proof-a proof-b; do
  LANDED=$(echo "$TEXT" | grep -o "[^ ]*${name}[^ ]*[.]txt" | head -1)
  [ -n "$LANDED" ] || check_fails "the message names no landed path for $name.txt; its text is: $TEXT"
  LANDED_SHA=$(hc exec --on "$MACHINE" sha256sum "$LANDED" 2> /dev/null | cut -d' ' -f1)
  [ "$LANDED_SHA" = "$(sha_of "/tmp/copied/$name.txt")" ] || check_fails "the landed $LANDED on the machine does not hold the bytes of $name.txt (sha256 '$LANDED_SHA')"
  [ "$LANDED" != "/tmp/copied/$name.txt" ] || check_fails "the message names the source path of $name.txt, not a copy beside the terminal"
  fact "the file $name.txt landed on the machine at $LANDED with its bytes, and the message names that path"
done
wait_for "the card to be idle" 60 card_idle || check_fails "the card did not go back to Send"
shot 05-after-files-send.png
  return 0
}
unit "the send copies the files beside the terminal on the machine" --needs "ctrl+v with two files on the clipboard draws one chip per file and sends no key" check_files_send

echo "paste proof: done"
report_end
