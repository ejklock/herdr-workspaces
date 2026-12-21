import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  browseAfterEdit,
  historyKeysLive,
  historyOf,
  pressHistoryKey,
  routeListKey,
  type Browse,
} from "../../src/chat-view/input-history.ts";
import type { Turn } from "@herdr-ade/agent-port/conversation.ts";

// ↑ and ↓ in the card's field bring back the messages the person sent, newest first, as a shell does: only from the
// draft's first line (↑) or its last (↓); elsewhere they move the caret a line. ↓ past the newest gives back the draft
// the person had before browsing.

const turn = (id: string, text: string | undefined): Turn => ({
  id,
  items: text === undefined ? [] : [{ kind: "person", id, body: [{ kind: "text", text }], images: [] }],
  startedAt: null,
  endedAt: null,
  finished: true,
});

const ENTRIES = ["newest", "middle", "oldest"];

describe("the sent messages the arrows bring back", () => {
  it("are the person's messages, newest first, then the ones still pending after them", () => {
    assert.deepEqual(historyOf([turn("a", "first"), turn("b", "second")], ["just sent"]), [
      "just sent",
      "second",
      "first",
    ]);
  });

  it("leave out a turn with no message, a blank one and a message sent twice in a row", () => {
    assert.deepEqual(historyOf([turn("a", "same"), turn("b", undefined), turn("c", "  "), turn("d", "same")], []), [
      "same",
    ]);
  });

  it("leave out a message the transcript holds only in part", () => {
    const cut: Turn = {
      ...turn("a", "x"),
      items: [
        {
          kind: "person",
          id: "a",
          body: [
            { kind: "text", text: "start" },
            { kind: "elided", line: 1, start: 0, end: 9, bytes: 9 },
          ],
          images: [],
        },
      ],
    };
    assert.deepEqual(historyOf([cut, turn("b", "whole")], []), ["whole"]);
  });

  it("leave out a pending copy of the message the transcript already ends with", () => {
    assert.deepEqual(historyOf([turn("a", "hello")], ["hello"]), ["hello"]);
  });
});

describe("↑", () => {
  it("in an empty draft brings back the newest message, the caret at its first line's end", () => {
    assert.deepEqual(pressHistoryKey({ text: "", caret: 0, browse: undefined, entries: ENTRIES }, "up"), {
      kind: "recall",
      text: "newest",
      caret: 6,
      browse: { index: 0, saved: "", shown: "newest" },
    });
  });

  it("on a draft's first line brings back the newest message and keeps the draft to give back", () => {
    const press = pressHistoryKey({ text: "typed\nmore", caret: 2, browse: undefined, entries: ENTRIES }, "up");
    assert.deepEqual(press, {
      kind: "recall",
      text: "newest",
      caret: 6,
      browse: { index: 0, saved: "typed\nmore", shown: "newest" },
    });
  });

  it("again goes to an older message, the caret on the first line so the next ↑ goes on", () => {
    const browse: Browse = { index: 0, saved: "", shown: "newest" };
    assert.deepEqual(pressHistoryKey({ text: "newest", caret: 6, browse, entries: ["newest", "two\nlines"] }, "up"), {
      kind: "recall",
      text: "two\nlines",
      caret: 3,
      browse: { index: 1, saved: "", shown: "two\nlines" },
    });
  });

  it("on a later line moves the caret up a line, at the same column or the line's end", () => {
    assert.deepEqual(pressHistoryKey({ text: "ab\nlonger", caret: 8, browse: undefined, entries: ENTRIES }, "up"), {
      kind: "caret",
      caret: 2,
    });
    assert.deepEqual(pressHistoryKey({ text: "abcd\nxy\nz", caret: 7, browse: undefined, entries: ENTRIES }, "up"), {
      kind: "caret",
      caret: 2,
    });
  });

  it("past the oldest message moves the caret to the start and goes no further", () => {
    const browse: Browse = { index: 2, saved: "", shown: "oldest" };
    assert.deepEqual(pressHistoryKey({ text: "oldest", caret: 6, browse, entries: ENTRIES }, "up"), {
      kind: "caret",
      caret: 0,
    });
  });

  it("with nothing sent yet only moves the caret to the start", () => {
    assert.deepEqual(pressHistoryKey({ text: "hi", caret: 2, browse: undefined, entries: [] }, "up"), {
      kind: "caret",
      caret: 0,
    });
  });
});

describe("↓", () => {
  it("while browsing goes to a newer message, the caret at its end", () => {
    const browse: Browse = { index: 2, saved: "draft", shown: "oldest" };
    assert.deepEqual(pressHistoryKey({ text: "oldest", caret: 0, browse, entries: ENTRIES }, "down"), {
      kind: "recall",
      text: "middle",
      caret: 6,
      browse: { index: 1, saved: "draft", shown: "middle" },
    });
  });

  it("past the newest message gives back the draft the person had and stops browsing", () => {
    const browse: Browse = { index: 0, saved: "my draft", shown: "newest" };
    assert.deepEqual(pressHistoryKey({ text: "newest", caret: 0, browse, entries: ENTRIES }, "down"), {
      kind: "recall",
      text: "my draft",
      caret: 8,
      browse: undefined,
    });
  });

  it("on a line above the last moves the caret down a line", () => {
    assert.deepEqual(pressHistoryKey({ text: "abcd\nxy", caret: 3, browse: undefined, entries: ENTRIES }, "down"), {
      kind: "caret",
      caret: 7,
    });
  });

  it("on the last line when not browsing only moves the caret to the end", () => {
    assert.deepEqual(pressHistoryKey({ text: "hi there", caret: 1, browse: undefined, entries: ENTRIES }, "down"), {
      kind: "caret",
      caret: 8,
    });
  });
});

describe("browsing after an edit", () => {
  it("goes on while the field holds what the arrows put there", () => {
    const browse: Browse = { index: 1, saved: "", shown: "middle" };
    assert.equal(browseAfterEdit(browse, "middle"), browse);
  });

  it("stops once the person edits it: the edited text is the draft that is sent", () => {
    assert.equal(browseAfterEdit({ index: 1, saved: "", shown: "middle" }, "middle!"), undefined);
  });
});

describe("when the field takes the arrows for the sent messages", () => {
  const live = (over: Partial<Parameters<typeof historyKeysLive>[0]>) =>
    historyKeysLive({ menuOpen: false, listKeys: false, text: "", browse: undefined, ...over });

  it("does in an empty field while the completion menu is closed and the list of sub-agents does not take them", () => {
    assert.equal(live({}), true);
  });

  it("does while the field still shows the message the arrows brought back", () => {
    assert.equal(live({ text: "two\nlines", browse: { index: 1, saved: "", shown: "two\nlines" } }), true);
  });

  it("does not over a draft the person typed or edited: the field moves its caret across its own wrapped rows", () => {
    assert.equal(live({ text: "a long typed draft" }), false);
    assert.equal(live({ text: "middle!", browse: { index: 1, saved: "", shown: "middle" } }), false);
  });

  it("does not while the completion menu is open: the arrows move the menu", () => {
    assert.equal(live({ menuOpen: true }), false);
  });

  it("does not while the list takes the arrows; the list hands ↑ over itself", () => {
    assert.equal(live({ listKeys: true }), false);
  });
});

describe("an arrow at the very start of a text that begins with a line break", () => {
  it("↑ there is on the first line and brings back a message", () => {
    assert.deepEqual(pressHistoryKey({ text: "\nabc", caret: 0, browse: undefined, entries: ENTRIES }, "up"), {
      kind: "recall",
      text: "newest",
      caret: 6,
      browse: { index: 0, saved: "\nabc", shown: "newest" },
    });
  });

  it("↑ on a recalled message that begins with a line break goes on to an older one", () => {
    const browse: Browse = { index: 0, saved: "", shown: "\nlead" };
    assert.deepEqual(pressHistoryKey({ text: "\nlead", caret: 0, browse, entries: ["\nlead", "older"] }, "up"), {
      kind: "recall",
      text: "older",
      caret: 5,
      browse: { index: 1, saved: "", shown: "older" },
    });
  });
});

describe("an arrow in an empty field over the list of sub-agents", () => {
  it("↑ with nothing highlighted brings back the newest message when one was sent", () => {
    assert.equal(routeListKey("up", undefined, 2), "history");
  });

  it("↑ with nothing sent highlights the list's last entry as before", () => {
    assert.equal(routeListKey("up", undefined, 0), "up");
  });

  it("↓ with nothing highlighted enters the list at its last entry, as ↑ did before", () => {
    assert.equal(routeListKey("down", undefined, 2), "up");
  });

  it("with an entry highlighted the arrows, Enter and Esc stay the list's", () => {
    assert.equal(routeListKey("up", "call-1", 2), "up");
    assert.equal(routeListKey("down", "call-1", 2), "down");
    assert.equal(routeListKey("enter", undefined, 2), "enter");
  });
});
