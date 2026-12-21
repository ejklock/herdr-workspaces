import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { CHAT_PANES_SHARED, parseChatPanePairs } from "@herdr-ade/kernel";

describe("the shared key that lists the chat panes", () => {
  it("is the name the chat toggle writes and the workspaces sidebar reads", () => {
    assert.equal(CHAT_PANES_SHARED, "chat.panes");
  });

  it("reads each [chat pane, terminal] pair of a valid value", () => {
    assert.deepEqual(
      parseChatPanePairs([
        ["p3", "t1"],
        ["box/p4", "box/t2"],
      ]),
      [
        ["p3", "t1"],
        ["box/p4", "box/t2"],
      ],
    );
  });

  it("reads none for a missing value", () => {
    assert.deepEqual(parseChatPanePairs(undefined), []);
    assert.deepEqual(parseChatPanePairs(null), []);
  });

  it("reads none for a value that is not a list", () => {
    for (const value of ["p1,t1", 3, true, {}, { p1: "t1" }, new Map([["p1", "t1"]])]) {
      assert.deepEqual(parseChatPanePairs(value), [], String(value));
    }
  });

  it("drops each entry that is not a pair of two texts and keeps the valid pairs around it", () => {
    assert.deepEqual(
      parseChatPanePairs([["p1", "t1"], ["p2"], ["p3", "t3", "x"], ["p4", 4], [5, "t5"], "p6", null, {}, ["p7", "t7"]]),
      [
        ["p1", "t1"],
        ["p7", "t7"],
      ],
    );
  });

  it("reads an empty list as no pairs", () => {
    assert.deepEqual(parseChatPanePairs([]), []);
  });

  it("keeps a repeated pair as often as it is listed", () => {
    assert.deepEqual(
      parseChatPanePairs([
        ["p1", "t1"],
        ["p1", "t1"],
      ]),
      [
        ["p1", "t1"],
        ["p1", "t1"],
      ],
    );
  });
});
