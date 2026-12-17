#!/bin/sh
# Measures conversation readers in Docker: generates the transcripts (once per generator version), starts a reading
# container and a second one reached over SSH with added latency, and runs measure.mjs for the arms named.
# Results: $PERF_OUT/results-<date>.md (and .json with every run), by default /tmp/claude-<uid>/perf.
# usage: sh test/perf/run.sh <arm>... (control, tail-window, or a reader module's path from the repository root,
# optionally path#exportName), or `sh test/perf/run.sh build` to build the artifacts alone.
# The Rust arms (rust-follow, also as rust-follow.mjs#createReaderTick20, and the push arm, arms/push.mjs) need the
# static binary, built in Docker (pinned image and versions, see Dockerfile) into
# $PERF_OUT/artifacts; the build runs here when an arm needs it and the artifact is missing or was built from other crate sources than the crate holds now (its sources' hash differs from the build file's). A measurement and a Docker build of Rust are heavy work: run this script under the machine's queue, for
# example `sem --id se-heavy --fg sh test/perf/run.sh ...`.
# Environment: PERF_ROUNDS (default 10), PERF_SECONDS (8), PERF_RATE (8 lines a second per file), PERF_DELAY (50ms),
# PERF_SCENARIOS (short,long,subagents), PERF_USAGE_ROUNDS (5), PERF_SEND_RUNS (10), PERF_HELPER_CRATE (the Rust
# crate's folder, default /tmp/claude-<uid>/reader-helper), PERF_CPUS_LOCAL (4-7) and PERF_CPUS_REMOTE (8-11), the
# cores each container is pinned to, and PERF_LOAD_WAIT (1800): the most seconds to wait before the run for the host's
# one-minute load average to fall below half its cores. A host shared with other work is the usual state; the wait ends
# with the load it found and the results say so.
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
CPUS_LOCAL=${PERF_CPUS_LOCAL:-4-7}
CPUS_REMOTE=${PERF_CPUS_REMOTE:-8-11}
LOAD_WAIT=${PERF_LOAD_WAIT:-1800}
USAGE_ROUNDS=${PERF_USAGE_ROUNDS:-5}
SEND_RUNS=${PERF_SEND_RUNS:-10}
CRATE=${PERF_HELPER_CRATE:-/tmp/claude-$(id -u)/reader-helper}
ARTIFACTS=$OUT/artifacts
ARMS=$(echo "$*" | tr ' ' ',')

# The hash of the crate's sources, computed as the Dockerfile writes it into reader-helper.build.txt.
crate_hash() {
  (LC_ALL=C && export LC_ALL && cd "$CRATE" && cat Cargo.toml Cargo.lock src/*.rs | sha256sum | cut -d' ' -f1)
}

# Builds the binary when it is missing, differs from the sha256 its build file records, or was built from other sources
# than the crate holds now, and sets ARTIFACT_STATE to say which, so the evidence record can.
build_artifacts() {
  mkdir -p "$ARTIFACTS"
  ARTIFACT_STATE=
  CRATE_HASH=
  case " $* " in
    *rust-follow*|*arms/push*|*" build "*)
      CRATE_HASH=$(crate_hash)
      built=$(sed -n 's/^crate: //p' "$ARTIFACTS/reader-helper.build.txt" 2>/dev/null || true)
      recorded=$(sed -n 's/^sha256: //p' "$ARTIFACTS/reader-helper.build.txt" 2>/dev/null || true)
      binary=$( (sha256sum "$ARTIFACTS/reader-helper" 2>/dev/null || true) | cut -d' ' -f1)
      if [ -n "$binary" ] && [ "$built" = "$CRATE_HASH" ] && [ "$binary" = "$recorded" ]; then
        ARTIFACT_STATE=reused
      else
        docker build --target helper-artifact --build-context "helper-crate=$CRATE" -o "$ARTIFACTS" "$DIR"
        ARTIFACT_STATE=rebuilt
      fi ;;
  esac
}

cleanup() {
  docker exec "$LOCAL" chown -R "$(id -u):$(id -g)" /perf/out >/dev/null 2>&1 || true
  docker rm -f "$LOCAL" "$REMOTE" >/dev/null 2>&1 || true
  docker network rm "$NET" >/dev/null 2>&1 || true
}

build_artifacts "$@"
if [ "$1" = build ]; then
  echo "$ARTIFACTS"
  exit 0
fi
docker build -q --target herdr-perf -t "$IMAGE" "$DIR" >/dev/null
mkdir -p "$OUT/data"
cleanup
trap cleanup EXIT
docker network create "$NET" >/dev/null
# The SSH machine: sshd with fresh host keys, the transcripts at the same path, NET_ADMIN for tc on its own interface.
docker run -d --name "$REMOTE" --network "$NET" --cap-add NET_ADMIN --cpuset-cpus "$CPUS_REMOTE" \
  -v "$OUT/data:/perf/out/data" -v "$REPO:/perf/repo:ro" "$IMAGE" \
  sh -c 'ssh-keygen -A >/dev/null && exec /usr/sbin/sshd -D -e' >/dev/null
docker run -d --name "$LOCAL" --network "$NET" --cpuset-cpus "$CPUS_LOCAL" -v "$OUT:/perf/out" -v "$REPO:/perf/repo:ro" "$IMAGE" sleep infinity >/dev/null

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

# Docker pins each container to its cores but does not keep the host's other work off them, so the run waits, for a
# bounded time, until the host is quiet, and records what it found.
CORES=$(getconf _NPROCESSORS_ONLN)
LIMIT=$((CORES / 2))
quiet() { [ "$(cut -d' ' -f1 /proc/loadavg | cut -d. -f1)" -lt "$LIMIT" ]; }
waited=0
while ! quiet && [ "$waited" -lt "$LOAD_WAIT" ]; do
  sleep 30
  waited=$((waited + 30))
done
if quiet; then
  LOAD_NOTE="waited $waited s for the one-minute load average to fall below $LIMIT (half of $CORES cores): it was $(cut -d' ' -f1 /proc/loadavg)"
else
  LOAD_NOTE="the wait of $waited s (the limit set) ended with the one-minute load average at $(cut -d' ' -f1 /proc/loadavg), not below $LIMIT (half of $CORES cores): the run went ahead on a busy host"
fi
echo "$LOAD_NOTE" >&2

DATE=$(date +%F)
docker exec \
  -e PERF_LOAD_NOTE="$LOAD_NOTE" \
  -e PERF_CPUSETS="reading container cores $CPUS_LOCAL, remote container cores $CPUS_REMOTE of $CORES" \
  -e PERF_ARTIFACTS=/perf/out/artifacts \
  -e PERF_ARTIFACT_STATE="$ARTIFACT_STATE" \
  -e PERF_CRATE_HASH="$CRATE_HASH" \
  -e PERF_REVISION="$(git -C "$REPO" rev-parse HEAD)" \
  -e PERF_DIRTY="$(git -C "$REPO" status --porcelain | tr '\n' ' ')" \
  -e PERF_IMAGE="$(docker image inspect -f '{{.Id}}' "$IMAGE")" \
  -e PERF_COMMAND="sh test/perf/run.sh $* (PERF_ROUNDS=$ROUNDS PERF_SECONDS=$SECONDS_WRITING PERF_RATE=$RATE PERF_DELAY=$DELAY PERF_SCENARIOS=$SCENARIOS)" \
  "$LOCAL" node /perf/repo/test/perf/measure.mjs --arms "$ARMS" --rounds "$ROUNDS" --data /perf/out/data --scenarios "$SCENARIOS" \
  --out "/perf/out/results-$DATE.md" --remote remote --delay "$DELAY" --seconds "$SECONDS_WRITING" --rate "$RATE" \
  --usage-rounds "$USAGE_ROUNDS" --send-runs "$SEND_RUNS"
echo "$OUT/results-$DATE.md"
