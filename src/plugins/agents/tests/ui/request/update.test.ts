// The request card's `update` as tables of messages and of what each one asks of the view: neither the kit nor Herdr is
// imported, and every time is given.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { AgentRequest, RequestAnswer, Turn } from "@herdr-ade/agent-port";
import type { CardChoice, CardKey } from "#chat-view/request-card.ts";
import type { AnswerOutcome } from "#chat-view/requests.ts";
import { initialRequest, type RequestCommand, type RequestModel, type RequestMsg } from "#ui/request/model.ts";
import { updateRequest } from "#ui/request/update.ts";

const NOW = 1_000_000;
const T1 = "t1";
const T2 = "t2";
const TURNS: readonly Turn[] = [];

const option = (label: string) => ({ label, description: undefined, ticked: undefined, chosen: false });

type Question = Extract<AgentRequest, { kind: "question" }>;

function question(over: Partial<Question> & { labels?: string[] } = {}): Question {
  const { labels = ["Alpha", "Beta", "Gamma"], ...rest } = over;
  return {
    kind: "question",
    tabs: [{ label: "Parser", answered: false }],
    tab: 0,
    text: "Which parser?",
    multiple: false,
    options: labels.map(option),
    ownAnswer: false,
    ownOpen: false,
    cursor: undefined,
    same: "parser",
    ...rest,
  };
}

const choice = (over: Partial<CardChoice> = {}): CardChoice => ({
  same: "parser",
  highlighted: 0,
  ticked: [],
  ...over,
});

/** The model while the card shows the request of the first terminal. */
function showing(request: AgentRequest = question(), over: Partial<RequestModel> = {}, at = choice()): RequestModel {
  return { ...initialRequest, shown: { terminal: T1, request, choice: at }, ...over };
}

/** What a card that starts over, or goes, asks for. */
const startedOver: readonly RequestCommand[] = [{ type: "request.clearOwn" }, { type: "request.needsKeyboard" }];

const looked = (request: AgentRequest | undefined, terminal = T1, current: string | undefined = T1): RequestMsg => ({
  type: "looked",
  terminal,
  request,
  current,
});
/** A tick of the view's poll while the agent of the first terminal waits. */
const watch: RequestMsg = { type: "watch", waiting: { terminal: T1, turns: TURNS } };
/** A tick of the view's poll while no agent waits. */
const noneWaits: RequestMsg = { type: "watch", waiting: undefined };
const key = (pressed: CardKey, turns: readonly Turn[] | undefined = TURNS): RequestMsg => ({
  type: "key",
  key: pressed,
  turns,
  at: NOW,
});
const click = (index: number): RequestMsg => ({ type: "click", option: index, turns: TURNS });
const words = (text: string): RequestMsg => ({ type: "words", text, turns: TURNS });
const answered = (outcome: AnswerOutcome): RequestMsg => ({ type: "answered", outcome });

const answering = (request: AgentRequest, answer: RequestAnswer, terminal = T1): RequestCommand => ({
  type: "request.answer",
  terminal,
  request,
  answer,
  turns: TURNS,
});

describe("a request read for the shown terminal", () => {
  it("shows with its first option highlighted, and takes the keyboard", () => {
    const [model, commands] = updateRequest(initialRequest, looked(question()));
    assert.deepEqual(model, showing());
    assert.deepEqual(commands, startedOver);
  });

  it("keeps the place and the note when only its options changed", () => {
    const at = choice({ highlighted: 2, ticked: [1] });
    const fewer = question({ labels: ["Alpha", "Beta"] });
    const [model, commands] = updateRequest(showing(question(), { note: "a note" }, at), looked(fewer));
    assert.deepEqual(model, showing(fewer, { note: "a note" }, choice({ highlighted: 1, ticked: [1] })));
    assert.deepEqual(commands, []);
  });

  const others = [
    { name: "another request", request: question({ same: "tests", text: "Which tests?" }), terminal: T1 },
    { name: "the same request of another terminal", request: question(), terminal: T2 },
  ];
  for (const other of others)
    it(`starts over for ${other.name}, with no note and an empty own field`, () => {
      const before = showing(question(), { note: "a note" }, choice({ highlighted: 2, ticked: [2] }));
      const [model, commands] = updateRequest(before, looked(other.request, other.terminal, other.terminal));
      assert.deepEqual(model.shown, {
        terminal: other.terminal,
        request: other.request,
        choice: { same: other.request.same, highlighted: 0, ticked: [] },
      });
      assert.equal(model.note, undefined);
      assert.deepEqual(commands, startedOver);
    });
});

describe("nothing to show", () => {
  it("hides the card when the screen read shows no request", () => {
    const [model, commands] = updateRequest(showing(question(), { note: "a note" }), looked(undefined));
    assert.deepEqual(model, initialRequest);
    assert.deepEqual(commands, startedOver);
  });

  it("does nothing for a read that shows no request while no card shows", () => {
    const [model, commands] = updateRequest(initialRequest, looked(undefined));
    assert.deepEqual(model, initialRequest);
    assert.deepEqual(commands, []);
  });

  it("hides the card once no agent waits", () => {
    const [model, commands] = updateRequest(showing(), noneWaits);
    assert.deepEqual(model, initialRequest);
    assert.deepEqual(commands, startedOver);
  });

  it("does nothing while no agent waits and no card shows", () => {
    const [model, commands] = updateRequest(initialRequest, noneWaits);
    assert.strictEqual(model, initialRequest);
    assert.deepEqual(commands, []);
  });
});

describe("a read of the screen that brought nothing new", () => {
  const at = choice({ highlighted: 2 });
  const rows: { name: string; before: RequestModel; msg: RequestMsg }[] = [
    { name: "no request while none shows", before: initialRequest, msg: looked(undefined) },
    {
      name: "the request shown, read the same",
      before: showing(question(), { note: "a note" }, at),
      msg: looked(question()),
    },
    {
      name: "the request shown while an answer is sent",
      before: showing(question(), { sending: true }),
      msg: looked(question()),
    },
    { name: "a request of a terminal no longer shown", before: initialRequest, msg: looked(question(), T1, T2) },
    { name: "no request of a terminal no longer shown", before: showing(), msg: looked(undefined, T1, T2) },
    { name: "a failure while no card shows", before: initialRequest, msg: { type: "lookFailed" } },
    {
      name: "a failure while a card shows",
      before: showing(question(), { note: "a note" }, at),
      msg: { type: "lookFailed" },
    },
  ];
  for (const row of rows)
    it(`keeps the model for ${row.name}`, () => {
      const [model, commands] = updateRequest(row.before, row.msg);
      assert.strictEqual(model, row.before);
      assert.deepEqual(commands, []);
    });
});

describe("a tick while an agent waits", () => {
  const read: RequestCommand = { type: "request.look", terminal: T1, turns: TURNS };
  const asking = [
    { name: "no card shows", before: initialRequest },
    { name: "a card shows", before: showing(question(), { note: "a note" }) },
  ];
  for (const row of asking)
    it(`asks for a read of the screen and keeps the model while ${row.name}`, () => {
      const [model, commands] = updateRequest(row.before, watch);
      assert.strictEqual(model, row.before);
      assert.deepEqual(commands, [read]);
    });

  it("asks for nothing and keeps the model while an answer is being sent", () => {
    const before = showing(question(), { sending: true });
    const [model, commands] = updateRequest(before, watch);
    assert.strictEqual(model, before);
    assert.deepEqual(commands, []);
  });
});

describe("a key or a click on the card", () => {
  const ignored = [
    { name: "a key", msg: key("enter") },
    { name: "Esc", msg: key("escape") },
    { name: "a click", msg: click(1) },
    { name: "own words", msg: words("a third way") },
  ];
  for (const row of ignored) {
    it(`does nothing for ${row.name} while an answer is being sent`, () => {
      const before = showing(question(), { sending: true });
      const [model, commands] = updateRequest(before, row.msg);
      assert.strictEqual(model, before);
      assert.deepEqual(commands, []);
    });

    it(`does nothing for ${row.name} while no card shows`, () => {
      const [model, commands] = updateRequest(initialRequest, row.msg);
      assert.strictEqual(model, initialRequest);
      assert.deepEqual(commands, []);
    });
  }

  it("moves the highlight, sending nothing", () => {
    const [model, commands] = updateRequest(showing(), key("down"));
    assert.deepEqual(model, showing(question(), {}, choice({ highlighted: 1 })));
    assert.deepEqual(commands, []);
  });

  const presses = [
    { name: "Enter", msg: key("enter"), option: 0 },
    { name: "a digit", msg: key("2"), option: 1 },
    { name: "a click", msg: click(2), option: 2 },
  ];
  for (const row of presses)
    it(`starts sending the choice of ${row.name}, with no note left`, () => {
      const [model, commands] = updateRequest(showing(question(), { note: "a note" }), row.msg);
      assert.deepEqual(
        model,
        showing(question(), { sending: true, note: undefined }, choice({ highlighted: row.option })),
      );
      assert.deepEqual(commands, [answering(question(), { kind: "choose", option: row.option })]);
    });

  it("takes Esc for the card before it sends the dismissal", () => {
    const [model, commands] = updateRequest(showing(), key("escape"));
    assert.equal(model.sending, true);
    assert.deepEqual(commands, [{ type: "request.takeEscape", at: NOW }, answering(question(), { kind: "dismiss" })]);
  });

  it("gives the own field the keyboard for the number after the last option", () => {
    const request = question({ ownAnswer: true });
    const [model, commands] = updateRequest(showing(request), key("4"));
    assert.deepEqual(model, showing(request, {}, choice({ highlighted: 3 })));
    assert.deepEqual(commands, [{ type: "request.focusOwn" }]);
  });

  it("puts the person on their own words at a click on the own field, with no option highlighted", () => {
    const request = question({ ownAnswer: true });
    const [model, commands] = updateRequest(showing(request), { type: "clickOwn" });
    assert.deepEqual(model, showing(request, {}, choice({ highlighted: 3 })));
    assert.deepEqual(commands, [{ type: "request.focusOwn" }]);
  });

  it("does nothing at a click on the own field while an answer is on its way", () => {
    const before = showing(question({ ownAnswer: true }), { sending: true });
    const [model, commands] = updateRequest(before, { type: "clickOwn" });
    assert.strictEqual(model, before);
    assert.deepEqual(commands, []);
  });

  it("sends nothing while the chat has no conversation", () => {
    const [model, commands] = updateRequest(showing(question(), { note: "a note" }), {
      type: "key",
      key: "enter",
      turns: undefined,
      at: NOW,
    });
    assert.deepEqual(model, showing(question(), { note: "a note" }));
    assert.deepEqual(commands, []);
  });

  it("sends own words without the space around them", () => {
    const [model, commands] = updateRequest(showing(question(), { note: "a note" }), words("  a third way \n"));
    assert.deepEqual(model, showing(question(), { sending: true }));
    assert.deepEqual(commands, [answering(question(), { kind: "own", text: "a third way" })]);
  });

  it("sends no words that are only space", () => {
    const before = showing();
    const [model, commands] = updateRequest(before, words("   "));
    assert.strictEqual(model, before);
    assert.deepEqual(commands, []);
  });
});

describe("what an answer came to", () => {
  const sending = showing(question(), { sending: true });

  it("leaves the card ready for another once sent, with no note and nothing for the screen to do", () => {
    const [model, commands] = updateRequest(sending, answered({ kind: "sent" }));
    assert.deepEqual(model, showing());
    assert.deepEqual(commands, []);
  });

  const unsent: { outcome: AnswerOutcome; note: string }[] = [
    {
      outcome: { kind: "changed" },
      note: "The terminal showed something else when the answer was about to go out, so nothing was sent. The card shows it as it is now.",
    },
    { outcome: { kind: "refused" }, note: "This answer cannot be given from the chat. Answer it in the terminal." },
    { outcome: { kind: "failed", reason: "no such terminal" }, note: "Could not answer: no such terminal" },
  ];
  for (const row of unsent)
    it(`says why an answer ${row.outcome.kind}`, () => {
      const [model, commands] = updateRequest(sending, answered(row.outcome));
      assert.equal(model.sending, false);
      assert.equal(model.note, row.note);
      assert.deepEqual(commands, []);
    });
});
