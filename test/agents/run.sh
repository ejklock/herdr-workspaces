#!/bin/sh
# Runs Claude Code, Pi or OpenCode for one real turn in the chat's Docker harness, offline, against a fake model server
# that answers with canned replies (replies.json): the agent calls its shell tool once, then writes the final text.
# Each agent's own transcript goes to $AGENTS_OUT/transcripts; `herdr` starts all three in Herdr terminals instead and
# saves a shot of each finished turn to $AGENTS_OUT/shots. `pane` starts no agent: it tries, in Herdr, whether a mod pane
# can take a terminal pane's place and give it back, and logs what Herdr answered to $AGENTS_OUT/pane (pane-proof.sh).
# `send` starts Claude Code in Herdr terminals on its fake server and times `hc send` to it idle, over a typed draft and
# while it works, with shots, to $AGENTS_OUT/send (send-proof.sh).
# `image` starts no Claude Code: it tries, in Herdr, which paths and formats a mod's image() draws, how a mod writes a file
# under the app's folder, how an image on another machine reaches it, and what Pi's session and OpenCode's export hold for
# an image, and logs the answers to $AGENTS_OUT/image (image-proof.sh).
# usage: sh test/agents/run.sh <claude|pi|opencode|herdr|pane|send|image>
set -eu
case ${1:-} in
  claude|pi|opencode|herdr|pane|send|image) mode=$1 ;;
  *) echo "usage: sh test/agents/run.sh <claude|pi|opencode|herdr|pane|send|image>" >&2; exit 2 ;;
esac
DIR=$(cd "$(dirname "$0")" && pwd)
REPO=$(cd "$DIR/../.." && pwd)
OUT=${AGENTS_OUT:-/tmp/claude-$(id -u)/chat-s0b}
IMAGE=herdr-chat-s0b
NAME=herdr-chat-s0b-$mode

docker build -q -t "$IMAGE" "$DIR" >/dev/null
mkdir -p "$OUT"
docker rm -f "$NAME" >/dev/null 2>&1 || true
trap 'docker rm -f "$NAME" >/dev/null 2>&1 || true' EXIT
# --network none: the agents reach only the fake server on the container's own loopback.
docker run -d --name "$NAME" --init --network none \
  -v "$DIR:/agents:ro" -v "$REPO:/repo:ro" -v "$OUT:/out" "$IMAGE" sleep infinity >/dev/null
status=0
if [ "$mode" = herdr ]; then
  # dbus-run-session: the app publishes its accessibility tree on a private session bus that herdr.sh then reads.
  docker exec "$NAME" dbus-run-session -- bash /agents/herdr.sh || status=$?
elif [ "$mode" = pane ]; then
  docker exec "$NAME" dbus-run-session -- bash /agents/pane-proof.sh || status=$?
elif [ "$mode" = send ]; then
  docker exec "$NAME" dbus-run-session -- bash /agents/send-proof.sh || status=$?
elif [ "$mode" = image ]; then
  docker exec "$NAME" dbus-run-session -- bash /agents/image-proof.sh || status=$?
else
  docker exec "$NAME" bash /agents/turn.sh "$mode" || status=$?
fi
docker exec "$NAME" chown -R "$(id -u):$(id -g)" /out
echo "run.sh $mode: exit $status"
exit "$status"
