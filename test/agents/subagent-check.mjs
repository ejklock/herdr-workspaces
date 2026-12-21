// Inside the container: reads a Claude Code transcript with the agents plugin's own code, as the chat does, and says
// what the chat draws of its sub-agents: the sub-agent rows of each turn (ConversationRows, src/chat-view/rows.ts) and
// the list under the input card (listedSubAgents, src/chat-view/subagent-lines.ts), each with its type, task and state.
// The transcript is read by `ClaudeCodeConversation` (src/adapters/claude-code/transcript.ts), run by Node's type
// stripping; with --sub-agent it reads a sub-agent's own transcript and prints the rows of its conversation.
//
// usage: node --experimental-strip-types subagent-check.mjs <transcript> [--expect N] [--running TASK] [--unnamed TASK] [--sub-agent]
//   --expect N      fail unless the transcript started N sub-agents, each a row of its own and an entry of the list
//   --running TASK  fail unless the sub-agent with that task is running
//   --unnamed TASK  fail unless the sub-agent with that task is running and the parent has not named its agent id yet
//   --sub-agent     the transcript is a sub-agent's own: print its rows and fail unless its first is the prompt
import { readFileSync } from "node:fs";

const repo = process.env.REPO_ROOT ?? new URL("../..", import.meta.url).pathname;
const { ClaudeCodeConversation } = await import(`${repo}/src/plugins/agents/src/adapters/claude-code/transcript.ts`);
const { subAgentsOf } = await import(`${repo}/src/plugins/agents/src/port/conversation.ts`);
const { ConversationRows } = await import(`${repo}/src/plugins/agents/src/chat-view/rows.ts`);
const { listedSubAgents, promptOf } = await import(`${repo}/src/plugins/agents/src/chat-view/subagent-lines.ts`);

/** Prints one line of what the check found. */
const say = (text) => process.stdout.write(`${text}\n`);

const fail = (message) => {
  process.stderr.write(`subagent-check: ${message}\n`);
  process.exit(1);
};

const [transcript, ...options] = process.argv.slice(2);
if (transcript === undefined)
  fail("usage: subagent-check.mjs <transcript> [--expect N] [--running TASK] [--unnamed TASK] [--sub-agent]");
const option = (name) => {
  const at = options.indexOf(name);
  return at === -1 ? undefined : options[at + 1];
};
const subAgent = options.includes("--sub-agent");

/** The transcript's lines with their byte offsets, as the reader helper hands them to the plugin. */
function linesOf(text) {
  const lines = [];
  let start = 0;
  for (const line of text.split("\n")) {
    const end = start + Buffer.byteLength(line) + 1;
    if (line.trim() !== "") lines.push({ start, end, text: line });
    start = end;
  }
  return lines;
}

const conversation = new ClaudeCodeConversation({ subAgent });
conversation.append(linesOf(readFileSync(transcript, "utf8")));
const turns = conversation.turns();
const rows = new ConversationRows().of(turns);

if (subAgent) {
  const split = promptOf(rows);
  say(`sub-agent: prompt ${JSON.stringify(split.prompt ?? null)}`);
  for (const turn of split.turns) say(`sub-agent: turn ${turn.id}: ${turn.rows.map((row) => row.kind).join(", ")}`);
  if (split.prompt === undefined) fail("the sub-agent's conversation does not start with the main agent's prompt");
  process.exit(0);
}

const drawn = rows
  .flatMap((turn) => turn.rows.flatMap((row) => (row.kind === "worked" ? [row, ...row.rows] : [row])))
  .filter((row) => row.kind === "sub-agent");
for (const row of drawn)
  say(
    `row: ${row.agentType} "${row.task}" ${row.state}${row.background ? " (background)" : ""} uses ${row.toolUses} time ${row.durationMs} said ${JSON.stringify(row.summary)}`,
  );
const listed = listedSubAgents(turns);
for (const agent of listed)
  say(`list: ${agent.agentType} "${agent.task}" ${agent.state} agent ${agent.agentId ?? "not named yet"}`);

const expected = option("--expect");
if (expected !== undefined) {
  const count = Number(expected);
  const started = subAgentsOf(turns).length;
  if (started !== count) fail(`the transcript started ${started} sub-agent(s), not ${count}`);
  if (drawn.length !== count) fail(`the chat draws ${drawn.length} sub-agent row(s), not ${count}`);
  if (listed.length !== count) fail(`the list under the card holds ${listed.length} sub-agent(s), not ${count}`);
}
const running = option("--running");
if (running !== undefined && !listed.some((agent) => agent.task === running && agent.state === "running"))
  fail(`the sub-agent "${running}" is not running`);
const unnamed = option("--unnamed");
if (
  unnamed !== undefined &&
  !listed.some((agent) => agent.task === unnamed && agent.state === "running" && agent.agentId === null)
)
  fail(`the sub-agent "${unnamed}" is not running unnamed: the parent has named it or it ended`);
