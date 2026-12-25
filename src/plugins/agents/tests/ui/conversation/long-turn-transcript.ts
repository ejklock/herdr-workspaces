// A Claude Code transcript that ends with one long turn, still running: many commands one after the other, each a row of
// its own with a line of the agent's text before it, or all in one group.
import type { FollowLine } from "@herdr-ade/agent-port";
import { longTranscript } from "./long-transcript.ts";

/** What the long turn is made of. */
export type LongTurn = "rows" | "group";

/**
 * The lines of a short turn, followed by those of a long one that has not ended.
 *
 * @param {number} commands - How many commands the long turn ran.
 * @param {LongTurn} made - Whether the agent writes before each command, which parts them.
 * @returns {FollowLine[]} The whole lines, in file order.
 */
export function longTurn(commands: number, made: LongTurn): FollowLine[] {
  const lines = longTranscript(1);
  const last = lines.at(-1);
  if (last === undefined) throw new Error("the transcript holds no line to follow");
  const before = JSON.parse(last.text) as { uuid: string; sessionId: string; cwd: string; version: string };
  let parent = before.uuid;
  let start = last.end;
  let written = 0;
  const add = (record: Record<string, unknown>): void => {
    written += 1;
    const uuid = `0000000a-0000-4000-8000-${String(written).padStart(12, "0")}`;
    const text = JSON.stringify({
      isSidechain: false,
      userType: "external",
      cwd: before.cwd,
      sessionId: before.sessionId,
      version: before.version,
      parentUuid: parent,
      uuid,
      timestamp: new Date(Date.parse("2026-12-20T10:00:00.000Z") + written * 1000).toISOString(),
      ...record,
    });
    const end = start + Buffer.byteLength(text) + 1;
    lines.push({ start, end, text });
    start = end;
    parent = uuid;
  };
  const says = (id: string, content: unknown): void =>
    add({
      type: "assistant",
      message: {
        id,
        type: "message",
        role: "assistant",
        model: "claude-opus-5-5",
        content: [content],
        stop_reason: "tool_use",
      },
    });
  add({ type: "user", message: { role: "user", content: "Run every command." } });
  for (let at = 0; at < commands; at += 1) {
    if (made === "rows") says(`msg_text_${at}`, { type: "text", text: `Step ${at}.` });
    const id = `toolu_long_${at}`;
    says(`msg_call_${at}`, { type: "tool_use", id, name: "Bash", input: { command: `echo ${at}` } });
    add({
      type: "user",
      message: {
        role: "user",
        content: [{ tool_use_id: id, type: "tool_result", content: String(at), is_error: false }],
      },
      toolUseResult: { stdout: String(at), stderr: "", interrupted: false },
    });
  }
  return lines;
}
