// A long Claude Code transcript made of synthetic lines: each turn is a person's message, an assistant reply with
// markdown, a file read, an edit and a closing reply, the shapes a working session writes most.
import type { FollowLine } from "@herdr-ade/agent-port";

const SESSION = "5f4d3c2b-1a09-4e8d-9c7b-6a5948372615";
const FIRST_TIME = Date.parse("2026-12-20T09:00:00.000Z");

const REPLY = [
  "I read the module and found where the state changes. Here is what I will do:",
  "",
  "- keep the **reader** as it is",
  "- move the `parse` step behind one function",
  "- add a test for the empty case",
  "",
  "```ts",
  "export function parse(text: string): string[] {",
  '  return text.split("\\n").filter((line) => line !== "");',
  "}",
  "```",
].join("\n");

const CLOSING = "Done: the parse step is behind one function and the empty case has a test. All the tests pass.";

/** An id that is the same on every run, so two runs of the bench draw the same transcript. */
const idOf = (kind: number, index: number): string =>
  `${kind.toString(16).padStart(8, "0")}-0000-4000-8000-${index.toString(16).padStart(12, "0")}`;

type Written = { readonly parent: string; readonly lines: readonly Record<string, unknown>[] };

/** The lines of one turn, each chained to the one before it as Claude Code chains them. */
function turnLines(index: number, parent: string): Written {
  const at = (step: number): string => new Date(FIRST_TIME + index * 60_000 + step * 1000).toISOString();
  const base = { isSidechain: false, userType: "external", cwd: "/work", sessionId: SESSION, version: "2.1.351" };
  const user = idOf(1, index);
  const reply = idOf(2, index);
  const read = idOf(3, index);
  const readResult = idOf(4, index);
  const edit = idOf(5, index);
  const editResult = idOf(6, index);
  const closing = idOf(7, index);
  const assistant = (
    uuid: string,
    before: string,
    step: number,
    id: string,
    content: unknown[],
    stop: string | null,
  ) => ({
    ...base,
    parentUuid: before,
    type: "assistant",
    uuid,
    timestamp: at(step),
    message: { id, type: "message", role: "assistant", model: "claude-opus-5-5", content, stop_reason: stop },
  });
  const answer = (uuid: string, before: string, step: number, tool: string, content: string, record: unknown) => ({
    ...base,
    parentUuid: before,
    type: "user",
    uuid,
    timestamp: at(step),
    message: { role: "user", content: [{ tool_use_id: tool, type: "tool_result", content, is_error: false }] },
    toolUseResult: record,
  });
  const readCall = `toolu_read_${index}`;
  const editCall = `toolu_edit_${index}`;
  return {
    parent: closing,
    lines: [
      {
        ...base,
        parentUuid: parent,
        type: "user",
        uuid: user,
        timestamp: at(0),
        message: { role: "user", content: `Turn ${index}: tidy the parser and cover the empty case.` },
      },
      assistant(reply, user, 1, `msg_reply_${index}`, [{ type: "text", text: REPLY }], null),
      assistant(
        read,
        reply,
        2,
        `msg_reply_${index}`,
        [{ type: "tool_use", id: readCall, name: "Read", input: { file_path: "/work/src/parser.ts" } }],
        "tool_use",
      ),
      answer(readResult, read, 3, readCall, "export function parse() {}", { numLines: 12 }),
      assistant(
        edit,
        readResult,
        4,
        `msg_edit_${index}`,
        [
          {
            type: "tool_use",
            id: editCall,
            name: "Edit",
            input: { file_path: "/work/src/parser.ts", old_string: "parse() {}", new_string: "parse(text: string) {}" },
          },
        ],
        "tool_use",
      ),
      answer(editResult, edit, 5, editCall, "The file /work/src/parser.ts has been updated.", {}),
      assistant(closing, editResult, 6, `msg_closing_${index}`, [{ type: "text", text: CLOSING }], "end_turn"),
    ],
  };
}

/**
 * The lines of a transcript of that many turns, with the byte range each holds in the file, as the helper reports them.
 *
 * @param {number} turns - How many turns the transcript holds.
 * @returns {FollowLine[]} The whole lines, in file order.
 */
export function longTranscript(turns: number): FollowLine[] {
  const lines: FollowLine[] = [];
  let start = 0;
  let parent = "";
  for (let index = 0; index < turns; index += 1) {
    const written = turnLines(index, parent);
    parent = written.parent;
    for (const record of written.lines) {
      const text = JSON.stringify(record);
      const end = start + Buffer.byteLength(text) + 1;
      lines.push({ start, end, text });
      start = end;
    }
  }
  return lines;
}
