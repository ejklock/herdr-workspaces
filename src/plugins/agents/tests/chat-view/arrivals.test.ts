import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { Arrivals } from "../../src/chat-view/arrivals.ts";

describe("which turns fade in", () => {
  it("is none for the turns a conversation opens with", () => {
    const arrivals = new Arrivals();
    assert.deepEqual([...arrivals.observe(["a", "b"], 1)], []);
  });

  it("is the turn that arrives while the conversation is shown, until the entrance has started", () => {
    const arrivals = new Arrivals();
    arrivals.observe(["a"], 1);
    assert.deepEqual([...arrivals.observe(["a", "b"], 1)], ["b"]);
    assert.deepEqual([...arrivals.observe(["a", "b"], 1)], ["b"]);
    arrivals.start();
    assert.deepEqual([...arrivals.observe(["a", "b"], 1)], []);
  });

  it("is each of several turns that arrive together", () => {
    const arrivals = new Arrivals();
    arrivals.observe(["a"], 1);
    assert.deepEqual([...arrivals.observe(["a", "b", "c"], 1)].sort(), ["b", "c"]);
  });

  it("does not bring a turn back that arrived once", () => {
    const arrivals = new Arrivals();
    arrivals.observe(["a"], 1);
    arrivals.observe(["a", "b"], 1);
    arrivals.start();
    assert.deepEqual([...arrivals.observe(["a", "b", "c"], 1)], ["c"]);
  });

  it("is none for turns that an earlier page puts in front, or a reset puts in place of the conversation", () => {
    const arrivals = new Arrivals();
    arrivals.observe(["b"], 1);
    assert.deepEqual([...arrivals.observe(["a", "b"], 2)], []);
    assert.deepEqual([...arrivals.observe(["x", "y"], 3)], []);
    assert.deepEqual([...arrivals.observe(["x", "y", "z"], 3)], ["z"]);
  });

  it("can be read between observations, and is empty once the entrance has started", () => {
    const arrivals = new Arrivals();
    arrivals.observe(["a"], 1);
    arrivals.observe(["a", "b"], 1);
    assert.deepEqual([...arrivals.entering], ["b"]);
    arrivals.start();
    assert.deepEqual([...arrivals.entering], []);
  });

  it("drops a pending arrival when another conversation takes its place", () => {
    const arrivals = new Arrivals();
    arrivals.observe(["a"], 1);
    arrivals.observe(["a", "b"], 1);
    assert.deepEqual([...arrivals.observe(["q"], 2)], []);
  });
});
