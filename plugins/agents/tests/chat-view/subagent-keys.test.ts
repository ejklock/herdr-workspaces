import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { listKeysLive, pressListKey, runningLabel } from "../../src/chat-view/subagent-keys.ts";

// The list under the card from the keyboard, and the card's count of running sub-agents. The list holds `main` at
// index 0 and the sub-agents after it; nothing is highlighted until ↑ is pressed in an empty field.

describe("when the list takes the arrows", () => {
  it("does with an empty field, the completion menu closed and a sub-agent listed", () => {
    assert.equal(listKeysLive({ fieldText: "", menuOpen: false, entries: 3 }), true);
  });

  it("does not while the field holds text: the arrows move the caret", () => {
    assert.equal(listKeysLive({ fieldText: "hi", menuOpen: false, entries: 3 }), false);
  });

  it("does not while the completion menu is open: the arrows move the menu", () => {
    assert.equal(listKeysLive({ fieldText: "", menuOpen: true, entries: 3 }), false);
  });

  it("does not when the list holds only main", () => {
    assert.equal(listKeysLive({ fieldText: "", menuOpen: false, entries: 1 }), false);
  });
});

describe("a key pressed while the list takes the arrows", () => {
  it("↑ with nothing highlighted highlights the last sub-agent", () => {
    assert.deepEqual(pressListKey({ highlight: undefined, entries: 4 }, "up"), { kind: "highlight", index: 3 });
  });

  it("↑ and ↓ move the highlight one entry", () => {
    assert.deepEqual(pressListKey({ highlight: 3, entries: 4 }, "up"), { kind: "highlight", index: 2 });
    assert.deepEqual(pressListKey({ highlight: 1, entries: 4 }, "down"), { kind: "highlight", index: 2 });
  });

  it("↑ on the first entry stays there, ↓ on the last stays there", () => {
    assert.deepEqual(pressListKey({ highlight: 0, entries: 4 }, "up"), { kind: "highlight", index: 0 });
    assert.deepEqual(pressListKey({ highlight: 3, entries: 4 }, "down"), { kind: "highlight", index: 3 });
  });

  it("↓ with nothing highlighted is left to the field", () => {
    assert.deepEqual(pressListKey({ highlight: undefined, entries: 4 }, "down"), { kind: "unhandled" });
  });

  it("Enter opens the highlighted entry", () => {
    assert.deepEqual(pressListKey({ highlight: 2, entries: 4 }, "enter"), { kind: "open", index: 2 });
  });

  it("Enter with nothing highlighted is left to the card, which sends as it always does", () => {
    assert.deepEqual(pressListKey({ highlight: undefined, entries: 4 }, "enter"), { kind: "unhandled" });
  });

  it("Esc clears the highlight, and with nothing highlighted is left to the view", () => {
    assert.deepEqual(pressListKey({ highlight: 1, entries: 4 }, "escape"), { kind: "highlight", index: undefined });
    assert.deepEqual(pressListKey({ highlight: undefined, entries: 4 }, "escape"), { kind: "unhandled" });
  });

  it("a highlight past the list's end, after the list shrank, counts from its last entry", () => {
    assert.deepEqual(pressListKey({ highlight: 7, entries: 3 }, "up"), { kind: "highlight", index: 1 });
    assert.deepEqual(pressListKey({ highlight: 7, entries: 3 }, "enter"), { kind: "open", index: 2 });
  });
});

describe("the card's count of running sub-agents", () => {
  it("says nothing while none runs", () => {
    assert.equal(runningLabel(0), undefined);
  });

  it("is singular for one", () => {
    assert.equal(runningLabel(1), "1 sub-agent running");
  });

  it("is plural for more", () => {
    assert.equal(runningLabel(2), "2 sub-agents running");
  });
});
