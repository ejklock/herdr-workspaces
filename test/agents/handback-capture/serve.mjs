// Starts mock-llm-server on port 8787 with the replies of the hand-back scenario (scenario.json), which the fake server of
// test/agents/serve.mjs cannot give: the answer to a request depends on which conversation sends it (the parent's or one of
// the helpers') and on what that conversation holds so far, read from the whole request.
//
// The parent starts four helpers in the background in one answer. When the first one's notice arrives it loads the
// SendMessage tool (a deferred tool: Claude Code accepts a call to it only after ToolSearch loaded it) and sends that
// finished helper a message, which makes Claude Code resume it. Every other notice gets a short text.
// usage: node handback-capture/serve.mjs      (the module mock-llm-server is read from /opt/fake-server in the container)
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";

const FAKE_SERVER = "/opt/fake-server";
const here = dirname(new URL(import.meta.url).pathname);
const scenario = JSON.parse(readFileSync(join(here, "scenario.json"), "utf8"));
const { startMockLLM } = await import(pathToFileURL(createRequire(`${FAKE_SERVER}/`).resolve("mock-llm-server")).href);

const SEARCH_CALL = "toolu_handback_search";
const SEND_CALL = "toolu_handback_send";
const helperOf = (key) => scenario.helpers.find((helper) => helper.key === key);
const launchIds = new Set(scenario.helpers.map((helper) => helper.callId));

const blocksOf = (message) =>
  typeof message.content === "string" ? [{ type: "text", text: message.content }] : (message.content ?? []);
const textOf = (message) =>
  blocksOf(message)
    .filter((block) => block.type === "text")
    .map((block) => block.text)
    .join("\n");
const resultIds = (message) =>
  blocksOf(message)
    .filter((block) => block.type === "tool_result")
    .map((block) => block.tool_use_id);
const tag = (text, name) => new RegExp(`<${name}>([\\s\\S]*?)</${name}>`).exec(text)?.[1];

const NOTICE = /<task-notification>[\s\S]*?<\/task-notification>/g;
const noticesIn = (message) => textOf(message).match(NOTICE) ?? [];
const hasResult = (messages, id) => messages.some((message) => resultIds(message).includes(id));

// The newest message that says something happened to the parent: tool results came back, or a notice arrived. Claude Code
// ends a request with messages that only carry context (a listing of agents, a note on the tools used), which say nothing.
const newestEvent = (messages) =>
  [...messages].reverse().find((message) => resultIds(message).length > 0 || noticesIn(message).length > 0);

// The reply of the parent's conversation, from the newest event in it.
const parentReply = (messages) => {
  if (!messages.some((message) => message.role === "assistant")) {
    return {
      toolCalls: scenario.helpers.map((helper) => ({ id: helper.callId, name: "Agent", arguments: helper.call })),
    };
  }
  const event = newestEvent(messages);
  const ids = event === undefined ? [] : resultIds(event);
  const resumed = helperOf("resumed");
  if (ids.some((id) => launchIds.has(id))) return { text: scenario.launchedText };
  if (ids.includes(SEARCH_CALL)) {
    const notice = messages.flatMap(noticesIn).find((one) => tag(one, "tool-use-id") === resumed.callId);
    return {
      toolCalls: [
        {
          id: SEND_CALL,
          name: "SendMessage",
          arguments: { to: tag(notice ?? "", "task-id"), message: scenario.resumeMessage, summary: "Report once more" },
        },
      ],
    };
  }
  if (ids.includes(SEND_CALL)) return { text: scenario.resumedText };
  const firstOfResumed =
    event !== undefined &&
    noticesIn(event).some((one) => tag(one, "tool-use-id") === resumed.callId) &&
    !hasResult(messages, SEARCH_CALL);
  if (firstOfResumed) {
    return { toolCalls: [{ id: SEARCH_CALL, name: "ToolSearch", arguments: { query: "select:SendMessage" } }] };
  }
  return { text: scenario.noticeText };
};

// The reply of a helper's conversation, which starts with the task text its call carried: its shell call, then its
// final text; once the parent's message came, its second final text.
const helperReply = (helper, messages) => {
  if (messages.some((message) => textOf(message).includes(scenario.resumeMessage)))
    return { text: helper.resumedFinal };
  if (messages.some((message) => resultIds(message).length > 0)) return { text: helper.final };
  return { toolCalls: [helper.toolCall] };
};

const mock = await startMockLLM({ port: 8787, fallback: "ok" });
mock.on(
  (req) => req.tools.length > 0,
  (req) => {
    const messages = req.body.messages;
    const first = textOf(messages[0]);
    const helper = scenario.helpers.find((one) => one.toolCall !== undefined && first.includes(one.call.prompt));
    const reply = first.includes(scenario.prompt)
      ? parentReply(messages)
      : helper !== undefined
        ? helperReply(helper, messages)
        : { text: "ok" };
    const who = helper === undefined ? (first.includes(scenario.prompt) ? "parent" : "other") : helper.key;
    process.stdout.write(
      `request ${req.index} from ${who}: ${messages.length} messages, newest ${JSON.stringify(textOf(messages.at(-1)).slice(0, 120))} ` +
        `results ${JSON.stringify(resultIds(messages.at(-1)))} -> ${JSON.stringify(reply).slice(0, 200)}\n`,
    );
    return reply;
  },
);
process.stdout.write(`handback scenario server listening on ${mock.url}\n`);
