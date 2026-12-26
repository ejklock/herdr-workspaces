// What a chat pane says of the terminal it stands in for.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { chatTerminals, statusInFront } from "../../src/chat/chat-terminals.ts";

const program = {
  name: "Claude Code",
  key: "claude",
  agent: true,
  shell: false,
  icon: "agents/claude.svg",
  tint: false,
};
const row = { address: "t1", title: "✳ Fix the login", status: "working", program };

describe("the terminal behind a chat pane", () => {
  it("gives each chat pane its terminal's title, status and program with its icon", () => {
    const found = chatTerminals(
      [
        ["p1", "t1"],
        ["p2", "work/t2"],
      ],
      () => [row, { address: "work/t2", title: "", status: null, program: null }],
    );
    assert.deepEqual(Object.fromEntries(found), {
      p1: {
        address: "t1",
        title: "✳ Fix the login",
        status: "working",
        program: { name: "Claude Code", key: "claude", agent: true, icon: { path: "agents/claude.svg", tint: false } },
      },
      p2: { address: "work/t2", title: "", status: undefined, program: undefined },
    });
  });

  it("gives the status Herdr shows, not the word the agent rests with", () => {
    const status = (over: object) => chatTerminals([["p1", "t1"]], () => [{ ...row, ...over }]).get("p1")?.status;
    assert.equal(status({ status: "done", turn: 3, labels: { "herdr.seen": "3" } }), "idle");
    assert.equal(status({ status: "idle", turn: 3, labels: { "herdr.seen": "2" } }), "done");
    assert.equal(status({ status: "error", turn: 3, labels: { "herdr.seen": "3" } }), "blocked");
  });

  it("gives nothing for a chat whose terminal is gone", () => {
    assert.equal(chatTerminals([["p1", "t9"]], () => [row]).size, 0);
  });

  it("does not read the terminals while no chat is open, so a view with no chat is not drawn again for them", () => {
    for (const shared of [undefined, null, [], "p1"])
      assert.equal(chatTerminals(shared, () => assert.fail("the terminals were read")).size, 0);
  });

  it("reads the terminals once however many chats are open", () => {
    let reads = 0;
    chatTerminals(
      [
        ["p1", "t1"],
        ["p2", "t1"],
        ["p3", "t1"],
      ],
      () => {
        reads += 1;
        return [row];
      },
    );
    assert.equal(reads, 1);
  });
});

describe("the status of a chat in front of the person", () => {
  it("is idle once done, and any other as it is", () => {
    assert.deepEqual(
      (["done", "blocked", "working", "idle", undefined] as const).map((status) => statusInFront(status, true)),
      ["idle", "blocked", "working", "idle", undefined],
    );
  });

  it("stays done while the person looks elsewhere", () => {
    assert.equal(statusInFront("done", false), "done");
  });
});
