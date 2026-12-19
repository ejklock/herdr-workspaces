import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { Attachment } from "../../src/chat-view/attachments.ts";
import { MessageQueue, type QueuedMessage } from "../../src/chat-view/queue.ts";

// The messages the chat keeps for each terminal until the agent's turn ends: an ordered list per terminal, oldest first.

const A = "term-a";
const B = "term-b";
const file = (name: string): Attachment => ({ path: `/files/${name}`, name, size: 10, image: false });
const texts = (messages: readonly QueuedMessage[]): string[] => messages.map(message => message.text);

/** A queue of terminal A holding the messages `one`, `two` and `three`, in that order. */
function filled(): { queue: MessageQueue; added: QueuedMessage[] } {
  const queue = new MessageQueue();
  const added = ["one", "two", "three"].map(text => queue.add(A, { text, files: [] }));
  return { queue, added };
}

describe("the queue of a terminal", () => {
  it("lists the messages in the order they were added, with their files", () => {
    const queue = new MessageQueue();
    queue.add(A, { text: "first", files: [file("a.png")] });
    queue.add(A, { text: "second", files: [] });
    assert.deepEqual(texts(queue.list(A)), ["first", "second"]);
    assert.deepEqual(queue.list(A)[0]?.files, [file("a.png")]);
  });

  it("gives every message an id of its own", () => {
    const { added } = filled();
    assert.equal(new Set(added.map(message => message.id)).size, 3);
  });

  it("is empty for a terminal nothing was added for, and gives nothing from it", () => {
    const queue = new MessageQueue();
    assert.deepEqual(queue.list(A), []);
    assert.equal(queue.takeNext(A), undefined);
    assert.equal(queue.take(A, 1), undefined);
  });
});

describe("taking the next message", () => {
  it("gives the oldest, and each message only once", () => {
    const { queue } = filled();
    assert.equal(queue.takeNext(A)?.text, "one");
    assert.equal(queue.takeNext(A)?.text, "two");
    assert.equal(queue.takeNext(A)?.text, "three");
    assert.equal(queue.takeNext(A), undefined);
    assert.deepEqual(queue.list(A), []);
  });

  it("leaves the other terminals' queues alone", () => {
    const { queue } = filled();
    queue.add(B, { text: "other", files: [] });
    queue.takeNext(A);
    assert.deepEqual(texts(queue.list(B)), ["other"]);
    assert.equal(queue.takeNext(B)?.text, "other");
    assert.deepEqual(texts(queue.list(A)), ["two", "three"]);
  });
});

describe("taking a named message out", () => {
  it("takes the one named and keeps the order of the rest", () => {
    const { queue, added } = filled();
    assert.equal(queue.take(A, added[1]?.id ?? -1)?.text, "two");
    assert.deepEqual(texts(queue.list(A)), ["one", "three"]);
  });

  it("gives nothing for an id the terminal's queue does not hold, and changes nothing", () => {
    const { queue, added } = filled();
    assert.equal(queue.take(B, added[0]?.id ?? -1), undefined);
    assert.equal(queue.take(A, 9999), undefined);
    assert.deepEqual(texts(queue.list(A)), ["one", "two", "three"]);
  });

  it("takes a message only once", () => {
    const { queue, added } = filled();
    queue.take(A, added[0]?.id ?? -1);
    assert.equal(queue.take(A, added[0]?.id ?? -1), undefined);
  });
});

describe("putting a message back", () => {
  it("puts it back where it was, ahead of the messages added after it", () => {
    const { queue } = filled();
    const first = queue.takeNext(A);
    assert.ok(first);
    queue.add(A, { text: "four", files: [] });
    queue.restore(A, first);
    assert.deepEqual(texts(queue.list(A)), ["one", "two", "three", "four"]);
  });

  it("puts a message from the middle back between its neighbours", () => {
    const { queue, added } = filled();
    const second = queue.take(A, added[1]?.id ?? -1);
    assert.ok(second);
    queue.restore(A, second);
    assert.deepEqual(texts(queue.list(A)), ["one", "two", "three"]);
  });
});

describe("whether any message waits", () => {
  it("is false for a new queue, true once a message was added to any terminal, and false again once every message was taken", () => {
    const queue = new MessageQueue();
    assert.equal(queue.waiting(), false);
    const first = queue.add(A, { text: "one", files: [] });
    queue.add(B, { text: "other", files: [] });
    assert.equal(queue.waiting(), true);
    queue.take(A, first.id);
    assert.equal(queue.waiting(), true);
    queue.takeNext(B);
    assert.equal(queue.waiting(), false);
  });

  it("is false after the queues of closed terminals were dropped", () => {
    const { queue } = filled();
    queue.forgetClosed(new Set());
    assert.equal(queue.waiting(), false);
  });
});

describe("forgetting closed terminals", () => {
  it("drops the queue of a terminal that no longer exists and keeps the others", () => {
    const { queue } = filled();
    queue.add(B, { text: "other", files: [] });
    queue.forgetClosed(new Set([B]));
    assert.deepEqual(queue.list(A), []);
    assert.deepEqual(texts(queue.list(B)), ["other"]);
  });
});
