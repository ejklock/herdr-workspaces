// Test design: the shared value the editor's sidebar views read, through the function the chat's session calls.
//
// | Case            | Scenario                                                    | Asserts                                        |
// | a folder moved  | two chats tell theirs, one moves, a third terminal is closed | the value holds the open ones' last folder     |
// | the same folder | told again                                                  | nothing is written and no terminal is listed   |
// | a refused write | the host throws on the write                                | one line is reported and nothing is thrown     |
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { folderTeller, type FolderHost } from "#adapters/chat-folders.ts";

/** A host over one shared value, with the writes and the reports it was given. */
function host(value: unknown, open: readonly string[], over: Partial<FolderHost> = {}) {
  const world = { value, writes: 0, reports: [] as string[] };
  const tell = folderTeller({
    shared: (key) => (key === "chat.folders" ? world.value : undefined),
    setShared: (key, next) => {
      assert.equal(key, "chat.folders");
      world.value = next;
      world.writes += 1;
    },
    terminals: () => open.map((address) => ({ address })),
    report: (message) => world.reports.push(message),
    ...over,
  });
  return { world, tell };
}

describe("telling where a chat's agent works", () => {
  it("keeps what the other chats told and forgets a closed terminal", () => {
    const { world, tell } = host([["gone", "/x"]], ["t1", "box/t1"]);
    tell("t1", "/a");
    tell("box/t1", "/b");
    tell("t1", "/a/sub");
    assert.deepEqual(world.value, [
      ["box/t1", "/b"],
      ["t1", "/a/sub"],
    ]);
  });

  it("writes nothing for a folder already told", () => {
    const { world, tell } = host([["t1", "/a"]], [], { terminals: () => assert.fail("listed the terminals") });
    tell("t1", "/a");
    assert.equal(world.writes, 0);
  });

  it("reports a write the host refused and throws nothing", () => {
    const { world, tell } = host(undefined, [], {
      setShared: () => {
        throw new Error("read-only");
      },
    });
    tell("t1", "/a");
    assert.deepEqual(world.reports, ["The folder of t1 was not shared: Error: read-only"]);
  });
});
