#!/bin/bash
# Inside the container: what Claude Code 2.1.351 does to its session files, its processes and its transcripts when a session
# in a Herdr terminal is sent to the background with `/bg`, on the fake model server, with herdr-core 0.1.23's `hc` driving
# the terminal and a scratch config root (CLAUDE_CONFIG_DIR). The terminal runs a shell; the shell runs `claude`; one prompt
# is sent and its turn ends (snapshot A); `/bg` is typed with `hc keys` and Enter while a sampler logs every change of a
# `sessions/<pid>.json` and of the claude processes (snapshot B once the screen and the files settle); a second prompt is
# then sent the way the screen after `/bg` allows (snapshot C). Each snapshot is raw files under /out/bg/raw/<snapshot>: the
# screen `hc read` prints, `hc get` of the terminal, `ps -o pid,ppid,lstart,args` of every process, `sessions/<pid>.json`
# read by each pid's name, `/proc/<pid>/stat`, the claude processes' `HC_TERMINAL_ID` from `/proc/<pid>/environ`, the
# transcripts' sizes and, in B and C, `claude agents --json`. The run then states each fact with the file or sample it
# comes from:
#   - for each snapshot, every session file by pid with its kind, sessionId, jobId, parkedJobId and status, and whether
#     its `procStart` equals field 22 of that pid's stat (a file whose process is gone is "not comparable"),
#   - the client's file before `/bg`; its file after `/bg` (or "not found") and every sample of it during the move,
#     whether the client process still runs, and whether any sample held a `parkedJobId`,
#   - the job id (the client's `parkedJobId` when it has one, else the id the screen prints) and the worker's file: pid,
#     sessionId, kind, jobId, status, and whether its jobId equals that id,
#   - the process tree below the terminal's shell, the worker's ancestors up to pid 1 with each link, whether the
#     terminal's shell or the client is among them, and what the first sample that shows the daemon says of its parent and
#     of its `--spawned-by` pid,
#   - the `HC_TERMINAL_ID` of the client and of the worker and whether each equals the terminal's address,
#   - how the second prompt was reached (typed into the client when it still runs, else `claude attach <id>` typed in the
#     shell), which transcript file grew between B and C, whether its name is the worker's sessionId, and whether the
#     client's own transcript grew,
#   - what `claude agents --json` lists and whether one entry names the worker's pid and sessionId,
#   - the answer of the reader helper (built on the host by run.sh through `src/plugins/agents/helper/bin/build`, read from /repo/build) to
#     `bind <pid> <scratch config root>`: for the terminal's shell after /bg, and, when the client is gone and the terminal
#     runs `claude attach <job id>`, for that process (with whether it has a session file) once it takes input and again
#     after the second turn, against the worker's sessionId and the transcript that holds the second turn; when the client
#     still runs after /bg, its answer after the second turn is held to the same.
# The run fails when
#   - the terminal, Claude Code or the first turn does not come up in time,
#   - `/bg` shows no "backgrounded" line within the wait (the last screen is printed: it is not offered or does nothing),
#   - the client's file before `/bg` is not found, or the files and processes do not settle,
#   - no worker file, or more than one, has kind bg and the job's id (the files are named),
#   - the second turn's line is found in no transcript or in more than one, or the route to the session fails,
#   - `claude agents --json` is not an array or names no entry for the worker's pid and sessionId,
#   - the helper has not been built, the helper's answer for the terminal's shell after /bg is not "can't tell", or its answer
#     for the attached terminal (or, when the client still runs after `/bg`, for the client) is not the worker's sessionId
#     and the transcript that holds the second turn.
# A fact the run did not see is printed as "not found", never guessed, and does not fail the run by itself: that is what the
# capture reports. The scratch config root's sessions (without the `.key` files) and projects folders are copied to /out/bg/config.
# usage: bash bg-proof.sh      (run.sh bg starts it)
# shellcheck disable=SC2329 # each check and its helpers run through unit and wait_for, which shellcheck cannot follow
set -uo pipefail
# shellcheck source=agent-env.sh disable=SC1091 # followed with shellcheck -x; the container path is not on the host
. /agents/agent-env.sh
# shellcheck source=report.sh disable=SC1091 # followed with shellcheck -x; the container path is not on the host
. /agents/report.sh
OUT=/out/bg
RAW=$OUT/raw
TRANSITIONS=$OUT/transitions
CONFIG_ROOT=/root/bg-config
SECOND_TURN="Second turn after the background move: reply with one short greeting."
rm -rf "$OUT" "$CONFIG_ROOT"
mkdir -p "$RAW" "$TRANSITIONS/sessions" "$TRANSITIONS/processes" "$CONFIG_ROOT" /work
exec > >(tee "$OUT/bg-proof.log") 2>&1
export CLAUDE_CONFIG_DIR=$CONFIG_ROOT
SAMPLER_PID=

# shellcheck disable=SC2329 # runs as the EXIT trap
finish() {
  [ -n "$SAMPLER_PID" ] && kill "$SAMPLER_PID" 2> /dev/null
  cp /tmp/server-claude.log "$OUT/server.log" 2> /dev/null
  mkdir -p "$OUT/config"
  [ -d "$CONFIG_ROOT/sessions" ] && find "$CONFIG_ROOT/sessions" -name '*.json' -exec cp -t "$OUT/config" {} + 2> /dev/null
  [ -d "$CONFIG_ROOT/projects" ] && cp -r "$CONFIG_ROOT/projects" "$OUT/config/projects" 2> /dev/null
  return 0
}
trap finish EXIT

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

# die <message>: the message, then the terminal's screen as it is now, and the run fails.
die() {
  echo "FAIL: $1" >&2
  if [ -n "${T:-}" ]; then
    echo "--- the terminal's last screen:" >&2
    hc read "$T" >&2 2> /dev/null
  fi
  exit 1
}

# jget <file> <key>: a top-level field of a JSON file, empty when the file or the field is missing.
# shellcheck disable=SC2329 # called through client_idle, which wait_for runs
jget() {
  node -e 'try { const v = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"))[process.argv[2]]; if (v !== undefined) console.log(v); } catch {}' "$1" "$2"
}

# shellcheck disable=SC2329 # called through wait_for
screen_has() {
  hc read "$T" 2> /dev/null | grep -qE -- "$1"
}

# takes_input: true once Claude Code draws its prompt footer.
# shellcheck disable=SC2329 # called through wait_for
takes_input() {
  screen_has "shift\+tab|for shortcuts"
}

# transcript_has <text>: true when a transcript under the scratch config root holds the text.
# shellcheck disable=SC2329 # called through wait_for
transcript_has() {
  grep -rqF --include='*.jsonl' -- "$1" "$CONFIG_ROOT/projects" 2> /dev/null
}

# final_texts: how many times the transcripts hold the fake server's final text, one per finished turn.
final_texts() {
  grep -rhoF --include='*.jsonl' 'Done: fake-tool-ok' "$CONFIG_ROOT/projects" 2> /dev/null | wc -l
}

# shellcheck disable=SC2329 # called through wait_for
another_final_text() {
  [ "$(final_texts)" -gt "$FINAL_TEXTS_BEFORE" ]
}

# shellcheck disable=SC2329 # called through wait_for
client_idle() {
  [ "$(jget "$CONFIG_ROOT/sessions/$CLIENT_PID.json" status)" = idle ]
}

# stat_field_22 <pid>: field 22 of /proc/<pid>/stat (counted after the last ") ", as the helper does), empty when gone.
stat_field_22() {
  local stat
  stat=$(cat "/proc/$1/stat" 2> /dev/null) || return 0
  stat=${stat##*) }
  # shellcheck disable=SC2086 # split on purpose
  set -- $stat
  echo "${20}"
}

# claude_processes: the process table's lines that name claude, with the columns the proof reads.
claude_processes() {
  ps -ewwo pid,ppid,lstart,args | awk '/claude/ && !/awk|bg-proof| hc (send|keys|read|get) /'
}

# snapshot <name>: the raw files of one moment under RAW/<name>.
snapshot() {
  local dir=$RAW/$1 pid
  mkdir -p "$dir/sessions" "$dir/stat" "$dir/environ"
  date -u +%FT%T.%NZ > "$dir/time.txt"
  hc get "$T" --json > "$dir/terminal.json" 2>&1
  hc read "$T" > "$dir/screen.txt" 2>&1
  ps -ewwo pid,ppid,lstart,args > "$dir/ps.txt"
  for pid in $(ps -eo pid=); do
    cat "/proc/$pid/stat" > "$dir/stat/$pid.txt" 2> /dev/null || rm -f "$dir/stat/$pid.txt"
    cp "$CONFIG_ROOT/sessions/$pid.json" "$dir/sessions/$pid.json" 2> /dev/null
    { tr '\0' '\n' < "/proc/$pid/environ" | grep -E '^(HC_TERMINAL_ID|CLAUDE_CONFIG_DIR)=' > "$dir/environ/$pid.txt"; } 2> /dev/null
    [ -s "$dir/environ/$pid.txt" ] || rm -f "$dir/environ/$pid.txt"
  done
  find "$CONFIG_ROOT/projects" -name '*.jsonl' -printf '%s %p\n' 2> /dev/null | sort -k2 > "$dir/projects.txt"
  echo "snapshot $1: $dir"
}

# sample_changes: until killed, every 0.1 s logs each change of a sessions/<pid>.json (with field 22 of its pid's stat at
# that moment) and of the claude processes.
sample_changes() {
  declare -A seen
  local seq=0 last_processes="" now file pid content processes
  while :; do
    now=$(date +%T.%N)
    for file in "$CONFIG_ROOT"/sessions/*.json; do
      [ -f "$file" ] || continue
      pid=$(basename "$file" .json)
      content=$(cat "$file" 2> /dev/null) || continue
      if [ "${seen[$pid]:-}" != "$content" ]; then
        seen[$pid]=$content
        seq=$((seq + 1))
        printf '%s' "$content" > "$TRANSITIONS/sessions/$seq-$pid.json"
        echo "$seq $now $pid present stat22=$(stat_field_22 "$pid")" >> "$TRANSITIONS/sessions.log"
      fi
    done
    for pid in "${!seen[@]}"; do
      if [ "${seen[$pid]}" != gone ] && [ ! -f "$CONFIG_ROOT/sessions/$pid.json" ]; then
        seen[$pid]=gone
        seq=$((seq + 1))
        echo "$seq $now $pid removed" >> "$TRANSITIONS/sessions.log"
      fi
    done
    processes=$(claude_processes)
    if [ "$processes" != "$last_processes" ]; then
      last_processes=$processes
      seq=$((seq + 1))
      printf '%s\n' "$processes" > "$TRANSITIONS/processes/$seq.txt"
      echo "$seq $now processes" >> "$TRANSITIONS/processes.log"
    fi
    sleep 0.1
  done
}

# settled: true when the files and the claude processes of two reads one second apart are the same.
# shellcheck disable=SC2329 # called through wait_for
settled() {
  local first second
  first=$(
    cat "$CONFIG_ROOT"/sessions/*.json 2> /dev/null
    claude_processes | cut -c1-12
  )
  sleep 1
  second=$(
    cat "$CONFIG_ROOT"/sessions/*.json 2> /dev/null
    claude_processes | cut -c1-12
  )
  [ "$first" = "$second" ]
}

# helper_bind <pid>: what the reader helper answers to `bind <pid> <scratch config root>`, as the plugin asks it.
helper_bind() {
  "$HELPER" bind "$1" "$CONFIG_ROOT" 2>&1
}

# attach_pid: the shell's child that runs `claude attach <job id>`, empty when there is none.
attach_pid() {
  local child
  for child in $(pgrep -P "$TERMINAL_PID"); do
    if tr '\0' ' ' < "/proc/$child/cmdline" 2> /dev/null | grep -qF -- "attach $JOB_ON_SCREEN"; then
      echo "$child"
      return 0
    fi
  done
}

# --- Setup: the fake model server, a scratch config root with the provider settings and the first-run answers, a core.
# The helper is the one built on the host for this machine's CPU, a musl build first, as herdr.sh's bind_check finds it.
# Each section below is a check of the run's report, run in order; a section waits on the one before it.
start_services() {
HELPER=
for candidate in /repo/build/agents/helper/"$(uname -m)"-unknown-linux-musl/reader-helper /repo/build/agents/helper/"$(uname -m)"-unknown-linux-*/reader-helper; do
  if [ -x "$candidate" ]; then
    HELPER=$candidate
    break
  fi
done
[ -n "$HELPER" ] || die "no helper under /repo/build/agents/helper: run.sh builds it on the host before the container starts"
serve claude || die "the fake model server did not start"
cp /agents/claude/settings.json "$CONFIG_ROOT/settings.json"
cp /agents/claude/claude.json "$CONFIG_ROOT/.claude.json"
hc server start > /dev/null 2>&1 || die "herdr-core did not start"
echo "app: $(hc --version), $(claude --version), config root $CONFIG_ROOT"
}

# --- The terminal runs a shell, and the shell runs claude, as a person starts it.
start_claude() {
ANSWER=$(hc run --bg --name bgproof --cwd /work -- env "CLAUDE_CONFIG_DIR=$CONFIG_ROOT" bash --norc -i 2>&1)
T=$(node -p 'JSON.parse(process.argv[1]).address' "$ANSWER" 2> /dev/null) || die "hc run answered no address: $ANSWER"
TERMINAL_PID=$(hc get "$T" --json | node -p 'JSON.parse(require("fs").readFileSync(0, "utf8")).pid')
[ -n "$TERMINAL_PID" ] || die "hc get answered no pid for $T"
echo "terminal $T: shell pid $TERMINAL_PID"
wait_for "the shell prompt" 20 screen_has 'bash.*[#$] *$' || die "the shell showed no prompt"
hc send "$T" -- claude > /dev/null 2>&1
wait_for "Claude Code to take input" 60 takes_input || die "Claude Code did not take input"
CLIENT_PID=$(for child in $(pgrep -P "$TERMINAL_PID"); do [ -f "$CONFIG_ROOT/sessions/$child.json" ] && echo "$child"; done | head -1)
[ -n "$CLIENT_PID" ] || die "no child of the shell $TERMINAL_PID has a sessions/<pid>.json"
echo "client: pid $CLIENT_PID"
}

# --- Snapshot A: one prompt sent, its turn ended.
first_turn() {
hc send "$T" -- "$PROMPT" > /dev/null 2>&1 || die "hc send of the first prompt failed"
wait_for "the first turn's final text in a transcript" 60 transcript_has 'Done: fake-tool-ok' || die "the first turn did not end"
wait_for "the client's file to say idle" 30 client_idle || die "the client's file never said idle"
snapshot A
echo "$CLIENT_PID" > "$RAW/client.pid"
echo "$T" > "$RAW/terminal.address"
echo "$TERMINAL_PID" > "$RAW/terminal.pid"
}

# --- /bg typed with hc keys and Enter, the sampler running.
background_the_session() {
sample_changes &
SAMPLER_PID=$!
sleep 0.5
hc keys "$T" / b g > /dev/null 2>&1 || die "hc keys of /bg failed"
sleep 1
hc read "$T" > "$RAW/screen-bg-typed.txt" 2>&1
hc keys "$T" enter > /dev/null 2>&1 || die "hc keys enter failed"
wait_for "the screen to say backgrounded" 60 screen_has 'backgrounded · [0-9a-f]+' || die "/bg printed no backgrounded line: it is not offered, needs a login, or does nothing offline"
wait_for "the session files and processes to settle" 60 settled || die "the session files and processes kept changing for 60 s"
kill "$SAMPLER_PID" 2> /dev/null
SAMPLER_PID=
JOB_ON_SCREEN=$(hc read "$T" | grep -oE 'backgrounded · [0-9a-f]+' | tail -1 | grep -oE '[0-9a-f]+$')
echo "$JOB_ON_SCREEN" > "$RAW/job-on-screen.txt"
snapshot B
(cd /work && claude agents --json > "$RAW/B/agents.json" 2> "$RAW/B/agents.err")
helper_bind "$TERMINAL_PID" > "$RAW/bind-shell.txt"
echo "helper bind of the terminal's shell $TERMINAL_PID after /bg: $(tr '\n' '|' < "$RAW/bind-shell.txt")"
if kill -0 "$CLIENT_PID" 2> /dev/null; then
  helper_bind "$CLIENT_PID" > "$RAW/bind-client-after-bg.txt"
  echo "helper bind of the client $CLIENT_PID, which still runs after /bg: $(tr '\n' '|' < "$RAW/bind-client-after-bg.txt")"
fi
}

# --- The second prompt: into the client when it still runs, else the way the screen offers, `claude attach <id>`.
second_turn() {
FINAL_TEXTS_BEFORE=$(final_texts)
if kill -0 "$CLIENT_PID" 2> /dev/null; then
  echo "typed" > "$RAW/route.txt"
  hc send "$T" -- "$SECOND_TURN" > /dev/null 2>&1 || die "hc send of the second prompt into the client failed"
else
  echo "attach" > "$RAW/route.txt"
  hc send "$T" -- "claude attach $JOB_ON_SCREEN" > /dev/null 2>&1 || die "hc send of claude attach failed"
  wait_for "the attached session to take input" 60 takes_input || die "claude attach showed no prompt"
  hc read "$T" > "$RAW/screen-attached.txt" 2>&1
  ATTACH_PID=$(attach_pid)
  [ -n "$ATTACH_PID" ] || die "no child of the shell $TERMINAL_PID runs claude attach $JOB_ON_SCREEN"
  echo "$ATTACH_PID" > "$RAW/attach.pid"
  helper_bind "$ATTACH_PID" > "$RAW/bind-attached-before-turn.txt"
  echo "helper bind of the attached terminal's process $ATTACH_PID before the second turn: $(tr '\n' '|' < "$RAW/bind-attached-before-turn.txt")"
  hc send "$T" -- "$SECOND_TURN" > /dev/null 2>&1 || die "hc send of the second prompt into the attached session failed"
fi
wait_for "the second prompt in a transcript" 60 transcript_has "$SECOND_TURN" || die "the second prompt reached no transcript"
wait_for "the second turn's final text" 60 another_final_text || die "the second turn did not end"
wait_for "the files to settle after the second turn" 60 settled || die "the files kept changing after the second turn"
snapshot C
(cd /work && claude agents --json > "$RAW/C/agents.json" 2> "$RAW/C/agents.err")
if kill -0 "$CLIENT_PID" 2> /dev/null; then
  helper_bind "$CLIENT_PID" > "$RAW/bind-client.txt"
  echo "helper bind of the client $CLIENT_PID after the second turn: $(tr '\n' '|' < "$RAW/bind-client.txt")"
fi
if [ -n "${ATTACH_PID:-}" ]; then
  kill -0 "$ATTACH_PID" 2> /dev/null || die "the attached process $ATTACH_PID is gone after the second turn"
  helper_bind "$ATTACH_PID" > "$RAW/bind-attached.txt"
  echo "helper bind of the attached terminal's process $ATTACH_PID after the second turn: $(tr '\n' '|' < "$RAW/bind-attached.txt")"
fi
}

# --- The facts: each `ok` and `fact` line the script prints is a fact that held, each `FAIL` line one that did not.
facts() {
local status=0
RAW=$RAW TRANSITIONS=$TRANSITIONS CONFIG_ROOT=$CONFIG_ROOT SECOND_TURN=$SECOND_TURN node --input-type=module - <<'JS' 2>&1 | tee "$OUT/facts.log" || status=${PIPESTATUS[0]}
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const { RAW, TRANSITIONS, CONFIG_ROOT, SECOND_TURN } = process.env;
const failures = [];
const check = (ok, message) => {
  console.log(`${ok ? "ok  " : "FAIL"} ${message}`);
  if (!ok) failures.push(message);
};
const fact = (message, where) => console.log(`fact: ${message}  [${where}]`);
const notFound = (message, where) => console.log(`not found: ${message}  [${where}]`);
const finish = () => {
  console.log(failures.length === 0 ? "\nthe run stated every fact it found and every one it did not" : `\n${failures.length} check(s) failed`);
  process.exit(failures.length === 0 ? 0 : 1);
};
// A check the facts after it need: when it fails the run stops there.
const need = (ok, message) => {
  check(ok, message);
  if (!ok) {
    console.log(`SKIP the facts and checks stated after "${message}" :: ${message}`);
    finish();
  }
};

const read = (path) => (existsSync(path) ? readFileSync(path, "utf8") : null);
const readJson = (path) => {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return null;
  }
};
const orNotFound = (value) => (value === undefined || value === null ? "not found" : String(value));
const cut = (text, n = 110) => (text.length > n ? `${text.slice(0, n)}…` : text);
const short = (path) => path.replace(`${CONFIG_ROOT}/`, "");

// A process table as `ps -o pid,ppid,lstart,args` prints it: pid, ppid, five words of lstart, then the arguments.
const parsePs = (text) =>
  text.split("\n").slice(1).filter((line) => line.trim()).map((line) => {
    const words = line.trim().split(/\s+/);
    return { pid: Number(words[0]), ppid: Number(words[1]), started: words.slice(2, 7).join(" "), args: words.slice(7).join(" ") };
  });
const descendantsOf = (table, root) => {
  const found = [];
  const walk = (pid) => table.filter((p) => p.ppid === pid).forEach((p) => { found.push(p); walk(p.pid); });
  walk(root);
  return found;
};
const ancestorsOf = (table, pid) => {
  const chain = [];
  for (let at = table.find((p) => p.pid === pid); at; at = table.find((p) => p.pid === at.ppid)) chain.push(at);
  return chain;
};

// Field 22 of a stat file, counted from the last ") " as the helper does.
const startTicks = (stat) => stat.slice(stat.lastIndexOf(") ") + 2).split(" ")[19];

const terminalPid = Number(read(join(RAW, "terminal.pid")));
const terminal = read(join(RAW, "terminal.address")).trim();
const clientPid = Number(read(join(RAW, "client.pid")));
const jobOnScreen = read(join(RAW, "job-on-screen.txt")).trim();

// One snapshot: its process table, its screen and its session files by pid.
const load = (name) => {
  const dir = join(RAW, name);
  const sessions = new Map(
    readdirSync(join(dir, "sessions")).map((file) => [Number(file.replace(".json", "")), { path: join(dir, "sessions", file), json: readJson(join(dir, "sessions", file)) }]),
  );
  return {
    name,
    dir,
    ps: parsePs(read(join(dir, "ps.txt"))),
    sessions,
    stat: (pid) => read(join(dir, "stat", `${pid}.txt`)),
    environ: (pid) => read(join(dir, "environ", `${pid}.txt`)),
  };
};
const startMatch = (snap, pid, record) => {
  const stat = snap.stat(pid);
  if (stat === null) return `procStart ${record.procStart}: not comparable, pid ${pid} is gone (no ${snap.dir}/stat/${pid}.txt)`;
  const ticks = startTicks(stat);
  return `procStart ${record.procStart} ${String(record.procStart) === ticks ? "equals" : "differs from"} field 22 of /proc/${pid}/stat (${ticks}) [${snap.dir}/stat/${pid}.txt]`;
};
const describe = (record) =>
  `pid ${orNotFound(record.pid)}, sessionId ${orNotFound(record.sessionId)}, kind ${orNotFound(record.kind)}, status ${orNotFound(record.status)}, jobId ${orNotFound(record.jobId)}, parkedJobId ${orNotFound(record.parkedJobId)}`;

const A = load("A");
const B = load("B");
const C = load("C");

console.log(`terminal ${terminal}: shell pid ${terminalPid}; Claude Code client: ${A.ps.find((p) => p.pid === clientPid)?.args ?? "?"}`);

// Every session file of each snapshot, by pid.
for (const snap of [A, B, C]) {
  for (const [pid, { path, json }] of [...snap.sessions].sort(([a], [b]) => a - b)) {
    if (!json) {
      notFound(`snapshot ${snap.name}: sessions/${pid}.json does not parse`, path);
      continue;
    }
    fact(`snapshot ${snap.name}: ${describe(json)}; ${startMatch(snap, pid, json)}`, path);
  }
}

// --- The client before /bg.
const clientA = A.sessions.get(clientPid);
need(clientA?.json != null, `before /bg the client's sessions/${clientPid}.json is found`);
fact(`before /bg the client's file: ${describe(clientA.json)}`, clientA.path);
fact(`before /bg the client's file ${clientA.json.parkedJobId === undefined ? "has no" : "has a"} parkedJobId`, clientA.path);
const treeA = descendantsOf(A.ps, terminalPid);
fact(`before /bg the process tree below the shell ${terminalPid}: ${treeA.map((p) => `${p.pid} (parent ${p.ppid}) ${cut(p.args, 60)}`).join("; ") || "none"}`, `${A.dir}/ps.txt`);
need(treeA.some((p) => p.pid === clientPid), `the client ${clientPid} is below the terminal's shell ${terminalPid} before /bg`);

// --- The client after /bg: the files, the sampled moves, the process.
const clientB = B.sessions.get(clientPid);
const clientAlive = B.ps.some((p) => p.pid === clientPid);
fact(`after /bg the client process ${clientPid} ${clientAlive ? "still runs" : "is gone"}`, `${B.dir}/ps.txt`);
if (clientB?.json) fact(`after /bg the client's file: ${describe(clientB.json)}; ${startMatch(B, clientPid, clientB.json)}`, clientB.path);
else notFound(`after /bg the client's sessions/${clientPid}.json`, `${B.dir}/sessions`);
const sessionLog = (read(join(TRANSITIONS, "sessions.log")) ?? "").split("\n").filter(Boolean).map((line) => {
  const [seq, time, pid, what, ...rest] = line.split(" ");
  return { seq, time, pid: Number(pid), what, stat22: rest.join(" ").replace("stat22=", "") };
});
const clientSamples = sessionLog.filter((s) => s.pid === clientPid);
const sampleFile = (s) => join(TRANSITIONS, "sessions", `${s.seq}-${s.pid}.json`);
for (const s of clientSamples) {
  const record = s.what === "present" ? readJson(sampleFile(s)) : null;
  const body = record
    ? `status ${orNotFound(record.status)}, waitingFor ${orNotFound(record.waitingFor)}, kind ${orNotFound(record.kind)}, sessionId ${orNotFound(record.sessionId)}, parkedJobId ${orNotFound(record.parkedJobId)}, procStart ${record.procStart} ${String(record.procStart) === s.stat22 ? "equals" : "differs from"} field 22 of its pid's stat (${s.stat22 || "pid gone"})`
    : s.what;
  fact(`client sample ${s.seq} at ${s.time}: ${body}`, record ? sampleFile(s) : `${TRANSITIONS}/sessions.log`);
}
const parked = clientSamples.map((s) => readJson(sampleFile(s))?.parkedJobId).find((id) => id !== undefined) ?? clientB?.json?.parkedJobId;
if (parked === undefined) notFound(`a parkedJobId in any file or sample of the client ${clientPid}`, `${TRANSITIONS}/sessions.log, ${B.dir}/sessions`);
else fact(`the client's parkedJobId: ${parked}`, `${TRANSITIONS}/sessions, ${B.dir}/sessions`);

// --- The job id and the worker's file.
const jobId = parked ?? jobOnScreen;
need(Boolean(jobId), "a job id is found, in the client's parkedJobId or on the screen after /bg");
fact(`the job id ${jobId} comes from ${parked === undefined ? "the screen's `backgrounded ·` line" : "the client's parkedJobId"}`, parked === undefined ? `${B.dir}/screen.txt` : `${TRANSITIONS}/sessions`);
const candidates = [...B.sessions].filter(([, { json }]) => json?.kind === "bg" && json.jobId === jobId);
need(candidates.length === 1, `exactly one session file has kind bg and jobId ${jobId} (found ${candidates.length}: ${candidates.map(([pid, { path }]) => `${pid} ${path}`).join(", ") || "none"})`);
const [workerPid, worker] = candidates[0];
fact(`the worker's file: ${describe(worker.json)}; ${startMatch(B, workerPid, worker.json)}`, worker.path);
const againstParked = parked === undefined
  ? `cannot be compared with the client's parkedJobId (not found); it ${worker.json.jobId === jobOnScreen ? "equals" : "differs from"} the id on the screen ${jobOnScreen}`
  : `${worker.json.jobId === parked ? "equals" : "differs from"} the client's parkedJobId ${parked}`;
fact(`the worker's jobId ${worker.json.jobId} ${againstParked}`, worker.path);
fact(`the worker's sessionId ${worker.json.sessionId} ${worker.json.sessionId === clientA.json.sessionId ? "equals" : "differs from"} the client's sessionId before /bg (${clientA.json.sessionId})`, `${worker.path}, ${clientA.path}`);
fact(`the id on the screen ${jobOnScreen} is ${worker.json.sessionId.startsWith(jobOnScreen) ? "the start of" : "not the start of"} the worker's sessionId`, `${B.dir}/screen.txt`);

// --- The process tree and the worker's ancestors.
const treeB = descendantsOf(B.ps, terminalPid);
fact(`after /bg the process tree below the shell ${terminalPid}: ${treeB.map((p) => `${p.pid} (parent ${p.ppid}) ${cut(p.args, 60)}`).join("; ") || "none"}`, `${B.dir}/ps.txt`);
const chain = ancestorsOf(B.ps, workerPid);
for (const link of chain) fact(`worker chain: ${link.pid} (parent ${link.ppid}, started ${link.started}) ${cut(link.args)}`, `${B.dir}/ps.txt`);
fact(`the terminal's shell ${terminalPid} ${chain.some((p) => p.pid === terminalPid) ? "is" : "is not"} among the worker's ancestors; the client ${clientPid} ${chain.some((p) => p.pid === clientPid) ? "is" : "is not"}`, `${B.dir}/ps.txt`);
const processSamples = (read(join(TRANSITIONS, "processes.log")) ?? "").split("\n").filter(Boolean).map((line) => line.split(" "));
const daemonSample = processSamples.find(([seq]) => /daemon run/.test(read(join(TRANSITIONS, "processes", `${seq}.txt`))));
if (daemonSample) {
  const file = join(TRANSITIONS, "processes", `${daemonSample[0]}.txt`);
  const rows = parsePs(`header\n${read(file)}`);
  const daemon = rows.find((p) => /daemon run/.test(p.args));
  const spawnedBy = /--spawned-by .*"pid":(\d+)/.exec(daemon.args)?.[1];
  fact(`first sample with the daemon (sample ${daemonSample[0]} at ${daemonSample[1]}): pid ${daemon.pid}, parent ${daemon.ppid}, \`--spawned-by\` pid ${orNotFound(spawnedBy)} (the client is ${clientPid}); the client ${rows.some((p) => p.pid === clientPid) ? "is" : "is not"} in that sample's claude processes`, file);
} else {
  notFound("a sample with a `daemon run` process", `${TRANSITIONS}/processes.log`);
}
for (const p of B.ps.filter((q) => /claude/.test(q.args) && !A.ps.some((a) => a.pid === q.pid))) {
  fact(`new claude process after /bg: ${p.pid} (parent ${p.ppid}) ${cut(p.args)}`, `${B.dir}/ps.txt`);
}

// --- HC_TERMINAL_ID.
const terminalIdOf = (snap, pid) => /HC_TERMINAL_ID=(\S+)/.exec(snap.environ(pid) ?? "")?.[1];
for (const [label, snap, pid] of [["client before /bg", A, clientPid], ["client after /bg", B, clientPid], ["worker", B, workerPid]]) {
  const value = terminalIdOf(snap, pid);
  if (value === undefined) notFound(`HC_TERMINAL_ID of the ${label} (${pid})`, `${snap.dir}/environ/${pid}.txt`);
  else fact(`HC_TERMINAL_ID of the ${label} (${pid}) is ${value}, ${value === terminal ? "equal to" : "not equal to"} the terminal's address ${terminal}`, `${snap.dir}/environ/${pid}.txt`);
}
for (const p of B.ps.filter((q) => /daemon run|bg-pty-host|bg-spare/.test(q.args))) {
  fact(`HC_TERMINAL_ID of ${p.pid} (${cut(p.args, 40)}): ${orNotFound(terminalIdOf(B, p.pid))}`, `${B.dir}/environ/${p.pid}.txt`);
}

// --- claude agents --json.
for (const [snap, when] of [[B, "/bg"], [C, "the second turn"]]) {
  const file = join(snap.dir, "agents.json");
  const listed = readJson(file);
  need(Array.isArray(listed), `claude agents --json after ${when} printed a JSON array (${file}, stderr ${cut((read(join(snap.dir, "agents.err")) ?? "").trim() || "empty")})`);
  fact(`claude agents --json after ${when} lists ${listed.length} entr${listed.length === 1 ? "y" : "ies"}: ${listed.map((e) => `{pid ${e.pid}, id ${e.id}, kind ${e.kind}, sessionId ${e.sessionId}, status ${e.status}, state ${e.state}}`).join(" ")}`, file);
  check(listed.filter((e) => e.pid === workerPid && e.sessionId === worker.json.sessionId).length === 1, `claude agents --json after ${when} has one entry naming the worker's pid ${workerPid} and sessionId ${worker.json.sessionId}`);
  fact(`${listed.some((e) => e.pid === clientPid) ? "an entry names" : "no entry names"} the client's pid ${clientPid}`, file);
}

// --- The second turn.
const route = read(join(RAW, "route.txt")).trim();
fact(
  route === "attach"
    ? `the client ${clientPid} was gone after /bg, so the terminal held only the shell's prompt and nothing to type a prompt into; the second prompt went through \`claude attach ${jobOnScreen}\`, the command the screen after /bg prints`
    : `the client ${clientPid} still ran after /bg, so the second prompt was typed into the terminal`,
  `${B.dir}/screen.txt, ${B.dir}/ps.txt`,
);
if (route === "attach") fact("the attached terminal showed Claude Code's prompt", `${RAW}/screen-attached.txt`);
const sizes = (snap) => new Map(read(join(snap.dir, "projects.txt")).split("\n").filter(Boolean).map((line) => {
  const [size, ...path] = line.split(" ");
  return [path.join(" "), Number(size)];
}));
const sizesA = sizes(A);
const sizesB = sizes(B);
const sizesC = sizes(C);
for (const [path, size] of sizesC) {
  fact(`transcript ${short(path)}: ${sizesA.get(path) ?? "absent"} bytes in A, ${sizesB.get(path) ?? "absent"} in B, ${size} in C`, `${A.dir}/projects.txt, ${B.dir}/projects.txt, ${C.dir}/projects.txt`);
}
const grown = [...sizesC].filter(([path, size]) => size > (sizesB.get(path) ?? 0)).map(([path]) => path);
fact(`transcripts that grew between B and C: ${grown.map(short).join(", ") || "none"}`, `${B.dir}/projects.txt, ${C.dir}/projects.txt`);
const holders = [...sizesC.keys()].flatMap((path) => {
  const line = read(path).split("\n").findIndex((text) => text.includes(SECOND_TURN) && text.includes('"type":"user"'));
  return line < 0 ? [] : [{ path, line: line + 1 }];
});
need(holders.length === 1, `the second turn's user line is in exactly one transcript (found ${holders.length}: ${holders.map((h) => `${h.path}:${h.line}`).join(", ") || "none"})`);
fact(`the second turn's line is ${short(holders[0].path)}:${holders[0].line}`, `${holders[0].path}:${holders[0].line}`);
check(grown.length === 1 && grown[0] === holders[0].path, "the transcript that holds the second turn's line is the one that grew between B and C");
const nameOf = (path) => path.slice(path.lastIndexOf("/") + 1).replace(".jsonl", "");
fact(`its name ${nameOf(holders[0].path)} ${nameOf(holders[0].path) === worker.json.sessionId ? "is" : "is not"} the worker's sessionId ${worker.json.sessionId}`, holders[0].path);
const clientTranscript = [...sizesC.keys()].find((path) => nameOf(path) === clientA.json.sessionId);
if (clientTranscript === undefined) notFound(`a transcript named for the client's sessionId ${clientA.json.sessionId}`, `${C.dir}/projects.txt`);
else fact(`the client's own transcript ${nameOf(clientTranscript)} ${sizesC.get(clientTranscript) > sizesB.get(clientTranscript) ? "grew" : "did not grow"} between B and C (${sizesB.get(clientTranscript)} to ${sizesC.get(clientTranscript)} bytes)`, `${B.dir}/projects.txt, ${C.dir}/projects.txt`);
for (const [label, id] of [["worker", workerPid], ["client", clientPid]]) {
  const after = C.sessions.get(id);
  if (after?.json) fact(`after the second turn the ${label}'s file: ${describe(after.json)}`, after.path);
  else notFound(`the ${label}'s sessions/${id}.json after the second turn`, `${C.dir}/sessions`);
}

// --- The reader helper's answers.
const answerLines = (name) => (read(join(RAW, name)) ?? "").trim().split("\n").filter(Boolean);
const shellAnswer = answerLines("bind-shell.txt");
fact(`the helper's answer for the terminal's shell ${terminalPid} after /bg: ${shellAnswer.join(" | ") || "nothing"}`, `${RAW}/bind-shell.txt`);
check(shellAnswer.length === 1 && shellAnswer[0] === "can't tell", `the helper can't tell what the shell ${terminalPid} left after /bg is bound to (answered: ${shellAnswer.join(" | ") || "nothing"})`);
const clientAfterBg = answerLines("bind-client-after-bg.txt");
if (clientAfterBg.length > 0) fact(`the helper's answer for the client ${clientPid}, which still ran after /bg: ${clientAfterBg.join(" | ")}`, `${RAW}/bind-client-after-bg.txt`);
const expectedAnswer = [worker.json.sessionId, holders[0].path];
if (route === "attach") {
  const attachPid = Number(read(join(RAW, "attach.pid")));
  const before = answerLines("bind-attached-before-turn.txt");
  fact(`the helper's answer for the attached terminal's process ${attachPid} before the second turn: ${before.join(" | ") || "nothing"}`, `${RAW}/bind-attached-before-turn.txt`);
  fact(`the attached process ${attachPid} has ${C.sessions.has(attachPid) ? "a" : "no"} session file of its own`, `${C.dir}/sessions`);
  const after = answerLines("bind-attached.txt");
  fact(`the helper's answer for the attached terminal's process ${attachPid} after the second turn: ${after.join(" | ") || "nothing"}`, `${RAW}/bind-attached.txt`);
  check(after.length === 2 && after[0] === expectedAnswer[0], `the helper's session for the attached terminal (${after[0] ?? "nothing"}) equals the worker's sessionId ${worker.json.sessionId}`);
  check(after.length === 2 && after[1] === expectedAnswer[1], `the helper's transcript for the attached terminal (${after[1] ?? "nothing"}) equals the transcript that holds the second turn (${holders[0].path})`);
} else {
  const clientAnswer = answerLines("bind-client.txt");
  fact(`the helper's answer for the client ${clientPid}, which still ran after the second turn: ${clientAnswer.join(" | ") || "nothing"}`, `${RAW}/bind-client.txt`);
  check(clientAnswer.length === 2 && clientAnswer[0] === expectedAnswer[0], `the helper's session for the parked client (${clientAnswer[0] ?? "nothing"}) equals the worker's sessionId ${worker.json.sessionId}`);
  check(clientAnswer.length === 2 && clientAnswer[1] === expectedAnswer[1], `the helper's transcript for the parked client (${clientAnswer[1] ?? "nothing"}) equals the transcript that holds the second turn (${holders[0].path})`);
}

finish();
JS
report_node_checks "$OUT/facts.log" "$status"
}

report_start bg
setup "the reader helper, the fake model server and herdr-core are ready" start_services
setup "Claude Code runs in a herdr-core terminal under a shell" start_claude
unit "the first turn ends and the client's session file says idle" first_turn
unit "/bg backgrounds the session and the session files and processes settle" --needs "the first turn ends and the client's session file says idle" background_the_session
unit "the second prompt reaches a transcript, its turn ends and the files settle" --needs "/bg backgrounds the session and the session files and processes settle" second_turn
unit "the session files, processes, transcripts and the helper's answers hold the facts the proof lists" --needs "the second prompt reaches a transcript, its turn ends and the files settle" facts
report_end
