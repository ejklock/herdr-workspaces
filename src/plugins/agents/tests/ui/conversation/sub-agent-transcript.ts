// A Claude Code transcript that ends with the main agent starting one sub-agent: the chat then draws the list of
// sub-agents under the card, which ↑ and ↓ move a highlight over while the field is empty.
import type { FollowLine } from "@herdr-ade/agent-port";
import { longTranscript } from "./long-transcript.ts";

const SUB_AGENT_CALL = "toolu_agent_1";

/**
 * The lines of a transcript of that many turns, followed by one more line in which the main agent starts a sub-agent.
 *
 * @param {number} turns - How many ordinary turns come first.
 * @returns {FollowLine[]} The whole lines, in file order.
 */
export function transcriptWithSubAgent(turns: number): FollowLine[] {
  const lines = longTranscript(turns);
  const last = lines.at(-1);
  if (last === undefined) throw new Error("the transcript holds no line to follow");
  const before = JSON.parse(last.text) as { uuid: string; sessionId: string; cwd: string; version: string };
  const text = JSON.stringify({
    isSidechain: false,
    userType: "external",
    cwd: before.cwd,
    sessionId: before.sessionId,
    version: before.version,
    parentUuid: before.uuid,
    type: "assistant",
    uuid: "00000009-0000-4000-8000-000000000001",
    timestamp: "2026-12-20T10:00:00.000Z",
    message: {
      id: "msg_agent_1",
      type: "message",
      role: "assistant",
      model: "claude-opus-5-5",
      content: [
        {
          type: "tool_use",
          id: SUB_AGENT_CALL,
          name: "Agent",
          input: { subagent_type: "reviewer", description: "review the parser", prompt: "review the parser" },
        },
      ],
      stop_reason: "tool_use",
    },
  });
  return [...lines, { start: last.end, end: last.end + Buffer.byteLength(text) + 1, text }];
}
