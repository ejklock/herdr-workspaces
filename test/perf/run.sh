#!/bin/sh
# Measures conversation readers in Docker: generates the transcripts (once per generator version), starts a reading
# container and a second one reached over SSH with added latency, and runs measure.mjs for the arms named.
# Results: $PERF_OUT/results-<date>.md (and .json with every run), by default /tmp/claude-<uid>/perf.
# usage: sh test/perf/run.sh <arm>... (control, tail-window, or a reader module's path from the repository root,
# optionally path#exportName)
# Environment: PERF_ROUNDS (default 10), PERF_SECONDS (8), PERF_RATE (8 lines a second per file), PERF_DELAY (50ms),
# PERF_SCENARIOS (short,long,subagents).
set -eu
if [ $# -eq 0 ]; then
  echo "usage: sh test/perf/run.sh <arm>... (control, tail-window, or a reader module's path from the repository root)" >&2
  exit 2
fi
DIR=$(cd "$(dirname "$0")" && pwd)
REPO=$(cd "$DIR/../.." && pwd)
OUT=${PERF_OUT:-/tmp/claude-$(id -u)/perf}
ROUNDS=${PERF_ROUNDS:-10}
SECONDS_WRITING=${PERF_SECONDS:-8}
RATE=${PERF_RATE:-8}
DELAY=${PERF_DELAY:-50ms}
SCENARIOS=${PERF_SCENARIOS:-short,long,subagents}
IMAGE=herdr-perf
NET=herdr-perf-net
LOCAL=herdr-perf-local
REMOTE=herdr-perf-remote
ARMS=$(echo "$*" | tr ' ' ',')

cleanup() {
  docker exec "$LOCAL" chown -R "$(id -u):$(id -g)" /perf/out >/dev/null 2>&1 || true
  docker rm -f "$LOCAL" "$REMOTE" >/dev/null 2>&1 || true
  docker network rm "$NET" >/dev/null 2>&1 || true
}

docker build -q -t "$IMAGE" "$DIR" >/dev/null
mkdir -p "$OUT/data"
cleanup
trap cleanup EXIT
docker network create "$NET" >/dev/null
# The SSH machine: sshd with fresh host keys, the transcripts at the same path, NET_ADMIN for tc on its own interface.
docker run -d --name "$REMOTE" --network "$NET" --cap-add NET_ADMIN \
  -v "$OUT/data:/perf/out/data" -v "$REPO:/perf/repo:ro" "$IMAGE" \
  sh -c 'ssh-keygen -A >/dev/null && exec /usr/sbin/sshd -D -e' >/dev/null
docker run -d --name "$LOCAL" --network "$NET" -v "$OUT:/perf/out" -v "$REPO:/perf/repo:ro" "$IMAGE" sleep infinity >/dev/null

# A key made inside the reading container for this run only; no key of the host's enters either container.
docker exec "$LOCAL" sh -c "ssh-keygen -q -t ed25519 -N '' -f /root/.ssh/id_ed25519 \
  && printf 'Host $REMOTE\n  User root\n  StrictHostKeyChecking accept-new\n  BatchMode yes\n' > /root/.ssh/config \
  && cat /root/.ssh/id_ed25519.pub" |
  docker exec -i "$REMOTE" sh -c 'cat >> /root/.ssh/authorized_keys && chmod 600 /root/.ssh/authorized_keys'
tries=0
until docker exec "$LOCAL" ssh "$REMOTE" true 2>/dev/null; do
  tries=$((tries + 1))
  [ "$tries" -lt 30 ] || { echo "sshd on $REMOTE never answered" >&2; exit 1; }
  sleep 1
done
docker exec "$REMOTE" tc qdisc add dev eth0 root netem delay "$DELAY"
docker exec "$LOCAL" hc machine add "$REMOTE" --name remote >/dev/null 2>&1
tries=0
until docker exec "$LOCAL" hc exec --on remote -- true 2>/dev/null; do
  tries=$((tries + 1))
  [ "$tries" -lt 30 ] || { echo "hc never reached $REMOTE" >&2; exit 1; }
  sleep 1
done

# Each scenario is written once per generator version and seed; runs truncate the files back to these bytes.
for scenario in $(echo "$SCENARIOS" | tr ',' ' '); do
  docker exec "$LOCAL" sh -c "cd /perf/out/data && sha256sum /perf/repo/test/perf/generate.mjs | cut -d' ' -f1 > /tmp/want \
    && if ! cmp -s /tmp/want $scenario/generator.sha256; then rm -rf $scenario && mkdir -p $scenario \
    && node /perf/repo/test/perf/generate.mjs write --scenario $scenario --seed 1 --out $scenario >/dev/null \
    && cp /tmp/want $scenario/generator.sha256; fi"
done

DATE=$(date +%F)
docker exec \
  -e PERF_REVISION="$(git -C "$REPO" rev-parse HEAD)" \
  -e PERF_DIRTY="$(git -C "$REPO" status --porcelain | tr '\n' ' ')" \
  -e PERF_IMAGE="$(docker image inspect -f '{{.Id}}' "$IMAGE")" \
  -e PERF_COMMAND="sh test/perf/run.sh $* (PERF_ROUNDS=$ROUNDS PERF_SECONDS=$SECONDS_WRITING PERF_RATE=$RATE PERF_DELAY=$DELAY PERF_SCENARIOS=$SCENARIOS)" \
  "$LOCAL" node /perf/repo/test/perf/measure.mjs --arms "$ARMS" --rounds "$ROUNDS" --data /perf/out/data --scenarios "$SCENARIOS" \
  --out "/perf/out/results-$DATE.md" --remote remote --delay "$DELAY" --seconds "$SECONDS_WRITING" --rate "$RATE"
echo "$OUT/results-$DATE.md"
