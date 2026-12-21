// Checks that an agent's turn really happened, so the harness fails instead of saving a turn that only looks done.
// usage: node verify.mjs server <port>                          the fake server got the tool result back
//        node verify.mjs transcript <claude|pi|opencode> <file>  the transcript holds the turn's four parts
import { readFileSync } from "node:fs";

const replies = JSON.parse(readFileSync(new URL("./replies.json", import.meta.url), "utf8"));
const OUTPUT = "fake-tool-ok";
const COMMAND = `echo ${OUTPUT}`;

/**
 * Text of a message content that is a string, a list of text blocks or a list of strings.
 *
 * @param {unknown} content - The content as the agent stored it.
 * @returns {string} The text blocks joined, or "" when there are none.
 */
function textOf(content) {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content.map((b) => (typeof b === "string" ? b : b?.type === "text" ? b.text : "")).join("\n");
}

/**
 * Whether a tool result is exactly the tool's output, so a denial or an error that quotes the command does not count.
 *
 * @param {unknown} content - The result's content as the agent stored it.
 * @returns {boolean} True when its trimmed text equals the output.
 */
function isOutput(content) {
  return textOf(content).trim() === OUTPUT;
}

/**
 * Reads the parts of a Claude Code JSONL transcript.
 *
 * @param {string} text - The transcript file's text.
 * @returns {{prompt: boolean, toolCall: boolean, toolResult: boolean, final: boolean}} Which parts it holds.
 */
function claudeParts(text) {
  const messages = text
    .trim()
    .split("\n")
    .map((l) => JSON.parse(l))
    .filter((l) => l.message);
  const blocks = (type) =>
    messages.flatMap((l) => (Array.isArray(l.message.content) ? l.message.content : [])).filter((b) => b.type === type);
  return {
    prompt: messages.some((l) => l.type === "user" && textOf(l.message.content).includes(replies.prompt)),
    toolCall: blocks("tool_use").some((b) => b.input?.command === COMMAND),
    toolResult: blocks("tool_result").some((b) => b.is_error !== true && isOutput(b.content)),
    final: messages.some(
      (l) => l.type === "assistant" && textOf(l.message.content).startsWith(replies.final.split("\n")[0]),
    ),
  };
}

/**
 * Reads the parts of a Pi session file.
 *
 * @param {string} text - The session file's text.
 * @returns {{prompt: boolean, toolCall: boolean, toolResult: boolean, final: boolean}} Which parts it holds.
 */
function piParts(text) {
  const messages = text
    .trim()
    .split("\n")
    .map((l) => JSON.parse(l))
    .filter((l) => l.type === "message")
    .map((l) => l.message);
  return {
    prompt: messages.some((m) => m.role === "user" && textOf(m.content).includes(replies.prompt)),
    toolCall: messages.some(
      (m) => m.role === "assistant" && m.content.some((b) => b.type === "toolCall" && b.arguments?.command === COMMAND),
    ),
    toolResult: messages.some((m) => m.role === "toolResult" && m.isError !== true && isOutput(m.content)),
    final: messages.some((m) => m.role === "assistant" && textOf(m.content).startsWith(replies.final.split("\n")[0])),
  };
}

/**
 * Reads the parts of an `opencode export` document.
 *
 * @param {string} text - The export's text.
 * @returns {{prompt: boolean, toolCall: boolean, toolResult: boolean, final: boolean}} Which parts it holds.
 */
function opencodeParts(text) {
  const parts = JSON.parse(text).messages.flatMap((m) => m.parts.map((p) => ({ role: m.info.role, ...p })));
  const tools = parts.filter((p) => p.type === "tool" && p.state?.input?.command === COMMAND);
  return {
    prompt: parts.some((p) => p.role === "user" && p.type === "text" && p.text.includes(replies.prompt)),
    toolCall: tools.length > 0,
    toolResult: tools.some((p) => p.state.status === "completed" && isOutput(p.state.output)),
    final: parts.some(
      (p) => p.role === "assistant" && p.type === "text" && p.text.startsWith(replies.final.split("\n")[0]),
    ),
  };
}

const PARTS = { claude: claudeParts, pi: piParts, opencode: opencodeParts };

/**
 * Whether the fake server on a port received a request whose tool message is exactly the tool's output.
 *
 * @param {string} port - The fake server's port on this host.
 * @returns {Promise<boolean>} True once such a request was recorded.
 */
async function serverGotToolResult(port) {
  const body = await (await fetch(`http://127.0.0.1:${port}/__mock/requests`)).json();
  const requests = Array.isArray(body) ? body : body.requests;
  return requests.some((r) => r.messages.some((m) => m.role === "tool" && isOutput(m.content)));
}

const [mode, ...args] = process.argv.slice(2);
if (mode === "server") {
  if (!(await serverGotToolResult(args[0]))) {
    process.stderr.write(`the fake server on port ${args[0]} never got a tool result of exactly "${OUTPUT}" back\n`);
    process.exit(1);
  }
} else if (mode === "transcript" && PARTS[args[0]]) {
  const found = PARTS[args[0]](readFileSync(args[1], "utf8"));
  const missing = Object.keys(found).filter((k) => !found[k]);
  if (missing.length > 0) {
    process.stderr.write(`${args[1]} lacks: ${missing.join(", ")}\n`);
    process.exit(1);
  }
} else {
  process.stderr.write("usage: node verify.mjs server <port> | transcript <claude|pi|opencode> <file>\n");
  process.exit(2);
}
