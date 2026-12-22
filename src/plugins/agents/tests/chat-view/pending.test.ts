import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  landings,
  newestTime,
  PendingMessages,
  sessionKey,
  type PendingMessage,
  type Shown,
} from "../../src/chat-view/pending.ts";
import type { Body, Turn, TurnItem } from "@herdr-ade/agent-port";

// The messages sent from the card and not yet in the transcript. Each is kept from the press, with the newest time the
// loaded transcript held then. It lands on a turn led by a person message with the same text that starts after that time,
// by the transcript's own clock; each person message lands one message, the oldest first. It goes by itself 30 s after
// the press, and when a copy that learned of another session after the newest send draws it.

const T = "term-1";
const SESSION = "session";
const AT = 1_000_000;

const person = (id: string, text: string): TurnItem => ({
  kind: "person",
  id,
  body: [{ kind: "text", text }],
  images: [],
});
const agent = (id: string): TurnItem => ({ kind: "agent-text", id, body: [{ kind: "text", text: id }] });
const turn = (id: string, text: string, startedAt: number | null, endedAt: number | null = startedAt): Turn => ({
  id,
  items: [person(id, text), agent(`${id}-a`)],
  startedAt,
  endedAt,
  finished: true,
});
const shown = (turns: Turn[], session: string = SESSION, askedAt?: number): Shown =>
  askedAt === undefined ? { session, turns } : { session, turns, askedAt };
const sent = (text: string, at = AT, files: string[] = []): { text: string; files: string[]; at: number } => ({
  text,
  files,
  at,
});
const texts = (messages: readonly PendingMessage[]): string[] => messages.map((message) => message.text);

/** What the draw of a conversation does: the upkeep of the terminal's list, then the rows the same copy reads. */
function drawnRows(pending: PendingMessages, terminal: string, view: Shown, now: number): PendingMessage[] {
  pending.forgetAndClaim(terminal, view, now);
  return pending.rows(terminal, view, now);
}

describe("the newest time the loaded transcript holds", () => {
  it("is the latest start or end of any turn", () => {
    assert.equal(newestTime([turn("a", "x", 100, 900), turn("b", "y", 500, 600)]), 900);
  });

  it("leaves out the times a turn does not have", () => {
    assert.equal(newestTime([turn("a", "x", null, null), turn("b", "y", 500, null)]), 500);
  });

  it("is undefined for an empty window and for turns with no time", () => {
    assert.equal(newestTime([]), undefined);
    assert.equal(newestTime([turn("a", "x", null, null)]), undefined);
  });
});

describe("a message sent and shown as pending", () => {
  it("is kept from the press with the newest transcript time as its baseline, and is shown", () => {
    const pending = new PendingMessages();
    const before = [turn("t1", "earlier", 100, 200)];
    pending.record(T, sent("hello"), shown(before));
    const [message] = drawnRows(pending, T, shown(before), AT + 1);
    assert.equal(message?.text, "hello");
    assert.equal(message?.baseline, 200);
    assert.equal(message?.at, AT);
  });

  it("lands when a turn led by a person message with the same text starts after the baseline, and never shows again", () => {
    const pending = new PendingMessages();
    const before = [turn("t1", "earlier", 100, 200)];
    pending.record(T, sent("hello"), shown(before));
    const after = [...before, turn("t2", "hello", 300)];
    assert.deepEqual(drawnRows(pending, T, shown(after), AT + 1), []);
    assert.deepEqual(drawnRows(pending, T, shown(before), AT + 2), []);
  });

  it("stays when a person message with other text arrives, as one typed in the terminal", () => {
    const pending = new PendingMessages();
    const before = [turn("t1", "earlier", 100, 200)];
    pending.record(T, sent("hello"), shown(before));
    const typed = [...before, turn("t2", "typed in the terminal", 300)];
    assert.deepEqual(texts(drawnRows(pending, T, shown(typed), AT + 1)), ["hello"]);
  });

  it("stays when a turn with the same text started at or before the baseline", () => {
    const pending = new PendingMessages();
    const before = [turn("t1", "hello", 100, 200)];
    pending.record(T, sent("hello"), shown(before));
    assert.deepEqual(texts(drawnRows(pending, T, shown(before), AT + 1)), ["hello"]);
    const equal = [...before, turn("t2", "hello", 200)];
    assert.deepEqual(texts(drawnRows(pending, T, shown(equal), AT + 2)), ["hello"]);
  });

  it("stays when the same text is in a turn that has no start time", () => {
    const pending = new PendingMessages();
    pending.record(T, sent("hello"), shown([turn("t1", "earlier", 100, 200)]));
    const unknown = [turn("t1", "earlier", 100, 200), turn("t2", "hello", null, null)];
    assert.deepEqual(texts(drawnRows(pending, T, shown(unknown), AT + 1)), ["hello"]);
  });

  it("matches the text after trimming and turning CRLF into LF, on both sides", () => {
    const pending = new PendingMessages();
    pending.record(T, sent("first\r\nsecond\r\n"), shown([]));
    assert.deepEqual(drawnRows(pending, T, shown([turn("t1", "  first\nsecond", AT)]), AT + 1), []);
  });

  it("does not land on a later message that only starts with its text", () => {
    const pending = new PendingMessages();
    pending.record(T, sent("ok"), shown([turn("t1", "earlier", 100, 200)]));
    const later = [turn("t1", "earlier", 100, 200), turn("t2", "ok, and then the tests", 300)];
    assert.deepEqual(texts(drawnRows(pending, T, shown(later), AT + 1)), ["ok"]);
  });

  it("stays when earlier turns are loaded in front, whatever their text", () => {
    const pending = new PendingMessages();
    const window = [turn("t5", "latest", 5000, 5100)];
    pending.record(T, sent("hello"), shown(window));
    const withEarlier = [turn("t1", "hello", 1000, 1100), turn("t2", "hello", 2000, 2100), ...window];
    assert.deepEqual(texts(drawnRows(pending, T, shown(withEarlier), AT + 1)), ["hello"]);
  });

  it("lands by the transcript's clock alone, whether the agent's clock is an hour ahead or behind", () => {
    for (const skew of [3_600_000, -3_600_000]) {
      const pending = new PendingMessages();
      const before = [turn("t1", "earlier", AT + skew - 5000, AT + skew - 4000)];
      pending.record(T, sent("hello"), shown(before));
      assert.deepEqual(texts(drawnRows(pending, T, shown(before), AT + 1)), ["hello"]);
      const landed = [...before, turn("t2", "hello", AT + skew + 100)];
      assert.deepEqual(drawnRows(pending, T, shown(landed), AT + 2), []);
    }
  });
});

describe("a message sent into an empty window", () => {
  it("lands on the first turn with its text that starts when it was sent", () => {
    const pending = new PendingMessages();
    pending.record(T, sent("hello"), shown([]));
    assert.deepEqual(texts(drawnRows(pending, T, shown([]), AT + 1)), ["hello"]);
    assert.deepEqual(drawnRows(pending, T, shown([turn("t1", "hello", AT + 500)]), AT + 2), []);
  });

  it("stays when older turns with the same text are loaded, which started before the press", () => {
    const pending = new PendingMessages();
    pending.record(T, sent("hello"), shown([]));
    const older = [turn("t1", "hello", AT - 3_600_000), turn("t2", "hello", AT - 7_200_000)];
    assert.deepEqual(texts(drawnRows(pending, T, shown(older), AT + 1)), ["hello"]);
  });

  it("takes a turn that started up to five minutes before the press, for an agent whose clock runs a little behind", () => {
    const pending = new PendingMessages();
    pending.record(T, sent("hello"), shown([]));
    assert.deepEqual(drawnRows(pending, T, shown([turn("t1", "hello", AT - 299_000)]), AT + 1), []);
    const late = new PendingMessages();
    late.record(T, sent("hello"), shown([]));
    assert.deepEqual(texts(drawnRows(late, T, shown([turn("t1", "hello", AT - 301_000)]), AT + 1)), ["hello"]);
  });
});

describe("a person message with a part the reader left out", () => {
  const left = { kind: "elided", line: 0, start: 0, end: 100, bytes: 100 } as const;
  const withLeftOut = (id: string, parts: Body, startedAt: number): Turn => ({
    id,
    items: [{ kind: "person", id, body: parts, images: [] }, agent(`${id}-a`)],
    startedAt,
    endedAt: startedAt,
    finished: true,
  });

  it("matches no message, since the text that is there is not all of it", () => {
    const pending = new PendingMessages();
    pending.record(T, sent("ok"), shown([]));
    const long = [withLeftOut("t1", [{ kind: "text", text: "ok" }, left], AT + 10)];
    assert.deepEqual(texts(drawnRows(pending, T, shown(long), AT + 20)), ["ok"]);
  });

  it("is not taken by a message with files and no text, which would match any text, an empty one too", () => {
    const pending = new PendingMessages();
    pending.record(T, sent("", AT, ["a.png"]), shown([]));
    const hidden = [withLeftOut("t1", [left], AT + 10), withLeftOut("t2", [], AT + 20)];
    assert.deepEqual(
      drawnRows(pending, T, shown(hidden), AT + 30).map((message) => message.files),
      [["a.png"]],
    );
  });
});

describe("a slash command sent from the card", () => {
  it("lands on the person message Claude Code writes for it, which holds the command as typed", () => {
    const pending = new PendingMessages();
    pending.record(T, sent("/review main"), shown([turn("t1", "earlier", 100, 200)]));
    assert.deepEqual(
      drawnRows(pending, T, shown([turn("t1", "earlier", 100, 200), turn("t2", "/review main", AT + 5)]), AT + 10),
      [],
    );
  });
});

describe("messages sent one after another", () => {
  it("are shown in the order sent while nothing has landed", () => {
    const pending = new PendingMessages();
    const before = [turn("t1", "earlier", 100, 200)];
    pending.record(T, sent("m1"), shown(before));
    pending.record(T, sent("m2", AT + 200), shown(before));
    assert.deepEqual(texts(drawnRows(pending, T, shown(before), AT + 300)), ["m1", "m2"]);
  });

  it("leave m2 shown when m1 lands while m2 is being sent, with different text", () => {
    const pending = new PendingMessages();
    const before = [turn("t1", "earlier", 100, 200)];
    pending.record(T, sent("m1"), shown(before));
    pending.record(T, sent("m2", AT + 200), shown(before));
    const m1Landed = [...before, turn("t2", "m1", 300)];
    assert.deepEqual(texts(drawnRows(pending, T, shown(m1Landed), AT + 300)), ["m2"]);
    assert.deepEqual(drawnRows(pending, T, shown([...m1Landed, turn("t3", "m2", 400)]), AT + 400), []);
  });

  it("leave m2 shown when m1 lands while m2 is being sent, with the same text", () => {
    const pending = new PendingMessages();
    const before = [turn("t1", "earlier", 100, 200)];
    pending.record(T, sent("ok"), shown(before));
    pending.record(T, sent("ok", AT + 200), shown(before));
    const oneLanded = [...before, turn("t2", "ok", 300)];
    assert.equal(drawnRows(pending, T, shown(oneLanded), AT + 300).length, 1);
  });

  it("show exactly one of two with equal text after one landed, over three evaluations", () => {
    const pending = new PendingMessages();
    const before = [turn("t1", "earlier", 100, 200)];
    pending.record(T, sent("ok"), shown(before));
    pending.record(T, sent("ok", AT + 200), shown(before));
    const oneLanded = [...before, turn("t2", "ok", 300)];
    for (const now of [AT + 300, AT + 400, AT + 500])
      assert.equal(drawnRows(pending, T, shown(oneLanded), now).length, 1);
    assert.deepEqual(drawnRows(pending, T, shown([...oneLanded, turn("t3", "ok", 600)]), AT + 600), []);
  });

  it("take each person message for one message only, the oldest first", () => {
    const entries = [
      { id: 1, text: "ok", files: [], at: AT, baseline: 200 },
      { id: 2, text: "ok", files: [], at: AT + 1, baseline: 200 },
    ];
    const turns = [turn("t2", "ok", 300), turn("t3", "ok", 400)];
    assert.deepEqual(
      [...landings(entries, turns, new Set())],
      [
        [1, "t2"],
        [2, "t3"],
      ],
    );
    assert.deepEqual([...landings(entries, turns.slice(0, 1), new Set())], [[1, "t2"]]);
    assert.deepEqual([...landings(entries, turns, new Set(["t2"]))], [[1, "t3"]]);
  });
});

describe("a message sent with files", () => {
  it("lands on a message that starts with its text, the paths after it being the agent's to write", () => {
    const pending = new PendingMessages();
    pending.record(T, sent("Compare these", AT, ["a.png"]), shown([]));
    const landed = [turn("t1", "Compare these\n\n/home/me/a.png", AT + 10)];
    assert.deepEqual(drawnRows(pending, T, shown(landed), AT + 20), []);
  });

  it("does not land on a message that does not start with its text", () => {
    const pending = new PendingMessages();
    pending.record(T, sent("Compare these", AT, ["a.png"]), shown([]));
    const other = [turn("t1", "Look at /home/me/a.png", AT + 10)];
    assert.deepEqual(texts(drawnRows(pending, T, shown(other), AT + 20)), ["Compare these"]);
  });

  it("lands, with no text at all, on the first person message after the baseline that no other claimed", () => {
    const pending = new PendingMessages();
    const before = [turn("t1", "earlier", 100, 200)];
    pending.record(T, sent("", AT, ["a.png"]), shown(before));
    pending.record(T, sent("", AT + 1, ["b.png"]), shown(before));
    const one = [...before, turn("t2", "/home/me/a.png", 300)];
    assert.deepEqual(
      drawnRows(pending, T, shown(one), AT + 10).map((message) => message.files),
      [["b.png"]],
    );
    assert.deepEqual(drawnRows(pending, T, shown([...one, turn("t3", "/home/me/b.png", 400)]), AT + 20), []);
  });
});

describe("a message sent over a draft the terminal's prompt held", () => {
  const over = (
    text: string,
    files: string[] = [],
  ): { text: string; files: string[]; at: number; overDraft: boolean } => ({
    ...sent(text, AT, files),
    overDraft: true,
  });

  it("lands on the person message that holds the draft, a line break and the message", () => {
    const pending = new PendingMessages();
    pending.record(T, over("Sent from the card over an empty last line."), shown([]));
    const landed = [turn("t1", "hello\n\nSent from the card over an empty last line.", AT + 10)];
    assert.deepEqual(drawnRows(pending, T, shown(landed), AT + 20), []);
  });

  it("lands after a draft of two lines", () => {
    const pending = new PendingMessages();
    pending.record(T, over("Sent from the card over two lines."), shown([]));
    const landed = [turn("t1", "first\nsecond\nSent from the card over two lines.", AT + 10)];
    assert.deepEqual(drawnRows(pending, T, shown(landed), AT + 20), []);
  });

  it("lands on the message alone, when the prompt was cleared before it went", () => {
    const pending = new PendingMessages();
    pending.record(T, over("hi"), shown([]));
    assert.deepEqual(drawnRows(pending, T, shown([turn("t1", "hi", AT + 10)]), AT + 20), []);
  });

  it("lands with its files after the draft", () => {
    const pending = new PendingMessages();
    pending.record(T, over("Look", ["a.txt"]), shown([]));
    assert.deepEqual(drawnRows(pending, T, shown([turn("t1", "hello\nLook\n\n/f/a.txt", AT + 10)]), AT + 20), []);
  });

  it("stays when the message is joined to the draft's last word, not after a line break", () => {
    const pending = new PendingMessages();
    pending.record(T, over("hi"), shown([]));
    assert.deepEqual(texts(drawnRows(pending, T, shown([turn("t1", "hellohi", AT + 10)]), AT + 20)), ["hi"]);
  });

  it("stays when the person message only holds the message in its middle", () => {
    const pending = new PendingMessages();
    pending.record(T, over("hi"), shown([]));
    assert.deepEqual(texts(drawnRows(pending, T, shown([turn("t1", "hello\nhi\nmore", AT + 10)]), AT + 20)), ["hi"]);
  });

  it("is told apart from a message sent alone, which never lands on a draft before it", () => {
    const pending = new PendingMessages();
    pending.record(T, sent("hi"), shown([]));
    assert.deepEqual(texts(drawnRows(pending, T, shown([turn("t1", "hello\nhi", AT + 10)]), AT + 20)), ["hi"]);
  });
});

describe("how long a message is kept", () => {
  it("is 30 s from its own press: shown at 29.9 s, dropped at 30 s", () => {
    const pending = new PendingMessages();
    pending.record(T, sent("m1", 1000), shown([]));
    pending.record(T, sent("m2", 11_000), shown([]));
    assert.deepEqual(texts(drawnRows(pending, T, shown([]), 1000 + 29_900)), ["m1", "m2"]);
    assert.deepEqual(texts(drawnRows(pending, T, shown([]), 1000 + 30_000)), ["m2"]);
    assert.deepEqual(texts(drawnRows(pending, T, shown([]), 11_000 + 29_900)), ["m2"]);
    assert.deepEqual(drawnRows(pending, T, shown([]), 11_000 + 30_000), []);
  });

  it("leaves another message alone when one lands after it expired, even with the same text", () => {
    const pending = new PendingMessages();
    pending.record(T, sent("ok", 1000), shown([]));
    const second = pending.record(T, sent("ok", 20_000), shown([]));
    assert.deepEqual(
      drawnRows(pending, T, shown([]), 31_000).map((message) => message.id),
      [second],
    );
    assert.deepEqual(
      drawnRows(pending, T, shown([turn("t1", "ok", 31_500)]), 31_600).map((message) => message.id),
      [second],
    );
    assert.deepEqual(
      drawnRows(pending, T, shown([turn("t1", "ok", 31_500)]), 31_700).map((message) => message.id),
      [second],
    );
  });

  it("keeps an expired message as the one a late person message lands on for ten minutes, and no longer", () => {
    const within = new PendingMessages();
    within.record(T, sent("ok", 1000), shown([]));
    within.record(T, sent("ok", 590_000), shown([]));
    assert.equal(drawnRows(within, T, shown([]), 592_000).length, 1);
    assert.equal(drawnRows(within, T, shown([turn("t1", "ok", 600_500)]), 599_000).length, 1);

    const beyond = new PendingMessages();
    beyond.record(T, sent("ok", 1000), shown([]));
    beyond.record(T, sent("ok", 590_000), shown([]));
    assert.equal(drawnRows(beyond, T, shown([]), 601_000).length, 1);
    assert.deepEqual(drawnRows(beyond, T, shown([turn("t1", "ok", 600_500)]), 601_100), []);
  });
});

describe("a message when the session changes", () => {
  it("is dropped with every other of its terminal, and does not come back", () => {
    const pending = new PendingMessages();
    pending.record(T, sent("m1"), shown([]));
    pending.record(T, sent("m2", AT + 1), shown([]));
    assert.deepEqual(drawnRows(pending, T, shown([], "after /clear", AT + 2), AT + 2), []);
    assert.deepEqual(drawnRows(pending, T, shown([], SESSION), AT + 3), []);
  });

  it("leaves the messages of another terminal alone", () => {
    const pending = new PendingMessages();
    pending.record("a", sent("for a"), shown([], "a"));
    pending.record("b", sent("for b"), shown([], "b"));
    assert.deepEqual(drawnRows(pending, "a", shown([], "a-new", AT + 1), AT + 1), []);
    assert.deepEqual(drawnRows(pending, "a", shown([], "a"), AT + 1), []);
    assert.equal(drawnRows(pending, "b", shown([], "b"), AT + 1).length, 1);
  });
});

describe("a list sent in another session than the one a copy draws", () => {
  const NEW = "new session";
  const SENT = AT + 10;
  const sentInNew = (): PendingMessages => {
    const pending = new PendingMessages();
    pending.record(T, sent("hello", SENT), shown([], NEW, SENT - 1));
    return pending;
  };
  /** The draw of a copy that shows the other session and learned it at `askedAt`. */
  const drawnElsewhere = (pending: PendingMessages, askedAt?: number): PendingMessage[] =>
    drawnRows(pending, T, shown([], SESSION, askedAt), SENT + 100);
  const sendersRows = (pending: PendingMessages): number => pending.rows(T, shown([], NEW), SENT + 200).length;

  it("is kept when that copy learned its session before the newest send", () => {
    const pending = sentInNew();
    assert.deepEqual(drawnElsewhere(pending, SENT - 1), []);
    assert.equal(sendersRows(pending), 1);
  });

  it("is kept when that copy learned its session at the time of the newest send", () => {
    const pending = sentInNew();
    drawnElsewhere(pending, SENT);
    assert.equal(sendersRows(pending), 1);
  });

  it("is forgotten when that copy learned its session after the newest send", () => {
    const pending = sentInNew();
    drawnElsewhere(pending, SENT + 1);
    assert.equal(sendersRows(pending), 0);
  });

  it("is kept when that copy learned its session between two sends", () => {
    const pending = sentInNew();
    pending.record(T, sent("again", SENT + 20), shown([], NEW));
    drawnElsewhere(pending, SENT + 10);
    assert.equal(sendersRows(pending), 2);
  });

  it("is kept when the time that copy learned its session is missing or not a number", () => {
    for (const askedAt of [undefined, Number.NaN]) {
      const pending = sentInNew();
      drawnElsewhere(pending, askedAt);
      assert.equal(sendersRows(pending), 1, `learned at ${askedAt}`);
    }
  });

  it("ends, once kept, at the next message sent in another session", () => {
    const pending = sentInNew();
    drawnElsewhere(pending, SENT - 1);
    assert.equal(sendersRows(pending), 1);
    pending.record(T, sent("elsewhere", SENT + 20), shown([], SESSION, SENT - 1));
    assert.equal(sendersRows(pending), 0);
  });

  it("ends, once kept, when its terminal closes", () => {
    const pending = sentInNew();
    drawnElsewhere(pending, SENT - 1);
    assert.equal(sendersRows(pending), 1);
    pending.forgetClosed(new Set());
    assert.equal(sendersRows(pending), 0);
  });
});

describe("which session a source is", () => {
  const source = (
    transcript: string,
    machine: string | null = null,
  ): { target: { terminal: string; machine: string | null; local: boolean }; transcript: string } => ({
    target: { terminal: "t1", machine, local: machine === null },
    transcript,
  });

  it("is told by its transcript and machine, whichever object carries them", () => {
    assert.equal(sessionKey(source("/x/a.jsonl")), sessionKey(source("/x/a.jsonl")));
    assert.notEqual(sessionKey(source("/x/a.jsonl")), sessionKey(source("/x/b.jsonl")));
    assert.notEqual(sessionKey(source("/x/a.jsonl")), sessionKey(source("/x/a.jsonl", "remote")));
  });

  it("keeps a message when the chat is shown again with a new source object of the same transcript, and drops it for another transcript", () => {
    const pending = new PendingMessages();
    pending.record(T, sent("hi"), shown([], sessionKey(source("/x/a.jsonl"))));
    assert.equal(drawnRows(pending, T, shown([], sessionKey(source("/x/a.jsonl"))), AT + 1).length, 1);
    assert.deepEqual(drawnRows(pending, T, shown([], sessionKey(source("/x/b.jsonl")), AT + 2), AT + 2), []);
    assert.deepEqual(drawnRows(pending, T, shown([], sessionKey(source("/x/a.jsonl"))), AT + 3), []);
  });
});

describe("a message that was withdrawn or whose terminal closed", () => {
  it("is gone when the send failed", () => {
    const pending = new PendingMessages();
    const first = pending.record(T, sent("m1"), shown([]));
    pending.record(T, sent("m2", AT + 1), shown([]));
    pending.withdraw(T, first);
    assert.deepEqual(texts(drawnRows(pending, T, shown([]), AT + 2)), ["m2"]);
  });

  it("is forgotten for a terminal that no longer exists", () => {
    const pending = new PendingMessages();
    pending.record("a", sent("m1"), shown([]));
    pending.record("b", sent("m1"), shown([]));
    pending.forgetClosed(new Set(["b"]));
    assert.deepEqual(drawnRows(pending, "a", shown([]), AT + 1), []);
    assert.equal(drawnRows(pending, "b", shown([]), AT + 1).length, 1);
  });

  it("is given an id of its own, which does not change while it is pending", () => {
    const pending = new PendingMessages();
    const first = pending.record(T, sent("same"), shown([]));
    const second = pending.record(T, sent("same"), shown([]));
    assert.notEqual(first, second);
    assert.deepEqual(
      drawnRows(pending, T, shown([]), AT + 1).map((message) => message.id),
      [first, second],
    );
    assert.deepEqual(
      drawnRows(pending, T, shown([]), AT + 2).map((message) => message.id),
      [first, second],
    );
  });
});

describe("which messages have landed, as a pure function", () => {
  it("answers the same three times and changes nothing it is given", () => {
    const entries = Object.freeze([Object.freeze({ id: 1, text: "ok", files: [], at: AT, baseline: 200 })]);
    const turns = Object.freeze([turn("t2", "ok", 300)]);
    const claimed: ReadonlySet<string> = new Set();
    const first = [...landings(entries, turns, claimed)];
    assert.deepEqual(first, [[1, "t2"]]);
    assert.deepEqual([...landings(entries, turns, claimed)], first);
    assert.deepEqual([...landings(entries, turns, claimed)], first);
    assert.equal(claimed.size, 0);
  });
});
