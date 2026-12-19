import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { newestPersonId, personIds, PendingMessages, type PendingMessage } from "../../src/chat-view/pending.ts";
import type { Turn, TurnItem } from "../../src/port/conversation.ts";

// The messages just sent and not yet in the transcript: each terminal keeps a list in send order. The transcript's
// person items newer than the newest one held at the first send are counted, and that many messages, oldest first, are
// dropped; each message is also dropped 30 s after its own send by the local clock.

const T = "term-1";
const sent = (text: string, at = 1000): PendingMessage => ({ text, files: [], at });

const person = (id: string): TurnItem => ({ kind: "person", id, body: [{ kind: "text", text: id }], images: [] });
const agent = (id: string): TurnItem => ({ kind: "agent-text", id, body: [{ kind: "text", text: id }] });
const turn = (id: string, items: TurnItem[]): Turn => ({ id, items, startedAt: null, endedAt: null, finished: true });

const texts = (messages: readonly PendingMessage[]): string[] => messages.map(message => message.text);

describe("the messages sent and shown as pending", () => {
  it("shows one message while the conversation's newest person item is the one it was sent after", () => {
    const pending = new PendingMessages();
    pending.record(T, sent("m1"), "p1");
    assert.deepEqual(pending.current(T, ["p0", "p1"], 1000), [sent("m1")]);
    assert.deepEqual(pending.current(T, ["p0", "p1"], 5000), [sent("m1")]);
  });

  it("shows two messages, in the order sent, when nothing has landed", () => {
    const pending = new PendingMessages();
    pending.record(T, sent("m1"), "p1");
    pending.record(T, sent("m2", 1200), "p1");
    assert.deepEqual(texts(pending.current(T, ["p1"], 1300)), ["m1", "m2"]);
  });

  it("shows only the second message once the first has landed", () => {
    const pending = new PendingMessages();
    pending.record(T, sent("m1"), "p1");
    pending.record(T, sent("m2", 1200), "p1");
    assert.deepEqual(texts(pending.current(T, ["p1", "p2"], 1300)), ["m2"]);
    assert.deepEqual(texts(pending.current(T, ["p1", "p2"], 1400)), ["m2"]);
  });

  it("shows none once both have landed, and never shows them again", () => {
    const pending = new PendingMessages();
    pending.record(T, sent("m1"), "p1");
    pending.record(T, sent("m2", 1200), "p1");
    assert.deepEqual(pending.current(T, ["p1", "p2", "p3"], 1300), []);
    assert.deepEqual(pending.current(T, ["p1"], 1400), []);
  });

  it("drops the oldest message for a newer person item that was typed in the terminal", () => {
    const pending = new PendingMessages();
    pending.record(T, sent("m1"), "p1");
    pending.record(T, sent("m2", 1200), "p1");
    assert.deepEqual(texts(pending.current(T, ["p1", "typed-in-terminal"], 1300)), ["m2"]);
  });

  it("counts a person item that landed before a later message was sent", () => {
    const pending = new PendingMessages();
    pending.record(T, sent("m1"), "p1");
    assert.deepEqual(texts(pending.current(T, ["p1", "p2"], 1100)), []);
    pending.record(T, sent("m2", 1200), "p2");
    assert.deepEqual(texts(pending.current(T, ["p1", "p2"], 1300)), ["m2"]);
    assert.deepEqual(texts(pending.current(T, ["p1", "p2", "p3"], 1400)), []);
  });

  it("is still shown when earlier turns are loaded and the newest person item is unchanged", () => {
    const pending = new PendingMessages();
    pending.record(T, sent("m1"), "p9");
    const loaded = [turn("p3", [person("p3")]), turn("p9", [person("p9"), agent("a9")])];
    assert.deepEqual(texts(pending.current(T, personIds(loaded), 1500)), ["m1"]);
    const withEarlier = [turn("p1", [person("p1")]), ...loaded];
    assert.deepEqual(texts(pending.current(T, personIds(withEarlier), 1600)), ["m1"]);
  });

  it("is dropped when the first person item appears after a send into a conversation that held none", () => {
    const pending = new PendingMessages();
    pending.record(T, sent("m1"), undefined);
    assert.deepEqual(texts(pending.current(T, [], 1500)), ["m1"]);
    assert.deepEqual(pending.current(T, ["p1"], 2000), []);
  });

  it("keeps each message for 30 s from its own send: shown at 29.9 s, dropped at 30 s", () => {
    const pending = new PendingMessages();
    pending.record(T, sent("m1", 1000), "p1");
    pending.record(T, sent("m2", 11_000), "p1");
    assert.deepEqual(texts(pending.current(T, ["p1"], 1000 + 29_900)), ["m1", "m2"]);
    assert.deepEqual(texts(pending.current(T, ["p1"], 1000 + 30_000)), ["m2"]);
    assert.deepEqual(texts(pending.current(T, ["p1"], 11_000 + 29_900)), ["m2"]);
    assert.deepEqual(pending.current(T, ["p1"], 11_000 + 30_000), []);
  });

  it("starts a list of its own for a send made after every earlier message has expired", () => {
    const pending = new PendingMessages();
    pending.record(T, sent("old", 1000), "p1");
    pending.record(T, sent("new", 40_000), "p5");
    assert.deepEqual(texts(pending.current(T, ["p1", "p5"], 40_100)), ["new"]);
  });

  it("drops every message when the newest person item changes to one the conversation did not hold, as /clear or a new session does", () => {
    const pending = new PendingMessages();
    pending.record(T, sent("m1"), "p5");
    pending.record(T, sent("m2", 1200), "p5");
    assert.deepEqual(pending.current(T, ["q1"], 1300), []);
    assert.deepEqual(pending.current(T, ["p5"], 1400), []);
  });

  it("drops every message when the conversation holds no person item any more", () => {
    const pending = new PendingMessages();
    pending.record(T, sent("m1"), "p5");
    assert.deepEqual(pending.current(T, [], 1300), []);
  });

  it("is kept apart for each terminal", () => {
    const pending = new PendingMessages();
    pending.record("a", sent("for a"), "pa");
    pending.record("b", sent("for b"), "pb");
    assert.deepEqual(pending.current("a", ["pa", "pa2"], 1100), []);
    assert.deepEqual(texts(pending.current("b", ["pb"], 1100)), ["for b"]);
    assert.deepEqual(pending.current("c", [], 1100), []);
  });

  it("is forgotten for a terminal that no longer exists", () => {
    const pending = new PendingMessages();
    pending.record("a", sent("m1"), "p1");
    pending.record("b", sent("m1"), "p1");
    pending.forgetClosed(new Set(["b"]));
    assert.deepEqual(pending.current("a", ["p1"], 1100), []);
    assert.equal(pending.current("b", ["p1"], 1100).length, 1);
  });
});

describe("the person items of a conversation", () => {
  it("are the person item of each turn that has one, oldest first", () => {
    const turns = [turn("p1", [person("p1")]), turn("a2", [agent("a2")]), turn("p3", [person("p3"), agent("a3")])];
    assert.deepEqual(personIds(turns), ["p1", "p3"]);
  });

  it("are none for a conversation without a person item", () => {
    assert.deepEqual(personIds([]), []);
    assert.deepEqual(personIds([turn("a1", [agent("a1")])]), []);
  });

  it("have the newest one as the person item of the last turn that has one", () => {
    const turns = [turn("p1", [person("p1")]), turn("p2", [person("p2"), agent("a2")])];
    assert.equal(newestPersonId(turns), "p2");
    assert.equal(newestPersonId([turn("p1", [person("p1")]), turn("a2", [agent("a2")])]), "p1");
    assert.equal(newestPersonId([]), undefined);
  });
});
