#!/bin/bash
# Inside the container: runs the plugin's own code that asks Claude Code 2.1.351 for its commands and lists a folder's
# files (src/agents/claude-code/src/commands.ts and src/chat-view/folder-files.ts, read from /repo), with a
# stand-in for Herdr's exec that starts real programs. Claude Code runs on a dummy key with the fake model server on its
# own loopback and no network; the run writes its log to /out/commands-probe/probe.log.
# The run fails when
#   - the commands do not list `compact`, `clear` and the project command `hello-there` with its description,
#   - a second config root (`CLAUDE_CONFIG_DIR`, taken from a transcript path under it) does not list its own user
#     command, or the first one lists it,
#   - the answer takes longer than the probe's timeout, or a probe leaves a `claude` process running,
#   - a transcript (*.jsonl) is written under either config root's projects folder,
#   - the fake model server was sent a request,
#   - the git work tree's listing does not hold its tracked file with a space in its name and its untracked file, or
#     holds the ignored one; a folder that is not a git work tree is not listed whole and without .git; a missing folder
#     is not "can't tell".
# Each of these is a check of the run's report (/out/report.md), one line each; the run goes on past a failed one.
# usage: bash commands-probe.sh      (run.sh commands-probe starts it)
# shellcheck disable=SC2329 # each check and its helpers run through unit and wait_for, which shellcheck cannot follow
set -euo pipefail
# shellcheck source=agent-env.sh disable=SC1091 # followed with shellcheck -x; the container path is not on the host
. /agents/agent-env.sh
# shellcheck source=report.sh disable=SC1091 # followed with shellcheck -x; the container path is not on the host
. /agents/report.sh
OUT=/out/commands-probe
LOG=$OUT/probe.log
PLAIN=/tmp/plain-folder
USER_CONFIG=/root/probe-config
# The probe's own timeout is 20 s; a run past this is stuck, not slow.
LIMIT=120
mkdir -p "$OUT"
exec > >(tee "$LOG") 2>&1

# prepare: the project (a git work tree with a project command), a folder that is not a work tree, and a second config
# root with a user command of its own.
prepare() {
  rm -rf "$WORK" "$PLAIN" "$USER_CONFIG" "$HOME/.claude/projects"
  mkdir -p "$WORK/.claude/commands" "$PLAIN/sub" "$USER_CONFIG/commands"
  printf -- '---\ndescription: Says hello there\n---\nSay hello.\n' > "$WORK/.claude/commands/hello-there.md"
  printf -- '---\ndescription: Lives in the second config root\n---\nSay hi.\n' > "$USER_CONFIG/commands/probe-user-command.md"
  cp "$HOME/.claude/settings.json" "$USER_CONFIG/settings.json"
  (
    cd "$WORK"
    git init -q
    printf '*.log\n' > .gitignore
    echo tracked > "tracked file.txt"
    git add .gitignore "tracked file.txt"
    echo untracked > untracked.txt
    echo ignored > ignored.log
  )
  mkdir "$PLAIN/.git"
  echo "not a repository" > "$PLAIN/.git/HEAD"
  echo plain > "$PLAIN/a b.txt"
  echo plain > "$PLAIN/sub/c.txt"
}

# drive: the plugin's code, with an exec that runs real programs on this machine. Type stripping reads the plugin's
# TypeScript as it is.
drive() {
  WORK=$WORK PLAIN=$PLAIN USER_CONFIG=$USER_CONFIG timeout "$LIMIT" node --experimental-strip-types --disable-warning=ExperimentalWarning --input-type=module - <<'JS'
import { execFile } from "node:child_process";
import { readClaudeCodeCommands } from "/repo/src/agents/claude-code/src/commands.ts";
import { listFolderFiles } from "/repo/src/plugins/agents/src/chat-view/folder-files.ts";

const { WORK, PLAIN, USER_CONFIG } = process.env;
const PROBE_TIMEOUT_MS = 20000;
const failures = [];
const check = (ok, message) => {
  console.log(`${ok ? "ok  " : "FAIL"} ${message}`);
  if (!ok) failures.push(message);
};

const exec = (command, args = [], options = {}) =>
  new Promise((resolve, reject) => {
    execFile(command, args, { timeout: options.timeout ?? 30000, maxBuffer: 8 * 1024 * 1024 }, (error, stdout, stderr) => {
      if (error && typeof error.code !== "number") reject(error);
      else resolve({ code: error ? error.code : 0, stdout, stderr });
    });
  });

const timed = async (label, run) => {
  const started = Date.now();
  const answer = await run();
  const ms = Date.now() - started;
  console.log(`${label}: ${ms} ms`);
  return { answer, ms };
};

const claude = { pid: 1, name: "claude", argv: ["claude"], cwd: WORK };
const transcriptUnder = (root) => `${root}/projects/-work/0b1c2d3e-0000-4000-8000-000000000000.jsonl`;

const first = await timed("commands, project folder, config root /root/.claude", () =>
  readClaudeCodeCommands(exec, { on: null, folder: WORK, foreground: claude, transcript: transcriptUnder("/root/.claude") }),
);
const second = await timed("commands, project folder, config root " + USER_CONFIG, () =>
  readClaudeCodeCommands(exec, { on: null, folder: WORK, foreground: claude, transcript: transcriptUnder(USER_CONFIG) }),
);
check(first.answer.kind === "commands", `the first read gave commands (${first.answer.kind === "commands" ? first.answer.commands.length : first.answer.reason})`);
if (first.answer.kind === "commands") {
  const byName = new Map(first.answer.commands.map((command) => [command.name, command]));
  for (const name of ["compact", "clear", "hello-there"]) check(byName.has(name), `the list holds ${name}`);
  const hello = byName.get("hello-there");
  check(hello?.description?.includes("Says hello there") === true, `hello-there has its description: ${JSON.stringify(hello?.description)}`);
  console.log(`compact: ${JSON.stringify(byName.get("compact"))}`);
  console.log(`clear: ${JSON.stringify(byName.get("clear"))}`);
  console.log(`hello-there: ${JSON.stringify(hello)}`);
  check(!byName.has("probe-user-command"), "the first config root does not list the second one's user command");
  console.log(`account: ${first.answer.email === undefined ? "no email in the answer" : "an email came back"}`);
}
check(second.answer.kind === "commands" && second.answer.commands.some((command) => command.name === "probe-user-command"), "the second config root lists its own user command");
check(first.ms < PROBE_TIMEOUT_MS && second.ms < PROBE_TIMEOUT_MS, "both answers came within the probe's timeout");

const git = await timed("files, git work tree", () => listFolderFiles(exec, { on: null, folder: WORK }));
check(git.answer.kind === "files", "the git work tree was listed");
if (git.answer.kind === "files") {
  console.log(`git work tree files: ${JSON.stringify([...git.answer.paths].sort())}, cut: ${git.answer.cut}`);
  check(git.answer.paths.includes("tracked file.txt"), "the tracked file with a space in its name is listed");
  check(git.answer.paths.includes("untracked.txt"), "the untracked file is listed");
  check(!git.answer.paths.includes("ignored.log"), "the ignored file is not listed");
  check(!git.answer.paths.some((path) => path.startsWith(".git/")), "nothing of .git is listed");
}
const plain = await timed("files, folder that is not a git work tree", () => listFolderFiles(exec, { on: null, folder: PLAIN }));
check(plain.answer.kind === "files" && JSON.stringify([...plain.answer.paths].sort()) === JSON.stringify(["a b.txt", "sub/c.txt"]), `the plain folder is listed whole and without .git: ${JSON.stringify(plain.answer.paths)}`);
const missing = await timed("files, folder that does not exist", () => listFolderFiles(exec, { on: null, folder: "/no/such/folder" }));
check(missing.answer.kind === "unknown", `a missing folder is "can't tell": ${missing.answer.reason}`);

process.exit(failures.length === 0 ? 0 : 1);
JS
}

# fixtures: the fake model server, Claude Code's config and the folders the plugin's code reads.
fixtures() {
  serve claude
  configure claude
  prepare
}

# answers: runs the plugin's code; each of its `ok` lines is a fact that held and each `FAIL` line one that did not.
answers() {
  local status=0 line
  drive > "$OUT/drive.log" 2>&1 || status=$?
  cat "$OUT/drive.log"
  echo "drive exit: $status"
  while IFS= read -r line; do
    case $line in
      "ok   "*) fact "${line#ok   }" ;;
      "FAIL "*) unmet "${line#FAIL }" "the plugin's code answered otherwise (see drive.log)" ;;
    esac
  done < "$OUT/drive.log"
  [ "$status" -eq 0 ] || grep -q '^FAIL ' "$OUT/drive.log"
}

# Whatever the stand-in saw is checked after it ends: no transcript, no model request, no `claude` left running.
no_transcript_written() {
  local transcripts
  transcripts=$({ find "$HOME/.claude/projects" "$USER_CONFIG/projects" -name '*.jsonl' 2>/dev/null || true; } | wc -l)
  echo "transcripts under the config roots' projects folders: $transcripts"
  [ "$transcripts" -eq 0 ] || { echo "$transcripts transcripts were written under the config roots' projects folders" >&2; return 1; }
}

no_model_request() {
  local requests
  requests=$(node -e 'fetch("http://127.0.0.1:8787/__mock/requests").then((r) => r.json()).then((b) => console.log((Array.isArray(b) ? b : b.requests).length))')
  echo "requests the fake model server saw: $requests"
  [ "$requests" -eq 0 ] || { echo "the fake model server saw $requests requests" >&2; return 1; }
}

no_claude_left_running() {
  if pgrep -f -- '--input-format stream-json' > /dev/null; then echo "a claude process is still running" >&2; return 1; fi
}

report_start commands-probe
setup "the fake model server, Claude Code's config and the probe's folders are ready" fixtures
unit "the plugin's code answers the commands and the folders' files as the probe expects" answers
unit "no transcript is written under either config root" no_transcript_written
unit "the fake model server is sent no request" no_model_request
unit "no claude process is left running" no_claude_left_running
echo "log: $LOG"
report_end
