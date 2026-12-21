#!/bin/bash
# Inside the container: runs Claude Code 2.1.351 headless (`claude -p`, stream-json) on a fake model server (the `midcall`
# entry of replies.json), with a scratch config root (CLAUDE_CONFIG_DIR) and a scratch folder. One prompt makes the parent
# start three sub-agents in the background in one answer, then run a slow shell command (`sleep 12`):
#   - "ended": it prints a line and ends while the parent is inside the slow command,
#   - "resumed": it prints a line and ends while the parent is inside the slow command too; the parent then loads the
#     SendMessage tool with ToolSearch, resumes it with a message and runs a second slow command (`sleep 13`), during which
#     it waits four seconds and ends again,
#   - "running": it waits five minutes, so it is still running when the proof stops Claude Code.
# Predictions, stated before the first run (the run prints what it found beside each):
#   1. A notice that arrives while the parent is inside a tool call is written as the parent's other notices are: a user
#      record whose `origin.kind` is `task-notification` and whose only text is the notice. Refuted when the record is an
#      attachment, a queued command or a user record whose content has more text than the notice.
#   2. The notice of the resumed sub-agent's second end, which also arrives inside a tool call, names the `SendMessage`
#      call in its `<tool-use-id>`.
#   3. No record names "running" in a notice.
# Claude Code is stopped (SIGKILL) once the parent answered after the second slow command and its transcript holds the
# resumed sub-agent's second notice. The proof then states, from the files the run wrote, each notice record with where it
# lies against the slow commands (inside one, between its call and its result), and prints one line per record of the
# parent's transcript. The run fails when a scenario step did not happen. The whole run's files are copied to
# /out/midcall/projects, and /out/midcall/parent.trimmed.jsonl holds the parent's transcript as a fixture of the Claude Code
# adapter keeps it: no api-request line, each attachment cut to its type unless it carries a notice (kept whole but for
# its rendered copy), long strings cut.
# usage: bash midcall-proof.sh      (run.sh midcall starts it)
# shellcheck disable=SC2329 # each check and its helpers run through unit and wait_for, which shellcheck cannot follow
set -euo pipefail
# shellcheck source=agent-env.sh disable=SC1091 # followed with shellcheck -x; the container path is not on the host
. /agents/agent-env.sh
# shellcheck source=report.sh disable=SC1091 # followed with shellcheck -x; the container path is not on the host
. /agents/report.sh
OUT=/out/midcall
LOG=$OUT/proof.log
CONFIG_ROOT=/root/midcall-config
SCRATCH=/root/midcall-work
SERVER=/root/midcall-serve.mjs
# The run takes about forty seconds; past this Claude Code is stuck, not slow.
LIMIT_MS=150000
mkdir -p "$OUT"

# prepare: a scratch config root with the provider settings only, and an empty scratch folder to run in.
prepare() {
  rm -rf "$CONFIG_ROOT" "$SCRATCH" "$OUT/projects" "$OUT/claude-stream.jsonl" "$OUT/parent.trimmed.jsonl" "$OUT/server.log"
  mkdir -p "$CONFIG_ROOT" "$SCRATCH"
  cp /agents/claude/settings.json "$CONFIG_ROOT/settings.json"
}

# serve_scenario: writes the scenario's fake server, starts it and waits until it answers. The reply to a request depends
# on which conversation sends it (the parent's or one of the helpers') and on what that conversation holds so far.
serve_scenario() {
  cat > "$SERVER" <<'JS'
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";

const FAKE_SERVER = "/opt/fake-server";
const scenario = JSON.parse(readFileSync("/agents/replies.json", "utf8")).midcall;
const { startMockLLM } = await import(pathToFileURL(createRequire(`${FAKE_SERVER}/`).resolve("mock-llm-server")).href);

const SLOW_CALL = "toolu_midcall_slow";
const SEARCH_CALL = "toolu_midcall_search";
const SEND_CALL = "toolu_midcall_send";
const SLOW_AGAIN_CALL = "toolu_midcall_slow_again";
const helperOf = (key) => scenario.helpers.find((helper) => helper.key === key);
const launchIds = scenario.helpers.map((helper) => helper.callId);

const blocksOf = (message) =>
  typeof message.content === "string" ? [{ type: "text", text: message.content }] : (message.content ?? []);
const textOf = (message) =>
  blocksOf(message)
    .filter((block) => block.type === "text")
    .map((block) => block.text)
    .join("\n");
const resultBlocks = (messages) => messages.flatMap((message) => blocksOf(message).filter((block) => block.type === "tool_result"));
const hasResult = (messages, id) => resultBlocks(messages).some((block) => block.tool_use_id === id);

// The agent id Claude Code gave a launched helper, from the launch result the parent holds for its call.
const agentIdOf = (messages, callId) =>
  /agentId: ([0-9a-f]+)/.exec(JSON.stringify(resultBlocks(messages).find((block) => block.tool_use_id === callId) ?? {}))?.[1];

// The parent's step is the furthest call whose result its conversation holds, whatever order notices arrived in.
const parentReply = (messages) => {
  if (!messages.some((message) => message.role === "assistant")) {
    return { toolCalls: scenario.helpers.map((helper) => ({ id: helper.callId, name: "Agent", arguments: helper.call })) };
  }
  if (hasResult(messages, SLOW_AGAIN_CALL)) return { text: scenario.finalText };
  if (hasResult(messages, SEND_CALL)) return { toolCalls: [{ id: SLOW_AGAIN_CALL, ...scenario.slowCommandAgain }] };
  if (hasResult(messages, SEARCH_CALL)) {
    return {
      toolCalls: [
        {
          id: SEND_CALL,
          name: "SendMessage",
          arguments: { to: agentIdOf(messages, helperOf("resumed").callId), message: scenario.resumeMessage, summary: "Report once more" },
        },
      ],
    };
  }
  if (hasResult(messages, SLOW_CALL)) return { toolCalls: [{ id: SEARCH_CALL, name: "ToolSearch", arguments: { query: "select:SendMessage" } }] };
  if (launchIds.every((id) => hasResult(messages, id))) return { toolCalls: [{ id: SLOW_CALL, ...scenario.slowCommand }] };
  return { text: scenario.launchedText };
};

// The reply of a helper's conversation, which starts with the task text its call carried: its shell call, then its final
// text; once the parent's message came, a shell call that waits and its second final text.
const helperReply = (helper, messages) => {
  const resumeAt = messages.findIndex((message) => message.role === "user" && textOf(message).includes(scenario.resumeMessage));
  if (resumeAt >= 0) {
    return resultBlocks(messages.slice(resumeAt)).length > 0 ? { text: helper.resumedFinal } : { toolCalls: [scenario.resumedShellCall] };
  }
  if (resultBlocks(messages).length > 0) return { text: helper.final };
  return { toolCalls: [helper.toolCall] };
};

const mock = await startMockLLM({ port: 8787, fallback: "ok" });
mock.on(
  (req) => req.tools.length > 0,
  (req) => {
    const messages = req.body.messages;
    const first = textOf(messages[0]);
    const helper = scenario.helpers.find((one) => one.toolCall !== undefined && first.includes(one.call.prompt));
    const isParent = first.includes(scenario.prompt);
    const reply = isParent ? parentReply(messages) : helper !== undefined ? helperReply(helper, messages) : { text: "ok" };
    const who = isParent ? "parent" : (helper?.key ?? "other");
    process.stdout.write(`request ${req.index} from ${who}: ${messages.length} messages -> ${JSON.stringify(reply).slice(0, 200)}\n`);
    return reply;
  },
);
process.stdout.write(`midcall scenario server listening on ${mock.url}\n`);
JS
  node "$SERVER" > "$OUT/server.log" 2>&1 &
  for _ in $(seq 100); do
    curl -sf "http://127.0.0.1:8787/__mock/requests" > /dev/null && return 0
    sleep 0.1
  done
  echo "the fake model server of the scenario did not start:" >&2; cat "$OUT/server.log" >&2; return 1
}

# drive: starts Claude Code, waits until the parent answered after the second slow command and holds the second notice of
# the resumed sub-agent, stops it, then reads what it wrote.
drive() {
  CONFIG_ROOT=$CONFIG_ROOT SCRATCH=$SCRATCH STREAM=$OUT/claude-stream.jsonl REPLIES=/agents/replies.json \
    TRIMMED=$OUT/parent.trimmed.jsonl LIMIT_MS=$LIMIT_MS \
    node --input-type=module - <<'JS'
import { spawn } from "node:child_process";
import { existsSync, openSync, closeSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";

const { CONFIG_ROOT, SCRATCH, STREAM, REPLIES, TRIMMED, LIMIT_MS } = process.env;
const PROJECTS = join(CONFIG_ROOT, "projects");
const SAMPLE_MS = 500;
const SETTLE_MS = 2000;
const CUT = 400;
const NOTIFICATION = "<task-notification>";
const SLOW_CALL = "toolu_midcall_slow";
const SEND_CALL = "toolu_midcall_send";
const SLOW_AGAIN_CALL = "toolu_midcall_slow_again";

const scenario = JSON.parse(readFileSync(REPLIES, "utf8")).midcall;
const helperOf = (key) => scenario.helpers.find((h) => h.key === key);
const failures = [];
const check = (ok, message) => {
  console.log(`${ok ? "ok  " : "FAIL"} ${message}`);
  if (!ok) failures.push(message);
};
const fact = (message, where) => console.log(`fact: ${message}  [${where}]`);
const finish = () => {
  console.log(failures.length === 0 ? "\nthe run found every fact" : `\n${failures.length} check(s) failed`);
  process.exit(failures.length === 0 ? 0 : 1);
};
// A check the facts after it need: when it fails the run stops there, so a fact is never stated from what was not found.
const need = (ok, message) => {
  check(ok, message);
  if (!ok) {
    console.log(`SKIP the facts and checks stated after "${message}" :: ${message}`);
    finish();
  }
};

const rel = (path) => relative(CONFIG_ROOT, path);
const walk = (dir) =>
  existsSync(dir) ? readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)])) : [];
// Rows of a JSONL file with their 1-based line numbers; a line not yet fully written is left out.
const readRows = (path) =>
  readFileSync(path, "utf8").split("\n").flatMap((text, index) => {
    if (!text.trim()) return [];
    try {
      return [{ line: index + 1, record: JSON.parse(text) }];
    } catch {
      return [];
    }
  });
const blocks = (record) => (Array.isArray(record.message?.content) ? record.message.content : []);
const tag = (text, name) => new RegExp(`<${name}>([\\s\\S]*?)</${name}>`).exec(text)?.[1];
const cut = (value, limit = 80) => (typeof value === "string" && value.length > limit ? `${value.slice(0, limit)}…[${value.length} chars]` : value);
const isParentTranscript = (path) => /^projects\/[^/]+\/[^/]+\.jsonl$/.test(rel(path));
const parentPathNow = () => walk(PROJECTS).find((p) => isParentTranscript(p));

// Where a record lies against a call: inside it when it was written after the assistant record that made the call and
// before the record that holds the call's result.
const callSpan = (rows, callId) => {
  const made = rows.find(({ record }) => record.type === "assistant" && blocks(record).some((b) => b.type === "tool_use" && b.id === callId));
  const answered = rows.find(({ record }) => record.type === "user" && blocks(record).some((b) => b.type === "tool_result" && b.tool_use_id === callId));
  return made === undefined || answered === undefined ? undefined : { from: made.line, to: answered.line };
};
// The records that carry a notice: the queue operations that name it, a user record, and an attachment of a queued command.
const carriesNotice = (record) => ["queue-operation", "user"].includes(record.type) || (record.type === "attachment" && record.attachment?.type === "queued_command");
const holdersOf = (rows) =>
  rows.flatMap(({ line, record }) => {
    const raw = JSON.stringify(record);
    if (!carriesNotice(record) || !raw.includes(NOTIFICATION)) return [];
    const text = [record.message?.content, record.attachment?.prompt, record.content, record.attachment?.content, record.attachment?.text]
      .flatMap((value) => (typeof value === "string" ? [value] : Array.isArray(value) ? value.map((part) => part?.text ?? "") : []))
      .find((value) => value.includes(NOTIFICATION));
    return [{ line, record, notice: text ?? raw.slice(raw.indexOf(NOTIFICATION)), taskId: tag(raw, "task-id")?.slice(0, 40), callId: tag(raw, "tool-use-id"), status: tag(raw, "status") }];
  });
// Whether the parent answered after the second slow command and its transcript holds the notice that names the call that resumed.
const finished = (rows) => {
  const span = callSpan(rows, SLOW_AGAIN_CALL);
  if (span === undefined) return false;
  const named = holdersOf(rows).some((holder) => holder.callId === SEND_CALL);
  return named && rows.some(({ line, record }) => line > span.to && record.type === "assistant" && record.message?.stop_reason === "end_turn");
};

// Claude Code on the scenario's prompt. Each shell command the helpers and the parent run, the SendMessage call and the
// ToolSearch call that loads it are allowed by an exact rule, since a headless run has nobody to ask.
const commands = [...scenario.helpers.map((h) => h.toolCall), scenario.slowCommand, scenario.slowCommandAgain, scenario.resumedShellCall];
const allowed = [...commands.map((call) => `Bash(${call.arguments.command})`), "SendMessage", "ToolSearch"];
const stream = openSync(STREAM, "w");
const started = Date.now();
const child = spawn("claude", ["-p", scenario.prompt, "--output-format", "stream-json", "--verbose", "--allowedTools", ...allowed], {
  cwd: SCRATCH,
  env: { ...process.env, CLAUDE_CONFIG_DIR: CONFIG_ROOT },
  stdio: ["ignore", stream, "pipe"],
});
let stderr = "";
child.stderr.on("data", (chunk) => (stderr += chunk));
let exited = false;
child.on("close", () => (exited = true));

let doneAt;
let reason = "claude exited by itself";
const waiting = new Promise((resolve) => {
  const timer = setInterval(() => {
    const path = parentPathNow();
    if (path && doneAt === undefined && finished(readRows(path))) {
      doneAt = Date.now();
      console.log(`t+${((doneAt - started) / 1000).toFixed(1)}s: the parent answered after the second slow command and holds the second notice of "resumed"`);
    }
    const timedOut = Date.now() - started > Number(LIMIT_MS);
    if (exited || timedOut || (doneAt !== undefined && Date.now() - doneAt >= SETTLE_MS)) {
      clearInterval(timer);
      if (!exited) {
        reason = timedOut ? "the limit passed" : "the run stopped it once the scenario was over";
        child.kill("SIGKILL");
      }
      resolve();
    }
  }, SAMPLE_MS);
});
await waiting;
await new Promise((resolve) => (exited ? resolve() : child.on("close", resolve)));
closeSync(stream);
console.log(`claude stopped at t+${((Date.now() - started) / 1000).toFixed(1)}s: ${reason}${stderr.trim() ? `; stderr: ${stderr.trim().slice(0, 300)}` : ""}`);
check(doneAt !== undefined, "the scenario ran to its end before Claude Code was stopped");

const files = walk(PROJECTS);
console.log(`files under ${rel(PROJECTS)} after the run:`);
for (const path of files) console.log(`  ${rel(path)}`);
const parentPath = parentPathNow();
need(parentPath !== undefined, `the parent's transcript was written as ${rel(PROJECTS)}/<folder>/<session id>.jsonl`);
const rows = readRows(parentPath);
const summary = ({ record }) => {
  if (record.type === "queue-operation") return `${record.operation} ${JSON.stringify(cut(String(record.content ?? ""), 60))}`;
  if (record.type === "attachment") return `${record.attachment?.type}${record.attachment?.commandMode ? ` ${record.attachment.commandMode}` : ""}`;
  if (record.type === "user" || record.type === "assistant") {
    const parts = typeof record.message?.content === "string" ? [{ type: "text", text: record.message.content }] : blocks(record);
    return parts.map((b) => (b.type === "tool_use" ? `tool_use ${b.name} ${b.id}` : b.type === "tool_result" ? `tool_result ${b.tool_use_id}` : JSON.stringify(cut(b.text ?? "", 60)))).join(" | ");
  }
  return "";
};
console.log(`\nthe parent's transcript ${rel(parentPath)}, one line per record:`);
for (const row of rows) console.log(`  ${String(row.line).padStart(3)} ${row.record.type}${row.record.isSidechain ? " (sidechain)" : ""} ${summary(row)}`);

const slow = callSpan(rows, SLOW_CALL);
const slowAgain = callSpan(rows, SLOW_AGAIN_CALL);
need(slow !== undefined && slowAgain !== undefined, "the parent made both slow calls and holds a result for each");
const insideOf = (line) => (line > slow.from && line < slow.to ? "inside the first slow call" : line > slowAgain.from && line < slowAgain.to ? "inside the second slow call" : "outside both slow calls");

console.log("\n== every record that holds a task notice");
const holders = holdersOf(rows);
for (const holder of holders) {
  const { record } = holder;
  const kind = record.type === "attachment" ? `attachment ${record.attachment?.type} commandMode ${record.attachment?.commandMode}` : record.type === "queue-operation" ? `queue-operation ${record.operation}` : `${record.type}, origin ${JSON.stringify(record.origin)}, content ${typeof record.message?.content === "string" ? "a string" : `${blocks(record).length} blocks`}`;
  fact(`${kind}: task ${holder.taskId}, call ${holder.callId ?? "none"}, status ${holder.status}; ${insideOf(holder.line)}`, `${rel(parentPath)}:${holder.line}`);
}

console.log("\n== where each sub-agent's notice lies");
const agentIds = new Map();
for (const helper of scenario.helpers) {
  const launch = rows.find(({ record }) => record.type === "user" && blocks(record).some((b) => b.type === "tool_result" && b.tool_use_id === helper.callId));
  agentIds.set(helper.key, launch?.record.toolUseResult?.agentId);
  need(typeof agentIds.get(helper.key) === "string", `the launch result of "${helper.key}" names an agent id`);
}
const noticesOf = (key) => holders.filter((holder) => JSON.stringify(holder.record).includes(`<task-id>${agentIds.get(key)}</task-id>`));
const delivered = (key) => noticesOf(key).filter(({ record }) => record.type !== "queue-operation");
// A notice arrives when its queue operation is written; it is delivered by the record that follows the tool result.
const arrivals = (key) => noticesOf(key).filter(({ record }) => record.type === "queue-operation" && record.operation === "enqueue");
const endedArrivals = arrivals("ended");
const resumedArrivals = arrivals("resumed");
need(endedArrivals.length === 1 && resumedArrivals.length === 2, `"ended" has one notice arrive and "resumed" two (${endedArrivals.length} and ${resumedArrivals.length} found)`);
check(insideOf(endedArrivals[0].line) === "inside the first slow call", `the notice of "ended" arrived ${insideOf(endedArrivals[0].line)}`);
check(insideOf(resumedArrivals[0].line) === "inside the first slow call", `the first notice of "resumed" arrived ${insideOf(resumedArrivals[0].line)}`);
check(insideOf(resumedArrivals[1].line) === "inside the second slow call", `the second notice of "resumed" arrived ${insideOf(resumedArrivals[1].line)}`);
check(resumedArrivals[0].callId === helperOf("resumed").callId && resumedArrivals[1].callId === SEND_CALL, "the first notice of \"resumed\" names its Agent call and the second names the SendMessage call");
const userNotice = (holder) => holder.record.type === "user" && holder.record.origin?.kind === "task-notification" && typeof holder.record.message?.content === "string" && holder.record.message.content.startsWith(NOTIFICATION);
const deliveredOf = (key) => delivered(key).map((holder) => (userNotice(holder) ? "a user record of origin task-notification" : `${holder.record.type} ${holder.record.attachment?.type ?? ""} ${holder.record.attachment?.commandMode ?? ""}`.trim()));
fact(`the notices that arrived inside a slow call were delivered as: "ended" ${JSON.stringify(deliveredOf("ended"))}; "resumed" ${JSON.stringify(deliveredOf("resumed"))}`, rel(parentPath));
check(delivered("ended").length === 1 && delivered("resumed").length === 2, "each notice that arrived is delivered by one record");
const runningNames = holders.filter((holder) => JSON.stringify(holder.record).includes(agentIds.get("running")) || holder.callId === helperOf("running").callId);
check(runningNames.length === 0, "no notice, queued or delivered, names the running sub-agent's agent id or its call");

// The parent's transcript as the fixture keeps it: an attachment that carries a notice is kept whole.
const trimmed = rows
  .filter(({ record }) => !String(record.type).startsWith("api-request"))
  .map(({ record }) => {
    const copy = record.attachment && !carriesNotice(record) ? { ...record, attachment: { type: record.attachment.type } } : record;
    // What Claude Code rendered for the model beside a notice repeats the notice; the adapter reads the notice itself.
    delete copy.rendered;
    delete copy.renderedInHumanTurn;
    return JSON.stringify(cutLong(copy));
  });
function cutLong(value) {
  if (typeof value === "string") return value.includes(NOTIFICATION) || value.length <= CUT ? value : `${value.slice(0, CUT)}…[${value.length} chars]`;
  if (Array.isArray(value)) return value.map(cutLong);
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, cutLong(v)]));
  return value;
}
writeFileSync(TRIMMED, `${trimmed.join("\n")}\n`);
console.log(`\nthe parent's transcript as the fixture keeps it: ${trimmed.length} of ${rows.length} lines, in ${TRIMMED}`);
finish();
JS
}

scenario_ready() {
  prepare
  serve_scenario
}

# findings: the scenario's run; each `ok` and `fact` line it prints is a fact that held, each `FAIL` line one that did not.
findings() {
  local status=0
  drive 2>&1 | tee "$OUT/drive.log" || status=${PIPESTATUS[0]}
  mkdir -p "$OUT/projects"
  cp -a "$CONFIG_ROOT/projects/." "$OUT/projects/" 2>/dev/null || true
  # The run stops Claude Code while a helper still waits: stop that helper's shell too.
  pkill -f 'sleep 300' 2>/dev/null || true
  echo "drive exit: $status"
  report_node_checks "$OUT/drive.log" "$status"
}

exec > >(tee "$LOG") 2>&1
report_start midcall
setup "the scratch config root and the scenario's fake server are ready" scenario_ready
unit "the parent's transcript holds each notice as the predictions say, with where it lies against the slow commands" findings
echo "log: $LOG"
report_end
