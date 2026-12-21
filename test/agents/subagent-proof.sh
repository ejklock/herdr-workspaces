#!/bin/bash
# Inside the container: runs Claude Code 2.1.351 headless (`claude -p`, stream-json) on the fake model server with a
# prompt that makes it start three sub-agents in one answer: a quick one and one whose shell command sleeps ten seconds,
# both waited for, and one that sleeps sixty seconds in the background (`run_in_background: true`),
# with a scratch config root (CLAUDE_CONFIG_DIR) and a scratch folder. While the turn runs it lists every file under
# the config root's projects folder with its size twice a second, and reads the parent's transcript, each sub-agent
# file and its meta file at each sample. After the turn it states, from the files the run wrote and the requests the
# fake server received, each fact with the file and line it comes from (a sampled value with its sample number, a meta
# file with the file alone):
#   - the tools the fake server received, the inputs of the sub-agent tool and what its schema says of
#     `run_in_background`,
#   - the path of each sub-agent's transcript relative to the config root (or "none written" and what was searched),
#   - the field of the parent's transcript that names each sub-agent and the field of the sub-agent's files that
#     names the parent, and how many records of the parent's transcript are marked as a sub-agent's,
#   - the task text, description and sub-agent type as written in the parent and in the sub-agent's files,
#   - whether the slow sub-agent's file existed and grew while it ran (the samples taken in that time), the tool it
#     had open, and what marks the sub-agent finished,
#   - whether the sub-agents' files were written at once,
#   - the session id relations,
#   - what the parent's transcript held at each sample while the waited-for sub-agent ran,
#   - for the background sub-agent: where its files are and how its meta file differs, what the parent's tool result
#     for it says and when it came, whether the parent's first turn ended before the sub-agent did, the record that
#     tells the parent it finished and the parent's turn that answers it, and the output file the tool result names,
# and prints the first two records of the slow sub-agent's file with every string over 80 characters cut.
# The run fails when a fact above is not found, that is when
#   - Claude Code does not exit 0 or one of its results is an error or not the parent's final text,
#   - the fake server's tools hold no Agent tool or hold a Task one, or its schema has no run_in_background input
#     whose description says agents run in the background by default,
#   - the parent's transcript is missing its prompt record, holds a record marked as a sub-agent's, or does not hold one
#     Agent tool call per sub-agent, each answered by a tool result,
#   - a sub-agent's transcript or meta file was not written under the config root's projects folder,
#   - a sub-agent's files disagree with the parent on the call's id, task text, description, type, agent id or session,
#     or its last answer is not the canned one, or its meta file does not say finished at the end,
#   - fewer than two samples fall in the time the waited-for sub-agent ran, or the parent's transcript holds that
#     sub-agent's tool result in one of them,
#   - the background sub-agent is not still running when the parent's first turn ends, or the parent holds no
#     notification record naming its tool call after it, or no parent turn answers it.
# The whole run's files are copied to /out/subagents/projects.
# usage: bash subagent-proof.sh      (run.sh subagents starts it)
# shellcheck disable=SC2329 # each check and its helpers run through unit and wait_for, which shellcheck cannot follow
set -euo pipefail
# shellcheck source=agent-env.sh disable=SC1091 # followed with shellcheck -x; the container path is not on the host
. /agents/agent-env.sh
# shellcheck source=report.sh disable=SC1091 # followed with shellcheck -x; the container path is not on the host
. /agents/report.sh
OUT=/out/subagents
LOG=$OUT/proof.log
CONFIG_ROOT=/root/subagent-config
SCRATCH=/root/subagent-work
# The run takes about sixty-five seconds (the background sub-agent sleeps sixty, and Claude Code waits for it); past
# this Claude Code is stuck, not slow.
LIMIT_MS=120000
mkdir -p "$OUT"

# prepare: a scratch config root with the provider settings only, and an empty scratch folder to run in.
prepare() {
  rm -rf "$CONFIG_ROOT" "$SCRATCH" "$OUT/projects" "$OUT/claude-stream.jsonl"
  mkdir -p "$CONFIG_ROOT" "$SCRATCH"
  cp /agents/claude/settings.json "$CONFIG_ROOT/settings.json"
}

# drive: starts Claude Code, samples the projects folder while it runs, then reads what it wrote.
drive() {
  CONFIG_ROOT=$CONFIG_ROOT SCRATCH=$SCRATCH STREAM=$OUT/claude-stream.jsonl REPLIES=/agents/replies.json LIMIT_MS=$LIMIT_MS \
    node --input-type=module - <<'JS'
import { spawn } from "node:child_process";
import { existsSync, openSync, closeSync, lstatSync, readFileSync, readdirSync, readlinkSync, statSync } from "node:fs";
import { basename, dirname, join, relative } from "node:path";

const { CONFIG_ROOT, SCRATCH, STREAM, REPLIES, LIMIT_MS } = process.env;
const PROJECTS = join(CONFIG_ROOT, "projects");
const SAMPLE_MS = 500;
const CUT = 80;

const replies = JSON.parse(readFileSync(REPLIES, "utf8"));
const turn = replies.subagents;
const helpers = turn.claude.agents;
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
const readJson = (path) => {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return null;
  }
};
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
const textOf = (record) => (typeof record.message?.content === "string" ? record.message.content : blocks(record).filter((b) => b.type === "text").map((b) => b.text).join("\n"));
// The last tool call that has no tool result yet: the tool the agent is running right now.
const openTool = (rows) => {
  const answered = new Set(rows.flatMap(({ record }) => blocks(record).filter((b) => b.type === "tool_result").map((b) => b.tool_use_id)));
  const open = rows.flatMap(({ record }) => blocks(record).filter((b) => b.type === "tool_use" && !answered.has(b.id))).at(-1);
  return open ? `${open.name} ${JSON.stringify(open.input.command ?? open.input)}` : null;
};
const cut = (value) => {
  if (typeof value === "string") return value.length > CUT ? `${value.slice(0, CUT)}…[${value.length} chars]` : value;
  if (Array.isArray(value)) return value.map(cut);
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, cut(v)]));
  return value;
};

const isParentTranscript = (path) => /^projects\/[^/]+\/[^/]+\.jsonl$/.test(rel(path));
const NOTIFICATION = "<task-notification>";
// What the parent's transcript holds: the line of each Agent call and of its tool result, the line of the first
// notification record, the lines of the records that end a turn, and the output file a tool result names.
const parentState = (path) => {
  const rows = readRows(path);
  const uses = new Map();
  const results = new Map();
  for (const { line, record } of rows) {
    if (record.type === "assistant") for (const b of blocks(record)) if (b.type === "tool_use" && b.name === "Agent") uses.set(b.id, line);
    if (record.type === "user") for (const b of blocks(record)) if (b.type === "tool_result") results.set(b.tool_use_id, line);
  }
  return {
    lines: rows.length,
    uses,
    results,
    notification: rows.find(({ record }) => record.type === "queue-operation" && String(record.content).includes(NOTIFICATION))?.line,
    turnEnds: rows.filter(({ record }) => record.type === "assistant" && record.message?.stop_reason === "end_turn").map((r) => r.line),
    outputFile: rows.map((r) => r.record.toolUseResult?.outputFile).find(Boolean),
  };
};
const describeFile = (path) => {
  try {
    const entry = lstatSync(path);
    return entry.isSymbolicLink() ? `a symlink to ${readlinkSync(path)}` : `a file of ${entry.size} bytes`;
  } catch {
    return "absent";
  }
};

// One sample: every file under the projects folder with its size, for a sub-agent's file its line count and open tool,
// for a meta file its `finished` value, and what the parent's transcript holds.
const snapshot = () => {
  const files = [];
  let parent;
  for (const path of walk(PROJECTS)) {
    try {
      const entry = { path: rel(path), size: statSync(path).size };
      if (path.includes("/subagents/") && path.endsWith(".jsonl")) {
        const rows = readRows(path);
        entry.lines = rows.length;
        entry.openTool = openTool(rows);
      }
      if (path.endsWith(".meta.json")) entry.finished = readJson(path)?.finished;
      if (isParentTranscript(path)) parent = parentState(path);
      files.push(entry);
    } catch {
      // A file that vanished between the listing and the read is left out of this sample.
    }
  }
  return { t: Date.now(), files, parent, outputFile: parent?.outputFile ? describeFile(parent.outputFile) : undefined };
};

// Claude Code on the sub-agents prompt. Each shell command the sub-agents run is allowed by an exact rule on the command
// line, since the scratch config root's settings allow only the other proofs' commands.
const allowed = helpers.map((h) => `Bash(${h.toolCall.arguments.command})`);
const stream = openSync(STREAM, "w");
const started = Date.now();
const child = spawn("claude", ["-p", turn.prompt, "--output-format", "stream-json", "--verbose", "--allowedTools", ...allowed], {
  cwd: SCRATCH,
  env: { ...process.env, CLAUDE_CONFIG_DIR: CONFIG_ROOT },
  stdio: ["ignore", stream, "pipe"],
});
let stderr = "";
child.stderr.on("data", (chunk) => (stderr += chunk));
const samples = [];
const sample = () => {
  const s = snapshot();
  samples.push(s);
  s.n = samples.length;
  console.log(`sample ${s.n} t+${((s.t - started) / 1000).toFixed(1)}s: ${s.files.length} files`);
  for (const f of s.files) {
    const extra = [f.lines !== undefined ? `lines=${f.lines}` : "", f.openTool ? `open tool: ${f.openTool}` : "", f.finished !== undefined ? `finished=${f.finished}` : ""].filter(Boolean).join(", ");
    console.log(`  ${String(f.size).padStart(7)} ${f.path}${extra ? `  (${extra})` : ""}`);
  }
  const p = s.parent;
  if (p) console.log(`  parent: ${p.lines} records, Agent calls at lines [${[...p.uses.values()]}], their tool results at lines [${[...p.results.entries()].filter(([id]) => p.uses.has(id)).map(([, line]) => line)}], notification at ${p.notification ?? "none"}, turns ended at [${p.turnEnds}], output file ${s.outputFile ?? "not named yet"}`);
};
const timer = setInterval(sample, SAMPLE_MS);
const timeout = setTimeout(() => child.kill("SIGKILL"), Number(LIMIT_MS));
const exit = await new Promise((resolve) => child.on("close", (code, signal) => resolve({ code, signal })));
const exitedAt = Date.now();
clearInterval(timer);
clearTimeout(timeout);
closeSync(stream);
sample();
console.log(`claude exit: ${exit.code ?? exit.signal}, at ${new Date(exitedAt).toISOString()}${stderr.trim() ? `, stderr: ${stderr.trim().slice(0, 300)}` : ""}`);
check(exit.code === 0, "Claude Code exited 0");

const streamRows = readRows(STREAM);
const streamResults = streamRows.filter(({ record }) => record.type === "result");
check(streamResults.length > 0 && streamResults.every(({ record }) => record.is_error === false && record.result === turn.final), `each of the ${streamResults.length} result events of the stream is the parent's final text: ${JSON.stringify(streamResults.map(({ record }) => record.result))}`);

// What the fake server received: the tools of the parent's first request and the schema of the sub-agent tool.
const received = await fetch("http://127.0.0.1:8787/__mock/requests").then((response) => response.json());
const requests = Array.isArray(received) ? received : received.requests;
const firstRequest = requests.find((r) => r.messages.some((m) => m.role === "user" && typeof m.content === "string" && m.content.includes(turn.prompt)));
need(firstRequest !== undefined, "the fake server received the parent's first request");
const toolNames = firstRequest.body.tools.map((t) => t.name);
const agentTool = firstRequest.body.tools.find((t) => t.name === "Agent");
fact(`the tools of the parent's first request (${toolNames.length}) are ${JSON.stringify(toolNames)}`, `fake server request ${firstRequest.index}, body.tools`);
need(agentTool !== undefined && !toolNames.includes("Task"), "the tools hold an Agent tool and no Task tool");
const agentInputs = agentTool.input_schema.properties;
const backgroundInput = agentInputs.run_in_background;
fact(`the Agent tool's inputs are ${JSON.stringify(Object.keys(agentInputs))}, required ${JSON.stringify(agentTool.input_schema.required)}`, `fake server request ${firstRequest.index}, Agent input_schema`);
need(backgroundInput !== undefined, "the Agent tool has a run_in_background input");
fact(`the run_in_background input is ${JSON.stringify({ type: backgroundInput.type })} and has ${"default" in backgroundInput ? `a default ${JSON.stringify(backgroundInput.default)}` : "no default key"}; its description reads ${JSON.stringify(backgroundInput.description)}`, `fake server request ${firstRequest.index}, Agent input_schema.properties.run_in_background`);
need(/background by default/.test(backgroundInput.description), "the run_in_background description says agents run in the background by default");

// What the run wrote.
const files = walk(PROJECTS);
console.log(`files under ${rel(PROJECTS)} after the turn:`);
for (const path of files) console.log(`  ${String(statSync(path).size).padStart(7)} ${rel(path)}`);
const parentPath = files.find((p) => isParentTranscript(p));
need(parentPath !== undefined, `the parent's transcript was written as ${rel(PROJECTS)}/<folder>/<session id>.jsonl`);
const parentSession = basename(parentPath, ".jsonl");
const parentRows = readRows(parentPath);
const parentEnd = parentRows.at(-1).line;
const calls = parentRows.flatMap(({ line, record }) => (record.type === "assistant" ? blocks(record).filter((b) => b.type === "tool_use" && b.name === "Agent").map((block) => ({ line, block })) : []));
const answers = new Map(
  parentRows.flatMap(({ line, record }) => (record.type === "user" ? blocks(record).filter((b) => b.type === "tool_result").map((b) => [b.tool_use_id, { line, record }]) : [])),
);
need(calls.length === helpers.length && calls.every(({ block }) => answers.has(block.id)), `the parent holds ${helpers.length} Agent tool calls, each with a tool result (${calls.length} calls)`);
const parentPrompt = parentRows.find(({ record }) => record.type === "user" && textOf(record) === turn.prompt);
need(parentPrompt !== undefined, "the parent's transcript holds its prompt record");
fact(`the parent's transcript is ${rel(parentPath)}; its session id is ${parentSession} (the file's name); its prompt record has promptId ${parentPrompt.record.promptId}`, at(parentPath, parentPrompt.line));
const sidechain = parentRows.filter(({ record }) => record.isSidechain === true);
fact(`${sidechain.length} of the parent's ${parentRows.length} records have isSidechain true`, `${at(parentPath, 1)}-${parentEnd}`);
check(sidechain.length === 0, "no record of the parent's transcript is marked as a sub-agent's");

const metas = files.filter((p) => p.endsWith(".meta.json")).map((path) => ({ path, data: readJson(path) }));
const found = [];
for (const { line, block } of calls) {
  const helper = helpers.find((h) => h.call.arguments.prompt === block.input.prompt);
  need(helper !== undefined, `the call at line ${line} is one of the canned calls`);
  const answer = answers.get(block.id);
  const agentId = answer.record.toolUseResult?.agentId;
  console.log(`\n== sub-agent for the Agent call "${block.input.description}" (${block.input.subagent_type})`);
  fact(`the parent names it by tool_use id ${block.id} (assistant record, block.id)`, at(parentPath, line));
  fact(`the parent's tool_result for it carries tool_use_id ${block.id} and toolUseResult.agentId ${agentId}, status ${answer.record.toolUseResult?.status}; toolUseResult has the keys ${JSON.stringify(Object.keys(answer.record.toolUseResult ?? {}))}`, at(parentPath, answer.line));
  fact(`the call's input as written: description ${JSON.stringify(block.input.description)}, subagent_type ${JSON.stringify(block.input.subagent_type)}, prompt ${JSON.stringify(block.input.prompt)}`, at(parentPath, line));
  const meta = metas.find((m) => m.data?.toolUseId === block.id);
  const subPath = meta ? meta.path.replace(/\.meta\.json$/, ".jsonl") : files.find((p) => agentId && p.endsWith(`agent-${agentId}.jsonl`));
  if (!subPath || !existsSync(subPath)) {
    fact(`none written; searched every file under ${rel(PROJECTS)} (listed above) for a meta file with toolUseId ${block.id} and a file named agent-${agentId}.jsonl`, `${rel(PROJECTS)}, after the turn`);
  }
  need(meta !== undefined && subPath !== undefined && existsSync(subPath), `a transcript and a meta file of the sub-agent for the call ${block.id} were written under ${rel(PROJECTS)}`);
  const rows = readRows(subPath);
  need(rows.length > 0, "the sub-agent's transcript holds records");
  const first = rows[0];
  const stamped = rows.map((r) => ({ ...r, ms: Date.parse(r.record.timestamp) })).filter((r) => Number.isFinite(r.ms));
  const spanFirst = stamped.reduce((a, b) => (b.ms < a.ms ? b : a));
  const spanLast = stamped.reduce((a, b) => (b.ms > a.ms ? b : a));
  const lastAnswer = rows.filter(({ record }) => record.type === "assistant" && record.message?.stop_reason === "end_turn").at(-1);
  const withAgentId = rows.filter(({ record }) => record.agentId !== undefined).length;
  const withSession = rows.filter(({ record }) => record.sessionId !== undefined).length;
  const sidechainRows = rows.filter(({ record }) => record.isSidechain === true).length;
  fact(`its transcript is ${rel(subPath)} (${rows.length} records)`, `${at(subPath, 1)}-${rows.at(-1).line}`);
  fact(`its meta file is ${rel(meta.path)}: ${JSON.stringify(meta.data)}`, rel(meta.path));
  fact(`its records name the parent by sessionId ${first.record.sessionId} (the parent's session id: ${first.record.sessionId === parentSession}) and isSidechain ${first.record.isSidechain}; its own id is agentId ${first.record.agentId} (not a session id); its meta file names the parent's call by toolUseId ${meta.data.toolUseId}`, `${at(subPath, first.line)}, ${rel(meta.path)}`);
  fact(`${withAgentId} of its ${rows.length} records carry agentId, ${withSession} carry sessionId and ${sidechainRows} have isSidechain true`, `${at(subPath, 1)}-${rows.at(-1).line}`);
  fact(`its first record's promptId ${first.record.promptId} ${first.record.promptId === parentPrompt.record.promptId ? "is" : "is not"} the promptId of the parent's prompt record`, `${at(subPath, first.line)}, ${at(parentPath, parentPrompt.line)}`);
  fact(`its first record, a user record with parentUuid ${first.record.parentUuid}, holds the task text ${JSON.stringify(first.record.message.content)}`, at(subPath, first.line));
  fact(`its meta file holds agentType ${JSON.stringify(meta.data.agentType)} and description ${JSON.stringify(meta.data.description)}`, rel(meta.path));
  check(basename(subPath) === `agent-${agentId}.jsonl`, "the file's name is the agentId of the parent's tool result");
  check(rows.every(({ record }) => record.sessionId === parentSession && (record.agentId === undefined || record.agentId === agentId)), "every record of the file has the parent's sessionId and the file's agentId");
  check(dirname(dirname(subPath)) === join(dirname(parentPath), parentSession), "the file lies in a folder named by the parent's session id, under subagents");
  check(textOf(first.record) === block.input.prompt, "its first record's text is the call's prompt");
  check(meta.data.description === block.input.description && meta.data.agentType === block.input.subagent_type, "its meta file's description and agentType are the call's");
  check(answer.record.toolUseResult.prompt === block.input.prompt, "the parent's tool result repeats the call's prompt");
  check(lastAnswer !== undefined && textOf(lastAnswer.record) === helper.final, "its last answer, a record with stop_reason end_turn, is the canned text");
  need(lastAnswer !== undefined, "the sub-agent's transcript holds an assistant record with stop_reason end_turn");
  fact(`its end: an assistant record with message.stop_reason "end_turn" at ${lastAnswer.record.timestamp}`, at(subPath, lastAnswer.line));
  fact(`meta finished is ${meta.data.finished} after the turn; the parent's tool result status is ${answer.record.toolUseResult.status}, written at ${answer.record.timestamp}`, `${rel(meta.path)}, ${at(parentPath, answer.line)}`);
  check(meta.data.finished === true, "its meta file says finished after the turn");
  const background = block.input.run_in_background === true;
  found.push({ helper, block, subPath, meta, rows, answer, lastAnswer, background, span: { first: spanFirst, last: spanLast }, slow: !background && helper.toolCall.arguments.command.startsWith("sleep") });
}

// Writing at once and growth while one sub-agent runs.
const slow = found.find((f) => f.slow);
const quick = found.find((f) => !f.slow && !f.background);
const background = found.find((f) => f.background);
need(found.length === helpers.length && slow !== undefined && quick !== undefined && background !== undefined, "the calls are one quick, one slow waited-for and one background sub-agent");
console.log("\n== at once, and growth while the slow sub-agent runs");
const iso = (ms) => new Date(ms).toISOString();
const spansOverlap = (a, b) => a.span.first.ms < b.span.last.ms && b.span.first.ms < a.span.last.ms;
const spanText = (f) => `${iso(f.span.first.ms)} (line ${f.span.first.line}) to ${iso(f.span.last.ms)} (line ${f.span.last.line})`;
fact(`the quick sub-agent's records span ${spanText(quick)}; the slow one's span ${spanText(slow)}; the background one's span ${spanText(background)}; quick and slow overlap: ${spansOverlap(quick, slow)}, slow and background overlap: ${spansOverlap(slow, background)}`, `${at(quick.subPath, quick.span.first.line)}-${quick.span.last.line}, ${at(slow.subPath, slow.span.first.line)}-${slow.span.last.line}, ${at(background.subPath, background.span.first.line)}-${background.span.last.line}`);
for (const f of [quick, slow, background]) {
  const firstSeen = samples.find((s) => s.files.some((e) => e.path === rel(f.subPath)));
  need(firstSeen !== undefined, `${basename(f.subPath)} was listed in at least one sample`);
  fact(`${basename(f.subPath)} was first listed at sample ${firstSeen.n} (t+${((firstSeen.t - started) / 1000).toFixed(1)}s), with its meta file ${firstSeen.files.some((e) => e.path === rel(f.meta.path)) ? "already listed" : "not yet listed"}`, `sample ${firstSeen.n}`);
}
for (const f of [quick, slow, background]) {
  const toolRows = f.rows.flatMap(({ line, record }) => blocks(record).filter((b) => b.type === "tool_use" || b.type === "tool_result").map((b) => ({ line, text: `${b.type} at ${record.timestamp} (line ${line})` })));
  fact(`${basename(f.subPath)} got its tool records at: ${toolRows.map((r) => r.text).join("; ")}`, toolRows.map((r) => at(f.subPath, r.line)).join(", "));
}
// A sub-agent runs from the first sample that lists its file (a record's timestamp is taken before the record is
// written, so a sample just after it may not see the file yet) to its last record.
const firstListedAt = (f) => samples.find((s) => s.files.some((e) => e.path === rel(f.subPath))).n;
const runningTo = Date.parse(slow.answer.record.timestamp);
const during = samples.filter((s) => s.n >= firstListedAt(slow) && s.t < runningTo).map((s) => ({ s, f: s.files.find((e) => e.path === rel(slow.subPath)), m: s.files.find((e) => e.path === rel(slow.meta.path)) }));
const parentLine = (s, f, name) => {
  const id = f.block.id;
  return `${name} call at line ${s.parent?.uses.get(id) ?? "none"}, its tool result ${s.parent?.results.has(id) ? `at line ${s.parent.results.get(id)}` : "not written"}`;
};
for (const { s, f, m } of during) fact(`sample ${s.n} t+${((s.t - started) / 1000).toFixed(1)}s, slow sub-agent running: file ${f ? `${f.size} bytes, ${f.lines} records, open tool ${f.openTool}` : "not listed"}; meta ${m ? `finished ${m.finished ?? "key absent"}` : "not listed"}; parent's file of ${s.parent?.lines} records: ${parentLine(s, slow, "slow")}; ${parentLine(s, quick, "quick")}`, `sample ${s.n}`);
need(during.length >= 2 && during.every(({ f }) => f), `the slow sub-agent's file was listed in each of the ${during.length} samples taken while it ran`);
check(during.every(({ s }) => s.parent?.uses.has(slow.block.id) && !s.parent.results.has(slow.block.id)), "in each of those samples the parent's transcript held the slow sub-agent's Agent call and no tool result for it");
const sizes = during.map(({ f }) => f?.size);
const lastSample = samples.at(-1);
fact(`while it ran its file was ${sizes[0]} bytes at the first of those samples and ${sizes.at(-1)} at the last: it ${sizes[0] === sizes.at(-1) ? "did not grow" : "grew"}; at the last sample of the run it is ${lastSample.files.find((e) => e.path === rel(slow.subPath))?.size} bytes`, `samples ${during[0].s.n}-${during.at(-1).s.n} and sample ${lastSample.n}`);
fact(`while it ran the open tool (a tool_use record with no tool_result yet) was ${JSON.stringify([...new Set(during.map(({ f }) => f?.openTool))])}; the meta file's finished was ${JSON.stringify([...new Set(during.map(({ m }) => m?.finished ?? "key absent"))])} in those samples`, `samples ${during[0].s.n}-${during.at(-1).s.n}`);
console.log(`\nfirst two records of ${rel(slow.subPath)}, strings over ${CUT} characters cut:`);
for (const { line, record } of slow.rows.slice(0, 2)) console.log(`${line}: ${JSON.stringify(cut(record))}`);

// The background sub-agent: how its files and the parent's transcript differ from the waited-for ones.
console.log("\n== the background sub-agent (run_in_background true)");
const bg = background;
const answerLines = blocks(bg.answer.record).flatMap((b) => (Array.isArray(b.content) ? b.content : [])).map((b) => b.text).join("\n").split("\n");
const bgEnd = bg.span.last.ms;
fact(`its files are ${rel(bg.subPath)} and ${rel(bg.meta.path)}, in the same folder and with the same names as the waited-for sub-agents' (the meta file's requestShape is ${JSON.stringify(bg.meta.data.requestShape)}; the waited-for ones' is ${JSON.stringify(slow.meta.data.requestShape)}; launchedWithDefaults is ${JSON.stringify(bg.meta.data.launchedWithDefaults)} here and ${JSON.stringify(slow.meta.data.launchedWithDefaults ?? "key absent")} there)`, `${rel(bg.meta.path)}, ${rel(slow.meta.path)}`);
fact(`the parent's tool result for it has toolUseResult ${JSON.stringify(cut(bg.answer.record.toolUseResult))}`, at(parentPath, bg.answer.line));
const stateLines = answerLines.filter((l) => /working in the background|notified automatically/.test(l));
fact(`the tool result's text, which the parent's model reads, includes the lines ${JSON.stringify(stateLines)}`, at(parentPath, bg.answer.line));
need(stateLines.length > 0, "the tool result's text tells the model that the agent works in the background and that it will be notified");
const bgCall = calls.find(({ block }) => block.id === bg.block.id);
const callRecord = parentRows.find((r) => r.line === bgCall.line).record;
const callStamp = Date.parse(callRecord.timestamp);
fact(`the tool call is at ${callRecord.timestamp} (line ${bgCall.line}) and its tool result at ${bg.answer.record.timestamp} (line ${bg.answer.line}), ${Date.parse(bg.answer.record.timestamp) - callStamp} ms later, while the sub-agent's last record is at ${iso(bgEnd)}`, `${at(parentPath, bgCall.line)}, ${at(parentPath, bg.answer.line)}, ${at(bg.subPath, bg.span.last.line)}`);
check(bg.answer.record.toolUseResult.status !== "completed" && Date.parse(bg.answer.record.timestamp) < bgEnd, "the parent's tool result for the background sub-agent came before the sub-agent ended, and does not say completed");

const ran = samples.filter((s) => s.n >= firstListedAt(bg) && s.t < bgEnd);
for (const s of ran) {
  const f = s.files.find((e) => e.path === rel(bg.subPath));
  const m = s.files.find((e) => e.path === rel(bg.meta.path));
  fact(`sample ${s.n} t+${((s.t - started) / 1000).toFixed(1)}s, background sub-agent running: file ${f ? `${f.size} bytes, ${f.lines} records, open tool ${f.openTool}` : "not listed"}; meta finished ${m?.finished ?? "key absent"}; parent's file of ${s.parent?.lines} records: its tool result ${s.parent?.results.has(bg.block.id) ? `at line ${s.parent.results.get(bg.block.id)}` : "not written"}, notification ${s.parent?.notification ?? "not written"}; output file ${s.outputFile}`, `sample ${s.n}`);
}
need(ran.length >= 2 && ran.every((s) => s.files.some((e) => e.path === rel(bg.subPath))), `the background sub-agent's file was listed in each of the ${ran.length} samples taken while it ran`);
check(ran.every((s) => s.parent?.results.has(bg.block.id) && s.parent.notification === undefined), "in each of those samples the parent held its tool result and no notification");
check(ran.every((s) => s.files.find((e) => e.path === rel(bg.meta.path))?.finished === undefined), "in each of those samples its meta file had no finished key");
const bgSizes = ran.map((s) => s.files.find((e) => e.path === rel(bg.subPath))?.size);
fact(`while it ran its file was ${bgSizes[0]} bytes at the first of those samples and ${bgSizes.at(-1)} at the last: it ${bgSizes[0] === bgSizes.at(-1) ? "did not grow" : "grew"}; at the last sample of the run it is ${lastSample.files.find((e) => e.path === rel(bg.subPath))?.size} bytes`, `samples ${ran[0].n}-${ran.at(-1).n} and sample ${lastSample.n}`);
const outputFile = bg.answer.record.toolUseResult.outputFile;
const outputStates = [...new Set(ran.map((s) => s.outputFile))];
fact(`the output file named by the tool result is ${outputFile}; at the samples in that time it was ${JSON.stringify(outputStates)}, and at the last sample it was ${lastSample.outputFile}`, `${at(parentPath, bg.answer.line)}, samples ${ran[0].n}-${ran.at(-1).n} and sample ${lastSample.n}`);
need(outputStates.length === 1 && outputStates[0].startsWith("a symlink to ") && outputStates[0].endsWith(rel(bg.subPath)),"at every sample while it ran the output file was a symlink to the sub-agent's transcript");

const firstTurnEnd = parentRows.find(({ record }) => record.type === "assistant" && record.message?.stop_reason === "end_turn");
need(firstTurnEnd !== undefined, "the parent's transcript holds an assistant record with stop_reason end_turn");
fact(`the parent's first turn ended with an assistant record with stop_reason end_turn at ${firstTurnEnd.record.timestamp}, ${bgEnd - Date.parse(firstTurnEnd.record.timestamp)} ms before the background sub-agent's last record at ${iso(bgEnd)}`, `${at(parentPath, firstTurnEnd.line)}, ${at(bg.subPath, bg.span.last.line)}`);
check(Date.parse(firstTurnEnd.record.timestamp) < bgEnd, "the parent's first turn ended before the background sub-agent did");

const tag = (text, name) => new RegExp(`<${name}>([\\s\\S]*?)</${name}>`).exec(text)?.[1];
const queued = parentRows.find(({ record }) => record.type === "queue-operation" && record.operation === "enqueue" && String(record.content).includes(NOTIFICATION));
need(queued !== undefined, "the parent's transcript holds a queue-operation enqueue record with a task notification");
const notice = queued.record.content;
const dequeued = parentRows.find(({ line, record }) => line > queued.line && record.type === "queue-operation" && record.operation === "dequeue");
const delivered = parentRows.find(({ line, record }) => record.type === "user" && line > queued.line && textOf(record).includes(NOTIFICATION));
const answered = parentRows.find(({ line, record }) => record.type === "assistant" && line > (delivered?.line ?? Infinity) && record.message?.stop_reason === "end_turn");
fact(`the parent was told it finished by a queue-operation record (operation ${JSON.stringify(queued.record.operation)}) at ${queued.record.timestamp}, ${Date.parse(queued.record.timestamp) - bgEnd} ms after the sub-agent's last record, whose content has task-id ${tag(notice, "task-id")}, tool-use-id ${tag(notice, "tool-use-id")}, output-file ${tag(notice, "output-file")}, status ${tag(notice, "status")}, summary ${JSON.stringify(tag(notice, "summary"))}, result ${JSON.stringify(tag(notice, "result"))} and usage ${JSON.stringify(tag(notice, "usage"))}`, `${at(parentPath, queued.line)}, ${at(bg.subPath, bg.span.last.line)}`);
need(dequeued !== undefined && delivered !== undefined && answered !== undefined, "the notification was dequeued, reached the parent as a user record and got a parent turn of its own");
fact(`a queue-operation record with operation ${JSON.stringify(dequeued.record.operation)} follows at ${dequeued.record.timestamp}, then a user record with the same notification text at ${delivered.record.timestamp}, and the parent's second turn ends with an assistant record at ${answered.record.timestamp}: ${JSON.stringify(textOf(answered.record))}`, `${at(parentPath, dequeued.line)}, ${at(parentPath, delivered.line)}, ${at(parentPath, answered.line)}`);
check(tag(notice, "task-id") === bg.answer.record.toolUseResult.agentId && tag(notice, "tool-use-id") === bg.block.id && tag(notice, "status") === "completed" && tag(notice, "result") === bg.helper.final, "the notification names the background sub-agent's agent id and tool call id, says completed and holds its final text");
check(Date.parse(queued.record.timestamp) >= bgEnd, "the notification came after the sub-agent's last record");
fact(`the stream holds ${streamResults.length} result events; the process exited ${exitedAt - Date.parse(answered.record.timestamp)} ms after the parent's second turn ended (the exit time is this script's clock at the process's close event, ${new Date(exitedAt).toISOString()})`, `claude-stream.jsonl:${streamResults.map((r) => r.line).join(", ")}, ${at(parentPath, answered.line)}`);
finish();
JS
}

scenario_ready() {
  serve claude
  prepare
}

# findings: the run; each `ok` and `fact` line it prints is a fact that held, each `FAIL` line one that did not.
findings() {
  local status=0
  drive 2>&1 | tee "$OUT/drive.log" || status=${PIPESTATUS[0]}
  mkdir -p "$OUT/projects"
  cp -a "$CONFIG_ROOT/projects/." "$OUT/projects/" 2>/dev/null || true
  echo "drive exit: $status"
  report_node_checks "$OUT/drive.log" "$status"
}

exec > >(tee "$LOG") 2>&1
report_start subagents
setup "the fake model server and the scratch config root are ready" scenario_ready
unit "the sub-agents' files and the parent's transcript hold the facts the proof lists" findings
echo "log: $LOG"
report_end
