#!/bin/bash
# Runs in the chat's Docker harness (run.sh editor): installs this checkout's editor mods with bin/install into a scratch Herdr
# app home, opens the Workspaces layout and drives the editor in the real app as a person does, with the pointer and the
# keyboard. The mods' views publish no accessibility nodes (the tree holds the window alone), so a button is found by the
# pixels at its place in a shot of the window and every fact is proved where it lands: on disk, in git or in the drawn
# list. Each check is a check of the run's report (/out/report.md); the report ends with the count of passed, failed and
# skipped checks.
#   - the editor mods install into a scratch app home and `herdr-app check` passes on each mod
#   - a typed change is on disk after cmd-s (the key Linux reads as Super+S)
#   - a typed change is on disk after the Save button, and the unsaved mark and the button go
#   - a file on another machine is read-only: the header has Edit and no Save, typing changes nothing, and once Edit is
#     pressed a typed change shows Save and the button writes it on that machine. The other machine is a second herdr-core
#     that hc reaches through `hc machine add --via`, as paste-proof.sh does; its files are this container's files.
#   - the changes list draws the one file the editor saved, which git reports as the one change
#   - a message typed in the commit box and sent with the Commit button is the newest commit of the scratch repository, and
#     holds the saved file
#   - the file tree draws a row for a file created on disk
#   - the search draws a match for a text typed in a file, and none for a text that is in no file
#   - in a space opened from the folder above two projects, the search looks only in the one its terminal works in
#   - the focus on a space brings back the file last open in it: the pane it is open in, though another tab was shown, and
#     a tab of its own once that pane was closed; the focus on the space already shown leaves its tab and pane as they are
# The pixel checks read the window at 1440x900: the sidebar's view buttons, the header's buttons and the list rows are at the
# places named below, measured on Herdr 0.1.21. A button is drawn when dark pixels fill its label's box; a search match is
# drawn when the match's highlight (the only coloured pixels of the results) fills the results' area.
# Shots go to /out/editor/shots, the log to /out/editor/editor-proof.log. Run it under `dbus-run-session` (run.sh does).
# shellcheck disable=SC2329 # each check and its helpers run through unit and wait_for, which shellcheck cannot follow
set -uo pipefail
# shellcheck source=report.sh disable=SC1091 # followed with shellcheck -x; the container path is not on the host
. /agents/report.sh
V=0.1.21
H=herdr-app-$V
export HOME=/root DISPLAY=:99 XDG_RUNTIME_DIR=/tmp/xdg HERDR_APP_HOME=/tmp/herdr-home
export HC_SOCKET=$XDG_RUNTIME_DIR/herdr-core/default.sock
OUT=/out/editor
SHOTS=$OUT/shots
SCRATCH=$(mktemp -d /tmp/editor-proof.XXXXXX)
# The scratch repository the sidebar's lists show, and two folders outside it for the files the editor saves there, so the
# repository's one change is the file cmd-s saved.
REPO_DIR=/work
LOCAL_DIR=/tmp/editor-local
REMOTE_DIR=/tmp/editor-remote
MACHINE=other
MACHINE_HOME=/tmp/machine-b
MACHINE_RUNTIME=/tmp/xdg-b
WINDOW_W=1440
WINDOW_H=900
# Places in the window (x, y): the sidebar's Files, Changes and Search view buttons; the editor's text; the changes list's
# commit box and Commit button, and the confirmation's "Stage all and commit"; the search field; and the header's buttons:
# Save of a file on this computer (beside "Open in Fresh"), Edit and Save of a file on another machine (the same place).
FILES_BUTTON=(186 77)
CHANGES_BUTTON=(216 77)
SEARCH_BUTTON=(246 77)
TEXT_POINT=(700 300)
COMMIT_BOX=(94 553)
COMMIT_BUTTON=(222 553)
STAGE_ALL_BUTTON=(835 500)
SEARCH_FIELD=(70 176)
# The Spaces view button, and the focus button on the first space's card, shown under the pointer.
SPACES_BUTTON=(156 77)
FOCUS_BUTTON=(243 165)
LOCAL_SAVE_POINT=(1281 101)
REMOTE_EDIT_POINT=(1395 101)
REMOTE_SAVE_POINT=(1391 101)
# Boxes (WxH+X+Y) to read: the file's text, the label of the header's button of a local and of a remote file, the changes
# list's first row and the place of the next one, the search's results.
TEXT_AREA=300x80+290+125
LOCAL_BUTTON_AREA=56x20+1253+91
REMOTE_BUTTON_AREA=56x20+1367+91
CHANGES_ROW=164x22+36+216
CHANGES_NEXT_ROW=164x22+36+244
RESULTS_AREA=268x250+0+290
# The top edges of the search field and of the field under it, away from their round corners. A grey border has no colour.
QUERY_EDGE=200x3+34+162
INCLUDE_EDGE=200x3+34+196
EDGE_PIXELS=150
# A label's box holds at least this many dark pixels when the label is drawn (Save has about 52, Edit about 43) and none when
# not. A row of a list holds at least this many. The results hold at least this many highlighted pixels for a short match
# (about 980 for six letters).
LABEL_PIXELS=25
ROW_PIXELS=20
MATCH_PIXELS=300
CMD_S_TEXT=typedwithcmds
BUTTON_TEXT=typedwithsavebutton
EDIT_TEXT=typedafteredit
COMMIT_MESSAGE="commit typed in the box"
NEW_FILE=zz-new-file.txt
LAST_FILE=$REPO_DIR/last.txt
rm -rf "$OUT"; mkdir -p "$SHOTS" "$XDG_RUNTIME_DIR" "$HERDR_APP_HOME" "$MACHINE_HOME" "$MACHINE_RUNTIME" "$LOCAL_DIR" "$REMOTE_DIR"
chmod 700 "$XDG_RUNTIME_DIR" "$MACHINE_RUNTIME"
exec > >(tee "$OUT/editor-proof.log") 2>&1
trap 'cp /tmp/app.log "$OUT/app.log" 2> /dev/null; cp "$HERDR_APP_HOME/logs/editor.log" "$OUT/editor.log" 2> /dev/null; rm -rf "$SCRATCH"' EXIT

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

# fail <message>: ends the running check with the message, which the report names.
fail() {
  echo "$1" >&2
  exit 1
}

# click_at <x> <y>: clicks a place of the window (its position is read each time).
click_at() {
  eval "$(xdotool getwindowgeometry --shell "$WINDOW")"
  xdotool mousemove $((X + $1)) $((Y + $2))
  sleep 0.3
  xdotool click 1
}

# shot <name>: saves a shot of the window to the run's shots.
shot() {
  "$H" shot "$SHOTS/$1.png" > /dev/null || fail "no shot $1"
  echo "shot: $SHOTS/$1.png"
}

# shot_now: a shot of the window in the scratch folder, for the pixels read below.
shot_now() {
  "$H" shot "$SCRATCH/now.png" > /dev/null
}

# dark_in <png> <box>: how many pixels of the box are dark (under 35% grey): a drawn label or text.
dark_in() {
  convert "$1" -crop "$2" +repage -colorspace gray -threshold 35% -format '%[fx:round((1-mean)*w*h)]' info:
}

# saturated_in <png> <box>: how many pixels of the box are coloured (over 15% saturation): the highlight of a search match.
saturated_in() {
  convert "$1" -crop "$2" +repage -colorspace HSL -channel G -separate +channel -threshold 15% -format '%[fx:round(mean*w*h)]' info:
}

# differs <png> <png> <box>: how many pixels of the box differ between two shots (5% colour tolerance).
differs() {
  local answer
  answer=$(compare -metric AE -fuzz 5% "$1[$3]" "$2[$3]" null: 2>&1 || true)
  echo "${answer%%[ .]*}"
}

# drawn <box> <at least>: true when a new shot holds at least that many dark pixels in the box.
drawn() {
  shot_now
  [ "$(dark_in "$SCRATCH/now.png" "$1")" -ge "$2" ]
}

# not_drawn <box>: true when a new shot holds no dark pixel in the box.
not_drawn() {
  shot_now
  [ "$(dark_in "$SCRATCH/now.png" "$1")" -eq 0 ]
}

# matches_drawn <at least>: true when a new shot holds at least that many highlighted pixels in the search's results.
matches_drawn() {
  shot_now
  [ "$(saturated_in "$SCRATCH/now.png" "$RESULTS_AREA")" -ge "$1" ]
}

# no_matches_drawn: true when a new shot holds no highlighted pixel in the search's results.
no_matches_drawn() {
  shot_now
  [ "$(saturated_in "$SCRATCH/now.png" "$RESULTS_AREA")" -eq 0 ]
}

# file_has <path> <text>: true when the file holds the text.
file_has() {
  grep -qF -- "$2" "$1"
}

# open_editor <tab name> <path> <machine or null>: a tab with the editor on the file, shown at once; waits for its text.
open_editor() {
  local on=null
  [ "$3" = null ] || on="\"$3\""
  app_do tab.new "{\"name\":\"$1\",\"mod\":\"editor\",\"props\":{\"path\":\"$2\",\"on\":$on}}" > /dev/null || fail "tab.new could not open $2"
  wait_for "the text of $2 to be drawn" 30 drawn "$TEXT_AREA" "$ROW_PIXELS" || fail "the editor drew no text for $2"
}

# type_in_text <text>: a click in the editor's text, then the text typed as a person does.
type_in_text() {
  click_at "${TEXT_POINT[@]}"
  sleep 0.5
  xdotool type --delay 40 -- "$1"
}

# no_dialog: true when no dialog or popup is open over the window.
no_dialog() {
  status_is 's.overlays.length === 0'
}

# clear_dialogs: closes what a check left open over the window.
clear_dialogs() {
  no_dialog && return 0
  app_do overlay.close > /dev/null 2>&1 || true
  wait_for "no dialog over the window" 10 no_dialog
}

# git_in_repo <args>: git in the scratch repository.
git_in_repo() {
  git -C "$REPO_DIR" "$@"
}

report_start editor
export REPORT_SHOT_DIR=$SHOTS
report_shot() { "$H" shot "$1"; }

start_app() {
# The scratch repository the lists show: two files and a commit, with an identity only this container has.
git config --global user.name "editor proof"
git config --global user.email "editor-proof@example.invalid"
git init -q -b main "$REPO_DIR"
printf 'one\ntwo\n' > "$REPO_DIR/a.txt"
printf 'ro\n' > "$REPO_DIR/b.txt"
git_in_repo add -A
git_in_repo commit -q -m start
printf 'local one\n' > "$LOCAL_DIR/save.txt"
printf 'remote one\n' > "$REMOTE_DIR/remote.txt"
Xvfb :99 -screen 0 1600x1000x24 > /tmp/xvfb.log 2>&1 &
wait_for "the X display" 30 xdotool getdisplaygeometry || fail "no X display"
# The editor's mods and the layout, installed as a person installs them; the chat and browser plugins stay out. The mods are
# built on the host (run.sh), which the install keeps.
sh /repo/bin/install --without agents --without browser "$HERDR_APP_HOME" > /tmp/install.log 2>&1 || { tail -20 /tmp/install.log >&2; fail "bin/install did not install the editor mods"; }
node -e '
  const fs = require("fs"), file = process.argv[1];
  const shared = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : {};
  fs.writeFileSync(file, JSON.stringify({ ...shared, "frame.welcomed": "skipped" }));
' "$HERDR_APP_HOME/shared.json"
setsid nohup "$H" > /tmp/app.log 2>&1 &
wait_for "the app window" 60 "$H" status || fail "the app did not start"
wait_for "a window with no dialog" 30 no_dialog || fail "a dialog covers the window"
WINDOW=$(xdotool search --onlyvisible --name Herdr | head -1)
xdotool windowsize "$WINDOW" "$WINDOW_W" "$WINDOW_H"
app_do layout.switch '{"name":"Workspaces"}' > /dev/null
wait_for "the Workspaces layout with the editor's views" 30 status_is 's.layout === "Workspaces" && s.errors.length === 0' || { $H status >&2; fail "the layout did not load"; }
return 0
}
setup "the editor mods install with bin/install into a scratch app home and the Workspaces layout loads with them" start_app
check_installed_mods "$HERDR_APP_HOME" "the editor mods install with bin/install into a scratch app home and the Workspaces layout loads with them"

open_space() {
app_do space.new "{\"name\":\"work\",\"folder\":\"$REPO_DIR\",\"argv\":[\"bash\",\"-c\",\"cd $REPO_DIR; exec sleep infinity\"]}" > /dev/null || fail "space.new answered an error"
wait_for "the space on $REPO_DIR" 30 status_is 's.space !== null' || fail "no space"
return 0
}
setup "a space opens on the scratch repository" --needs "the editor mods install with bin/install into a scratch app home and the Workspaces layout loads with them" open_space

check_cmd_s() {
clear_dialogs
open_editor cmd-s "$REPO_DIR/a.txt" null
type_in_text "$CMD_S_TEXT"
wait_for "Save to show for the typed change" 15 drawn "$LOCAL_BUTTON_AREA" "$LABEL_PIXELS" || fail "no Save button after typing, so the editor did not take the typed text"
file_has "$REPO_DIR/a.txt" "$CMD_S_TEXT" && fail "the typed text is on disk before cmd-s"
shot editor-typed-cmd-s
xdotool key super+s
wait_for "the typed text on disk" 20 file_has "$REPO_DIR/a.txt" "$CMD_S_TEXT" || fail "after cmd-s $REPO_DIR/a.txt holds: $(tr '\n' ' ' < "$REPO_DIR/a.txt")"
wait_for "Save to go once the text is saved" 15 not_drawn "$LOCAL_BUTTON_AREA" || fail "the Save button is still drawn after cmd-s saved the file"
shot editor-saved-cmd-s
return 0
}
unit "a typed change saved with cmd-s is on disk" --needs "a space opens on the scratch repository" check_cmd_s

check_save_button() {
clear_dialogs
open_editor save-button "$LOCAL_DIR/save.txt" null
type_in_text "$BUTTON_TEXT"
wait_for "Save to show for the typed change" 15 drawn "$LOCAL_BUTTON_AREA" "$LABEL_PIXELS" || fail "no Save button after typing, so the editor did not take the typed text"
file_has "$LOCAL_DIR/save.txt" "$BUTTON_TEXT" && fail "the typed text is on disk before Save is pressed"
shot editor-typed-save-button
click_at "${LOCAL_SAVE_POINT[@]}"
wait_for "the typed text on disk" 20 file_has "$LOCAL_DIR/save.txt" "$BUTTON_TEXT" || fail "after the Save button $LOCAL_DIR/save.txt holds: $(tr '\n' ' ' < "$LOCAL_DIR/save.txt")"
wait_for "Save to go once the text is saved" 15 not_drawn "$LOCAL_BUTTON_AREA" || fail "the Save button is still drawn after it saved the file"
shot editor-saved-save-button
return 0
}
unit "a typed change saved with the Save button is on disk" --needs "a space opens on the scratch repository" check_save_button

add_machine() {
# The machine is a second hc core reached by a command that passes bytes both ways, as the owner's machines with a `sh -c`
# target are; the image has no ssh. It shares this container's files, so what the editor writes there can be read here.
hc machine add --json --name "$MACHINE" --session machine-b --via "env -u HC_SOCKET HOME=$MACHINE_HOME XDG_RUNTIME_DIR=$MACHINE_RUNTIME sh -c" > "$SCRATCH/machine-add.json" 2>&1 || fail "hc machine add failed: $(tr '\n' ' ' < "$SCRATCH/machine-add.json" | cut -c1-300)"
# shellcheck disable=SC2016 # the machine's shell expands $HOME, not this one
wait_for "the machine to answer" 60 bash -c "hc exec --on $MACHINE sh -c 'echo home=\$HOME' | grep -qF home=$MACHINE_HOME" || fail "the machine did not answer with its own home: $(hc machine ls --json 2>&1 | tr -d '\n' | cut -c1-300)"
return 0
}
unit "a second herdr-core answers as the machine $MACHINE with its own home" --needs "the editor mods install with bin/install into a scratch app home and the Workspaces layout loads with them" add_machine

check_edit_button() {
clear_dialogs
open_editor remote "$REMOTE_DIR/remote.txt" "$MACHINE"
wait_for "the Edit button of a file on another machine" 15 drawn "$REMOTE_BUTTON_AREA" "$LABEL_PIXELS" || fail "the header of a file on another machine draws no button, where Edit belongs"
shot_now
convert "$SCRATCH/now.png" -crop "$REMOTE_BUTTON_AREA" +repage "$SCRATCH/edit-button.png"
shot editor-remote-read-only
# The field is read-only: typed text changes nothing, and no Save is drawn in the button's place (it still looks as Edit did).
type_in_text "$EDIT_TEXT"
sleep 2
shot_now
convert "$SCRATCH/now.png" -crop "$REMOTE_BUTTON_AREA" +repage "$SCRATCH/after-typing.png"
[ "$(differs "$SCRATCH/edit-button.png" "$SCRATCH/after-typing.png" 56x20+0+0)" -lt 20 ] || fail "the button's place changed after typing into a read-only file: a Save, or no Edit"
file_has "$REMOTE_DIR/remote.txt" "$EDIT_TEXT" && fail "typing into the read-only file changed it on disk"
click_at "${REMOTE_EDIT_POINT[@]}"
wait_for "the Edit button to go once pressed" 15 not_drawn "$REMOTE_BUTTON_AREA" || fail "the Edit button is still drawn after it was pressed"
type_in_text "$EDIT_TEXT"
wait_for "Save to show for the typed change" 15 drawn "$REMOTE_BUTTON_AREA" "$LABEL_PIXELS" || fail "no Save button after Edit and typing"
shot_now
convert "$SCRATCH/now.png" -crop "$REMOTE_BUTTON_AREA" +repage "$SCRATCH/save-button.png"
[ "$(differs "$SCRATCH/edit-button.png" "$SCRATCH/save-button.png" 56x20+0+0)" -ge 100 ] || fail "the button drawn after the edit looks like Edit, not Save"
shot editor-remote-edited
file_has "$REMOTE_DIR/remote.txt" "$EDIT_TEXT" && fail "the typed text is on disk before Save is pressed"
click_at "${REMOTE_SAVE_POINT[@]}"
wait_for "the typed text on disk" 30 file_has "$REMOTE_DIR/remote.txt" "$EDIT_TEXT" || fail "after Edit and Save $REMOTE_DIR/remote.txt holds: $(tr '\n' ' ' < "$REMOTE_DIR/remote.txt")"
wait_for "Save to go once the text is saved" 15 not_drawn "$REMOTE_BUTTON_AREA" || fail "the Save button is still drawn after it saved the file"
shot editor-remote-saved
return 0
}
unit "a read-only file shows no Save until Edit is pressed, and after an edit it saves" --needs "a second herdr-core answers as the machine $MACHINE with its own home" check_edit_button

check_changes_list() {
clear_dialogs
click_at "${CHANGES_BUTTON[@]}"
wait_for "a row under Changes" 30 drawn "$CHANGES_ROW" "$ROW_PIXELS" || fail "the changes list draws no row for the file the editor saved"
[ "$(git_in_repo status --porcelain)" = " M a.txt" ] || fail "git reports $(git_in_repo status --porcelain | tr '\n' ' ') as the changes, not only a.txt"
not_drawn "$CHANGES_NEXT_ROW" || fail "the changes list draws a second row, but git reports one change"
shot changes-list
return 0
}
unit "the changes list shows the saved file" --needs "a typed change saved with cmd-s is on disk" check_changes_list

check_commit() {
clear_dialogs
click_at "${CHANGES_BUTTON[@]}"
wait_for "a row under Changes" 30 drawn "$CHANGES_ROW" "$ROW_PIXELS" || fail "the changes list draws no row to commit"
click_at "${COMMIT_BOX[@]}"
sleep 0.5
xdotool type --delay 40 -- "$COMMIT_MESSAGE"
sleep 0.5
shot commit-box
click_at "${COMMIT_BUTTON[@]}"
wait_for "the commit to land" 40 commit_lands || fail "the newest commit of $REPO_DIR is \"$(git_in_repo log -1 --format=%s)\", not \"$COMMIT_MESSAGE\""
git_in_repo show --name-only --format= HEAD | grep -qx a.txt || fail "the commit holds $(git_in_repo show --name-only --format= HEAD | tr '\n' ' '), not a.txt"
[ -z "$(git_in_repo status --porcelain)" ] || fail "the repository still has changes after the commit: $(git_in_repo status --porcelain | tr '\n' ' ')"
wait_for "the changes list to be empty" 20 not_drawn "$CHANGES_ROW" || fail "the changes list still draws a row after the commit"
shot commit-landed
return 0
}
# commit_lands: true once the newest commit has the typed message; while a dialog asks to stage everything (nothing is staged),
# answers it.
commit_lands() {
  [ "$(git_in_repo log -1 --format=%s)" = "$COMMIT_MESSAGE" ] && return 0
  no_dialog || click_at "${STAGE_ALL_BUTTON[@]}"
  return 1
}
unit "a commit typed in the commit box lands in the scratch repository" --needs "the changes list shows the saved file" check_commit

# tree_rows: how many rows the file tree draws, counted from the first down to the first gap (a row is 28 px apart).
tree_rows() {
  local row=0
  shot_now
  while [ "$row" -lt 12 ] && [ "$(dark_in "$SCRATCH/now.png" "150x22+50+$((162 + 28 * row))")" -ge "$ROW_PIXELS" ]; do
    row=$((row + 1))
  done
  echo "$row"
}

# tree_has_rows <n>: true when the file tree draws exactly that many rows.
tree_has_rows() {
  [ "$(tree_rows)" -eq "$1" ]
}

check_file_tree() {
clear_dialogs
click_at "${FILES_BUTTON[@]}"
wait_for "the file tree's rows" 30 drawn 150x22+50+162 "$ROW_PIXELS" || fail "the file tree draws no row"
ROWS_BEFORE=$(tree_rows)
shot file-tree-before
printf 'new\n' > "$REPO_DIR/$NEW_FILE"
wait_for "the tree to draw a row for $NEW_FILE" 30 tree_has_rows $((ROWS_BEFORE + 1)) || fail "the file tree draws $(tree_rows) rows after $NEW_FILE was created on disk, $ROWS_BEFORE before"
shot file-tree-after
return 0
}
unit "the file tree shows a new file created on disk" --needs "a space opens on the scratch repository" check_file_tree

# field_has_accent <box>: true when a new shot holds at least EDGE_PIXELS coloured pixels in the box, the top edge of a field.
field_has_accent() {
  shot_now
  [ "$(saturated_in "$SCRATCH/now.png" "$1")" -ge "$EDGE_PIXELS" ]
}

check_search() {
clear_dialogs
click_at "${SEARCH_BUTTON[@]}"
sleep 1
click_at "${SEARCH_FIELD[@]}"
sleep 0.5
xdotool key ctrl+a
xdotool type --delay 40 -- "nomatchanywhere"
sleep 5
no_matches_drawn || fail "the search draws a match for a text that is in no file"
shot search-no-match
xdotool key ctrl+a
xdotool type --delay 40 -- "$CMD_S_TEXT"
wait_for "the search to draw the match" 30 matches_drawn "$MATCH_PIXELS" || fail "the search draws no match for $CMD_S_TEXT, which $REPO_DIR/a.txt holds"
shot search-match
# The field typed in has the accent at its border, and only while the window is the active one: with no window manager here,
# that is the one with the keyboard.
xdotool windowfocus "$WINDOW"
click_at "${SEARCH_FIELD[@]}"
wait_for "the accent at the border of the search field" 10 field_has_accent "$QUERY_EDGE" || fail "the search field shows no accent while it has the keyboard"
field_has_accent "$INCLUDE_EDGE" && fail "a field without the keyboard shows the accent"
shot search-focused
return 0
}
unit "the search finds a typed text in a file" --needs "a typed change saved with cmd-s is on disk" check_search

# shared_is <expression>: true when the JavaScript expression holds for the window's shared state `s`, with `space` the first argument after it.
shared_is() {
  node -e 'const s = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")), space = process.argv[3]; process.exit(eval(process.argv[2]) ? 0 : 1)' "$HERDR_APP_HOME/shared.json" "$1" "$2"
}

# status_field <name>: the value of a field of the window's status.
status_field() {
  $H status | node -e 'console.log(JSON.parse(require("fs").readFileSync(0, "utf8"))[process.argv[1]] ?? "")' "$1"
}

# focus_on_work <space> <other space>: shows the other space, then puts the first in focus with the button on its card.
focus_on_work() {
  app_do space.select "{\"id\":\"$2\"}" > /dev/null
  wait_for "the other space" 10 status_is "s.space === \"$2\"" || fail "the other space was not shown"
  click_at "${FOCUS_BUTTON[@]}"
  wait_for "the space in focus" 10 status_is "s.space === \"$1\"" || fail "the button on the card did not show the space"
  shared_is 's["workspaces.project-focus"] === true' "$1" || fail "the button on the card did not turn the focus on"
}

# focus_in_place <space> <file's tab>: shows another tab of the shown space, then puts that space in focus with the key command,
# which must leave the tab and the pane as they are.
focus_in_place() {
  local shown
  app_do tab.select '{"index":1}' > /dev/null
  wait_for "a tab without the file" 10 status_is "s.tab !== \"$2\"" || fail "no other tab was shown"
  shown=$(status_field focused_pane)
  app_do workspaces.focus-space > /dev/null
  wait_for "the shown space in focus" 10 shared_is 's["workspaces.project-focus"] === true' "$1" || fail "the key command did not turn the focus on"
  sleep 2
  status_is "s.focused_pane === \"$shown\"" || fail "the focus on the shown space went from pane $shown to $(status_field focused_pane)"
  shot focus-keeps-the-shown-tab
}

# end_focus <space>: ends the focus with its key command.
end_focus() {
  app_do workspaces.focus-space > /dev/null
  wait_for "the focus to end" 10 shared_is 's["workspaces.project-focus"] !== true' "$1" || fail "the key command did not end the focus"
  sleep 1
}

check_last_file() {
local work other tab pane
clear_dialogs
work=$(status_field space)
printf 'the last file open in the project\n' > "$LAST_FILE"
open_editor last "$LAST_FILE" null
tab=$(status_field tab)
pane=$(status_field focused_pane)
wait_for "the file to be kept as the space's last" 10 shared_is "s[\"editor.last-files\"]?.[space]?.path === \"$LAST_FILE\" && s[\"editor.last-files\"][space].pane === \"$pane\"" "$work" || fail "the shared state holds $(grep -o '"editor.last-files.*' "$HERDR_APP_HOME/shared.json" | cut -c1-300) and not $LAST_FILE in pane $pane"
app_do tab.select '{"index":1}' > /dev/null
wait_for "another tab" 10 status_is "s.tab !== \"$tab\"" || fail "no other tab was shown"
app_do space.new '{"name":"other","argv":["bash","-c","cd /tmp; exec sleep infinity"]}' > /dev/null
wait_for "the other space" 20 status_is "s.space !== \"$work\"" || fail "no second space"
other=$(status_field space)
click_at "${SPACES_BUTTON[@]}"
sleep 1
focus_on_work "$work" "$other"
wait_for "the keyboard in the file's pane" 10 status_is "s.focused_pane === \"$pane\"" || fail "the focus shows tab $(status_field tab), pane $(status_field focused_pane), not the file's pane $pane"
shot last-file-in-its-pane
end_focus "$work"
focus_in_place "$work" "$tab"
end_focus "$work"
app_do pane.close "{\"pane\":\"$pane\"}" > /dev/null
sleep 1
focus_on_work "$work" "$other"
wait_for "the file in another pane" 15 shared_is "s[\"editor.last-files\"]?.[space]?.path === \"$LAST_FILE\" && s[\"editor.last-files\"][space].pane !== \"$pane\"" "$work" || fail "the focus did not open the closed file again"
wait_for "the text of the file to be drawn" 15 drawn "$TEXT_AREA" "$ROW_PIXELS" || fail "the focus drew no text for the file"
status_is "s.tab !== \"$tab\"" || fail "the closed file opened in the tab it was closed in"
shot last-file-in-a-new-tab
end_focus "$work"
return 0
}
unit "the focus on a space brings back the file last open in it" --needs "a space opens on the scratch repository" check_last_file

# type_search <text>: puts the text in the search field in place of what it holds.
type_search() {
  click_at "${SEARCH_FIELD[@]}"
  sleep 0.5
  xdotool key ctrl+a
  xdotool type --delay 40 -- "$1"
}

check_search_project() {
local above=/tmp/editor-above
clear_dialogs
mkdir -p "$above/mine" "$above/theirs"
printf 'wordofmine\n' > "$above/mine/one.txt"
printf 'wordoftheirs\n' > "$above/theirs/two.txt"
app_do space.new "{\"name\":\"mine\",\"folder\":\"$above\",\"argv\":[\"bash\",\"-c\",\"cd $above/mine; exec sleep infinity\"]}" > /dev/null || fail "space.new answered an error"
sleep 2
click_at "${SEARCH_BUTTON[@]}"
sleep 1
type_search wordofmine
wait_for "the search to draw the project's match" 30 matches_drawn "$MATCH_PIXELS" || fail "the search draws no match for a text of the project"
shot search-in-the-project
type_search wordoftheirs
sleep 5
shot search-not-in-the-next-project
no_matches_drawn || fail "the search draws a match of the project beside the one the terminal works in"
return 0
}
unit "the search looks only in the project the terminal works in" --needs "the search finds a typed text in a file" check_search_project

check_no_errors() {
status_is 's.errors.length === 0' || fail "the window reports errors: $($H status | tr -d '\n ' | cut -c1-400)"
return 0
}
unit "the window reports no errors at the end" --needs "the editor mods install with bin/install into a scratch app home and the Workspaces layout loads with them" check_no_errors

rm -rf "$SCRATCH"
report_end
