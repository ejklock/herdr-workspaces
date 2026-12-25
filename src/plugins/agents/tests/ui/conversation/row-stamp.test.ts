// By what the window of a turn tells that a row it left out draws something else, though each line the agent writes makes
// the rows of its turn anew.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { ToolCallItem, ToolResult, Turn, TurnItem } from "@herdr-ade/agent-port";
import { ConversationRows } from "#chat-view/rows.ts";
import { rowStamp } from "#ui/conversation/row-stamp.ts";

const said = (text: string): TurnItem => ({ kind: "agent-text", id: "text", body: [{ kind: "text", text }] });
const printed = (text: string): ToolResult => ({ body: [{ kind: "text", text }], isError: false, images: [] });
const ran = (result: ToolResult | null): ToolCallItem => ({
  kind: "tool-call",
  id: "ran",
  callId: "call-ran",
  name: "Bash",
  input: {},
  result,
  view: {
    kind: "command",
    command: { kind: "text", text: "make" },
    output: (result?.body ?? []).filter((part) => part.kind === "text"),
    exitCode: result === null ? null : 0,
  },
});

/** The stamps of the rows of a turn that runs, made from nothing as each line makes them. */
const stamps = (...items: TurnItem[]): string[] => {
  const turn: Turn = { id: "t", items, startedAt: 1, endedAt: null, finished: false };
  return new ConversationRows()
    .of([turn])
    .flatMap(({ rows }) => rows)
    .map(rowStamp);
};

describe("the stamp of a row", () => {
  it("is the same for rows made anew from the same items", () => {
    const items = [said("One."), ran(printed("ok"))];
    assert.deepEqual(stamps(...items), stamps(...items));
    assert.equal(stamps(...items).length, 2);
  });

  it("changes as the agent's text grows, and for that row alone", () => {
    const [before, after] = [stamps(said("One."), ran(null)), stamps(said("One. Two."), ran(null))];
    assert.notEqual(before[0], after[0]);
    assert.equal(before[1], after[1]);
  });

  it("changes as a call of the group ends, and as its outcome differs", () => {
    const made = [ran(null), ran(printed("ok")), ran(printed("not ok")), ran({ ...printed("ok"), isError: true })];
    assert.equal(new Set(made.map((call) => stamps(call)[0])).size, made.length);
  });
});
