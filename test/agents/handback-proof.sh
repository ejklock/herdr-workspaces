#!/bin/bash
# Inside the container: runs Claude Code 2.1.351 headless (`claude -p`, stream-json) on the fake model server of
# handback-capture/ (scenario.json), with a scratch config root (CLAUDE_CONFIG_DIR) and a scratch folder. One prompt
# makes the parent start four sub-agents in the background in one answer:
#   - "resumed": it prints a line and ends; when its notice arrives the parent loads the SendMessage tool with ToolSearch
#     and sends it a message, which makes Claude Code resume it; it answers and ends again,
#   - "ordinary": it waits twenty seconds and ends with an ordinary notice,
#   - "running": it waits five minutes, so it is still running when the proof stops Claude Code,
#   - "refused": an Agent call of a sub-agent type that does not exist, which Claude Code answers with an error result.
# Claude Code is stopped (SIGKILL) once the parent has answered the last of the three notices, while "running" still
# sleeps. The proof then states, from the files the run wrote, each fact with the file and line it comes from:
#   - the tools the fake server received (SendMessage must be among the deferred ones, ToolSearch among the loaded ones),
#   - for each launched sub-agent the launch record: the parent's tool result with the agent id Claude Code gave it,
#   - the first notice of "resumed" (its `<task-id>`, and the `<tool-use-id>` of the Agent call that started it),
#   - the SendMessage call that resumed it and its tool result,
#   - the second notice of "resumed": its `<task-id>` and the `<tool-use-id>` of the SendMessage call,
#   - the ordinary notice of "ordinary",
#   - that no notice names "running" (its agent id or its call) and that its files say it still runs,
#   - the error result of the refused call, with no agent id and no sub-agent file,
# and prints one line per record of the parent's transcript. The run fails when a fact above is not found. The whole run's
# files are copied to /out/handback/projects, and /out/handback/parent.trimmed.jsonl holds the parent's transcript as the
# hand-back fixture of the agents plugin keeps it: no api-request line, each attachment cut to its type, long strings cut.
# usage: bash handback-proof.sh      (run.sh handback starts it)
# shellcheck disable=SC2329 # each check and its helpers run through unit and wait_for, which shellcheck cannot follow
set -euo pipefail
# shellcheck source=agent-env.sh disable=SC1091 # followed with shellcheck -x; the container path is not on the host
. /agents/agent-env.sh
# shellcheck source=report.sh disable=SC1091 # followed with shellcheck -x; the container path is not on the host
. /agents/report.sh
OUT=/out/handback
LOG=$OUT/proof.log
CONFIG_ROOT=/root/handback-config
SCRATCH=/root/handback-work
# The run takes about thirty seconds; past this Claude Code is stuck, not slow.
LIMIT_MS=150000
mkdir -p "$OUT"

# prepare: a scratch config root with the provider settings only, and an empty scratch folder to run in.
prepare() {
  rm -rf "$CONFIG_ROOT" "$SCRATCH" "$OUT/projects" "$OUT/claude-stream.jsonl" "$OUT/parent.trimmed.jsonl" "$OUT/server.log"
  mkdir -p "$CONFIG_ROOT" "$SCRATCH"
  cp /agents/claude/settings.json "$CONFIG_ROOT/settings.json"
}

# serve_scenario: starts the scenario's fake server and waits until it answers.
serve_scenario() {
  node /agents/handback-capture/serve.mjs > "$OUT/server.log" 2>&1 &
  for _ in $(seq 100); do
    curl -sf "http://127.0.0.1:8787/__mock/requests" > /dev/null && return 0
    sleep 0.1
  done
  echo "the fake model server of the scenario did not start:" >&2; cat "$OUT/server.log" >&2; return 1
}

# drive: starts Claude Code, waits until the parent answered the last notice, stops it, then reads what it wrote.
drive() {
  CONFIG_ROOT=$CONFIG_ROOT SCRATCH=$SCRATCH STREAM=$OUT/claude-stream.jsonl SCENARIO=/agents/handback-capture/scenario.json \
    TRIMMED=$OUT/parent.trimmed.jsonl LIMIT_MS=$LIMIT_MS \
    node --input-type=module - <<'JS'
import { spawn } from "node:child_process";
import { existsSync, openSync, closeSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { basename, dirname, join, relative } from "node:path";

const { CONFIG_ROOT, SCRATCH, STREAM, SCENARIO, TRIMMED, LIMIT_MS } = process.env;
const PROJECTS = join(CONFIG_ROOT, "projects");
const SAMPLE_MS = 500;
const SETTLE_MS = 2000;
const CUT = 400;
const NOTIFICATION = "<task-notification>";
const SEND_CALL = "toolu_handback_send";

const scenario = JSON.parse(readFileSync(SCENARIO, "utf8"));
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
const at = (path, line) => `${rel(path)}:${line}`;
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
const readJson = (path) => {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return null;
  }
};
const blocks = (record) => (Array.isArray(record.message?.content) ? record.message.content : []);
const textOf = (record) => (typeof record.message?.content === "string" ? record.message.content : blocks(record).filter((b) => b.type === "text").map((b) => b.text).join("\n"));
const resultText = (block) => (typeof block.content === "string" ? block.content : (Array.isArray(block.content) ? block.content.map((b) => b.text ?? "").join("\n") : ""));
const tag = (text, name) => new RegExp(`<${name}>([\\s\\S]*?)</${name}>`).exec(text)?.[1];
const cut = (value, limit = 80) => {
  if (typeof value === "string") return value.length > limit ? `${value.slice(0, limit)}…[${value.length} chars]` : value;
  if (Array.isArray(value)) return value.map((v) => cut(v, limit));
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, cut(v, limit)]));
  return value;
};

const isParentTranscript = (path) => /^projects\/[^/]+\/[^/]+\.jsonl$/.test(rel(path));
const parentPathNow = () => walk(PROJECTS).find((p) => isParentTranscript(p));
// The user records that carry a task notice, with what they name.
const noticesOf = (rows) =>
  rows.flatMap(({ line, record }) => {
    const text = record.type === "user" ? textOf(record) : "";
    return text.startsWith(NOTIFICATION) ? [{ line, record, text, taskId: tag(text, "task-id"), callId: tag(text, "tool-use-id"), status: tag(text, "status") }] : [];
  });
// Whether the parent answered the last of the three notices the scenario waits for: the first notice of "resumed", the
// notice of the call that resumed it, and the notice of "ordinary", then an assistant record that ends a turn.
const answeredAll = (rows) => {
  const notices = noticesOf(rows);
  const wanted = [helperOf("resumed").callId, SEND_CALL, helperOf("ordinary").callId];
  const lines = wanted.map((id) => notices.find((n) => n.callId === id)?.line);
  if (lines.some((line) => line === undefined)) return false;
  const last = Math.max(...lines);
  return rows.some(({ line, record }) => line > last && record.type === "assistant" && record.message?.stop_reason === "end_turn");
};

// Claude Code on the scenario's prompt. Each shell command the helpers run, the SendMessage call and the ToolSearch call that
// loads it are allowed by an exact rule, since a headless run has nobody to ask.
const allowed = [...scenario.helpers.filter((h) => h.toolCall).map((h) => `Bash(${h.toolCall.arguments.command})`), "SendMessage", "ToolSearch"];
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

let answeredAt;
let reason = "claude exited by itself";
const waiting = new Promise((resolve) => {
  const timer = setInterval(() => {
    const path = parentPathNow();
    if (path && answeredAt === undefined && answeredAll(readRows(path))) {
      answeredAt = Date.now();
      console.log(`t+${((answeredAt - started) / 1000).toFixed(1)}s: the parent answered the last of the three notices`);
    }
    const timedOut = Date.now() - started > Number(LIMIT_MS);
    if (exited || timedOut || (answeredAt !== undefined && Date.now() - answeredAt >= SETTLE_MS)) {
      clearInterval(timer);
      if (!exited) {
        reason = timedOut ? "the limit passed" : "the run stopped it after the parent answered the last notice";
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
check(answeredAt !== undefined, "the parent answered the notices of both helpers that end before Claude Code was stopped");

// What the fake server received.
const received = await fetch("http://127.0.0.1:8787/__mock/requests").then((response) => response.json());
const requests = Array.isArray(received) ? received : received.requests;
const first = requests.find((r) => r.messages.some((m) => m.role === "user" && String(m.content).includes(scenario.prompt)));
need(first !== undefined, "the fake server received the parent's first request");
fact(`the tools of the parent's first request (${first.tools.length}) are ${JSON.stringify(first.tools)}`, "fake server request 1, body.tools");
const deferred = first.body.messages.map((m) => JSON.stringify(m.content)).join("").includes("SendMessage");
check(first.tools.includes("ToolSearch") && !first.tools.includes("SendMessage") && deferred, "SendMessage is not among the tools of the first request and ToolSearch, which loads it, is");

const files = walk(PROJECTS);
console.log(`files under ${rel(PROJECTS)} after the run:`);
for (const path of files) console.log(`  ${rel(path)}`);
const parentPath = parentPathNow();
need(parentPath !== undefined, `the parent's transcript was written as ${rel(PROJECTS)}/<folder>/<session id>.jsonl`);
const parentRows = readRows(parentPath);
const summary = ({ record }) => {
  if (record.type === "queue-operation") return `${record.operation} ${JSON.stringify(cut(String(record.content ?? ""), 60))}`;
  if (record.type === "user" || record.type === "assistant") {
    const parts = typeof record.message?.content === "string" ? [{ type: "text", text: record.message.content }] : blocks(record);
    return parts.map((b) => (b.type === "tool_use" ? `tool_use ${b.name} ${b.id}` : b.type === "tool_result" ? `tool_result ${b.tool_use_id}${b.is_error ? " (error)" : ""}` : JSON.stringify(cut(b.text ?? "", 60)))).join(" | ") + (record.message?.stop_reason ? ` [${record.message.stop_reason}]` : "");
  }
  return "";
};
console.log(`\nthe parent's transcript ${rel(parentPath)}, one line per record:`);
for (const row of parentRows) console.log(`  ${String(row.line).padStart(3)} ${row.record.type}${row.record.isSidechain ? " (sidechain)" : ""} ${summary(row)}`);

// The launch records: each Agent call and its tool result.
const callOf = (callId) => parentRows.find(({ record }) => record.type === "assistant" && blocks(record).some((b) => b.type === "tool_use" && b.id === callId));
const answerOf = (callId) => {
  const row = parentRows.find(({ record }) => record.type === "user" && blocks(record).some((b) => b.type === "tool_result" && b.tool_use_id === callId));
  return row === undefined ? undefined : { ...row, block: blocks(row.record).find((b) => b.type === "tool_result" && b.tool_use_id === callId) };
};
const agentIds = new Map();
console.log("\n== the launch records");
for (const helper of scenario.helpers) {
  const call = callOf(helper.callId);
  const answer = answerOf(helper.callId);
  need(call !== undefined && answer !== undefined, `the parent holds the Agent call ${helper.callId} (${helper.key}) and a tool result for it`);
  const result = answer.record.toolUseResult;
  if (helper.key === "refused") continue;
  agentIds.set(helper.key, result?.agentId);
  fact(`the launch of "${helper.key}": the call ${helper.callId} and its tool result, whose toolUseResult has status ${result?.status} and agentId ${result?.agentId}`, `${at(parentPath, call.line)}, ${at(parentPath, answer.line)}`);
  check(typeof result?.agentId === "string" && result.agentId !== "" && result.status === "async_launched", `the tool result of "${helper.key}" names an agent id and says async_launched`);
}

const notices = noticesOf(parentRows);
const noticeFact = (label, n) =>
  fact(`${label}: a user record whose text starts with the notice, with task-id ${n.taskId}, tool-use-id ${n.callId ?? "none"}, status ${n.status}, result ${JSON.stringify(cut(tag(n.text, "result") ?? "", 80))}`, at(parentPath, n.line));

console.log("\n== the sub-agent that ends, is resumed and ends again");
const resumedId = agentIds.get("resumed");
const resumedNotices = notices.filter((n) => n.taskId === resumedId);
need(resumedNotices.length === 2, `two notices name the agent id of "resumed" (${resumedNotices.length} found)`);
const [firstNotice, secondNotice] = resumedNotices;
noticeFact("its first notice", firstNotice);
check(firstNotice.callId === helperOf("resumed").callId && firstNotice.status === "completed", "its first notice names the Agent call that started it and says completed");
const sendCall = callOf(SEND_CALL);
need(sendCall !== undefined, "the parent holds the SendMessage call");
const send = blocks(sendCall.record).find((b) => b.id === SEND_CALL);
fact(`the parent calls ${send.name} with input ${JSON.stringify(send.input)}`, at(parentPath, sendCall.line));
check(send.name === "SendMessage" && send.input.to === resumedId, "the SendMessage call is addressed to the agent id of \"resumed\"");
const sendAnswer = answerOf(SEND_CALL);
need(sendAnswer !== undefined, "the SendMessage call has a tool result");
fact(`the SendMessage call's tool result is ${sendAnswer.block.is_error ? "an error" : "not an error"}: ${JSON.stringify(cut(resultText(sendAnswer.block), 200))}; toolUseResult ${JSON.stringify(cut(sendAnswer.record.toolUseResult ?? null, 80))}`, at(parentPath, sendAnswer.line));
check(sendAnswer.block.is_error !== true, "the SendMessage call's tool result is not an error");
noticeFact("its second notice", secondNotice);
fact(`the second notice's tool-use-id ${secondNotice.callId} is ${secondNotice.callId === SEND_CALL ? "the id of the SendMessage call" : "not the id of the SendMessage call"} and ${secondNotice.callId === helperOf("resumed").callId ? "is" : "is not"} the id of the Agent call that started the sub-agent`, `${at(parentPath, secondNotice.line)}, ${at(parentPath, sendCall.line)}`);
check(secondNotice.callId === SEND_CALL && secondNotice.status === "completed" && secondNotice.line > sendAnswer.line, "its second notice follows the SendMessage call, names that call's id and says completed");

console.log("\n== the sub-agent that ends with an ordinary notice");
const ordinaryId = agentIds.get("ordinary");
const ordinaryNotices = notices.filter((n) => n.taskId === ordinaryId);
need(ordinaryNotices.length === 1, `one notice names the agent id of "ordinary" (${ordinaryNotices.length} found)`);
noticeFact("its notice", ordinaryNotices[0]);
check(ordinaryNotices[0].callId === helperOf("ordinary").callId && ordinaryNotices[0].status === "completed", "its notice names the Agent call that started it and says completed");

console.log("\n== the sub-agent still running when Claude Code was stopped");
const runningId = agentIds.get("running");
const runningCall = helperOf("running").callId;
const naming = parentRows.filter(({ record }) => JSON.stringify(record).includes(runningId) || (JSON.stringify(record).includes(NOTIFICATION) && JSON.stringify(record).includes(runningCall)));
const namingKinds = naming.map(({ line, record }) => `${line}:${record.type}`);
fact(`the records of the parent's transcript that name its agent id ${runningId} are ${JSON.stringify(namingKinds)}: its launch tool result, and no record that holds a notice for it`, `${at(parentPath, 1)}-${parentRows.at(-1).line}`);
check(naming.every(({ record }) => !textOf(record).startsWith(NOTIFICATION) && record.operation === undefined), "no notice, queued or delivered, names the running sub-agent's agent id or its call");
const runningMeta = files.find((p) => p.endsWith(".meta.json") && readJson(p)?.toolUseId === runningCall);
need(runningMeta !== undefined, "a meta file names the running sub-agent's call");
const runningRows = readRows(runningMeta.replace(/\.meta\.json$/, ".jsonl"));
const lastRunning = runningRows.at(-1);
fact(`its meta file is ${JSON.stringify(readJson(runningMeta))}: no finished key; its transcript's last record is ${lastRunning.record.type} ${JSON.stringify(cut(summary(lastRunning), 80))}`, `${rel(runningMeta)}, ${at(runningMeta.replace(/\.meta\.json$/, ".jsonl"), lastRunning.line)}`);
check(readJson(runningMeta).finished === undefined && lastRunning.record.type === "assistant" && blocks(lastRunning.record).some((b) => b.type === "tool_use"), "its meta file has no finished key and its transcript ends at its open tool call");

console.log("\n== the Agent call refused before it launched");
const refusedCall = helperOf("refused").callId;
const refused = answerOf(refusedCall);
fact(`the tool result of the call ${refusedCall} is_error ${refused.block.is_error}: ${JSON.stringify(cut(resultText(refused.block), 200))}; its record's toolUseResult is ${JSON.stringify(cut(refused.record.toolUseResult ?? null, 80))}`, at(parentPath, refused.line));
check(refused.block.is_error === true && typeof refused.record.toolUseResult?.agentId !== "string", "the refused call's tool result is an error with no agent id");
check(!files.some((p) => p.endsWith(".meta.json") && readJson(p)?.toolUseId === refusedCall), "no sub-agent file was written for the refused call");
check(!parentRows.some(({ record }) => noticesOf([{ line: 0, record }]).some((n) => n.callId === refusedCall)), "no notice names the refused call");

// The files of the resumed sub-agent: what resuming added.
console.log("\n== what resuming wrote to the sub-agent's own transcript");
const resumedMeta = files.find((p) => p.endsWith(".meta.json") && readJson(p)?.toolUseId === helperOf("resumed").callId);
need(resumedMeta !== undefined, "a meta file names the resumed sub-agent's call");
const resumedPath = resumedMeta.replace(/\.meta\.json$/, ".jsonl");
const resumedRows = readRows(resumedPath);
const answers = resumedRows.filter(({ record }) => record.type === "assistant" && record.message?.stop_reason === "end_turn");
fact(`its meta file is ${JSON.stringify(readJson(resumedMeta))}; its transcript holds ${resumedRows.length} records and ${answers.length} answers that end a turn: ${JSON.stringify(answers.map(({ record }) => textOf(record)))}`, `${rel(resumedMeta)}, ${at(resumedPath, 1)}-${resumedRows.at(-1).line}`);
check(answers.length === 2 && textOf(answers[0].record) === helperOf("resumed").final && textOf(answers[1].record) === helperOf("resumed").resumedFinal, "its transcript holds its first answer and then the answer to the message");

// The parent's transcript as the fixture keeps it.
const trimmed = parentRows
  .filter(({ record }) => !String(record.type).startsWith("api-request"))
  .map(({ record }) => {
    const copy = record.attachment ? { ...record, attachment: { type: record.attachment.type } } : record;
    if (copy.rendered) delete copy.rendered;
    return JSON.stringify(cutLong(copy));
  });
function cutLong(value) {
  if (typeof value === "string") return value.startsWith(NOTIFICATION) || value.length <= CUT ? value : `${value.slice(0, CUT)}…[${value.length} chars]`;
  if (Array.isArray(value)) return value.map(cutLong);
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, cutLong(v)]));
  return value;
}
writeFileSync(TRIMMED, `${trimmed.join("\n")}\n`);
console.log(`\nthe parent's transcript as the fixture keeps it: ${trimmed.length} of ${parentRows.length} lines, in ${TRIMMED}`);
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
report_start handback
setup "the scratch config root and the scenario's fake server are ready" scenario_ready
unit "the parent's transcript holds what each sub-agent's notices and files say" findings
echo "log: $LOG"
report_end
