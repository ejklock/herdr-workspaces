#!/bin/bash
# Inside the container: finds out, in Herdr 0.1.21 with hc 0.1.23 (herdr-core), how the chat can draw an image an agent's
# transcript holds. It installs this checkout's Workspaces layout and a probe mod (image-probe/) into a scratch app home,
# starts the app and answers four questions, each with a `Qn:` line:
#   Q1  which paths `image()` draws for a file under the app's folder (relative to it, absolute inside it, a subfolder, a
#       `file://` path, `../`, a symlink, an outside path), for png, jpeg, gif and webp; whether an element drawn before its
#       file exists shows the picture once the file appears or needs a new path; what a replaced file and a broken file show.
#       A picture counts as drawn when its flat colour (a different one per format) covers more than DRAWN pixels of the shot.
#   Q2  how a mod writes a file there from bytes it holds: the biggest single `exec` argument and how many arguments, the
#       biggest `writeTextFile` text, what text can hold, the other functions that write, and two routes for a picture's
#       bytes (a base64 text file decoded by a program; base64 chunks passed as arguments), each timed and compared to the
#       picture's SHA-256.
#   Q3  how the bytes of an image on another machine reach this computer's app folder: what `hc --help` offers, the
#       direction of `hc put`, and one round trip of a 1 MB picture to and from a second machine (a second hc core reached
#       through `hc machine add --via`, as this image has no ssh), through `hc` commands and through the mod's `exec`.
#   Q4  what Pi's session file and OpenCode's export hold for an image the person attaches and an image the agent reads:
#       the field names and whether the bytes are inline base64.
# Shots go to /out/image/shots. What Herdr does is the answer: the run fails only when the harness's own setup breaks (no X
# display, the layout does not install or load, the app does not start, a fixture picture cannot be made, the probe mod
# never reports). Run it under `dbus-run-session` (run.sh does).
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
APP_HOME=$HERDR_APP_HOME
OUT=/out/image
SHOTS=$OUT/shots
PROBE_LOG=/tmp/image-probe.log
PROBE_MOD=image-probe
FOLDER=cache/chat-images
OUTSIDE=/tmp/outside
SAMPLES=/tmp/samples
MACHINE=other
MACHINE_HOME=/tmp/machine-b
# A picture is drawn when its colour covers more pixels than this: the probe draws each picture 160x100 px.
DRAWN=2000
# Seconds a picture gets to load after its tab is shown, and to appear after its file does.
SETTLE=3
rm -rf "$OUT"; mkdir -p "$SHOTS" "$XDG_RUNTIME_DIR" "$HERDR_APP_HOME" "$SAMPLES" "$OUTSIDE"; chmod 700 "$XDG_RUNTIME_DIR"
: > "$PROBE_LOG"
exec > >(tee "$OUT/image-proof.log") 2>&1
trap 'cp "$PROBE_LOG" "$OUT/probe.log" 2> /dev/null; cp /tmp/app.log "$OUT/app.log" 2> /dev/null' EXIT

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

# status_is <expression>: true when the JavaScript expression holds for the window's status `s`.
status_is() {
  $H status | node -e 'const s = JSON.parse(require("fs").readFileSync(0, "utf8")); process.exit(eval(process.argv[1]) ? 0 : 1)' "$1"
}

# harness_fails <message>: the harness itself broke, which is the one thing that fails the run.
harness_fails() {
  echo "harness: $1" >&2
  exit 1
}

# field <name>: the first value of a JSON string field (`"tab": "x"`) of the text on stdin.
field() {
  node -e 'const m = new RegExp("\"" + process.argv[1] + "\"\\s*:\\s*\"([^\"]*)\"").exec(require("fs").readFileSync(0, "utf8")); if (m) console.log(m[1])' "$1"
}

# app_do <command> [json]: runs an app command (`<app> do ...`).
app_do() {
  "$H" "do" "$@"
}

# say <tag> <finding>: one question's line, also kept in ANSWERS for the summary (called directly, never in a subshell, so
# the line is kept).
ANSWERS=""
say() {
  echo "$1: $2"
  ANSWERS+="$1: $2"$'\n'
}

# one_line: the text on stdin on one line, its runs of blanks squeezed.
one_line() {
  tr '\n' ' ' | tr -s ' ' | sed 's/^ //; s/ $//'
}

# now_ms: the time in milliseconds since the epoch.
now_ms() {
  echo $(($(date +%s%N) / 1000000))
}

# rows_node <what> <js>: runs the JavaScript expression over the probe's records of that kind (an array `d`) and prints it.
rows_node() {
  node -e '
    const fs = require("fs");
    const d = fs.readFileSync(process.argv[1], "utf8").split("\n").filter((l) => l.includes("\"what\":\"" + process.argv[2] + "\"")).map((l) => JSON.parse(l));
    console.log(eval(process.argv[3]));
  ' "$PROBE_LOG" "$1" "$2"
}

# probe_count <what>: how many records of that kind the probe mod has logged.
probe_count() {
  grep -c "\"what\":\"$1\"" "$PROBE_LOG" || true
}

# shot <name> <what it shows>: saves a shot of the window once no dialog covers it.
shot() {
  wait_for "no dialog over the window" 10 status_is 's.overlays.length === 0'
  sleep 0.5
  $H shot "$SHOTS/$1.png" > /dev/null
  echo "shot: $SHOTS/$1.png ($2)"
}

# pixels_of <shot> <hex colour>: how many pixels of the shot are that colour (8% tolerance, for the lossy formats).
pixels_of() {
  convert "$1" -colorspace sRGB -fuzz 8% -fill black +opaque "#$2" -fill white -opaque "#$2" -colorspace Gray -format '%[fx:round(mean*w*h)]' info: 2> /dev/null || echo 0
}

# drawn <shot> <hex colour>: "yes" or "no", with the pixel count.
drawn() {
  local count
  count=$(pixels_of "$1" "$2")
  if [ "${count:-0}" -gt "$DRAWN" ]; then echo "yes ($count px)"; else echo "no ($count px)"; fi
}

# log_mark: how many lines the app's log holds now; new_log shows the lines after that, which is what Herdr logged since.
log_mark() {
  grep -c . /tmp/app.log || true
}
new_log() {
  tail -n +"$(($1 + 1))" /tmp/app.log | sed 's/\x1b\[[0-9;]*m//g; s/^[0-9T:.-]*Z *//' | cut -c1-300 | awk '!seen[$0]++' | head -4 | tr '\n' '|'
}

# window_errors: the errors the window's status lists, as JSON.
window_errors() {
  $H status | node -e 'console.log(JSON.stringify(JSON.parse(require("fs").readFileSync(0, "utf8")).errors))'
}

# cells_json <lines "label|path">...: the probe's props JSON for those cells, as `{"cells": [...]}`.
cells_json() {
  printf '%s\n' "$@" | node -e '
    const lines = require("fs").readFileSync(0, "utf8").split("\n").filter(Boolean);
    console.log(JSON.stringify({ cells: lines.map((l) => ({ label: l.slice(0, l.indexOf("|")), path: l.slice(l.indexOf("|") + 1) })) }));
  '
}

# probe_tab <name> <props json>: a tab whose only pane is the probe with those props; selects it, waits until its copy
# reports, and sets $TAB.
probe_tab() {
  local before answer
  before=$(probe_count init)
  answer=$(app_do tab.new "$(node -e 'console.log(JSON.stringify({ name: process.argv[1], mod: process.argv[2], props: JSON.parse(process.argv[3]) }))' "$1" "$PROBE_MOD" "$2")" 2>&1)
  TAB=$(echo "$answer" | field tab)
  [ -n "$TAB" ] || harness_fails "tab.new answered no tab: $answer"
  app_do tab.select "{\"id\":\"$TAB\"}" > /dev/null 2>&1
  wait_for "the tab to be shown" 10 status_is "s.tab === \"$TAB\""
  wait_for "the probe copy of $1 to start" 20 bash -c "[ \"\$(grep -c '\"what\":\"init\"' $PROBE_LOG)\" -gt $before ]" || harness_fails "the probe copy of $1 never started; the app's log ends: $(tail -3 /tmp/app.log | tr '\n' ' ')"
}
# Each section below is a check of the run's report, run in order.
export REPORT_SHOT_DIR=$SHOTS
report_shot() { "$H" shot "$1"; }
report_start image
make_fixtures() {

# --- Fixtures: pictures in every format, each of its own flat colour, and the places each case draws them from.
# The colour of each format's picture: a 120x80 file of that colour, in the format its extension names.
declare -gA COLOR=([png]=ff00ff [jpg]=00ffff [gif]=ffff00 [webp]=00ff00)

for ext in png jpg gif webp; do
  convert -size 120x80 "xc:#${COLOR[$ext]}" "$SAMPLES/x.$ext" || harness_fails "convert could not make a $ext picture"
done
# ImageMagick may build without a codec; the header tells what the file really is.
[ "$(head -c 12 "$SAMPLES/x.webp" | tail -c 4)" = WEBP ] || harness_fails "convert did not write a WebP file (header: $(head -c 12 "$SAMPLES/x.webp" | od -An -c | tr -s ' '))"
head -c 6 "$SAMPLES/x.gif" | grep -q '^GIF8' || harness_fails "convert did not write a GIF file"
head -c 3 "$SAMPLES/x.jpg" | od -An -tx1 | grep -q 'ff d8 ff' || harness_fails "convert did not write a JPEG file"
head -c 4 "$SAMPLES/x.png" | od -An -c | grep -q 'P *N *G' || harness_fails "convert did not write a PNG file"
declare -gA NAME=([png]=a.png [jpg]=b.jpg [gif]=c.gif [webp]=d.webp)
mkdir -p "$APP_HOME/$FOLDER"
for ext in png jpg gif webp; do
  cp "$SAMPLES/x.$ext" "$APP_HOME/$FOLDER/${NAME[$ext]}"
  cp "$SAMPLES/x.$ext" "$APP_HOME/${NAME[$ext]}"
  cp "$SAMPLES/x.$ext" "$OUTSIDE/${NAME[$ext]}"
  ln -s "$OUTSIDE/${NAME[$ext]}" "$APP_HOME/$FOLDER/ln-${NAME[$ext]}"
done
# A 1 MB picture: a magenta strip, then random pixels a PNG cannot shrink.
convert \( -size 200x600 xc:'#ff00ff' \) \( -size 560x600 xc: +noise Random \) +append -depth 8 -type TrueColor "$SAMPLES/big.png" || harness_fails "convert made no 1 MB picture"
BIG_BYTES=$(wc -c < "$SAMPLES/big.png")
BIG_SHA=$(sha256sum "$SAMPLES/big.png" | cut -d' ' -f1)
[ "$BIG_BYTES" -ge 1000000 ] || harness_fails "the sample picture is $BIG_BYTES bytes, under 1 MB"
cp "$SAMPLES/big.png" "$APP_HOME/$FOLDER/big.png"
# A picture whose base64 text fits the 1 MiB writeTextFile takes: a yellow strip, then random pixels.
convert \( -size 200x600 xc:'#ffff00' \) \( -size 400x600 xc: +noise Random \) +append -depth 8 -type TrueColor "$SAMPLES/medium.png" || harness_fails "convert made no medium picture"
MEDIUM_BYTES=$(wc -c < "$SAMPLES/medium.png")
MEDIUM_SHA=$(sha256sum "$SAMPLES/medium.png" | cut -d' ' -f1)
[ $((MEDIUM_BYTES * 4 / 3 + 4)) -lt 1048576 ] || harness_fails "the medium picture is $MEDIUM_BYTES bytes, so its base64 text is over 1 MiB"
echo "fixtures: png a.png ff00ff, jpeg b.jpg 00ffff, gif c.gif ffff00, webp d.webp 00ff00, 120x80 each; $SAMPLES/big.png $BIG_BYTES bytes (sha256 $BIG_SHA), $SAMPLES/medium.png $MEDIUM_BYTES bytes (sha256 $MEDIUM_SHA)"
  return 0
}
setup "the pictures in every format and the places each case draws them from are made" make_fixtures

question_session_images() {

# --- Q4 first, with no app running: what Pi's session and OpenCode's export hold for an image.
# The fake server answers a prompt holding SHOW-PICTURE with a call of the agent's read tool on the picture and any other
# prompt with a short text, as /agents/serve.mjs does for the shell tool's turn.
cat > /opt/fake-server/read-picture.mjs <<'SERVER'
import { startMockLLM } from "mock-llm-server";
const [agent, port, picture] = process.argv.slice(2);
const args = agent === "pi" ? { path: picture } : { filePath: picture };
const mock = await startMockLLM({ port: Number(port), fallback: "Seen." });
const asksToRead = (req) => req.tools.length > 0 && !req.messages.some((m) => m.role === "tool") && req.messages.some((m) => m.role === "user" && JSON.stringify(m.content).includes("SHOW-PICTURE"));
mock.on(asksToRead, { toolCalls: [{ name: "read", arguments: args }] });
process.stdout.write("listening\n");
SERVER

# indent: the text on stdin, each line indented.
indent() {
  sed 's/^/  /'
}

# describe_images <kind> <file> <sha256 of the picture>: every string of the transcript that holds an image (base64 data, or a
# data: URL) with its place in the JSON, the sibling field names, its length and whether it decodes to the picture itself.
describe_images() {
  node -e '
    const fs = require("fs"), crypto = require("crypto");
    const [kind, file, sha] = process.argv.slice(1);
    const text = fs.readFileSync(file, "utf8");
    const roots = kind === "pi" ? text.trim().split("\n").map((l) => JSON.parse(l)) : [JSON.parse(text)];
    const found = [];
    const look = (value, path, parent) => {
      if (typeof value === "string") {
        const data = value.startsWith("data:image/") ? value.slice(value.indexOf(",") + 1) : value;
        if (data.length > 80 && /^[A-Za-z0-9+/]+=*$/.test(data) && (data.startsWith("iVBOR") || value.startsWith("data:image/"))) {
          const same = crypto.createHash("sha256").update(Buffer.from(data, "base64")).digest("hex") === sha;
          found.push(path + " {" + Object.keys(parent).join(",") + "}: " + (value.startsWith("data:image/") ? "a data: URL, " : "inline base64, ") + value.length + " chars, decodes to the picture itself: " + same);
        }
      } else if (Array.isArray(value)) value.forEach((v, i) => look(v, path + "[" + i + "]", value));
      else if (value && typeof value === "object") for (const [k, v] of Object.entries(value)) look(v, path + "." + k, value);
    };
    roots.forEach((root, i) => look(root, kind === "pi" ? "line" + (i + 1) : "export", root));
    console.log(found.length ? found.join("\n") : "no image in the file");
  ' "$1" "$2" "$3"
}

q4_run() {
  local picture_dir=/work/pictures pi_attach pi_read oc_attach oc_read file id
  mkdir -p "$picture_dir"
  cp "$SAMPLES/x.png" "$picture_dir/a.png"
  local picture_sha
  picture_sha=$(sha256sum "$picture_dir/a.png" | cut -d' ' -f1)
  # Pi: a model that takes images, as its models.json says.
  configure pi
  node -e '
    const fs = require("fs"), file = process.env.HOME + "/.pi/agent/models.json";
    const models = JSON.parse(fs.readFileSync(file, "utf8"));
    models.providers.fake.models[0].input = ["text", "image"];
    fs.writeFileSync(file, JSON.stringify(models));
  '
  (cd /opt/fake-server && exec node read-picture.mjs pi "${PORT[pi]}" "$picture_dir/a.png" > /tmp/server-pi-picture.log 2>&1) &
  wait_for "the picture server for Pi" 20 curl -sf "http://127.0.0.1:${PORT[pi]}/__mock/requests" || return 1
  (cd /work && timeout 120 pi -p --offline --no-context-files "@$picture_dir/a.png" "What is in this picture?" > /tmp/pi-attach.out 2>&1)
  file=$(newest "$HOME/.pi/agent/sessions" '*.jsonl')
  cp "$file" "$OUT/pi-attached.jsonl"
  pi_attach=$(describe_images pi "$OUT/pi-attached.jsonl" "$picture_sha")
  (cd /work && timeout 120 pi -p --offline --no-context-files "SHOW-PICTURE" > /tmp/pi-read.out 2>&1)
  file=$(newest "$HOME/.pi/agent/sessions" '*.jsonl')
  cp "$file" "$OUT/pi-read.jsonl"
  pi_read=$(describe_images pi "$OUT/pi-read.jsonl" "$picture_sha")
  # OpenCode: a model with attachment on and image input, as its config documents.
  configure opencode
  node -e '
    const fs = require("fs"), file = process.env.HOME + "/.config/opencode/opencode.json";
    const config = JSON.parse(fs.readFileSync(file, "utf8"));
    const model = config.provider.fake.models["fake-model"];
    model.attachment = true;
    model.modalities = { input: ["text", "image"], output: ["text"] };
    fs.writeFileSync(file, JSON.stringify(config));
  '
  (cd /opt/fake-server && exec node read-picture.mjs opencode "${PORT[opencode]}" "$picture_dir/a.png" > /tmp/server-opencode-picture.log 2>&1) &
  wait_for "the picture server for OpenCode" 20 curl -sf "http://127.0.0.1:${PORT[opencode]}/__mock/requests" || return 1
  (cd /work && timeout 120 opencode run What is in this picture -f "$picture_dir/a.png" > /tmp/oc-attach.out 2>&1)
  id=$(cd /work && opencode session list 2> /dev/null | grep -o 'ses_[A-Za-z0-9]*' | head -1)
  (cd /work && opencode export "$id" > "$OUT/opencode-attached.json" 2> /dev/null)
  oc_attach=$(describe_images opencode "$OUT/opencode-attached.json" "$picture_sha")
  (cd /work && timeout 120 opencode run SHOW-PICTURE > /tmp/oc-read.out 2>&1)
  id=$(cd /work && opencode session list 2> /dev/null | grep -o 'ses_[A-Za-z0-9]*' | head -1)
  (cd /work && opencode export "$id" > "$OUT/opencode-read.json" 2> /dev/null)
  oc_read=$(describe_images opencode "$OUT/opencode-read.json" "$picture_sha")
  echo "Pi, picture attached with @file ($OUT/pi-attached.jsonl):"; indent <<< "$pi_attach"
  echo "Pi, picture read by the agent's read tool ($OUT/pi-read.jsonl):"; indent <<< "$pi_read"
  echo "OpenCode, picture attached with -f ($OUT/opencode-attached.json):"; indent <<< "$oc_attach"
  echo "OpenCode, picture read by the agent's read tool ($OUT/opencode-read.json):"; indent <<< "$oc_read"
  Q4_PI_ATTACH=$pi_attach Q4_PI_READ=$pi_read Q4_OC_ATTACH=$oc_attach Q4_OC_READ=$oc_read
}

echo "=== Q4: images in Pi's session and OpenCode's export"
serve_ok=1
Q4_PI_ATTACH="" Q4_PI_READ="" Q4_OC_ATTACH="" Q4_OC_READ=""
q4_run || serve_ok=0
[ "$serve_ok" = 1 ] || echo "Q4: a run did not finish; what it kept is above"
squash() {
  printf '%s\n' "$1" | one_line
}
say Q4 "Pi's session file (JSONL): an image the person attaches is a block of the user message's content, $(squash "$Q4_PI_ATTACH"); an image its read tool returns is a block of the toolResult message's content, $(squash "$Q4_PI_READ"). OpenCode's export (opencode export): an attached image is a part of the user message, $(squash "$Q4_OC_ATTACH"); one its read tool returns: $(squash "$Q4_OC_READ"). Full paths and fields are in the lines above."
  return 0
}
unit "Q4: what Pi's session and OpenCode's export hold for an image" --needs "the pictures in every format and the places each case draws them from are made" question_session_images

start_app() {

# --- The app, as in pane-proof.sh: a scratch app home, the Workspaces layout and the probe mod.
Xvfb :99 -screen 0 1600x1000x24 > /tmp/xvfb.log 2>&1 &
wait_for "the X display" 30 xdotool getdisplaygeometry || harness_fails "no X display"
sh /repo/bin/install --without editor --without agents --without browser "$HERDR_APP_HOME" > /dev/null || harness_fails "the layout did not install"
mkdir -p "$APP_HOME/mods/$PROBE_MOD"
cp /agents/image-probe/main.js /agents/image-probe/mod.json "$APP_HOME/mods/$PROBE_MOD/"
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
app_do layout.switch '{"name":"Workspaces"}' > /dev/null
wait_for "the Workspaces layout" 30 status_is 's.layout === "Workspaces" && s.errors.length === 0' || { $H status >&2; harness_fails "the layout did not load"; }
app_do space.new '{"name":"proof","argv":["bash","-c","exec sleep infinity"]}' > /dev/null
wait_for "the proof space" 30 status_is 's.space !== null' || harness_fails "no space"
echo "app: Herdr $V, $(hc --version), app folder $APP_HOME"
  return 0
}
setup "the app starts with the Workspaces layout and the probe mod" start_app
check_installed_mods "$HERDR_APP_HOME" "the app starts with the Workspaces layout and the probe mod"

question_paths() {

# --- Q1: the paths and formats.
echo "=== Q1: late file"
# A file that is not there yet, then there; the probe draws again every 500 ms and rereads its cells file.
WATCH=/tmp/probe-cells-late.json
cells_json "late|$FOLDER/late.png" > "$WATCH"
MARK=$(log_mark)
probe_tab late "{\"watch\":\"$WATCH\"}"
sleep "$SETTLE"
shot q1-late-1-missing "the picture's file does not exist yet"
LATE_MISSING=$(pixels_of "$SHOTS/q1-late-1-missing.png" ff00ff)
LATE_MISSING_LOG=$(new_log "$MARK")
cp "$SAMPLES/x.png" "$APP_HOME/$FOLDER/late.png"
cp "$SAMPLES/x.png" "$APP_HOME/$FOLDER/late-2.png"
sleep "$SETTLE"
shot q1-late-2-appeared "the file appeared $SETTLE s ago, at the path the element already has"
LATE_APPEARED=$(drawn "$SHOTS/q1-late-2-appeared.png" ff00ff)
cells_json "late|$FOLDER/late-2.png" > "$WATCH"
sleep "$SETTLE"
shot q1-late-3-new-path "the same element given another path to an existing copy of the file"
LATE_NEW_PATH=$(drawn "$SHOTS/q1-late-3-new-path.png" ff00ff)
echo "late: missing file ${LATE_MISSING} px of the colour (app log: ${LATE_MISSING_LOG:-nothing new}); the file appears: ${LATE_APPEARED}; a new path: ${LATE_NEW_PATH}; window errors: $(window_errors)"

echo "=== Q1: a replaced file"
SWAP=$APP_HOME/$FOLDER/swap.png
cp "$SAMPLES/x.png" "$SWAP"
cells_json "swap|$FOLDER/swap.png" > "$WATCH"
probe_tab swap "{\"watch\":\"$WATCH\"}"
sleep "$SETTLE"
shot q1-swap-1-first "swap.png holds the magenta PNG"
SWAP_FIRST=$(drawn "$SHOTS/q1-swap-1-first.png" ff00ff)
cp "$SAMPLES/x.gif" "$SWAP.tmp" && mv "$SWAP.tmp" "$SWAP"
sleep "$SETTLE"
shot q1-swap-2-renamed-over "swap.png replaced by a rename with the yellow GIF"
SWAP_RENAMED=$(drawn "$SHOTS/q1-swap-2-renamed-over.png" ffff00)
SWAP_RENAMED_OLD=$(drawn "$SHOTS/q1-swap-2-renamed-over.png" ff00ff)
cat "$SAMPLES/x.jpg" > "$SWAP"
sleep "$SETTLE"
shot q1-swap-3-rewritten "swap.png rewritten in place with the cyan JPEG"
SWAP_REWRITTEN=$(drawn "$SHOTS/q1-swap-3-rewritten.png" 00ffff)
echo "replaced: first ${SWAP_FIRST}; after a rename over it the new yellow shows: ${SWAP_RENAMED}, the old magenta still shows: ${SWAP_RENAMED_OLD}; after an in-place rewrite the new cyan shows: ${SWAP_REWRITTEN}"

echo "=== Q1: broken files"
printf '' > "$APP_HOME/$FOLDER/zero.png"
printf 'this is text, not a picture' > "$APP_HOME/$FOLDER/text.png"
head -c 60 "$SAMPLES/big.png" > "$APP_HOME/$FOLDER/truncated.png"
mkdir -p "$APP_HOME/$FOLDER/folder.png"
MARK=$(log_mark)
probe_tab broken "$(cells_json "empty file|$FOLDER/zero.png" "text file|$FOLDER/text.png" "60 bytes of a PNG|$FOLDER/truncated.png" "a folder|$FOLDER/folder.png")"
sleep "$SETTLE"
shot q1-broken "an empty file, a text file, a truncated PNG and a folder drawn with image()"
BROKEN_LOG=$(new_log "$MARK")
BROKEN_ERRORS=$(window_errors)
echo "broken: the app's log: ${BROKEN_LOG:-nothing new}; window errors: $BROKEN_ERRORS"

echo "=== Q1: path forms"
# <form>|<template>: % stands for the file's name. Each form draws the same four pictures, one per format.
FORMS=(
  "relative-subfolder|$FOLDER/%"
  "relative-dot-slash|./$FOLDER/%"
  "relative-app-root|%"
  "relative-dotdot-inside|$FOLDER/../chat-images/%"
  "absolute-inside|$APP_HOME/$FOLDER/%"
  "file-uri-inside|file://$APP_HOME/$FOLDER/%"
  "symlink-inside-to-outside|$FOLDER/ln-%"
  "relative-dotdot-outside|../outside/%"
  "absolute-outside|$OUTSIDE/%"
)
FORM_SUMMARY=""
for entry in "${FORMS[@]}"; do
  form=${entry%%|*}
  template=${entry#*|}
  cells=()
  for ext in png jpg gif webp; do cells+=("$ext|${template//%/${NAME[$ext]}}"); done
  probe_tab "$form" "$(cells_json "${cells[@]}")"
  sleep "$SETTLE"
  shot "q1-form-$form" "$form: ${template}"
  ok=""
  for ext in png jpg gif webp; do
    case "$(drawn "$SHOTS/q1-form-$form.png" "${COLOR[$ext]}")" in yes*) ok+="${ext/jpg/jpeg} " ;; esac
  done
  FORM_SUMMARY+="$form (${template//$APP_HOME/\$APP_HOME}): ${ok:-nothing}; "
  echo "form $form: drawn formats: ${ok:-none}; counts png $(pixels_of "$SHOTS/q1-form-$form.png" ff00ff), jpeg $(pixels_of "$SHOTS/q1-form-$form.png" 00ffff), gif $(pixels_of "$SHOTS/q1-form-$form.png" ffff00), webp $(pixels_of "$SHOTS/q1-form-$form.png" 00ff00)"
done

echo "=== Q1: file names"
# The same bytes under names a cache may use: no extension, the wrong one, upper case, a space; and the 1 MB picture.
convert -size 120x80 'xc:#ff8000' "png:$APP_HOME/$FOLDER/no-extension"
convert -size 120x80 'xc:#0000ff' "png:$APP_HOME/$FOLDER/png-named.jpg"
convert -size 120x80 'xc:#ff0000' "jpeg:$APP_HOME/$FOLDER/jpeg-named.png"
convert -size 120x80 'xc:#ff80c0' "png:$APP_HOME/$FOLDER/UPPER.PNG"
convert -size 120x80 'xc:#8000ff' "jpeg:$APP_HOME/$FOLDER/jpeg.jpeg"
convert -size 120x80 'xc:#804000' "png:$APP_HOME/$FOLDER/with space.png"
probe_tab names "$(cells_json "no extension (PNG)|$FOLDER/no-extension" "PNG named .jpg|$FOLDER/png-named.jpg" "JPEG named .png|$FOLDER/jpeg-named.png" "UPPER.PNG|$FOLDER/UPPER.PNG" "jpeg.jpeg|$FOLDER/jpeg.jpeg" "with space.png|$FOLDER/with space.png" "1 MB PNG|$FOLDER/big.png")"
sleep "$SETTLE"
shot q1-names "names without an extension, with the wrong one, in capitals, with a space; and the 1 MB picture"
NAMES_SUMMARY=""
for pair in "no extension:ff8000" "PNG named .jpg:0000ff" "JPEG named .png:ff0000" "UPPER.PNG:ff80c0" "jpeg.jpeg:8000ff" "with space.png:804000" "1 MB PNG:ff00ff"; do
  NAMES_SUMMARY+="${pair%:*} $(drawn "$SHOTS/q1-names.png" "${pair##*:}"); "
done
echo "names: $NAMES_SUMMARY"

LATE_SENTENCE="an element drawn while its file is missing draws nothing (${LATE_MISSING} px of the colour; app log: ${LATE_MISSING_LOG:-nothing new}); once the file appeared at the same path $SETTLE s later it showed: ${LATE_APPEARED}; given another path to a copy of the file it showed: ${LATE_NEW_PATH}"
SWAP_SENTENCE="a file replaced under a drawn path: by a rename the new picture shows: ${SWAP_RENAMED} and the old one still shows: ${SWAP_RENAMED_OLD}; rewritten in place the new picture shows: ${SWAP_REWRITTEN}"
BROKEN_SENTENCE="an empty file, a text file, a truncated PNG and a folder: the shot ${BROKEN_ERRORS:+(window errors $BROKEN_ERRORS) }shows no picture, app log: ${BROKEN_LOG:-nothing new}"
say Q1 "paths and formats drawn (a format listed is drawn, one missing is not; shots q1-form-<form>.png): ${FORM_SUMMARY}file names: ${NAMES_SUMMARY}$LATE_SENTENCE; $SWAP_SENTENCE; $BROKEN_SENTENCE"
  return 0
}
unit "Q1: which paths and formats a mod's image() draws" --needs "the app starts with the Workspaces layout and the probe mod" --needs "the pictures in every format and the places each case draws them from are made" question_paths

question_writes() {

# --- Q2: how a mod writes a file from bytes it holds.
echo "=== Q2: write routes"
D_TS_EXPORTS=$(grep -o '^export function [A-Za-z]*' "$APP_HOME/herdr.d.ts" | sed 's/export function //' | tr '\n' ' ')
# The functions whose name says they write or keep a file, with the first line of their documentation.
D_TS_WRITERS=$(node -e '
  const text = require("fs").readFileSync(process.argv[1], "utf8");
  const found = [];
  const pattern = /((?:\/\*\*[\s\S]*?\*\/\s*)?)export function (\w+)/g;
  for (let m = pattern.exec(text); m; m = pattern.exec(text)) {
    if (/write|save|paste|feedbackPick|attach|download|store/i.test(m[2])) found.push(m[2] + " (" + m[1].replace(/\/\*\*|\*\/|\n|\s+\*/g, " ").replace(/\s+/g, " ").trim().slice(0, 80) + ")");
  }
  console.log(found.join("; "));
' "$APP_HOME/herdr.d.ts")
echo "herdr.d.ts exports: $D_TS_EXPORTS"
echo "herdr.d.ts functions named like a writer: $D_TS_WRITERS"
probe_tab writes "{\"job\":\"write-routes\",\"src\":\"$SAMPLES/big.png\",\"sha256\":\"$BIG_SHA\",\"medium\":\"$SAMPLES/medium.png\",\"mediumSha\":\"$MEDIUM_SHA\"}"
wait_for "the write-routes job" 300 bash -c "[ \"\$(grep -c '\"what\":\"job-done\"' $PROBE_LOG)\" -ge 1 ]" || harness_fails "the write-routes job never finished; the probe's records end: $(tail -2 "$PROBE_LOG" | cut -c1-300 | tr '\n' ' ')"
rows_node arg-size 'd.map((r) => "arg-size " + r.arguments + " x " + r.size + " B: " + (r.rejected ? "rejected " + r.rejected : "exit " + r.code + " " + r.stdout + " " + r.stderr)).join("\n")'
rows_node write-text 'd.map((r) => "write-text " + r.size + " B: " + (r.rejected ? "rejected " + r.rejected : "written, wc -c " + r.length.stdout + ", " + r.ms + " ms")).join("\n")'
for what in write-text-missing-folder write-text-relative write-text-existing write-text-bytes hc-file-write bytes-via-file bytes-via-chunked-files bytes-via-args; do
  grep "\"what\":\"$what\"" "$PROBE_LOG" | cut -c1-600 | sed "s/^/$what: /"
done
# route_text <record kind> <label>: one route's record as a sentence: the steps and their milliseconds, and whether the
# file written is identical to the source (SHA-256).
read -r -d '' ROUTE_JS <<'JS' || true
d.filter((r) => r.label === "LABEL").map((r) => r.rejected ? "rejected (" + r.rejected.slice(0, 90) + ")"
  : r.failedAt !== undefined ? "stopped at char " + r.failedAt + " (" + (r.stderr || r.rejected || "") + ")"
  : r.text + " base64 chars" + (r.readMs !== undefined ? ", exec base64 " + r.readMs + " ms" : "") + (r.writeMs !== undefined ? ", writeTextFile " + r.writeMs + " ms" : "")
    + (r.files ? " over " + r.files + " files" : "") + (r.decodeMs !== undefined ? ", exec base64 -d " + r.decodeMs + " ms" : "")
    + (r.runs ? ", " + r.runs + " exec runs of " + r.chunkChars + " chars" : "") + ", " + r.totalMs + " ms in all, identical to the source: " + r.same).join("")
JS
route_text() {
  rows_node "$1" "${ROUTE_JS//LABEL/$2}"
}
shot q2-probe-after-writes "the probe tab after the write routes ran"
WRITTEN_DRAWN=""
for entry in "route-medium.png|ffff00|one base64 text file, the medium picture" "route-chunked.png|ff00ff|base64 text in chunked files, the 1 MB picture" "route-args.png|ff00ff|base64 chunks as exec arguments, the 1 MB picture"; do
  IFS='|' read -r file color what <<< "$entry"
  probe_tab "written-${file%.png}" "$(cells_json "$what|$FOLDER/$file")"
  sleep "$SETTLE"
  shot "q2-written-${file%.png}" "$file, written by the mod, drawn with image() by its path under the app folder"
  WRITTEN_DRAWN+="$file $(drawn "$SHOTS/q2-written-${file%.png}.png" "$color"); "
done
ARG_LIMIT_TEXT=$(rows_node arg-size 'd.filter((r) => r.arguments === 1).map((r) => r.size + " B " + (r.rejected ? "rejected" : r.code === 0 ? "ok" : "exit " + r.code + (r.stderr ? " (" + r.stderr.slice(0, 60) + ")" : ""))).join(", ")')
ARG_TOTAL_TEXT=$(rows_node arg-size 'd.filter((r) => r.arguments > 1).map((r) => r.arguments + " x 131071 B = " + r.total + " B " + (r.rejected ? "rejected" : r.code === 0 ? "ok" : "exit " + r.code + (r.stderr ? " (" + r.stderr.slice(0, 60) + ")" : ""))).join(", ")')
WRITE_TEXT=$(rows_node write-text 'd.map((r) => (r.size >= 1048576 ? r.size / 1048576 + " MiB " : r.size / 1024 + " KiB ") + (r.rejected ? "rejected (" + r.rejected.slice(0, 80) + ")" : "ok in " + r.ms + " ms")).join(", ")')
MEDIUM_ROUTE=$(route_text bytes-via-file medium)
BIG_FILE_ROUTE=$(route_text bytes-via-file big)
CHUNKED_ROUTE=$(route_text bytes-via-chunked-files big)
ARGS_ROUTE=$(route_text bytes-via-args big)
MISSING_FOLDER=$(rows_node write-text-missing-folder 'd.map((r) => r.written ? "creates the missing folders" : "rejects a missing folder (" + r.rejected.slice(0, 80) + ")").join("")')
RELATIVE=$(rows_node write-text-relative 'd.map((r) => r.written ? "a relative path is accepted and lands where the app was started, not under the app folder (found at " + (r.found.stdout || "").split("\n")[0] + ")" : "a relative path is rejected (" + r.rejected.slice(0, 80) + ")").join("")')
EXISTING=$(rows_node write-text-existing 'd.map((r) => "a second write with expected null: " + r.secondWithNull + "; with the current text as expected: " + r.thirdWithExpected + "; the file then holds " + JSON.stringify(r.content)).join("")')
BYTES_TEXT=$(rows_node write-text-bytes 'd.map((r) => "text U+00FF U+0080 is written as bytes " + (r.hex.stdout || r.rejected)).join("")')
HC_WRITE=$(rows_node hc-file-write 'd.map((r) => "hc([\"file\",\"write\",path]) gets no stdin: exit " + (r.hc.code ?? "rejected") + ", the file it makes is " + ((r.file.stdout || r.file.stderr || r.file.rejected || "").split(" ")[0]) + " bytes").join("")')
say Q2 "one exec argument: $ARG_LIMIT_TEXT; several: $ARG_TOTAL_TEXT; writeTextFile (UTF-8 text only; the functions of herdr.d.ts named like a writer are $D_TS_WRITERS, so writeTextFile is the one that writes a file from a string, besides the programs exec and hc run): $WRITE_TEXT; $MISSING_FOLDER; $RELATIVE; $EXISTING; $BYTES_TEXT; $HC_WRITE. A picture's bytes reach the app folder as base64 text: (a) one text file for writeTextFile and a program decoding it, the medium picture ($MEDIUM_BYTES bytes): $MEDIUM_ROUTE, and the 1 MB picture ($BIG_BYTES bytes): $BIG_FILE_ROUTE; (b) the text over several files of at most 1000000 chars: $CHUNKED_ROUTE; (c) chunks passed as exec arguments: $ARGS_ROUTE. Drawn by their paths under the app folder: ${WRITTEN_DRAWN}(shots q2-written-*.png)"
  return 0
}
unit "Q2: how a mod writes a file from bytes it holds" --needs "the app starts with the Workspaces layout and the probe mod" --needs "the pictures in every format and the places each case draws them from are made" question_writes

question_machine() {

# --- Q3: bytes of an image on another machine.
echo "=== Q3: another machine"
HC_OFFERS=$(hc --help | grep -E '^  (put|exec|file|machine) ' | sed 's/^  //' | one_line)
PUT_HELP=$(hc put --help | head -1)
FILE_READ_HELP=$(hc file read --help | head -1)
echo "hc --help lists: $HC_OFFERS"
echo "hc put --help: $PUT_HELP; hc file read --help: $FILE_READ_HELP; hc file write --help: $(hc file write --help | head -1)"
mkdir -p "$MACHINE_HOME/pictures" /tmp/xdg-b
chmod 700 /tmp/xdg-b
cp "$SAMPLES/big.png" "$SAMPLES/medium.png" "$MACHINE_HOME/pictures/"
# The machine is a second hc core (its own session, HOME and runtime folder) reached by a command that passes bytes both
# ways, as the owner's machines with a `sh -c` target are; this image has no ssh.
MACHINE_ADD=$(hc machine add --json --name "$MACHINE" --session machine-b --via "env -u HC_SOCKET HOME=$MACHINE_HOME XDG_RUNTIME_DIR=/tmp/xdg-b sh -c" 2>&1 | one_line)
echo "hc machine add: $MACHINE_ADD"
echo "hc machine ls: $(hc machine ls --json 2>&1 | one_line | cut -c1-500)"
# shellcheck disable=SC2016 # the machine's shell expands $HOME and $1, not this one
WHERE=$(hc exec --on "$MACHINE" sh -c 'echo "home=$HOME"; ls -l "$1"' sh "$MACHINE_HOME/pictures/big.png" 2>&1 | one_line)
echo "hc exec --on $MACHINE: $WHERE"
case "$WHERE" in
  *big.png*) MACHINE_UP=yes ;;
  *) MACHINE_UP=no ;;
esac
CAT_TIMES="" FILE_READ_TIMES="" B64_TIMES="" CAT_SAME=yes FILE_READ_SAME=yes B64_SAME=yes
if [ "$MACHINE_UP" = yes ]; then
  for _ in 1 2 3; do
    started=$(now_ms)
    hc exec --on "$MACHINE" cat "$MACHINE_HOME/pictures/big.png" > "$OUT/pulled-cat.png" 2> /tmp/q3.err
    CAT_TIMES+="$(($(now_ms) - started)) ms "
    cmp -s "$OUT/pulled-cat.png" "$SAMPLES/big.png" || CAT_SAME="no ($(wc -c < "$OUT/pulled-cat.png") bytes)"
    started=$(now_ms)
    hc file read --on "$MACHINE" "$MACHINE_HOME/pictures/big.png" > "$OUT/pulled-file-read.png" 2> /tmp/q3.err
    FILE_READ_TIMES+="$(($(now_ms) - started)) ms "
    cmp -s "$OUT/pulled-file-read.png" "$SAMPLES/big.png" || FILE_READ_SAME="no, it answered $(head -c 200 "$OUT/pulled-file-read.png" | one_line) $(head -c 200 /tmp/q3.err | one_line)"
    started=$(now_ms)
    hc exec --on "$MACHINE" base64 -w0 "$MACHINE_HOME/pictures/big.png" 2> /tmp/q3.err | base64 -d > "$OUT/pulled-base64.png"
    B64_TIMES+="$(($(now_ms) - started)) ms "
    cmp -s "$OUT/pulled-base64.png" "$SAMPLES/big.png" || B64_SAME="no ($(wc -c < "$OUT/pulled-base64.png") bytes)"
  done
  echo "hc exec --on $MACHINE cat, 3 runs: $CAT_TIMES, identical: $CAT_SAME"
  echo "hc file read --on $MACHINE, 3 runs: $FILE_READ_TIMES, identical: $FILE_READ_SAME"
  echo "hc exec --on $MACHINE base64 -w0 | base64 -d, 3 runs: $B64_TIMES, identical: $B64_SAME"
  # hc put: this computer's file to a terminal on the machine.
  PUT_TERMINAL=$(hc run --on "$MACHINE" --bg --name put-target --json sleep 600 2>&1 | grep -o '"id"[^,]*\|[a-z]*/t[0-9a-z]*\|"terminal"[^,]*' | head -1)
  echo "terminal on $MACHINE: $PUT_TERMINAL; hc ls on it: $(hc ls --json 2>&1 | one_line | cut -c1-300)"
  PUT_ADDRESS=$(hc ls --json 2>&1 | grep -o "$MACHINE/t[0-9a-z]*" | head -1)
  started=$(now_ms)
  PUT_ANSWER=$(hc put --json "$PUT_ADDRESS" "$SAMPLES/big.png" 2>&1 | one_line)
  PUT_MS=$(($(now_ms) - started))
  PUT_LANDED=$(echo "$PUT_ANSWER" | grep -o '"[a-z_]*" *: *"[^"]*big[^"]*"' | head -1 | sed 's/.*: *"//; s/"$//')
  echo "hc put $PUT_ADDRESS big.png: $PUT_ANSWER ($PUT_MS ms); landed at: ${PUT_LANDED:-unknown}"
  PUT_SHA=$(hc exec --on "$MACHINE" sha256sum "${PUT_LANDED:-/nonexistent}" 2> /dev/null | cut -d' ' -f1)
  echo "put: the landed file's sha256 on the machine: ${PUT_SHA:-none}, the source's: $BIG_SHA"
fi
# The mod's own route, the one the chat would use: exec on the machine prints base64, writeTextFile, a program decodes.
if [ "$MACHINE_UP" = yes ]; then
  probe_tab pulled "{\"job\":\"pull-remote\",\"machine\":\"$MACHINE\",\"remote\":\"$MACHINE_HOME/pictures/big.png\",\"remoteMedium\":\"$MACHINE_HOME/pictures/medium.png\",\"sha256\":\"$BIG_SHA\",\"mediumSha\":\"$MEDIUM_SHA\"}"
  wait_for "the pull-remote job" 120 bash -c "[ \"\$(grep -c '\"what\":\"job-done\"' $PROBE_LOG)\" -ge 2 ]" || echo "the pull-remote job did not finish in 120 s; the probe's records end: $(tail -2 "$PROBE_LOG" | cut -c1-300 | tr '\n' ' ')"
  echo "pull-remote-where: $(grep '"what":"pull-remote-where"' "$PROBE_LOG" | tail -1 | cut -c1-400)"
  grep '"label":"remote-' "$PROBE_LOG" | cut -c1-600 | sed 's/^/remote record: /'
  REMOTE_DRAWN=""
  for entry in "remote-medium.png|ffff00|medium picture, one text file" "remote-big.png|ff00ff|1 MB picture, chunked files"; do
    IFS='|' read -r file color what <<< "$entry"
    probe_tab "pulled-${file%.png}" "$(cells_json "$what|$FOLDER/$file")"
    sleep "$SETTLE"
    shot "q3-${file%.png}-drawn" "$file, pulled from $MACHINE by the mod, drawn with image() by its path under the app folder"
    REMOTE_DRAWN+="$file $(drawn "$SHOTS/q3-${file%.png}-drawn.png" "$color"); "
  done
  MOD_MEDIUM=$(route_text bytes-via-file remote-medium)
  MOD_BIG=$(route_text bytes-via-chunked-files remote-big)
  PUT_TEXT="hc put sends this computer's file to a terminal on the machine and prints where it landed (${PUT_LANDED:-no path}; $PUT_MS ms for the 1 MB picture, the landed file's sha256 matches: $([ -n "${PUT_SHA:-}" ] && [ "${PUT_SHA:-}" = "$BIG_SHA" ] && echo yes || echo no)); no hc command copies a file from a machine to this computer: for bytes the manual says hc exec cat"
  say Q3 "a route exists: hc offers (hc --help) $HC_OFFERS; $PUT_HELP. A 1 MB picture ($BIG_BYTES bytes) on the machine \"$MACHINE\" (a second hc core on this container, home ${WHERE%% *}, so the times are the route's own cost with no network in them) reaches this computer's app folder by the mod's exec on the machine (base64 printed there, at most 8 MiB of output), then the same steps as a local file: the medium picture ($MEDIUM_BYTES bytes): $MOD_MEDIUM; the 1 MB picture: $MOD_BIG; drawn by image(): ${REMOTE_DRAWN}(shots q3-remote-*-drawn.png). From the shell: hc exec --on cat, 3 runs $CAT_TIMES, identical: $CAT_SAME; hc file read --on (text only), 3 runs $FILE_READ_TIMES, identical: $FILE_READ_SAME; hc exec --on base64 -w0 piped to base64 -d, 3 runs $B64_TIMES, identical: $B64_SAME. $PUT_TEXT"
else
  say Q3 "no machine could be added in this image (hc machine add: $MACHINE_ADD), so nothing was measured; hc offers (hc --help) $HC_OFFERS; $PUT_HELP"
fi
  return 0
}
unit "Q3: how the bytes of an image reach another machine" --needs "the app starts with the Workspaces layout and the probe mod" --needs "the pictures in every format and the places each case draws them from are made" question_machine


echo "=== end"
if status_is 's.errors.length === 0'; then echo "window: no errors at the end"; else echo "window: errors at the end: $($H status | tr -d '\n ' | cut -c1-400)"; fi
# The summary prints the lines say kept, never the log, which tee is still writing.
echo "=== answers"
printf '%s' "$ANSWERS"
echo "log: $OUT/image-proof.log, shots: $SHOTS"
report_end
