// The marks that pulse in the mounted chat view while its agent works or waits, each drawn as Herdr can fade it in the window
// it has drawn: one that is not has Herdr draw the whole chat again thirty times a second for as long as the agent works.
import { afterEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { elementTree, redrawingLoops, type ElementNode } from "@herdr-ade/view-program/testing";
import type { FollowLine } from "@herdr-ade/agent-port";
import { drawn, layout, listTerminals, resetBench, subAgentTranscript, transcript } from "./bench-mounted.ts";
import { begin, every, freshTerminal, idOf, opened, quiet, type Chat } from "./card-driver.ts";
import { longTranscript } from "./long-transcript.ts";
import { transcriptWithSubAgent } from "./sub-agent-transcript.ts";

afterEach(resetBench);

/** The transcript of two running sub-agents, whose last message also started a command that has not answered. */
function transcriptAtWork(): FollowLine[] {
  const lines = transcriptWithSubAgent(2, 2);
  const last = lines.at(-1);
  assert.ok(last !== undefined);
  const written = JSON.parse(last.text) as { message: { content: unknown[] } };
  written.message.content.unshift({ type: "tool_use", id: "toolu_run", name: "Bash", input: { command: "npm test" } });
  const text = JSON.stringify(written);
  return [...lines.slice(0, -1), { start: last.start, end: last.start + Buffer.byteLength(text) + 1, text }];
}

/** What the chat draws with everything the small views in it draw, however deep. */
function drawnDeep(chat: Chat): ElementNode[] {
  const deep = (cx: Chat["cx"]): ElementNode[] =>
    cx.children.flatMap((child) => {
      const tree = elementTree(child.view.render(child.cx));
      return [...(typeof tree === "string" ? [] : [tree]), ...deep(child.cx as Chat["cx"])];
    });
  return [drawn(chat.view, chat.cx), ...deep(chat.cx)];
}

/** The marks of a chat at work: the group's, the command's, and for each sub-agent its row's, its call's and its entry's. */
const AT_WORK = [
  "#group-running",
  ":0-mark",
  ":1-dot",
  ":1-current",
  ":2-dot",
  ":2-current",
  "list-toolu_agent_1-dot",
  "list-toolu_agent_2-dot",
];

/** The ids of the elements that pulse. */
const pulsing = (trees: readonly ElementNode[]): string[] =>
  trees
    .flatMap((tree) => every(tree, (node) => node.calls.some((made) => made.name === "loop")))
    .map((node) => String(idOf(node)));

const redrawn = (trees: readonly ElementNode[]): string[] =>
  trees.flatMap(redrawingLoops).map((node) => String(idOf(node)));

describe("the marks that pulse in a chat", () => {
  for (const look of ["terminal", "cards"] as const)
    for (const status of ["working", "blocked"] as const)
      it(`leave the chat as drawn while its agent is ${status}, in the ${look} look`, async () => {
        layout.options = { subagents_view: "chat", conversation_look: look };
        const terminal = freshTerminal();
        listTerminals([terminal], status);
        transcript.lines = transcriptAtWork();
        // The sub-agents read a file now: their last line starts the reading and nothing answers it.
        subAgentTranscript.lines = longTranscript(1).slice(0, 3);
        const chat = await opened(begin(terminal));
        await quiet(chat);
        const trees = drawnDeep(chat);
        const own = status === "working" ? "chat-status-working" : "chat-pill-dot";
        assert.equal(pulsing(trees).length, AT_WORK.length + 1, `pulsing: ${pulsing(trees).join(", ")}`);
        for (const mark of [own, ...AT_WORK])
          assert.ok(
            pulsing(trees).some((id) => id.endsWith(mark)),
            `no mark ${mark} pulses`,
          );
        assert.deepEqual(redrawn(trees), []);
      });
});
