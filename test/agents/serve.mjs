// Starts mock-llm-server for one agent on the canned replies of a replies file, through the server's documented rule
// API. Its JSON script can only match the last user message, and Claude Code ends each request with a system message,
// so the rule here looks at the whole conversation instead.
// usage: node serve.mjs <claude|pi|opencode> <port> <replies.json>
import { readFileSync } from "node:fs";
import { startMockLLM } from "mock-llm-server";

const [agent, port, file] = process.argv.slice(2);
const replies = JSON.parse(readFileSync(file, "utf8"));
const toolCall = replies.toolCalls[agent];
if (!toolCall) throw new Error(`${file} has no tool call for "${agent}".`);

const asksForTheTool = (req) =>
  req.tools.length > 0 &&
  !req.messages.some((m) => m.role === "tool") &&
  req.messages.some((m) => m.role === "user" && m.content.includes(replies.prompt));

// The prompt gets the tool call; the request carrying the tool result, and any side request such as a title, get the
// final text.
const mock = await startMockLLM({ port: Number(port), fallback: replies.final });
mock.on(asksForTheTool, { toolCalls: [toolCall] });
process.stdout.write(`mock-llm-server for ${agent} listening on ${mock.url}\n`);
