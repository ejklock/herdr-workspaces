#!/bin/bash
# Inside the container: shows, in Herdr 0.1.21 with hc 0.1.23 (herdr-core), the sidebar's two agent card styles with this
# checkout's Workspaces layout and mod and the agents plugin in a scratch app home. Claude Code runs on the fake model
# server with a held turn (replies.json `held`: a tool call that runs far longer than the run), so its card shows Working.
# Its tab is never the shown one while the shots are taken, so the card is not the focused one. The shots go to
# /out/sidebar/shots:
#   sidebar-task.png            the default style, "Task and live line", while the agent works
#   sidebar-task-hover.png      the pointer over the card: the Chat, Terminal and Pin actions replace the time
#   sidebar-chat.png           after the Chat action: the agent's chat in the place of its terminal
#   sidebar-chat-off.png       after the chat was toggled off and the pointer is away: the card shows its time again
#   settings-from-menu.png     Settings > Look, opened by the card style row of the Agents section's menu
#   sidebar-activity.png       after "Activity cards" is chosen in Settings > Look's "Agent cards" option
#   sidebar-task-back.png       after "Task and live line" is chosen again in Settings > Look
#   sidebar-task-dark.png       the task style in the dark appearance (`appearance` in the app's settings.json)
#   sidebar-activity-dark.png  the activity style in the dark appearance (`agent_cards` written into settings.json)
#   sidebar-done.png           after the turn ended, with the light appearance and the task style back
#   chat-card-done.png          the agent shown as a chat, after a turn that ended with another tab shown
#   chat-card-seen.png          the same after the chat was looked at
# (menu-open.png, the whole screen with the menu open, settings-agent-cards*.png, the dialog before and after the
# choice, and task-again.png, the noise shot, are kept beside them.)
#   focus-before.png            two spaces, none in focus
#   focus-first.png             the first space in focus: its files, and its agent under them
#   focus-changes.png           the Changes view chosen in the header in focus
#   focus-other.png             the second space in focus: no agent
#   focus-left-again.png        after the exit: every space again
#   focus-needs.png             an agent of the first space needs the person while the second is in focus
#   focus-needs-there.png       after a click on the notice: the first space in focus
#   focus-new-agent.png         the menu the "+" of the project's agents opens
#   focus-card.png              the pointer over a space's card, with its focus button
#   focus-projects.png          the list of projects the name in the header opens
#   focus-changed.png           another project in focus, chosen in that list
#   focus-found.png             the list with the first project found by its typed name
#   focus-key-off.png           after the key command: every space again
#   focus-after-restart.png     the second space still in focus after the app quit and started again
#   time-under-an-hour.png      the agent's card before that restart, its time in minutes
#   time-over-an-hour.png       the same card after it, its status dated 74 minutes earlier: "1h 14m" on one line
#   window-first.png            the first space in focus with its agent shown as a chat, before it gets a window of its own
#   window-own.png              the window the button beside the exit opened: the same project in focus, the same agent
#   window-again.png            the first window, told the project is already open
#   remove-before.png           a terminal in a tab of its own, before "Remove from space"
#   remove-menu.png             its pane's menu
#   remove-after.png            after "Remove from space": its tab gone, the terminal under Unplaced
#   chat-files.png              the Files view of an agent shown as a chat, its shell opened in another folder
#   chat-name-terminal.png      a space nobody named in focus, its agent in its terminal
#   chat-name-chat.png          the same space with its agent shown as a chat
#   chat-name-lists.png         the same with every space listed again
#   chat-name-lists-terminal.png  those lists with the agent back in its terminal
#   chat-link-found.png         an agent shown as a chat after the app's files lost its pair and the app started again
# Each of these is a check of the run's report (/out/report.md) that fails with its message and the shot it left; a check that
# waits on another is skipped when it fails. The run fails when
#   - the window reports errors at the end,
#   - the task and the activity shots differ in fewer than STYLE_PIXELS plus the noise pixels of the sidebar's card area,
#     in the light or the dark appearance, or the task shot taken once the task style is chosen again differs from the first
#     one in that many or more; the noise is how many pixels two task shots taken 1.5 s apart differ in (the time ticks and a
#     working agent's dots pulse),
#   - the hover shot differs from the shot without the pointer in fewer than HOVER_PIXELS pixels of the card's actions
#     place, or in fewer than three times the pixels two shots without the pointer differ in there,
#   - the Chat action puts no chat pane in the place of the agent's terminal, or the chat does not turn back into the
#     terminal when toggled off,
#   - once the chat is toggled off and the pointer is away the card's actions place still differs from the shot taken
#     before the hover (the actions stayed in place of the time),
#   - the activity card's bar does not move between three shots 0.3 s apart (it sweeps while the agent works),
#   - a click on the card does not select the tab of the agent's pane,
#   - the card of an agent shown as a chat does not say Done after a turn nobody looked at, or still says it after,
#   - the card style row of the Agents section's menu does not open Settings > Look,
#   - no click along the "Agent cards" option's row in Settings > Look keeps "activity", then "task", for the Workspaces
#     layout in the app's settings.json,
#   - the sidebar's background does not turn dark with the dark appearance, or light again with the light one, or the
#     card style written into settings.json does not redraw the sidebar,
#   - no row's "Focus on this space" puts its space in focus, the header in focus does not change the view, the exit does
#     not end the focus, or the sidebar after the exits differs from the one before the focus,
#   - the footer in focus does not go to the agent of another space that needs the person,
#   - in focus the "+" of the agents does not open Herdr's menu of a new tab,
#   - the button on a space's card, or the one in the title of the spaces, does not put it in focus, the list in the header does not move the focus to another
#     project, by a click or by a typed name and Enter, or the key command does not end it and start it again,
#   - the new-space command makes no space, or more than one, with Files, Changes or the spaces list shown,
#   - after a restart of the app the window shows another space, or the sidebar is no longer the one in focus,
#   - the button beside the exit starts no second Herdr, or that window shows another space, is not in focus, or draws
#     another sidebar than the first one (an agent shown as a chat goes missing); or the button starts a third,
#   - a time over an hour in an agent's card draws over the line below it,
#   - "Remove from space" leaves the terminal in a pane, ends it, or keeps its space label,
#   - the Files view of an agent shown as a chat lists the folder its shell was opened in, not the one the agent works in,
#   - the name of a space nobody named, or the folder and branch on its card, changes when its agent turns into its chat,
#   - a chat whose pair the app's files lost is not tied to its agent after a start, or does not turn back into its terminal,
# The dark shots are set up by writing settings.json, never by Settings > Look: a Settings dialog opened after an outside
# write of settings.json took no click and did not close (seen twice on Herdr 0.1.21; the cause is not proven).
#   - the harness's own setup breaks (no X display, the layout or the agents plugin does not install or load, the app does
#     not start, Claude Code does not take input, the held turn does not start working).
# The agents plugin is built from a copy of the checkout, as herdr.sh does, and needs the checkout's node_modules, mounted
# at /repo. Run it under `dbus-run-session` (run.sh does).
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
OUT=/out/sidebar
SHOTS=$OUT/shots
PROBE_LOG=/tmp/pane-probe.log
# The window is 1440x900. The sidebar is 268 px wide; its Agents section is the lower part, with the one card of the
# agent. CARD_AREA is the sidebar's card list as a crop geometry; the card's own place and the menu's are points in it.
CARD_AREA=268x200+0+520
# Where the task card's actions are (Chat, Terminal and Pin): at the right end of its live line, after the logo, in place
# of the time (and the pin); the area stops short of the time's box, which ticks.
ACTIONS_AREA=54x28+170+563
# The activity card's bar, along the card's bottom edge, under the line of the branch.
BAR_AREA=230x4+19+659
# A style change moves a card's logo, ring, text and footer: far more than this many pixels of the card area, beyond the noise.
STYLE_PIXELS=1000
# The actions (a few 13 px icons) replace a few characters of time at the card's right edge.
HOVER_PIXELS=20
# The bar's segment is 56 px by 2 px, so a move changes about as many pixels as it covers and uncovers.
BAR_PIXELS=40
# Where the pointer goes: over the card's middle, off the sidebar, on the Agents section's menu button, on the Chat action,
# and on the menu's card style row, under its heading.
CARD_POINT=(134 577)
AWAY_POINT=(900 500)
# The sidebar's Files view button, and the first row of the editor's Files view.
FILES_BUTTON=(186 77)
FIRST_FILE=(70 173)
MENU_BUTTON=(245 495)
CHAT_ACTION=(201 577)
STYLE_ROW=(298 643)
# The focus on one project: the column the spaces' cards are in, the heights their rows are tried at, where the menu's first
# item is from the pointer, and the exit and the Changes view in the header of the project in focus.
SPACE_X=120
SPACE_ROWS="190 170 215 240 265 290"
FOCUS_ITEM=(60 20)
FOCUS_EXIT=(240 74)
FOCUS_CHANGES=(110 108)
# The button left of the exit, which gives the project a window of its own.
FOCUS_WINDOW=(212 74)
# The footer's second row in focus: the agents of other spaces that need the person.
FOCUS_NEEDS=(100 877)
# The button at the end of the agents' header in focus.
NEW_AGENT=(245 614)
# The first card of the project's agents.
FIRST_AGENT=(80 680)
# The button beside the + of the spaces' title, which puts the shown space in focus.
SHOWN_FOCUS=(229 126)
# The focus button on the first space's card, shown under the pointer; the project's name in the header; and where the second
# project of the list it opens is from the pointer.
FOCUS_BUTTON=(243 165)
FOCUS_NAME=(60 74)
# The badge and the name in that header, and how many pixels of them may differ between two shots of the same name.
NAME_AREA=170x24+12+62
NAME_PIXELS=8
# The spaces' cards, each with its name, folder and branch.
CARDS_AREA=248x340+14+115
SECOND_PROJECT=(60 91)
PERMISSION_PROMPT=$(node -p 'require("/agents/replies.json").requests.find(r => r.agent === "claude" && r.name === "permission").prompt')
SIDEBAR_AREA=268x780+0+46
# The name of the first group of the agents list, which the light theme writes in blue for "Done" and in grey for "Idle".
GROUP_AREA=34x14+14+523
DONE_PIXELS=20
# The line of the agent's task card with its space and machine, which nothing above it may draw over; and the end of
# the line above it, where the time is.
WHERE_AREA=248x18+14+592
TIME_AREA=60x16+190+573
WINDOW_W=1440
WINDOW_H=900
# Settings > Look: the dialog sits in the middle of the window, over it dimmed, and its corner is the first pure white
# pixel down the middle of a shot and then along a row below it (the light appearance's dialog is white). "Agent cards"
# is the layout's last option, under the five of the chat, below the dialog's fold: the wheel turned CARDS_NOTCHES down
# brings it into view, where its row follows the heights of the descriptions above it. A choice is found by clicking a short range of rows at a few places along the row, away from
# every other control, until the app's settings.json keeps it (offsets from the dialog's corner, Herdr 0.1.21).
CARDS_NOTCHES=2
CARDS_ROW_TRIES="528 524 532 520 536 516 540"
ACTIVITY_X_TRIES="790 772 808 754"
TASK_X_TRIES="660 645 675 630 690"
DIALOG_TOP=""
DIALOG_LEFT=""
HELD_PROMPT=$(node -p 'require("/agents/replies.json").held.prompt')
rm -rf "$OUT"; mkdir -p "$SHOTS" "$XDG_RUNTIME_DIR" "$HERDR_APP_HOME"; chmod 700 "$XDG_RUNTIME_DIR"
: > "$PROBE_LOG"
exec > >(tee "$OUT/sidebar-proof.log") 2>&1
trap 'cp /tmp/app.log "$OUT/app.log" 2> /dev/null; cp /tmp/server-claude.log "$OUT/server.log" 2> /dev/null; cp "$PROBE_LOG" "$OUT/pane-probe.log" 2> /dev/null; cp /tmp/install-agents.log "$OUT/install-agents.log" 2> /dev/null' EXIT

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

# harness_fails <message>: the harness itself broke.
harness_fails() {
  echo "harness: $1" >&2
  exit 1
}

# fails <message>: a check of the run found something wrong; the check goes on and fails with the message, and the checks
# that wait on it are skipped.
fails() {
  echo "FAIL: $1" >&2
  unmet_here "$1"
}

# field <name>: the first value of a JSON string field (`"tab": "x"`) of the text on stdin.
field() {
  node -e 'const m = new RegExp("\"" + process.argv[1] + "\"\\s*:\\s*\"([^\"]*)\"").exec(require("fs").readFileSync(0, "utf8")); if (m) console.log(m[1])' "$1"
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

# not_working <terminal>: true when hc reports the terminal's agent in any state but working.
# shellcheck disable=SC2329 # called through wait_for
not_working() {
  [ "$(status_of "$1")" != working ]
}

# screen_has <terminal> <text>: true when the terminal's screen holds the text.
# shellcheck disable=SC2329 # called through wait_for
screen_has() {
  hc read "$1" 2> /dev/null | grep -qF -- "$2"
}

# differs <png> <png> <geometry>: how many pixels of the crop differ between two shots (5% colour tolerance).
differs() {
  local answer
  answer=$(compare -metric AE -fuzz 5% "$1[$3]" "$2[$3]" null: 2>&1 || true)
  echo "${answer%%[ .]*}"
}

# point <x> <y>: moves the pointer to a place of the window (its position is read each time).
point() {
  eval "$(xdotool getwindowgeometry --shell "$WINDOW")"
  xdotool mousemove $((X + $1)) $((Y + $2))
}

# click_at <x> <y>: clicks a place of the window.
click_at() {
  point "$1" "$2"
  sleep 0.3
  xdotool click 1
}

# shot <name> <what it shows>: saves a shot of the window once no dialog covers it.
shot() {
  wait_for "no dialog over the window" 10 status_is 's.overlays.length === 0'
  sleep 0.5
  $H shot "$SHOTS/$1.png" > /dev/null
  echo "shot: $SHOTS/$1.png ($2)"
}

# show_tab <tab>: shows the tab, and moves the pointer off the sidebar.
show_tab() {
  app_do tab.select "{\"id\":\"$1\"}" > /dev/null 2>&1
  wait_for "tab $1 to be shown" 10 status_is "s.tab === \"$1\"" || harness_fails "tab $1 was not shown"
  point "${AWAY_POINT[@]}"
}

# settings_open: true while the Settings dialog is open.
# shellcheck disable=SC2329 # called through wait_for
settings_open() {
  status_is 'JSON.stringify(s.overlays).includes("frame-settings")'
}

# first_white <png> <crop> <x|y>: where the first pixel of at least 250 grey lies along a one-pixel line of the image.
first_white() {
  convert "$1" -alpha off -crop "$2" +repage -colorspace gray -depth 8 txt:- 2> /dev/null |
    awk -F'[ ,:()]+' -v along="$3" 'NR > 1 && $3 >= 250 { print (along == "x" ? $1 : $2); exit }'
}

# cards_saved_as <value>: true when the app's settings.json keeps that agent card style for the Workspaces layout. Choosing
# the option's default ("task") takes the key out of settings.json rather than writing it, so a missing key is task.
# shellcheck disable=SC2329 # called through wait_for
cards_saved_as() {
  node -e '
    const settings = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"));
    process.exit((settings.layouts?.Workspaces?.agent_cards ?? "task") === process.argv[2] ? 0 : 1);
  ' "$HERDR_APP_HOME/settings.json" "$1" 2> /dev/null
}

# open_look <shot name>: opens Settings > Look and shoots it; the first time, reads the dialog's corner from that shot.
open_look() {
  app_do app.settings '{"section":"look"}' > /dev/null
  wait_for "Settings > Look to open" 10 settings_open || harness_fails "Settings > Look did not open"
  sleep 1
  $H shot "$SHOTS/$1.png" > /dev/null
  echo "shot: $SHOTS/$1.png"
  [ -n "$DIALOG_TOP" ] && return 0
  DIALOG_TOP=$(first_white "$SHOTS/$1.png" "1x$WINDOW_H+$((WINDOW_W / 2))+0" y)
  [ -n "$DIALOG_TOP" ] || harness_fails "no Settings dialog in $1.png"
  DIALOG_LEFT=$(first_white "$SHOTS/$1.png" "${WINDOW_W}x1+0+$((DIALOG_TOP + 20))" x)
  echo "settings: the dialog's corner is at $DIALOG_LEFT,$DIALOG_TOP"
}

# close_look: closes the Settings dialog and moves the pointer off the sidebar.
close_look() {
  app_do overlay.close > /dev/null
  settings_open && { sleep 1; xdotool key Escape; }
  wait_for "Settings to close" 10 status_is 's.overlays.length === 0' || harness_fails "Settings did not close"
  point "${AWAY_POINT[@]}"
}

# choose_agent_cards <task|activity> <shot name> <x tries> <row tries>: opens Settings > Look, scrolls to the row and clicks at each x offset of
# each row offset from the dialog's corner until settings.json keeps the style; prints "<x> <row>" of the click that
# worked, or nothing when none did.
choose_agent_cards() {
  local value=$1 name=$2 xs=$3 rows=$4 x row
  open_look "$name" >&2
  point $((DIALOG_LEFT + 500)) $((DIALOG_TOP + 300))
  for _ in $(seq "$CARDS_NOTCHES"); do
    xdotool click 5
    sleep 0.15
  done
  sleep 0.5
  $H shot "$SHOTS/$name-scrolled.png" > /dev/null
  echo "shot: $SHOTS/$name-scrolled.png" >&2
  for row in $rows; do
    for x in $xs; do
      click_at $((DIALOG_LEFT + x)) $((DIALOG_TOP + row))
      if wait_for "the $value agent cards" 1 cards_saved_as "$value" 2> /dev/null; then
        sleep 0.5
        $H shot "$SHOTS/$name-chosen.png" > /dev/null
        echo "shot: $SHOTS/$name-chosen.png" >&2
        close_look >&2
        echo "$x $row"
        return 0
      fi
    done
  done
  close_look >&2
}

# luminance: the brightness (0 to 1) of the sidebar's background in a new shot, where nothing is drawn.
luminance() {
  $H shot /tmp/theme-probe.png > /dev/null
  convert /tmp/theme-probe.png -crop 1x1+100+300 +repage -format '%[fx:luminance]' info:
}

# use_appearance <dark|light>: sets `appearance` in the app's settings.json, which the layout's light and dark themes follow
# (`app.theme` would only set the pick of the appearance the system reports, light here), and waits until the sidebar's
# background is dark (under 0.35) or light (over 0.65) in a shot.
use_appearance() {
  local bright
  node -e '
    const fs = require("fs"), file = process.argv[1];
    const settings = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : {};
    fs.writeFileSync(file, JSON.stringify({ ...settings, appearance: process.argv[2] }, null, 2));
  ' "$HERDR_APP_HOME/settings.json" "$1"
  for _ in $(seq 10); do
    sleep 1
    bright=$(luminance)
    if { [ "$1" = dark ] && awk -v b="$bright" 'BEGIN { exit !(b < 0.35) }'; } || { [ "$1" = light ] && awk -v b="$bright" 'BEGIN { exit !(b > 0.65) }'; }; then
      echo "appearance: $1 gives a sidebar brightness of $bright"
      return 0
    fi
  done
  echo "appearance: $1 leaves the sidebar's brightness at $bright"
  return 1
}

# use_layout_option <key> <value>: writes the Workspaces layout's option into the app's settings.json, as Settings > Look
# keeps it, and waits until the sidebar's card area changes (it redraws within a second).
use_layout_option() {
  $H shot /tmp/option-before.png > /dev/null
  node -e '
    const fs = require("fs"), file = process.argv[1];
    const settings = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : {};
    const layouts = settings.layouts ?? {};
    const own = { ...(layouts.Workspaces ?? {}), [process.argv[2]]: process.argv[3] };
    fs.writeFileSync(file, JSON.stringify({ ...settings, layouts: { ...layouts, Workspaces: own } }, null, 2));
  ' "$HERDR_APP_HOME/settings.json" "$1" "$2"
  for _ in $(seq 10); do
    sleep 1
    $H shot /tmp/option-after.png > /dev/null
    if [ "$(differs /tmp/option-before.png /tmp/option-after.png "$CARD_AREA")" -ge "$STYLE_PIXELS" ]; then
      echo "option: $1 $2 written into settings.json redrew the sidebar"
      return 0
    fi
  done
  echo "option: $1 $2 written into settings.json left the sidebar as it was"
  return 1
}

# probe_now <js>: a JavaScript expression over the probe's newest record of the window (`d`), printed.
# shellcheck disable=SC2329 # called through probe_holds, which wait_for calls
probe_now() {
  grep '"what":"state"' "$PROBE_LOG" | tail -1 | node -e 'const d = JSON.parse(require("fs").readFileSync(0, "utf8")); console.log(eval(process.argv[1]))' "$1"
}

# probe_holds <js>: true when the expression holds for the probe's newest record.
# shellcheck disable=SC2329 # called through chat_in_place_of and terminal_back_in, which wait_for calls
probe_holds() {
  [ "$(probe_now "Boolean($1)")" = true ]
}

# chat_in_place_of <terminal> <tab>: true once the tab holds a chat pane and no pane shows the terminal.
# shellcheck disable=SC2329 # called through wait_for
chat_in_place_of() {
  probe_holds "d.panes.some(p => p.tab === \"$2\" && p.mod === \"chat-view\") && !d.panes.some(p => p.terminal === \"$1\")"
}

# terminal_back_in <terminal> <tab>: true once a pane of the tab shows the terminal and the tab holds no chat pane.
# shellcheck disable=SC2329 # called through wait_for
terminal_back_in() {
  probe_holds "d.panes.some(p => p.tab === \"$2\" && p.terminal === \"$1\") && !d.panes.some(p => p.tab === \"$2\" && p.mod === \"chat-view\")"
}
# Each section below is a check of the run's report, run in order; a section that waits on another is skipped when it fails.
export REPORT_SHOT_DIR=$SHOTS
report_shot() { "$H" shot "$1"; }
report_start sidebar

start_app() {

# --- The fake model server, Claude Code's config, and the app, as in send-proof.sh.
serve claude || harness_fails "the fake model server did not start"
configure claude
skip_claude_first_run
# Claude Code runs in /work, a git repository on a branch the card names (a repository with a commit: Herdr names no
# branch for one with none). Herdr learns a terminal's folder from the OSC 7 sequence its shell prints, so the launcher
# prints it. The held turn's tool call (`sleep 600`) is allowed on the command line, so the turn runs the tool instead of
# stopping on a permission dialog.
git init -q -b feat/sidebar-cards /work
git -C /work -c user.name=proof -c user.email=proof@example.invalid commit -q --allow-empty -m "start"
printf '#!/bin/bash\nprintf "\\033]7;file://localhost/work\\007"\ncd /work\nexec claude --allowedTools "Bash(sleep 600)"\n' > /tmp/claude-in-work
chmod +x /tmp/claude-in-work
Xvfb :99 -screen 0 1600x1000x24 > /tmp/xvfb.log 2>&1 &
wait_for "the X display" 30 xdotool getdisplaygeometry || harness_fails "no X display"
# The layout and mod first, without the agents plugin: the plugin's build needs the types the running app writes into its home.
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
  return 0
}
setup "the fake model server, Claude Code's config, the X display and the app start" start_app

install_chat() {

# --- The agents plugin, built from a copy of this checkout and installed into the running app's home (as herdr.sh does),
# and a probe mod that logs what a mod sees of the panes, since the app's status names only the focused pane.
COPY=/tmp/repo-copy
NODE_MODULES=/repo/node_modules
[ -d "$NODE_MODULES" ] || harness_fails "no node_modules at /repo for the plugin's build"
rm -rf "$COPY"; mkdir -p "$COPY"
tar -C /repo --exclude=./.git --exclude=./node_modules --exclude=./src/plugins/agents/helper/target \
  --exclude=./build/agents/helper-target -cf - . | tar -C "$COPY" -xf -
ln -s "$NODE_MODULES" "$COPY/node_modules"
mkdir -p "$HERDR_APP_HOME/mods/pane-probe"
printf '{ "place": "none" }\n' > "$HERDR_APP_HOME/mods/pane-probe/mod.json"
cat > "$HERDR_APP_HOME/mods/pane-probe/main.js" <<'PROBE'
import { View, div } from "gpui-kit";
import { exec, focused, panes, spaces } from "herdr";

const LOG = "/tmp/pane-probe.log";

function log(what, data) {
  const line = JSON.stringify({ at: Date.now(), what, ...data });
  return exec("sh", ["-c", 'printf "%s\\n" "$1" >> "$2"', "sh", line, LOG]);
}

export default class PaneProbe extends View {
  last = "";

  init(_props, cx) {
    void log("init", {});
    cx.timer.every(300, () => this.watch());
  }

  watch() {
    const focus = focused();
    const state = {
      focused: focus ? { tab: focus.tab, pane: focus.pane, terminal: focus.terminal } : null,
      panes: panes().map(p => ({ pane: p.pane, tab: p.tab, terminal: p.terminal, mod: p.mod ?? null, focused: p.focused })),
      spaces: spaces().map(s => s.id),
    };
    const text = JSON.stringify(state);
    if (text === this.last) return;
    this.last = text;
    void log("state", state);
  }

  render() {
    return div().id("pane-probe").size_full().child("probe");
  }
}
PROBE
sh "$COPY/bin/install" --without editor "$HERDR_APP_HOME" > /tmp/install-agents.log 2>&1 || { tail -20 /tmp/install-agents.log >&2; harness_fails "the agents plugin did not build or install"; }
app_do layout.switch '{"name":"Workspaces"}' > /dev/null
wait_for "the Workspaces layout with the chat" 30 status_is 's.layout === "Workspaces" && s.errors.length === 0' || { $H status >&2; harness_fails "the layout did not load"; }
  return 0
}
setup "the agents plugin builds and installs, and the Workspaces layout loads with the chat" install_chat
check_installed_mods "$HERDR_APP_HOME" "the agents plugin builds and installs, and the Workspaces layout loads with the chat"

open_space() {
HOME_TAB=$(app_do space.new '{"name":"sidebar","argv":["bash","-c","cd /work; exec sleep infinity"]}' | field tab)
wait_for "the sidebar space" 30 status_is 's.space !== null' || harness_fails "no space"
[ -n "$HOME_TAB" ] || HOME_TAB=$($H status | field tab)
app_do tab.new '{"name":"probe","mod":"pane-probe"}' > /dev/null
wait_for "the probe to log the window" 30 grep -q '"what":"state"' "$PROBE_LOG" || harness_fails "the probe never logged the window"
  return 0
}
setup "the sidebar space and the probe mod are up" open_space

start_claude() {

# --- Claude Code on the held turn, in a tab of its own.
answer=$(app_do tab.new '{"name":"claude","folder":"/work","argv":["/tmp/claude-in-work"]}' 2>&1)
TAB=$(echo "$answer" | field tab)
TERM_ID=$(echo "$answer" | field terminal)
[ -n "$TAB" ] && [ -n "$TERM_ID" ] || harness_fails "tab.new answered no tab and terminal: $answer"
wait_for "Claude Code to take input in $TERM_ID" 60 screen_has "$TERM_ID" "shift+tab" || { hc read "$TERM_ID" >&2; harness_fails "Claude Code did not take input"; }
hc send "$TERM_ID" -- "$HELD_PROMPT" > /dev/null 2>&1
wait_for "hc to report $TERM_ID working" 60 status_now_is "$TERM_ID" working || harness_fails "the held turn never showed as working: hc reports $(status_of "$TERM_ID")"
wait_for "the held tool call on the screen" 30 screen_has "$TERM_ID" "sleep 600" || harness_fails "the held tool call is not on the screen"
echo "claude: tab $TAB, terminal $TERM_ID, status $(status_of "$TERM_ID")"
# The first tab is shown, so the agent's card is not the focused one and "Done" can show when the turn ends.
show_tab "$HOME_TAB"
sleep 2
  return 0
}
setup "Claude Code runs the held turn and the first tab is shown" start_claude

check_task_card() {

# --- The default style, while the agent works, then the pointer over the card.
shot sidebar-task "the default style, the agent working"
sleep 1.5
$H shot "$SHOTS/task-again.png" > /dev/null
NOISE=$(differs "$SHOTS/sidebar-task.png" "$SHOTS/task-again.png" "$ACTIONS_AREA")
STYLE_NOISE=$(differs "$SHOTS/sidebar-task.png" "$SHOTS/task-again.png" "$CARD_AREA")
point "${CARD_POINT[@]}"
sleep 1
shot sidebar-task-hover "the pointer over the card"
HOVER=$(differs "$SHOTS/sidebar-task.png" "$SHOTS/sidebar-task-hover.png" "$ACTIONS_AREA")
echo "hover: $HOVER pixels of the actions place differ from the shot without the pointer; two shots without it differ in $NOISE"
if [ "$HOVER" -lt "$HOVER_PIXELS" ] || [ "$HOVER" -lt $((NOISE * 3)) ]; then
  fails "the hover shot differs in only $HOVER pixels of the actions place from the shot without the pointer (at least $HOVER_PIXELS, and three times the $NOISE two shots without it differ in)"
fi
  return 0
}
unit "the task card shows the working agent and the pointer over it shows the actions" --needs "Claude Code runs the held turn and the first tab is shown" check_task_card

check_chat_action() {

# --- The Chat action: the agent's chat takes the place of its terminal though the card's agent was not the focused one.
click_at "${CHAT_ACTION[@]}"
if wait_for "a chat pane in the place of $TERM_ID" 20 chat_in_place_of "$TERM_ID" "$TAB"; then
  echo "chat: a chat pane took the place of $TERM_ID in tab $TAB"
else
  fails "the Chat action put no chat pane in the place of terminal $TERM_ID in tab $TAB"
fi
sleep 1
point "${AWAY_POINT[@]}"
shot sidebar-chat "the agent's chat in the place of its terminal"
app_do chat.toggle > /dev/null 2>&1
if wait_for "the terminal back in tab $TAB" 20 terminal_back_in "$TERM_ID" "$TAB"; then
  echo "chat: the toggle turned the chat back into terminal $TERM_ID"
else
  fails "the chat toggle did not turn the chat back into terminal $TERM_ID in tab $TAB"
fi
show_tab "$HOME_TAB"
sleep 2
shot sidebar-chat-off "the chat toggled off, the pointer away"
STUCK=$(differs "$SHOTS/sidebar-task.png" "$SHOTS/sidebar-chat-off.png" "$ACTIONS_AREA")
echo "chat: $STUCK pixels of the actions place differ between the card before the hover and after the chat round trip"
[ "$STUCK" -lt "$HOVER_PIXELS" ] || fails "after the chat round trip the actions place differs in $STUCK pixels from the card before the hover (under $HOVER_PIXELS): the actions stayed in place of the time"
  return 0
}
unit "the Chat action puts the agent's chat in the place of its terminal and the toggle gives the terminal back" --needs "the task card shows the working agent and the pointer over it shows the actions" check_chat_action

check_menu() {

# --- The Agents section's menu: its card style row opens Settings > Look, where the style is chosen.
click_at "${MENU_BUTTON[@]}"
sleep 1
# The menu is an overlay, which the window's own shot may not hold: the whole screen is saved.
import -window root "$SHOTS/menu-open.png"
click_at "${STYLE_ROW[@]}"
if wait_for "the menu's card style row to open Settings" 10 settings_open; then
  sleep 1
  $H shot "$SHOTS/settings-from-menu.png" > /dev/null
  echo "menu: the card style row opened Settings (shot: $SHOTS/settings-from-menu.png)"
  close_look
else
  fails "the card style row of the Agents section's menu did not open Settings"
  xdotool key Escape
  point "${AWAY_POINT[@]}"
fi
sleep 1
  return 0
}
unit "the Agents section's menu opens Settings > Look from its card style row" --needs "the Chat action puts the agent's chat in the place of its terminal and the toggle gives the terminal back" check_menu

check_activity_cards() {

# --- "Activity cards" chosen in Settings > Look.
ACTIVITY_AT=$(choose_agent_cards activity settings-agent-cards "$ACTIVITY_X_TRIES" "$CARDS_ROW_TRIES")
if [ -n "$ACTIVITY_AT" ]; then
  CARDS_ROW=${ACTIVITY_AT#* }
  echo "settings: Activity cards kept in settings.json by a click at offset $ACTIVITY_AT (x row) from the dialog's corner"
else
  fails "no click along the Agent cards row of Settings > Look kept activity in settings.json (rows $CARDS_ROW_TRIES, x $ACTIVITY_X_TRIES)"
  CARDS_ROW=${CARDS_ROW_TRIES%% *}
fi
sleep 1
shot sidebar-activity "after Activity cards was chosen in Settings > Look"
STYLE=$(differs "$SHOTS/sidebar-task.png" "$SHOTS/sidebar-activity.png" "$CARD_AREA")
echo "style: $STYLE pixels of the card area differ between the task and the activity shot; two task shots differ in $STYLE_NOISE"
[ "$STYLE" -ge $((STYLE_PIXELS + STYLE_NOISE)) ] || fails "the task and activity shots differ in only $STYLE pixels of the card area (at least $STYLE_PIXELS plus the $STYLE_NOISE two task shots differ in)"
  return 0
}
unit "Activity cards chosen in Settings > Look is kept and redraws the sidebar" --needs "the Agents section's menu opens Settings > Look from its card style row" check_activity_cards

check_bar() {

# --- The bar of the activity card moves while the agent works.
$H shot "$SHOTS/bar-1.png" > /dev/null
sleep 0.3
$H shot "$SHOTS/bar-2.png" > /dev/null
sleep 0.3
$H shot "$SHOTS/bar-3.png" > /dev/null
BAR_FIRST=$(differs "$SHOTS/bar-1.png" "$SHOTS/bar-2.png" "$BAR_AREA")
BAR_SECOND=$(differs "$SHOTS/bar-2.png" "$SHOTS/bar-3.png" "$BAR_AREA")
echo "bar: $BAR_FIRST and $BAR_SECOND pixels of the bar's place change between three shots 0.3 s apart"
if [ "$BAR_FIRST" -lt "$BAR_PIXELS" ] && [ "$BAR_SECOND" -lt "$BAR_PIXELS" ]; then
  fails "the activity card's bar did not move between three shots 0.3 s apart ($BAR_FIRST and $BAR_SECOND pixels changed, at least $BAR_PIXELS expected once)"
fi
  return 0
}
unit "the activity card's bar moves while the agent works" --needs "Activity cards chosen in Settings > Look is kept and redraws the sidebar" check_bar

check_card_click() {

# --- A click on the card focuses the agent's tab, as before the styles.
click_at "${CARD_POINT[@]}"
if ! wait_for "the click to select the agent's tab" 10 status_is "s.tab === \"$TAB\""; then
  fails "a click on the card did not select the agent's tab $TAB: the window shows $($H status | field tab)"
fi
show_tab "$HOME_TAB"
  return 0
}
unit "a click on the card selects the agent's tab" --needs "the activity card's bar moves while the agent works" check_card_click

check_task_again() {

# --- "Task and live line" chosen again in Settings > Look, still in the light appearance, so the dialog takes the clicks
# as it did for the activity style: the task card must come back.
TASK_AT=$(choose_agent_cards task settings-agent-cards-task "$TASK_X_TRIES" "$CARDS_ROW")
if [ -n "$TASK_AT" ]; then
  echo "settings: Task and live line kept in settings.json by a click at offset $TASK_AT (x row) from the dialog's corner"
else
  fails "no click along the Agent cards row of Settings > Look kept task in settings.json (row $CARDS_ROW, x $TASK_X_TRIES)"
fi
sleep 1
shot sidebar-task-back "the task style chosen again in Settings > Look"
BACK=$(differs "$SHOTS/sidebar-task.png" "$SHOTS/sidebar-task-back.png" "$CARD_AREA")
echo "style: $BACK pixels of the card area differ between the first task shot and the task style chosen again"
[ "$BACK" -lt $((STYLE_PIXELS + STYLE_NOISE)) ] || fails "with the task style chosen again the card area differs in $BACK pixels from the first task shot (under $STYLE_PIXELS plus the $STYLE_NOISE noise expected)"
  return 0
}
unit "Task and live line chosen again in Settings > Look brings the task card back" --needs "Activity cards chosen in Settings > Look is kept and redraws the sidebar" check_task_again

check_dark() {

# --- The dark appearance, for the shots of both styles. Both the appearance and the style are written into settings.json
# from outside the app, and no Settings dialog is opened after such a write (one opened then took no click, see the
# script's header).
if use_appearance dark; then
  sleep 1
  shot sidebar-task-dark "the task style in the dark appearance"
  if use_layout_option agent_cards activity; then
    sleep 1
    shot sidebar-activity-dark "the activity style in the dark appearance"
    DARK_STYLE=$(differs "$SHOTS/sidebar-task-dark.png" "$SHOTS/sidebar-activity-dark.png" "$CARD_AREA")
    echo "style: $DARK_STYLE pixels of the card area differ between the dark task and activity shots"
    [ "$DARK_STYLE" -ge $((STYLE_PIXELS + STYLE_NOISE)) ] || fails "the dark task and activity shots differ in only $DARK_STYLE pixels of the card area (at least $STYLE_PIXELS plus the $STYLE_NOISE noise)"
  else
    fails "writing agent_cards activity into settings.json did not change the sidebar"
  fi
  use_layout_option agent_cards task || fails "writing agent_cards task into settings.json did not change the sidebar back"
  use_appearance light || fails "the sidebar's background did not turn light again after appearance light"
else
  fails "the sidebar's background did not turn dark after appearance dark"
fi
  return 0
}
unit "the dark appearance and the activity style written into settings.json redraw the sidebar" --needs "Task and live line chosen again in Settings > Look brings the task card back" check_dark

check_turn_ends() {

# --- The turn ends: Escape stops it, with the first tab shown, so the card says Done.
hc keys "$TERM_ID" escape > /dev/null 2>&1
wait_for "hc to report $TERM_ID no longer working" 30 not_working "$TERM_ID" || fails "the turn did not end after Escape: hc reports $(status_of "$TERM_ID")"
sleep 2
shot sidebar-done "after the turn ended; hc reports $(status_of "$TERM_ID")"
  return 0
}
unit "Escape ends the held turn and the card says Done" --needs "Claude Code runs the held turn and the first tab is shown" check_turn_ends

# turn_seen <terminal>: the last turn its agent finished and the last one a person looked at, like "7 6".
turn_seen() {
  hc get "$1" --json 2> /dev/null | node -e 'const { turn, labels } = JSON.parse(require("fs").readFileSync(0, "utf8")); console.log(turn, labels?.["herdr.seen"])'
}

# turn_past <terminal> <turn>: true once its agent finished a turn after that one.
# shellcheck disable=SC2329 # called through wait_for
turn_past() {
  [ "$(turn_seen "$1" | cut -d' ' -f1)" -gt "$2" ] && not_working "$1"
}

# all_seen <terminal>: true once a person looked at the last turn its agent finished.
# shellcheck disable=SC2329 # called through wait_for
all_seen() {
  [[ $(turn_seen "$1") =~ ^([0-9]+)\ ([0-9]+)$ ]] && [ "${BASH_REMATCH[1]}" = "${BASH_REMATCH[2]}" ]
}

# done_pixels <shot>: how many pixels of the first group's name are blue, as only "Done" is.
done_pixels() {
  convert "$SHOTS/$1.png" -crop "$GROUP_AREA" +repage -fx 'b-r>0.25?1:0' -format '%[fx:round(mean*w*h)]' info:
}

check_chat_card() {

# --- An agent shown as a chat: its turn ends with another tab shown, then the chat is looked at.
# A turn counts as looked at only in the active window, which here, with no window manager, is the one with the keyboard.
local before blue
xdotool windowfocus "$WINDOW"
show_tab "$TAB"
app_do chat.toggle > /dev/null 2>&1
wait_for "a chat pane in the place of $TERM_ID" 20 chat_in_place_of "$TERM_ID" "$TAB" || harness_fails "the chat did not open"
wait_for "the chat to mark the turns so far as looked at" 15 all_seen "$TERM_ID" || fails "the chat on screen left a turn as news: $(turn_seen "$TERM_ID")"
show_tab "$HOME_TAB"
before=$(turn_seen "$TERM_ID" | cut -d' ' -f1)
hc send "$TERM_ID" -- "$PROMPT" > /dev/null 2>&1
wait_for "the turn to end" 60 turn_past "$TERM_ID" "$before" || harness_fails "the turn did not end: hc reports $(status_of "$TERM_ID"), turns $(turn_seen "$TERM_ID")"
sleep 2
shot chat-card-done "a turn of the chat ended with another tab shown"
blue=$(done_pixels chat-card-done)
echo "chat card: $blue blue pixels in the group's name after the turn, turns $(turn_seen "$TERM_ID")"
[ "$blue" -ge "$DONE_PIXELS" ] || fails "the card of the chat does not say Done after a turn nobody looked at ($blue blue pixels)"
show_tab "$TAB"
wait_for "the chat to mark the turn as looked at" 15 all_seen "$TERM_ID" || fails "the turn is still news after the chat was shown: $(turn_seen "$TERM_ID")"
show_tab "$HOME_TAB"
sleep 2
shot chat-card-seen "the same chat after it was looked at"
blue=$(done_pixels chat-card-seen)
echo "chat card: $blue blue pixels in the group's name once looked at, turns $(turn_seen "$TERM_ID")"
[ "$blue" -lt "$DONE_PIXELS" ] || fails "the card of the chat still says Done after it was looked at ($blue blue pixels)"
show_tab "$TAB"
app_do chat.toggle > /dev/null 2>&1
wait_for "the terminal back in tab $TAB" 20 terminal_back_in "$TERM_ID" "$TAB" || fails "the chat did not turn back into the terminal"
show_tab "$HOME_TAB"
  return 0
}
unit "the card of an agent shown as a chat says Done until the chat is looked at" --needs "Escape ends the held turn and the card says Done" check_chat_card

# focus_flag_is <true|off>: true when the window's shared state holds the focus switch that way.
# shellcheck disable=SC2329 # called through wait_for
focus_flag_is() {
  node -e '
    const shared = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"));
    process.exit((shared["workspaces.project-focus"] === true ? "true" : "off") === process.argv[2] ? 0 : 1);
  ' "$HERDR_APP_HOME/shared.json" "$1"
}

# focus_on <space> <shot name>: right-clicks the spaces' rows until the menu's first item puts that space in focus.
focus_on() {
  local y
  for y in $SPACE_ROWS; do
    point "$SPACE_X" "$y"
    sleep 0.3
    xdotool click 3
    wait_for "the space menu at $y" 2 status_is 's.overlays.length > 0' || continue
    sleep 0.5
    import -window root "$SHOTS/$2-menu.png"
    click_at $((SPACE_X + FOCUS_ITEM[0])) $((y + FOCUS_ITEM[1]))
    wait_for "the focus switch" 5 focus_flag_is true || { xdotool key Escape; continue; }
    if wait_for "space $1 to be shown" 5 status_is "s.space === \"$1\""; then
      echo "focus: space $1 is in focus, from its row at $y"
      return 0
    fi
    leave_focus || return 1
  done
  return 1
}

# leave_focus: clicks the exit in the header and waits until the switch is off.
leave_focus() {
  click_at "${FOCUS_EXIT[@]}"
  wait_for "the focus to end" 5 focus_flag_is off || return 1
  point "${AWAY_POINT[@]}"
  sleep 1
}

check_focus() {

# --- One project at a time: a second space with no agent, the first one in focus with the agent under its files, and back.
FIRST_SPACE=$($H status | field space)
echo notes > /work/notes.md
app_do space.new '{"name":"other","argv":["bash","-c","cd /tmp; exec sleep infinity"]}' > /dev/null
wait_for "the second space" 20 status_is "s.space !== \"$FIRST_SPACE\"" || harness_fails "no second space"
OTHER_SPACE=$($H status | field space)
point "${AWAY_POINT[@]}"
sleep 1
shot focus-before "two spaces, none in focus"
if ! focus_on "$FIRST_SPACE" focus-first; then
  fails "no row's menu put space $FIRST_SPACE in focus"
  return 0
fi
point "${AWAY_POINT[@]}"
sleep 2
shot focus-first "the first space in focus: its files, and its agent under them"
click_at "${FOCUS_CHANGES[@]}"
point "${AWAY_POINT[@]}"
sleep 1
shot focus-changes "the Changes view chosen in the header in focus"
VIEW=$(differs "$SHOTS/focus-first.png" "$SHOTS/focus-changes.png" "$SIDEBAR_AREA")
[ "$VIEW" -ge "$STYLE_PIXELS" ] || fails "Changes in the header in focus changed only $VIEW pixels of the sidebar"
leave_focus || { fails "the exit in the header did not end the focus"; return 0; }
shot focus-left "after the exit: every space again"
focus_on "$OTHER_SPACE" focus-other || { fails "no row's menu put space $OTHER_SPACE in focus"; return 0; }
point "${AWAY_POINT[@]}"
sleep 2
shot focus-other "the second space in focus: its own files, and no agent"
leave_focus || { fails "the exit in the header did not end the second focus"; return 0; }
shot focus-left-again "after the second exit"
BACK_TO_ALL=$(differs "$SHOTS/focus-before.png" "$SHOTS/focus-left-again.png" "$SIDEBAR_AREA")
echo "focus: $BACK_TO_ALL pixels of the sidebar differ between the shot before any focus and the one after both exits"
[ "$BACK_TO_ALL" -lt "$STYLE_PIXELS" ] || fails "after both exits the sidebar differs in $BACK_TO_ALL pixels from the one before the focus (under $STYLE_PIXELS)"
app_do space.select "{\"id\":\"$FIRST_SPACE\"}" > /dev/null 2>&1
show_tab "$HOME_TAB"
  return 0
}
unit "Focus on this space shows one project's files and agents, and the header's exit brings every space back" --needs "Claude Code runs the held turn and the first tab is shown" check_focus

check_focus_needs() {

# --- An agent of another space asks for permission while the second space is in focus: the footer tells, and a click goes there.
# It is a Claude Code of its own, in the default mode, since the one of the held turn runs its commands without asking.
local answer asks_tab asks_term
focus_on "$OTHER_SPACE" focus-needs || { fails "no row's menu put space $OTHER_SPACE in focus"; return 0; }
point "${AWAY_POINT[@]}"
printf '#!/bin/bash\ncd /work\nexec claude --permission-mode default "%s"\n' "$PERMISSION_PROMPT" > /tmp/claude-asks
chmod +x /tmp/claude-asks
answer=$(app_do tab.new "{\"name\":\"asks\",\"space\":\"$FIRST_SPACE\",\"focus\":false,\"argv\":[\"/tmp/claude-asks\"]}" 2>&1)
asks_tab=$(echo "$answer" | field tab)
asks_term=$(echo "$answer" | field terminal)
[ -n "$asks_term" ] || harness_fails "tab.new answered no terminal: $answer"
wait_for "hc to report $asks_term blocked" 60 status_now_is "$asks_term" blocked || { hc read "$asks_term" >&2; harness_fails "the permission dialog never showed as blocked: hc reports $(status_of "$asks_term")"; }
sleep 2
shot focus-needs "an agent of the first space needs the person while the second is in focus"
click_at "${FOCUS_NEEDS[@]}"
wait_for "the notice to show space $FIRST_SPACE" 10 status_is "s.space === \"$FIRST_SPACE\"" || fails "a click on the notice did not show space $FIRST_SPACE"
focus_flag_is true || fails "a click on the notice ended the focus"
point "${AWAY_POINT[@]}"
sleep 1
shot focus-needs-there "after a click on the notice: the first space in focus"
leave_focus || fails "the exit in the header did not end the focus after the notice"
app_do tab.close "{\"id\":\"$asks_tab\"}" > /dev/null 2>&1
show_tab "$HOME_TAB"
  return 0
}
unit "in focus the footer tells of an agent of another space that needs the person, and a click goes there" --needs "Focus on this space shows one project's files and agents, and the header's exit brings every space back" check_focus_needs

check_focus_new_agent() {

# --- The "+" of the project's agents opens Herdr's own menu of what a new tab runs.
focus_on "$FIRST_SPACE" focus-new-agent || { fails "no row's menu put space $FIRST_SPACE in focus"; return 0; }
point "${AWAY_POINT[@]}"
sleep 1
click_at "${NEW_AGENT[@]}"
wait_for "the menu of a new agent" 5 status_is 'JSON.stringify(s.overlays).includes("new-menu")' || fails "the + of the agents did not open Herdr's menu"
sleep 1
import -window root "$SHOTS/focus-new-agent.png"
xdotool key Escape
wait_for "the menu to close" 5 status_is 's.overlays.length === 0'
leave_focus || fails "the exit in the header did not end the focus"
show_tab "$HOME_TAB"
  return 0
}
unit "in focus the + of the agents opens Herdr's menu of a new tab" --needs "Focus on this space shows one project's files and agents, and the header's exit brings every space back" check_focus_new_agent

check_focus_change() {

# --- Changing project: the button on a card enters the focus, the name in the header moves it to another project, and the key
# command ends it and starts it again. The command must arrive with the Spaces view hidden, as it is in focus, and shown.
click_at "${SHOWN_FOCUS[@]}"
wait_for "the title's button to turn the focus on" 5 focus_flag_is true || { fails "the button in the title of the spaces did not turn the focus on"; return 0; }
status_is "s.space === \"$FIRST_SPACE\"" || fails "the button in the title of the spaces left space $FIRST_SPACE"
leave_focus || { fails "the exit in the header did not end the focus of the title's button"; return 0; }
point "${FOCUS_BUTTON[@]}"
sleep 1
shot focus-card "the pointer over the first space's card, with its focus button"
click_at "${FOCUS_BUTTON[@]}"
wait_for "the card's button to turn the focus on" 5 focus_flag_is true || { fails "the button on the card did not turn the focus on"; return 0; }
wait_for "space $FIRST_SPACE to be shown" 5 status_is "s.space === \"$FIRST_SPACE\"" || fails "the button on the card did not show space $FIRST_SPACE"
sleep 1
click_at "${FOCUS_NAME[@]}"
wait_for "the list of projects" 5 status_is 's.overlays.length > 0' || fails "the project's name opened no list"
sleep 1
import -window root "$SHOTS/focus-projects.png"
click_at $((FOCUS_NAME[0] + SECOND_PROJECT[0])) $((FOCUS_NAME[1] + SECOND_PROJECT[1]))
wait_for "the other project to be shown" 5 status_is "s.space === \"$OTHER_SPACE\"" || { fails "the second project of the list did not show space $OTHER_SPACE"; xdotool key Escape; }
focus_flag_is true || fails "changing project ended the focus"
point "${AWAY_POINT[@]}"
sleep 1
shot focus-changed "the second project in focus, chosen in the list"
click_at "${FOCUS_NAME[@]}"
wait_for "the list of projects again" 5 status_is 's.overlays.length > 0' || fails "the project's name opened no list the second time"
xdotool type --delay 60 "sideb"
sleep 1
import -window root "$SHOTS/focus-found.png"
xdotool key Return
wait_for "the project found to be shown" 5 status_is "s.space === \"$FIRST_SPACE\"" || { fails "a typed name and Enter did not show space $FIRST_SPACE"; xdotool key Escape; }
focus_flag_is true || fails "choosing the project found ended the focus"
# The keyboard starts on the other project; one arrow takes it to the shown one, which Enter only closes the list for.
click_at "${FOCUS_NAME[@]}"
wait_for "the list of projects a third time" 5 status_is 's.overlays.length > 0' || fails "the project's name opened no list the third time"
xdotool key Down
sleep 1
xdotool key Return
wait_for "Enter to close the list" 5 status_is 's.overlays.length === 0' || { fails "Enter after an arrow did not close the list"; xdotool key Escape; }
status_is "s.space === \"$FIRST_SPACE\"" || fails "the arrow did not move the keyboard: Enter left space $FIRST_SPACE"
app_do workspaces.focus-space > /dev/null
wait_for "the key command to end the focus" 5 focus_flag_is off || { fails "the key command did not end the focus"; leave_focus; return 0; }
point "${AWAY_POINT[@]}"
sleep 1
shot focus-key-off "after the key command: every space again"
app_do workspaces.focus-space > /dev/null
wait_for "the key command to start the focus" 5 focus_flag_is true || fails "the key command did not start the focus"
leave_focus || fails "the exit in the header did not end the focus"
app_do space.select "{\"id\":\"$FIRST_SPACE\"}" > /dev/null 2>&1
show_tab "$HOME_TAB"
  return 0
}
unit "the focus starts from a space's card, moves to another project from its name, and answers its key command" --needs "Focus on this space shows one project's files and agents, and the header's exit brings every space back" check_focus_change

# repos_match <space> <space>: true when the window shared the same repository for both spaces.
# shellcheck disable=SC2329 # called through wait_for
repos_match() {
  node -e '
    const repos = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"))["workspaces.space-repos"] ?? {};
    process.exit(repos[process.argv[2]] !== undefined && repos[process.argv[2]] === repos[process.argv[3]] ? 0 : 1);
  ' "$HERDR_APP_HOME/shared.json" "$1" "$2"
}

check_focus_worktree() {

# --- A worktree of the project has a space of its own: in focus its agent is in the project's list, with its branch, and not in
# the notice of other projects; a click on its card shows that space, and the list stays the same.
local tree term answer
git -C /work worktree add -q -b fix/worktree /work-fix || harness_fails "no worktree"
printf '#!/bin/bash\nexec claude --permission-mode default "%s"\n' "$PERMISSION_PROMPT" > /tmp/claude-asks-here
chmod +x /tmp/claude-asks-here
# Opened from another folder, where a person then goes to the worktree and starts the agent: the project is told by where the
# agent is, not by the folder Herdr keeps for the space.
answer=$(app_do space.new '{"name":"tree","folder":"/tmp"}' 2>&1)
term=$(echo "$answer" | field terminal)
[ -n "$term" ] || harness_fails "space.new answered no terminal: $answer"
wait_for "the worktree's space" 20 status_is "s.space !== \"$FIRST_SPACE\"" || harness_fails "no space for the worktree"
sleep 2
hc send "$term" -- "cd /work-fix && exec /tmp/claude-asks-here" > /dev/null 2>&1 || harness_fails "the agent's command was not typed"
tree=$($H status | field space)
app_do space.select "{\"id\":\"$FIRST_SPACE\"}" > /dev/null 2>&1
wait_for "the first space again" 5 status_is "s.space === \"$FIRST_SPACE\"" || fails "space $FIRST_SPACE was not shown again"
app_do workspaces.focus-space > /dev/null
wait_for "the focus" 5 focus_flag_is true || { fails "the key command did not start the focus"; return 0; }
wait_for "both spaces at one repository" 60 repos_match "$FIRST_SPACE" "$tree" || fails "the worktree's space is not known to be at the project's repository"
point "${AWAY_POINT[@]}"
sleep 5
shot focus-worktree "the first space in focus, with the agent of its worktree in the list"
click_at "${FIRST_AGENT[@]}"
wait_for "the card to show the worktree's space" 10 status_is "s.space === \"$tree\"" || fails "a click on the first card did not show space $tree"
focus_flag_is true || fails "a click on the card ended the focus"
point "${AWAY_POINT[@]}"
sleep 2
shot focus-worktree-there "the worktree's space in focus, with the same agents"
app_do chat.toggle > /dev/null 2>&1
sleep 4
shot focus-worktree-chat "the worktree's agent shown as a chat"
# The chat's folder comes from the core; the space alone would say /tmp, which is in no repository.
[ "$(hc get "$term" --json 2> /dev/null | node -p 'JSON.parse(require("fs").readFileSync(0, "utf8")).foreground?.cwd')" = /work-fix ] || fails "the core does not say the folder of the terminal behind the chat"
repos_match "$FIRST_SPACE" "$tree" || fails "the worktree's space left the project when its agent was shown as a chat"
leave_focus || fails "the exit in the header did not end the focus"
app_do space.close "{\"id\":\"$tree\"}" > /dev/null 2>&1
app_do space.select "{\"id\":\"$FIRST_SPACE\"}" > /dev/null 2>&1
show_tab "$HOME_TAB"
  return 0
}
unit "in focus the agents of the project's worktrees are listed too, and a click shows their space" --needs "Focus on this space shows one project's files and agents, and the header's exit brings every space back" check_focus_worktree

check_new_space_key() {

# --- The new-space key: the command makes one space, not none and not two, with Files, Changes and the spaces list shown. The
# spaces it makes stay, under the two the other checks use. A block hidden in the sidebar's stack receives no command, so whoever waits for it must be drawn with every view.
local view before made
for view in files changes sidebar-spaces; do
  app_do layout.select "{\"stack\":\"sidebar-views\",\"child\":\"$view\"}" > /dev/null
  sleep 1
  before=$(probe_now "d.spaces.length")
  shot "new-space-before-$view" "the $view view before the new-space command"
  app_do workspaces.new-space > /dev/null
  if ! wait_for "a new space from the key with $view shown" 8 probe_holds "d.spaces.length > $before"; then
    fails "the new-space command made no space with $view shown"
    continue
  fi
  sleep 2
  made=$(($(probe_now "d.spaces.length") - before))
  [ "$made" -eq 1 ] || fails "the new-space command made $made spaces with $view shown"
done
app_do layout.select '{"stack":"sidebar-views","child":"sidebar-spaces"}' > /dev/null
app_do space.select "{\"id\":\"$FIRST_SPACE\"}" > /dev/null 2>&1
show_tab "$HOME_TAB"
  return 0
}
unit "the new-space key makes one space with Files, Changes and the spaces shown" --needs "Focus on this space shows one project's files and agents, and the header's exit brings every space back" check_new_space_key

check_remove_from_space() {

# --- "Remove from space" in a pane's menu: the pane goes, the terminal keeps running and Unplaced lists it.
local answer tab term
answer=$(app_do tab.new '{"name":"removed","argv":["bash","-c","cd /work; echo still here; exec sleep infinity"]}' 2>&1)
tab=$(echo "$answer" | field tab)
term=$(echo "$answer" | field terminal)
[ -n "$tab" ] && [ -n "$term" ] || harness_fails "tab.new answered no tab and terminal: $answer"
show_tab "$tab"
wait_for "the terminal's words" 20 screen_has "$term" "still here" || harness_fails "the terminal printed nothing"
wait_for "the probe to list its pane" 10 probe_holds "d.panes.some(p => p.terminal === \"$term\")" || harness_fails "no pane shows $term"
shot remove-before "a terminal in a tab of its own"
point "${AWAY_POINT[@]}"
xdotool click 3
wait_for "the pane's menu" 5 status_is 's.overlays.length > 0' || { fails "a right-click on the pane opened no menu"; return 0; }
sleep 0.5
import -window root "$SHOTS/remove-menu.png"
# The last item is Close pane and the one before it Remove from space; Up from the first item wraps to the last.
xdotool key Up
xdotool key Up
xdotool key Return
if ! wait_for "the pane of $term to go" 10 probe_holds "!d.panes.some(p => p.terminal === \"$term\")"; then
  fails "Remove from space left $term in its pane"
  status_is 's.overlays.length === 0' || xdotool key Escape
fi
sleep 3
probe_holds "!d.panes.some(p => p.terminal === \"$term\")" || fails "$term is in a pane three seconds later"
screen_has "$term" "still here" || fails "Remove from space ended $term"
echo "removed: $(hc get "$term" --json 2>&1 | tr -d '\n ' | cut -c1-600)"
if hc get "$term" --json 2> /dev/null | tr -d '\n ' | grep -q '"herdr.space":"[^"]'; then fails "$term keeps its space label"; fi
shot remove-after "after Remove from space"
app_do terminal.kill "{\"terminal\":\"$term\"}" > /dev/null 2>&1
show_tab "$HOME_TAB"
  return 0
}
unit "Remove from space takes the terminal out of its tab and keeps it running" --needs "Focus on this space shows one project's files and agents, and the header's exit brings every space back" check_remove_from_space

# own_window_is <expression>: `status_is` for the window opened for the first space.
# shellcheck disable=SC2329 # called through wait_for
own_window_is() {
  HERDR_APP_HOME=$OWN_HOME status_is "$1"
}

check_own_window() {

# --- A window of the project's own. macOS starts it with `open`, which this container has not: the stand-in below starts the
# app the same way, a process of its own with the app home it is given.
local other started
cat > /usr/bin/open <<OPEN
#!/bin/sh
echo "open \$*" >> /tmp/open.log
for given; do :; done
exec env "\$given" setsid nohup $H >> /tmp/own-app.log 2>&1 &
OPEN
chmod +x /usr/bin/open
OWN_HOME=/root/.config/herdr-app-windows/_${FIRST_SPACE##*/}
show_tab "$TAB"
app_do chat.toggle > /dev/null 2>&1
wait_for "a chat pane in the place of $TERM_ID" 20 chat_in_place_of "$TERM_ID" "$TAB" || harness_fails "the chat did not open"
# A new window shows the space's first tab, and the files listed are the shown tab's: the first window shows it too.
show_tab "$HOME_TAB"
focus_on "$FIRST_SPACE" window-first || { fails "no row's menu put space $FIRST_SPACE in focus"; return 0; }
point "${AWAY_POINT[@]}"
sleep 2
shot window-first "the first space in focus, its agent shown as a chat"
click_at "${FOCUS_WINDOW[@]}"
if ! wait_for "the project's own window" 40 own_window_is 's.layout === "Workspaces"'; then
  cat /tmp/open.log /tmp/own-app.log >&2
  import -window root "$SHOTS/window-none.png"
  fails "the button beside the exit opened no window at $OWN_HOME"
  leave_focus
  return 0
fi
other=$(xdotool search --onlyvisible --name Herdr | grep -vx "$WINDOW" | head -1)
xdotool windowsize "$other" 1440 900
wait_for "the own window to show $FIRST_SPACE" 15 own_window_is "s.space === \"$FIRST_SPACE\"" || fails "the own window shows space $(HERDR_APP_HOME=$OWN_HOME $H status | field space), not $FIRST_SPACE"
HERDR_APP_HOME=$OWN_HOME wait_for "the own window's focus" 10 focus_flag_is true || fails "the own window is not in focus on the project"
sleep 3
HERDR_APP_HOME=$OWN_HOME $H shot "$SHOTS/window-own.png" > /dev/null
own_window_is 's.errors.length === 0' || fails "the own window reports errors: $(HERDR_APP_HOME=$OWN_HOME $H status | tr -d '\n ' | cut -c1-400)"
OWN=$(differs "$SHOTS/window-first.png" "$SHOTS/window-own.png" "$SIDEBAR_AREA")
echo "own window: $OWN pixels of the sidebar differ between the two windows"
[ "$OWN" -lt "$STYLE_PIXELS" ] || fails "the own window's sidebar differs in $OWN pixels from the first window's (under $STYLE_PIXELS)"
status_is "s.space === \"$FIRST_SPACE\"" || fails "the first window left space $FIRST_SPACE"

# Asked again, the first window says the project is open and starts nothing.
xdotool windowraise "$WINDOW"
sleep 1
click_at "${FOCUS_WINDOW[@]}"
sleep 5
import -window root "$SHOTS/window-again.png"
started=$(grep -c '^open' /tmp/open.log)
[ "$started" -eq 1 ] || fails "asked twice, the button started Herdr $started times"
HERDR_APP_HOME=$OWN_HOME app_do app.quit > /dev/null 2>&1 || xdotool windowclose "$other"
xdotool windowraise "$WINDOW"
leave_focus || fails "the exit in the header did not end the focus"
show_tab "$TAB"
app_do chat.toggle > /dev/null 2>&1
wait_for "the terminal back in tab $TAB" 20 terminal_back_in "$TERM_ID" "$TAB" || fails "the chat did not turn back into the terminal"
show_tab "$HOME_TAB"
  return 0
}
unit "the project in focus opens in a window of its own, with its agents" --needs "Remove from space takes the terminal out of its tab and keeps it running" check_own_window

# age_stamps: dates every state the agents list keeps 74 minutes earlier, in the file the app keeps a mod's storage in. The
# app reads it at its start and writes it from memory, so it must not be running.
age_stamps() {
  node -e '
    const fs = require("fs"), path = require("path");
    let aged = 0;
    for (const entry of fs.readdirSync(process.argv[1], { recursive: true, withFileTypes: true })) {
      const file = path.join(entry.parentPath, entry.name);
      if (!entry.isFile() || fs.statSync(file).size > 1e6) continue;
      let kept;
      try { kept = JSON.parse(fs.readFileSync(file, "utf8")); } catch { continue; }
      if (typeof kept?.changed !== "string") continue;
      const marks = JSON.parse(kept.changed);
      for (const mark of Object.values(marks)) { mark.at = Date.now() - 74 * 60_000; aged += 1; }
      fs.writeFileSync(file, JSON.stringify({ ...kept, changed: JSON.stringify(marks) }));
      console.log("stamps: " + aged + " dated 74 minutes earlier in " + file);
    }
    process.exit(aged > 0 ? 0 : 1);
  ' "$HERDR_APP_HOME"
}

# quit_app: ends the window; the core keeps its terminals and the layout.
quit_app() {
  pkill -f "^$H\$" || harness_fails "no app to quit"
  wait_for "the app to quit" 30 bash -c "! $H status > /dev/null 2>&1" || harness_fails "the app did not quit"
}

# start_app: opens the window again, at the size it had, and waits for its layout.
start_app() {
  setsid nohup "$H" >> /tmp/app.log 2>&1 &
  wait_for "the app window after the restart" 60 "$H" status || harness_fails "the app did not start again"
  wait_for "the Workspaces layout after the restart" 30 status_is 's.layout === "Workspaces" && s.overlays.length === 0' || harness_fails "the layout did not load again"
  WINDOW=$(xdotool search --onlyvisible --name Herdr | head -1)
  xdotool windowsize "$WINDOW" 1440 900
}

check_focus_restart() {

# --- The focus outlives the window: the app quits with the second space in focus and starts again. The core keeps the
# terminals meanwhile, so what comes back is the same project, drawn the same way, and its exit still works.
local kept
shot time-under-an-hour "every space, before the restart: the agent's time in minutes"
focus_on "$OTHER_SPACE" focus-restart || { fails "no row's menu put space $OTHER_SPACE in focus"; return 0; }
sleep 2
shot focus-before-restart "the second space in focus, before the app quits"
quit_app
age_stamps || harness_fails "no file under $HERDR_APP_HOME keeps the agents list's stamps: $(grep -rl changed "$HERDR_APP_HOME" /root/.local /root/.cache 2> /dev/null | head -5 | tr '\n' ' ')"
start_app
wait_for "space $OTHER_SPACE after the restart" 10 status_is "s.space === \"$OTHER_SPACE\"" || fails "after the restart the window shows space $($H status | field space), not $OTHER_SPACE"
focus_flag_is true || fails "the restart ended the focus"
point "${AWAY_POINT[@]}"
sleep 3
shot focus-after-restart "the same space in focus, after the restart"
kept=$(differs "$SHOTS/focus-before-restart.png" "$SHOTS/focus-after-restart.png" "$SIDEBAR_AREA")
echo "focus: $kept pixels of the sidebar differ between the shots before and after the restart"
[ "$kept" -lt "$STYLE_PIXELS" ] || fails "after the restart the sidebar in focus differs in $kept pixels from the one before (under $STYLE_PIXELS)"
leave_focus || fails "after the restart the exit in the header did not end the focus"
app_do space.select "{\"id\":\"$FIRST_SPACE\"}" > /dev/null 2>&1
show_tab "$HOME_TAB"
  return 0
}
unit "the focus outlives a restart of the window" --needs "Focus on this space shows one project's files and agents, and the header's exit brings every space back" check_focus_restart

check_time_over_an_hour() {

# --- The card's time an hour on: the restart above dated the agent's status 74 minutes earlier.
local over ticked
sleep 1
shot time-over-an-hour "the agent's card, its status dated 74 minutes earlier"
ticked=$(differs "$SHOTS/time-under-an-hour.png" "$SHOTS/time-over-an-hour.png" "$TIME_AREA")
over=$(differs "$SHOTS/time-under-an-hour.png" "$SHOTS/time-over-an-hour.png" "$WHERE_AREA")
echo "time: $ticked pixels of the time differ, and $over of the line below it"
[ "$ticked" -ge "$HOVER_PIXELS" ] || fails "the card's time looks the same after its status was dated 74 minutes earlier ($ticked pixels differ)"
[ "$over" -eq 0 ] || fails "a time over an hour draws $over pixels over the card's last line"
  return 0
}
unit "a time over an hour stays on its line in the agent's card" --needs "the focus outlives a restart of the window" check_time_over_an_hour

# shared_holds <expression>: true when the JavaScript expression holds for the window's shared values `s`.
# shellcheck disable=SC2329 # called through wait_for
shared_holds() {
  node -e 'const s = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")); process.exit(eval(process.argv[2]) ? 0 : 1)' "$HERDR_APP_HOME/shared.json" "$1"
}

check_chat_files() {

# --- The Files view of an agent shown as a chat lists the folder the agent works in, not the one its shell was opened in. Each
# folder holds one file, so the only row says which is listed, and a click on it opens that file. The editor is installed only
# here: its views take the place of Herdr's own in the sidebar.
local term answer
mkdir -p /tmp/opened-here /work-fix/only
printf 'wrong\n' > /tmp/opened-here/wrong.txt
printf 'right\n' > /work-fix/only/right.txt
sh "$COPY/bin/install" "$HERDR_APP_HOME" > /tmp/install-editor.log 2>&1 || { tail -20 /tmp/install-editor.log >&2; harness_fails "the editor did not install"; }
app_do layout.switch '{"name":"Workspaces"}' > /dev/null
wait_for "the Workspaces layout with the editor" 30 status_is 's.layout === "Workspaces" && s.errors.length === 0' || harness_fails "the layout did not load with the editor"
answer=$(app_do space.new '{"name":"moved","folder":"/tmp/opened-here"}' 2>&1)
term=$(echo "$answer" | field terminal)
[ -n "$term" ] || harness_fails "space.new answered no terminal: $answer"
wait_for "the space of the moved agent" 20 status_is "s.space !== \"$FIRST_SPACE\"" || harness_fails "no space for the moved agent"
sleep 2
hc send "$term" -- "cd /work-fix/only && exec /tmp/claude-asks-here" > /dev/null 2>&1 || harness_fails "the agent's command was not typed"
wait_for "the agent to run" 60 bash -c "hc get $term --json | grep -q '\"name\": *\"claude\"'" || harness_fails "no agent runs in $term"
app_do chat.toggle > /dev/null 2>&1
# The probe that lists the panes ended with the restart above, so the pairs the toggle shares tell that the chat is open.
wait_for "a chat pane in the place of $term" 20 shared_holds "s['chat.panes']?.some(([, t]) => t === '$term')" || harness_fails "the chat did not open"
wait_for "the chat to share its agent's folder" 20 shared_holds "s['chat.folders']?.some(([t, f]) => t === '$term' && f === '/work-fix/only')" || fails "the chat shared $(node -p 'JSON.stringify(JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"))["chat.folders"])' "$HERDR_APP_HOME/shared.json"), not the folder of $term's agent"
click_at "${FILES_BUTTON[@]}"
point "${AWAY_POINT[@]}"
sleep 3
shot chat-files "the files of an agent shown as a chat, its shell opened in another folder"
click_at "${FIRST_FILE[@]}"
wait_for "the file to open" 15 shared_holds "Object.values(s['editor.last-files'] ?? {}).length > 0" || fails "a click on the first file opened none"
shared_holds "Object.values(s['editor.last-files'] ?? {}).some(({ path }) => path === '/work-fix/only/right.txt')" || fails "the Files view lists $(node -p 'Object.values(JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"))["editor.last-files"] ?? {}).map(f => f.path).join()' "$HERDR_APP_HOME/shared.json"), not the folder the agent works in"
  return 0
}
unit "the Files view of an agent shown as a chat lists the folder the agent works in" --needs "in focus the agents of the project's worktrees are listed too, and a click shows their space" check_chat_files

# herdr_names <space> <name>: true when Herdr itself lists the space under that name.
# shellcheck disable=SC2329 # called through wait_for
herdr_names() {
  $H ls | node -e '
    const space = JSON.parse(require("fs").readFileSync(0, "utf8")).spaces.find((s) => s.id === process.argv[1]);
    process.exit(space?.name === process.argv[2] ? 0 : 1);
  ' "$1" "$2"
}

check_chat_space_name() {

# --- A space nobody named keeps its name when its agent turns into its chat. Herdr names it after the repository the agent's
# terminal is in, and once that terminal is parked after the folder the space was opened from. The space in focus has its name
# at one place, the header, so the name drawn with the chat is compared there with the one drawn with the terminal.
local term answer space
mkdir -p /tmp/opened-here /named/project/src
# Herdr names a space after a repository only once it has a commit.
git init -q -b main /named/project
git -C /named/project -c user.name=proof -c user.email=proof@example.invalid commit -q --allow-empty -m first
answer=$(app_do space.new '{"folder":"/tmp/opened-here"}' 2>&1)
term=$(echo "$answer" | field terminal)
space=$(echo "$answer" | field space)
[ -n "$term" ] && [ -n "$space" ] || harness_fails "space.new answered no terminal and space: $answer"
sleep 2
hc send "$term" -- "cd /named/project/src && exec claude" > /dev/null 2>&1 || harness_fails "the agent's command was not typed"
wait_for "the agent to run" 60 bash -c "hc get $term --json | grep -q '\"name\": *\"claude\"'" || harness_fails "no agent runs in $term"
wait_for "Herdr to name the space after the agent's repository" 20 herdr_names "$space" project || harness_fails "Herdr did not name the space project: $($H ls | tr -d '\n ' | cut -c1-600)"
app_do workspaces.focus-space > /dev/null
wait_for "the focus switch" 5 focus_flag_is true || harness_fails "the space is not in focus"
point "${AWAY_POINT[@]}"
sleep 2
shot chat-name-terminal "a space nobody named in focus, its agent in its terminal"
app_do chat.toggle > /dev/null 2>&1
wait_for "a chat pane in the place of $term" 20 shared_holds "s['chat.panes']?.some(([, t]) => t === '$term')" || harness_fails "the chat did not open"
wait_for "Herdr to name the space after the folder it was opened from" 20 herdr_names "$space" opened-here || harness_fails "Herdr did not name the space opened-here: $($H ls | tr -d '\n ' | cut -c1-600)"
sleep 2
shot chat-name-chat "the same space, its agent shown as a chat"
NAME_MOVED=$(differs "$SHOTS/chat-name-terminal.png" "$SHOTS/chat-name-chat.png" "$NAME_AREA")
echo "space name: $NAME_MOVED pixels of the header differ between the agent in its terminal and shown as a chat"
[ "$NAME_MOVED" -lt "$NAME_PIXELS" ] || fails "the name of the space changed in $NAME_MOVED pixels (under $NAME_PIXELS) when its agent turned into its chat"
app_do workspaces.focus-space > /dev/null
wait_for "the focus to end" 5 focus_flag_is off || fails "the key command did not end the focus"
sleep 2
shot chat-name-lists "the space's card and its agent's card, the agent shown as a chat"
app_do chat.toggle > /dev/null 2>&1
wait_for "the terminal back in its space" 20 herdr_names "$space" project || harness_fails "the chat did not turn back into the terminal"
point "${AWAY_POINT[@]}"
sleep 3
shot chat-name-lists-terminal "the same cards, the agent in its terminal"
NAME_MOVED=$(differs "$SHOTS/chat-name-lists.png" "$SHOTS/chat-name-lists-terminal.png" "$CARDS_AREA")
echo "space cards: $NAME_MOVED pixels differ between the agent shown as a chat and in its terminal"
[ "$NAME_MOVED" -lt "$NAME_PIXELS" ] || fails "the spaces' cards changed in $NAME_MOVED pixels (under $NAME_PIXELS) with the agent shown as a chat"
  return 0
}
unit "a space nobody named keeps its name, folder and branch when its agent turns into its chat" --needs "Claude Code runs the held turn and the first tab is shown" check_chat_space_name

# lose_pairs: takes the chat toggle's pairs out of both files the app keeps them in, and fails unless each held one.
lose_pairs() {
  node -e '
    const fs = require("fs"), home = process.argv[1];
    const files = [[home + "/shared.json", "chat.panes"], [home + "/data/chat/store.json", "chat-panes"]];
    for (const [file, key] of files) {
      const kept = JSON.parse(fs.readFileSync(file, "utf8"));
      if (!(key in kept)) { console.error(file + " holds no " + key + ": " + Object.keys(kept).join()); process.exit(1); }
      delete kept[key];
      fs.writeFileSync(file, JSON.stringify(kept));
    }
  ' "$HERDR_APP_HOME"
}

# terminal_in <space> <terminal>: true when Herdr lists the terminal in a tab of that space.
# shellcheck disable=SC2329 # called through wait_for
terminal_in() {
  $H ls | node -e '
    const space = JSON.parse(require("fs").readFileSync(0, "utf8")).spaces.find((s) => s.id === process.argv[1]);
    process.exit(space?.tabs.some((tab) => tab.terminals.some((t) => t.terminal === process.argv[2])) ? 0 : 1);
  ' "$1" "$2"
}

check_lost_chat_link() {

# --- An agent shown as a chat whose pair the app's files lost while it was closed: the layout the core holds names the
# terminal of the chat pane, so the pair is there again after the start, and the chat turns back into its terminal.
local term answer space
answer=$(app_do space.new '{"name":"lost-link","folder":"/work-fix"}' 2>&1)
term=$(echo "$answer" | field terminal)
space=$(echo "$answer" | field space)
[ -n "$term" ] && [ -n "$space" ] || harness_fails "space.new answered no terminal and space: $answer"
sleep 2
hc send "$term" -- "exec claude" > /dev/null 2>&1 || harness_fails "the agent's command was not typed"
wait_for "the agent to run" 60 bash -c "hc get $term --json | grep -q '\"name\": *\"claude\"'" || harness_fails "no agent runs in $term"
app_do chat.toggle > /dev/null 2>&1
wait_for "a chat pane in the place of $term" 20 shared_holds "s['chat.panes']?.some(([, t]) => t === '$term')" || harness_fails "the chat did not open"
sleep 2
quit_app
lose_pairs || harness_fails "the pairs were not taken out of the app's files"
start_app
wait_for "the pair of $term" 20 shared_holds "s['chat.panes']?.some(([, t]) => t === '$term')" || fails "after the pairs were lost the chat of $term is tied to no agent: $(tail -5 "$HERDR_APP_HOME/logs/chat-toggle.log" | tr '\n' ' ')"
point "${AWAY_POINT[@]}"
sleep 3
shot chat-link-found "an agent shown as a chat, after the app's files lost its pair and the app started again"
app_do "chat.back:$term" > /dev/null 2>&1
wait_for "$term back in its space" 20 terminal_in "$space" "$term" || fails "the chat did not turn back into $term in its space"
grep "is tied to $term again" "$HERDR_APP_HOME/logs/chat-toggle.log" || fails "the toggle's log does not say that $term was tied again"
  return 0
}
unit "a chat whose pair the app's files lost finds its agent again" --needs "in focus the agents of the project's worktrees are listed too, and a click shows their space" check_lost_chat_link

check_no_errors() {

if status_is 's.errors.length === 0'; then echo "window: no errors at the end"; else fails "the window reports errors: $($H status | tr -d '\n ' | cut -c1-400)"; fi
  return 0
}
unit "the window reports no errors at the end" --needs "Claude Code runs the held turn and the first tab is shown" check_no_errors

echo "sidebar proof: done (style $STYLE pixels light and ${DARK_STYLE:-?} dark against a noise of $STYLE_NOISE, task back $BACK pixels, Agent cards row at ${CARDS_ROW} below the dialog's top, hover $HOVER pixels against a noise of $NOISE, chat round trip $STUCK pixels, bar $BAR_FIRST and $BAR_SECOND pixels); shots: $SHOTS"
report_end
