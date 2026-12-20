#!/bin/bash
# Inside the container: shows, in Herdr 0.1.21 with hc 0.1.23 (herdr-core), the sidebar's two agent card styles with this
# checkout's Workspaces layout and mod and the agents plugin in a scratch app home. Claude Code runs on the fake model
# server with a held turn (replies.json `held`: a tool call that runs far longer than the run), so its card shows Working.
# Its tab is never the shown one while the shots are taken, so the card is not the focused one. The shots go to
# /out/sidebar/shots:
#   sidebar-orb.png            the default style, "Orb and live line", while the agent works
#   sidebar-orb-hover.png      the pointer over the card: the Chat, Terminal and Pin actions replace the time
#   sidebar-chat.png           after the Chat action: the agent's chat in the place of its terminal
#   sidebar-chat-off.png       after the chat was toggled off and the pointer is away: the card shows its time again
#   sidebar-activity.png       after "Activity cards" is chosen in the Agents section's menu
#   sidebar-activity-dark.png  the activity style in the dark appearance (`appearance` in the app's settings.json)
#   sidebar-orb-dark.png       the orb style in the dark appearance, chosen again in the menu
#   sidebar-done.png           after the turn ended, with the light appearance and the orb style back
# (menu-open.png, the whole screen with the menu open, and orb-again.png, the noise shot, are kept beside them.)
# The run fails when
#   - the window reports errors at the end,
#   - the orb and the activity shots differ in fewer than STYLE_PIXELS plus the noise pixels of the sidebar's card area;
#     the noise is how many pixels two orb shots taken 1.5 s apart differ in (the time ticks and a working agent's ring turns),
#   - the hover shot differs from the shot without the pointer in fewer than HOVER_PIXELS pixels of the card's actions
#     place, or in fewer than three times the pixels two shots without the pointer differ in there,
#   - the Chat action puts no chat pane in the place of the agent's terminal, or the chat does not turn back into the
#     terminal when toggled off,
#   - once the chat is toggled off and the pointer is away the card's actions place still differs from the shot taken
#     before the hover (the actions stayed in place of the time),
#   - the activity card's bar does not move between three shots 0.3 s apart (it sweeps while the agent works),
#   - a click on the card does not select the tab of the agent's pane,
#   - the choice of "Activity cards" is not kept: the shared value `agents.cardStyle` is not "activity" afterwards,
#   - the sidebar's background does not turn dark with the dark appearance, or light again with the light one,
#   - the harness's own setup breaks (no X display, the layout or the agents plugin does not install or load, the app does
#     not start, Claude Code does not take input, the held turn does not start working).
# The agents plugin is built from a copy of the checkout, as herdr.sh does, and needs the checkout's node_modules: the
# one mounted at /repo, else the one run.sh mounts at /deps. Run it under `dbus-run-session` (run.sh does).
set -uo pipefail
# shellcheck source=agent-env.sh disable=SC1091 # followed with shellcheck -x; the container path is not on the host
. /agents/agent-env.sh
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
# Where the orb card's actions are (Chat, Terminal and Pin), left of the time and above the card's detail line.
ACTIONS_AREA=62x28+170+563
# The activity card's bar, along the card's bottom edge.
BAR_AREA=230x4+19+639
# A style change moves a card's logo, ring, text and footer: far more than this many pixels of the card area, beyond the noise.
STYLE_PIXELS=1000
# The actions (a few 13 px icons) replace a few characters of time at the card's right edge.
HOVER_PIXELS=20
# The bar's segment is 56 px by 2 px, so a move changes about as many pixels as it covers and uncovers.
BAR_PIXELS=40
# Where the pointer goes: over the card's middle, off the sidebar, on the Agents section's menu button, on the Chat action,
# and on the menu's "Orb and live line" and "Activity cards" rows.
CARD_POINT=(134 577)
AWAY_POINT=(900 500)
MENU_BUTTON=(245 495)
CHAT_ACTION=(201 577)
ORB_ROW=(298 643)
ACTIVITY_ROW=(298 674)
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

# FAILURES: what the run found wrong, one per line; the run fails at the end when there is any.
FAILURES=""
fails() {
  echo "FAIL: $1" >&2
  FAILURES+="$1"$'\n'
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

# choose_card_style <row x> <row y>: opens the Agents section's menu, saves the whole screen with it open, and clicks the row.
choose_card_style() {
  click_at "${MENU_BUTTON[@]}"
  sleep 1
  # The menu is an overlay, which the window's own shot may not hold: the whole screen is saved.
  import -window root "$SHOTS/menu-open.png"
  click_at "$1" "$2"
  sleep 1
  point "${AWAY_POINT[@]}"
  sleep 1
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

# --- The agents plugin, built from a copy of this checkout and installed into the running app's home (as herdr.sh does),
# and a probe mod that logs what a mod sees of the panes, since the app's status names only the focused pane.
COPY=/tmp/repo-copy
NODE_MODULES=/repo/node_modules
[ -d "$NODE_MODULES" ] || NODE_MODULES=/deps/node_modules
[ -d "$NODE_MODULES" ] || harness_fails "no node_modules at /repo or /deps for the plugin's build"
rm -rf "$COPY"; mkdir -p "$COPY"
tar -C /repo --exclude=./.git --exclude=./node_modules --exclude=./plugins/agents/helper/target \
  --exclude=./build/agents/helper-target -cf - . | tar -C "$COPY" -xf -
ln -s "$NODE_MODULES" "$COPY/node_modules"
mkdir -p "$HERDR_APP_HOME/mods/pane-probe"
printf '{ "place": "none" }\n' > "$HERDR_APP_HOME/mods/pane-probe/mod.json"
cat > "$HERDR_APP_HOME/mods/pane-probe/main.js" <<'PROBE'
import { View, div } from "gpui-kit";
import { exec, focused, panes } from "herdr";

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
HOME_TAB=$(app_do space.new '{"name":"sidebar","argv":["bash","-c","cd /work; exec sleep infinity"]}' | field tab)
wait_for "the sidebar space" 30 status_is 's.space !== null' || harness_fails "no space"
[ -n "$HOME_TAB" ] || HOME_TAB=$($H status | field tab)
app_do tab.new '{"name":"probe","mod":"pane-probe"}' > /dev/null
wait_for "the probe to log the window" 30 grep -q '"what":"state"' "$PROBE_LOG" || harness_fails "the probe never logged the window"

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

# --- The default style, while the agent works, then the pointer over the card.
shot sidebar-orb "the default style, the agent working"
sleep 1.5
$H shot "$SHOTS/orb-again.png" > /dev/null
NOISE=$(differs "$SHOTS/sidebar-orb.png" "$SHOTS/orb-again.png" "$ACTIONS_AREA")
STYLE_NOISE=$(differs "$SHOTS/sidebar-orb.png" "$SHOTS/orb-again.png" "$CARD_AREA")
point "${CARD_POINT[@]}"
sleep 1
shot sidebar-orb-hover "the pointer over the card"
HOVER=$(differs "$SHOTS/sidebar-orb.png" "$SHOTS/sidebar-orb-hover.png" "$ACTIONS_AREA")
echo "hover: $HOVER pixels of the actions place differ from the shot without the pointer; two shots without it differ in $NOISE"
if [ "$HOVER" -lt "$HOVER_PIXELS" ] || [ "$HOVER" -lt $((NOISE * 3)) ]; then
  fails "the hover shot differs in only $HOVER pixels of the actions place from the shot without the pointer (at least $HOVER_PIXELS, and three times the $NOISE two shots without it differ in)"
fi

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
STUCK=$(differs "$SHOTS/sidebar-orb.png" "$SHOTS/sidebar-chat-off.png" "$ACTIONS_AREA")
echo "chat: $STUCK pixels of the actions place differ between the card before the hover and after the chat round trip"
[ "$STUCK" -lt "$HOVER_PIXELS" ] || fails "after the chat round trip the actions place differs in $STUCK pixels from the card before the hover (under $HOVER_PIXELS): the actions stayed in place of the time"

# --- The Agents section's menu, and "Activity cards" in it.
choose_card_style "${ACTIVITY_ROW[@]}"
shot sidebar-activity "after Activity cards was chosen in the menu"
STYLE=$(differs "$SHOTS/sidebar-orb.png" "$SHOTS/sidebar-activity.png" "$CARD_AREA")
echo "style: $STYLE pixels of the card area differ between the orb and the activity shot; two orb shots differ in $STYLE_NOISE"
[ "$STYLE" -ge $((STYLE_PIXELS + STYLE_NOISE)) ] || fails "the orb and activity shots differ in only $STYLE pixels of the card area (at least $STYLE_PIXELS plus the $STYLE_NOISE two orb shots differ in)"
KEPT=$(node -p 'JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"))["agents.cardStyle"]' "$HERDR_APP_HOME/shared.json" 2> /dev/null || echo unreadable)
echo "kept: agents.cardStyle in shared.json is $KEPT"
[ "$KEPT" = activity ] || fails "choosing Activity cards left agents.cardStyle as $KEPT in the shared state, not activity"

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

# --- A click on the card focuses the agent's tab, as before the styles.
click_at "${CARD_POINT[@]}"
if ! wait_for "the click to select the agent's tab" 10 status_is "s.tab === \"$TAB\""; then
  fails "a click on the card did not select the agent's tab $TAB: the window shows $($H status | field tab)"
fi
show_tab "$HOME_TAB"

# --- The dark appearance: the activity style, then the orb style chosen again in the menu, then the light one back.
if use_appearance dark; then
  sleep 1
  shot sidebar-activity-dark "the activity style in the dark appearance"
  choose_card_style "${ORB_ROW[@]}"
  shot sidebar-orb-dark "the orb style in the dark appearance"
  use_appearance light || fails "the sidebar's background did not turn light again after appearance light"
else
  fails "the sidebar's background did not turn dark after appearance dark"
fi

# --- The turn ends: Escape stops it, with the first tab shown, so the card says Done.
hc keys "$TERM_ID" escape > /dev/null 2>&1
wait_for "hc to report $TERM_ID no longer working" 30 not_working "$TERM_ID" || fails "the turn did not end after Escape: hc reports $(status_of "$TERM_ID")"
sleep 2
shot sidebar-done "after the turn ended; hc reports $(status_of "$TERM_ID")"

if status_is 's.errors.length === 0'; then echo "window: no errors at the end"; else fails "the window reports errors: $($H status | tr -d '\n ' | cut -c1-400)"; fi
echo "=== summary"
if [ -n "$FAILURES" ]; then
  printf 'FAILED:\n%s' "$FAILURES"
  exit 1
fi
echo "sidebar proof: passed (style $STYLE pixels against a noise of $STYLE_NOISE, hover $HOVER pixels against a noise of $NOISE, chat round trip $STUCK pixels, bar $BAR_FIRST and $BAR_SECOND pixels); shots: $SHOTS"
exit 0
