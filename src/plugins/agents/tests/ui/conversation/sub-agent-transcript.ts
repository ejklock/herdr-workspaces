// A Claude Code transcript that ends with the main agent starting one or two sub-agents: the chat then draws the list of
// sub-agents under the card, which ↑ and ↓ move a highlight over while the field is empty.
import type { FollowLine, Turn } from "@herdr-ade/agent-port";
import { longTranscript } from "./long-transcript.ts";

const SUB_AGENTS = [
  { id: "toolu_agent_1", type: "reviewer", description: "review the parser" },
  { id: "toolu_agent_2", type: "writer", description: "write the parser's tests" },
] as const;

/**
 * The lines of a transcript of that many turns, followed by one more line in which the main agent starts sub-agents.
 *
 * @param {number} turns - How many ordinary turns come first.
 * @param {1 | 2} [subAgents] - How many sub-agents the last line starts: the reviewer, then the writer.
 * @returns {FollowLine[]} The whole lines, in file order.
 */
export function transcriptWithSubAgent(turns: number, subAgents: 1 | 2 = 1): FollowLine[] {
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
      content: SUB_AGENTS.slice(0, subAgents).map((agent) => ({
        type: "tool_use",
        id: agent.id,
        name: "Agent",
        input: { subagent_type: agent.type, description: agent.description, prompt: agent.description },
      })),
      stop_reason: "tool_use",
    },
  });
  return [...lines, { start: last.end, end: last.end + Buffer.byteLength(text) + 1, text }];
}

/** One turn in which the main agent started the sub-agent of each call id. */
export const turnNaming = (...callIds: readonly string[]): Turn => ({
  id: "turn-1",
  items: callIds.map((callId) => ({
    kind: "tool-call",
    id: `item-${callId}`,
    callId,
    name: "Agent",
    input: {},
    result: null,
    view: {
      kind: "agent",
      agentType: "reviewer",
      task: "review the parser",
      background: false,
      agentId: null,
      state: "running",
      toolUses: null,
      durationMs: null,
      summary: null,
    },
  })),
  startedAt: 1,
  endedAt: 2,
  finished: true,
});
