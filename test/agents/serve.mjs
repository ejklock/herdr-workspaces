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

// A request whose last user message holds the held prompt gets a tool call that runs far longer than the harness waits, so
// the turn stays open until the harness stops it (an agent stopped before it answered at all takes the message back
// instead of recording an interrupt). No other prompt is touched.
const lastUserText = (req) => {
  const last = [...req.messages].reverse().find((m) => m.role === "user");
  return typeof last?.content === "string" ? last.content : "";
};
if (replies.held && replies.held.toolCalls[agent]) {
  mock.on((req) => req.tools.length > 0 && lastUserText(req).includes(replies.held.prompt), {
    toolCalls: [replies.held.toolCalls[agent]],
  });
}
// The pill prompt gets one short tool call and, once its result is back, the final text, so the turn ends by itself with
// nothing left running in the background: the request whose newest user or tool message is the prompt gets the call.
const newestTurn = (req) => [...req.messages].reverse().find((m) => m.role === "user" || m.role === "tool");
if (replies.pill && replies.pill.toolCalls[agent]) {
  mock.on(
    (req) => {
      const turn = newestTurn(req);
      return (
        req.tools.length > 0 &&
        turn?.role === "user" &&
        typeof turn.content === "string" &&
        turn.content.includes(replies.pill.prompt)
      );
    },
    { toolCalls: [replies.pill.toolCalls[agent]] },
  );
}
// The edit prompt gets its calls one at a time, in order: a request that already carries n tool results gets call n, so
// a later call can rely on what an earlier one did (an Edit needs the file a Write made). Then it gets its own final text.
const edit = replies.edit;
const editCalls = edit?.calls?.[agent];
if (editCalls) {
  const toolResults = (req) => req.messages.filter((m) => m.role === "tool").length;
  const asksForTheEdit = (req) =>
    req.tools.length > 0 && req.messages.some((m) => m.role === "user" && m.content.includes(edit.prompt));
  mock.on(
    (req) => asksForTheEdit(req) && toolResults(req) < editCalls.length,
    (req) => ({ toolCalls: [editCalls[toolResults(req)]] }),
  );
  mock.on(asksForTheEdit, edit.final);
}
// The sub-agents prompt gets every sub-agent tool call in one answer. Each sub-agent's own conversation starts with the
// task text its call carried as a user message, so a request that holds that text is that sub-agent's: without a tool
// result it gets its shell call, with one its final text. The parent's request that already carries the tool results
// holds the prompt and no sub-agent's task text, and gets the parent's final text.
const subagents = replies.subagents;
const helpers = subagents?.[agent]?.agents;
if (helpers) {
  const userText = (req) =>
    req.messages
      .filter((m) => m.role === "user")
      .map((m) => (typeof m.content === "string" ? m.content : JSON.stringify(m.content)))
      .join("\n");
  const hasToolResult = (req) => req.messages.some((m) => m.role === "tool");
  const tasked = (task) => (req) => req.tools.length > 0 && userText(req).includes(task);
  for (const helper of helpers) {
    const task = tasked(helper.call.arguments.prompt);
    mock.on((req) => task(req) && !hasToolResult(req), { toolCalls: [helper.toolCall] });
    mock.on(task, helper.final);
  }
  const asksForHelpers = tasked(subagents.prompt);
  mock.on((req) => asksForHelpers(req) && !hasToolResult(req), { toolCalls: helpers.map((helper) => helper.call) });
  mock.on(asksForHelpers, subagents.final);
}
// Each request case (a question, a plan to approve, a permission) gets its one call when its prompt is the newest person
// message with no tool result after it, and its own final text once the call's result came back. A session can hold
// several cases and goes on after one, so only the messages after the case's own prompt count, and once the agent said
// the case's final text the case is over: the session's next prompts get their own replies.
const textOf = (m) => (typeof m.content === "string" ? m.content : JSON.stringify(m.content));
for (const request of replies.requests ?? []) {
  if (request.agent !== agent) continue;
  const sinceThePrompt = (req) => {
    const at = req.messages.findLastIndex((m) => m.role === "user" && textOf(m).includes(request.prompt));
    if (at < 0) return undefined;
    const after = req.messages.slice(at + 1);
    return after.some((m) => m.role === "assistant" && textOf(m).includes(request.final)) ? undefined : after;
  };
  const answered = (req) => sinceThePrompt(req)?.some((m) => m.role === "tool") ?? false;
  mock.on((req) => req.tools.length > 0 && sinceThePrompt(req) !== undefined && !answered(req), {
    toolCalls: [request.call],
  });
  mock.on((req) => sinceThePrompt(req) !== undefined && answered(req), request.final);
}
process.stdout.write(`mock-llm-server for ${agent} listening on ${mock.url}\n`);
