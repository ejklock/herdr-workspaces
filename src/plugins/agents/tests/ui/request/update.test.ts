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

const redraw: RequestCommand = { type: "request.redraw" };
/** What a card that starts over asks for, with the request the keyboard is asked for; undefined for a card that goes. */
const startedOver = (request: AgentRequest | undefined): readonly RequestCommand[] => [
  { type: "request.clearOwn" },
  { type: "request.takeKeyboard", request },
  redraw,
];

const looked = (request: AgentRequest | undefined, terminal = T1, current: string | undefined = T1): RequestMsg => ({
  type: "looked",
  terminal,
  request,
  current,
});
/** A tick of the view's poll while the agent of the first terminal waits. */
const watch = (now: number): RequestMsg => ({ type: "watch", waiting: { terminal: T1, turns: TURNS }, now });
/** A tick of the view's poll while no agent waits. */
const noneWaits = (now: number): RequestMsg => ({ type: "watch", waiting: undefined, now });
const key = (pressed: CardKey, turns: readonly Turn[] | undefined = TURNS): RequestMsg => ({
  type: "key",
  key: pressed,
  turns,
  at: NOW,
});
const click = (index: number): RequestMsg => ({ type: "click", option: index, turns: TURNS });
const words = (text: string): RequestMsg => ({ type: "words", text, turns: TURNS });
const answered = (outcome: AnswerOutcome, now = NOW): RequestMsg => ({ type: "answered", outcome, now });

const answering = (request: AgentRequest, answer: RequestAnswer, terminal = T1): RequestCommand => ({
  type: "request.answer",
  terminal,
  request,
  answer,
  turns: TURNS,
});

describe("a request read for the shown terminal", () => {
  it("shows with its first option highlighted, and takes the keyboard", () => {
    const [model, commands] = updateRequest({ ...initialRequest, looking: true }, looked(question()));
    assert.deepEqual(model, showing());
    assert.deepEqual(commands, startedOver(question()));
  });

  it("is dropped when the chat shows another terminal by then", () => {
    const [model, commands] = updateRequest({ ...initialRequest, looking: true }, looked(question(), T1, T2));
    assert.deepEqual(model, initialRequest);
    assert.deepEqual(commands, []);
  });

  it("changes nothing when it is the one shown, read the same again", () => {
    const before = showing(question(), { looking: true, note: "a note" }, choice({ highlighted: 2 }));
    const [model, commands] = updateRequest(before, looked(question()));
    assert.deepEqual(model, { ...before, looking: false });
    assert.deepEqual(commands, []);
  });

  it("keeps the place and the note when only its options changed", () => {
    const at = choice({ highlighted: 2, ticked: [1] });
    const fewer = question({ labels: ["Alpha", "Beta"] });
    const [model, commands] = updateRequest(showing(question(), { note: "a note" }, at), looked(fewer));
    assert.deepEqual(model, showing(fewer, { note: "a note" }, choice({ highlighted: 1, ticked: [1] })));
    assert.deepEqual(commands, [redraw]);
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
      assert.deepEqual(commands, startedOver(other.request));
    });
});

describe("nothing to show", () => {
  it("hides the card when the screen read shows no request", () => {
    const [model, commands] = updateRequest(showing(question(), { note: "a note" }), looked(undefined));
    assert.deepEqual(model, initialRequest);
    assert.deepEqual(commands, startedOver(undefined));
  });

  it("does nothing for a read that shows no request while no card shows", () => {
    const [model, commands] = updateRequest(initialRequest, looked(undefined));
    assert.deepEqual(model, initialRequest);
    assert.deepEqual(commands, []);
  });

  it("hides the card once no agent waits", () => {
    const [model, commands] = updateRequest(showing(question(), { lookAt: NOW }), noneWaits(NOW));
    assert.deepEqual(model, { ...initialRequest, lookAt: NOW });
    assert.deepEqual(commands, startedOver(undefined));
  });

  it("does nothing while no agent waits and no card shows", () => {
    const [model, commands] = updateRequest(initialRequest, noneWaits(NOW));
    assert.strictEqual(model, initialRequest);
    assert.deepEqual(commands, []);
  });
});

describe("a read of the screen that came to an end", () => {
  const outcomes: { name: string; msg: RequestMsg }[] = [
    { name: "a request", msg: looked(question()) },
    { name: "no request", msg: looked(undefined) },
    { name: "a failure", msg: { type: "lookFailed" } },
  ];
  for (const row of outcomes)
    it(`is over for ${row.name}, so the next one can start`, () => {
      const [model] = updateRequest({ ...initialRequest, lookAt: NOW, looking: true }, row.msg);
      assert.equal(model.looking, false);
      assert.equal(updateRequest(model, watch(NOW + 1000))[1].length, 1);
    });

  it("leaves the card and its note as they are for a failure", () => {
    const before = showing(question(), { looking: true, note: "a note" }, choice({ highlighted: 2 }));
    const [model, commands] = updateRequest(before, { type: "lookFailed" });
    assert.deepEqual(model, { ...before, looking: false });
    assert.deepEqual(commands, []);
  });
});

describe("the reads of the screen while an agent waits", () => {
  const read: RequestCommand = { type: "request.look", terminal: T1, turns: TURNS };

  it("are due 1000 ms after the last one, and not at 999 ms", () => {
    const before = { ...initialRequest, lookAt: NOW };
    const [early, none] = updateRequest(before, watch(NOW + 999));
    assert.strictEqual(early, before);
    assert.deepEqual(none, []);
    const [due, commands] = updateRequest(before, watch(NOW + 1000));
    assert.deepEqual(due, { ...initialRequest, lookAt: NOW + 1000, looking: true });
    assert.deepEqual(commands, [read]);
  });

  const busy = [
    { name: "a read is on its way", over: { looking: true } },
    { name: "an answer is being sent", over: { sending: true } },
  ];
  for (const row of busy)
    it(`wait while ${row.name}`, () => {
      const before = showing(question(), { lookAt: NOW, ...row.over });
      const [model, commands] = updateRequest(before, watch(NOW + 60_000));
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

  it("moves the highlight and draws again, sending nothing", () => {
    const [model, commands] = updateRequest(showing(), key("down"));
    assert.deepEqual(model, showing(question(), {}, choice({ highlighted: 1 })));
    assert.deepEqual(commands, [redraw]);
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
      assert.deepEqual(commands, [answering(question(), { kind: "choose", option: row.option }), redraw]);
    });

  it("takes Esc for the card before it sends the dismissal", () => {
    const [model, commands] = updateRequest(showing(), key("escape"));
    assert.equal(model.sending, true);
    assert.deepEqual(commands, [
      { type: "request.takeEscape", at: NOW },
      answering(question(), { kind: "dismiss" }),
      redraw,
    ]);
  });

  it("gives the own field the keyboard for the number after the last option", () => {
    const request = question({ ownAnswer: true });
    const [model, commands] = updateRequest(showing(request), key("4"));
    assert.deepEqual(model, showing(request));
    assert.deepEqual(commands, [{ type: "request.focusOwn" }, redraw]);
  });

  it("sends nothing while the chat has no conversation", () => {
    const [model, commands] = updateRequest(showing(question(), { note: "a note" }), {
      type: "key",
      key: "enter",
      turns: undefined,
      at: NOW,
    });
    assert.deepEqual(model, showing(question(), { note: "a note" }));
    assert.deepEqual(commands, [redraw]);
  });

  it("sends own words without the space around them", () => {
    const [model, commands] = updateRequest(showing(question(), { note: "a note" }), words("  a third way \n"));
    assert.deepEqual(model, showing(question(), { sending: true }));
    assert.deepEqual(commands, [answering(question(), { kind: "own", text: "a third way" }), redraw]);
  });

  it("sends no words that are only space", () => {
    const before = showing();
    const [model, commands] = updateRequest(before, words("   "));
    assert.strictEqual(model, before);
    assert.deepEqual(commands, []);
  });
});

describe("what an answer came to", () => {
  const sending = showing(question(), { sending: true, lookAt: NOW });

  it("clears the own field once sent, and reads the screen again 300 ms later", () => {
    const [model, commands] = updateRequest(sending, answered({ kind: "sent" }));
    assert.equal(model.sending, false);
    assert.equal(model.note, undefined);
    assert.deepEqual(commands, [{ type: "request.clearOwn" }, redraw]);
    assert.deepEqual(updateRequest(model, watch(NOW + 299))[1], []);
    assert.equal(updateRequest(model, watch(NOW + 300))[1].length, 1);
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
    it(`says why an answer ${row.outcome.kind}, and reads the screen at once`, () => {
      const [model, commands] = updateRequest(sending, answered(row.outcome));
      assert.equal(model.sending, false);
      assert.equal(model.note, row.note);
      assert.deepEqual(commands, [redraw]);
      assert.equal(updateRequest(model, watch(NOW))[1].length, 1);
    });
});
