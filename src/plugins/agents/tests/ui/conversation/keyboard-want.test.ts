// The asks for the keyboard that no press makes itself, as the root program holds them: each is numbered, a later one
// replaces one not applied yet, and the model learns that one was applied. Tables over the root `update`, on frozen models.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { AgentRequest } from "@herdr-ade/agent-port";
import { initialModel, type Model, type Msg } from "#ui/conversation/model.ts";
import { update } from "#ui/conversation/update.ts";
import type { PaneLook } from "#ui/own-pane/model.ts";
import { restingAgent } from "./resting-field.ts";

const NOW = 1_800_000_000_000;

const request: AgentRequest = {
  kind: "question",
  tabs: [{ label: "Parser", answered: false }],
  tab: 0,
  text: "Which parser?",
  multiple: false,
  options: [{ label: "Alpha", description: undefined, ticked: undefined, chosen: false }],
  ownAnswer: false,
  ownOpen: false,
  cursor: undefined,
  same: "parser",
};

const freeze = <T>(value: T): T => {
  if (typeof value !== "object" || value === null || Object.isFrozen(value)) return value;
  Object.freeze(value);
  for (const held of Object.values(value)) freeze(held);
  return value;
};

/** The model after the message; the model given is frozen, so an update that writes into it throws. */
const after = (model: Model, msg: Msg): Model => update(freeze(model), msg)[0];

const click: Msg = { type: "keyboard", msg: { type: "asked" } };
const viewHeld: Msg = { type: "keyboard", msg: { type: "viewHeld" } };
const applied = (seq: number): Msg => ({ type: "keyboard", msg: { type: "applied", seq } });
const drawnFrame = (seq: number): Msg => ({ type: "keyboard", msg: { type: "drawn", seq } });
const commanded: Msg = { type: "pane", msg: { type: "focusCommanded", at: NOW } };
const claimed = (held: boolean): Msg => ({ type: "pane", msg: { type: "claimed", ok: true, pane: "p1", held } });
const cardShows: Msg = { type: "request", msg: { type: "looked", terminal: "t1", request, current: "t1" } };
const cardGoes: Msg = { type: "request", msg: { type: "watch", waiting: undefined } };
/** A card for a question of one option that also takes the person's own words, so the second digit asks for them. */
const ownCardShows: Msg = {
  type: "request",
  msg: { type: "looked", terminal: "t1", request: { ...request, ownAnswer: true }, current: "t1" },
};
const cardKey = (key: "1" | "2"): Msg => ({ type: "request", msg: { type: "key", key, turns: [], at: NOW } });
const choose = (callId: string | undefined): Msg => ({ type: "subAgent", msg: { type: "choose", callId } });
const editQueued = (terminal: string | undefined): Msg => ({
  type: "composer",
  msg: { type: "editQueued", terminal, id: 1 },
});

/** A tick at which the focus stands on p1, having stood on another pane, over these claims. */
const arrival = (claims: PaneLook["claims"]): Msg => ({
  type: "look",
  scroll: restingAgent.scroll.look(),
  clocksDue: false,
  pane: {
    token: "me",
    focused: "p1",
    before: "p0",
    likelyAt: undefined,
    chatPanes: ["p1"],
    claims,
    named: undefined,
    namedForOthers: [],
    terminalInNoPane: undefined,
    onScreen: true,
    now: NOW,
  },
});

/** The model once the opening's ask was applied: none waits. */
const settled = (model: Model = initialModel): Model => {
  const next = after(model, applied(1));
  assert.equal(next.keyboard.due, undefined);
  return next;
};

/** A copy that holds p1 and has no ask waiting. */
const holding = (): Model => settled({ ...initialModel, ownPane: { own: "p1", proof: undefined, arrived: undefined } });

/** Asserts that nothing but the ask and the parts named is another object than before. */
function onlyChanged(before: Model, next: Model, parts: readonly (keyof Model)[] = []): void {
  const changed = (Object.keys(before) as (keyof Model)[]).filter((key) => before[key] !== next[key]);
  assert.deepEqual(
    changed.filter((key) => key !== "keyboard" && !parts.includes(key)),
    [],
  );
}

describe("the asks for the keyboard", () => {
  it("has one waiting from the start, for the opening", () => {
    assert.deepEqual(initialModel.keyboard, { asks: 1, due: 1, picked: false, endsAtAnotherPane: false });
  });

  it("has a new one, with a new number, at a click anywhere in the chat", () => {
    const before = settled();
    const next = after(before, click);
    assert.deepEqual(next.keyboard, { asks: 2, due: 2, picked: true, endsAtAnotherPane: false });
    onlyChanged(before, next);
  });

  it("replaces one not applied yet with the new number", () => {
    const next = after(initialModel, click);
    assert.deepEqual(next.keyboard, { asks: 2, due: 2, picked: true, endsAtAnotherPane: false });
    onlyChanged(initialModel, next);
  });

  it("has none once the one waiting was applied", () => {
    const next = after(initialModel, applied(1));
    assert.deepEqual(next.keyboard, { asks: 1, due: undefined, picked: false, endsAtAnotherPane: false });
    onlyChanged(initialModel, next, ["keyboardLanding"]);
  });

  it("keeps the model when the one applied is older than the one waiting", () => {
    const before = after(initialModel, click);
    assert.strictEqual(after(before, applied(1)), before);
  });

  it("keeps the model when the same one is said applied again", () => {
    const before = after(initialModel, applied(1));
    assert.strictEqual(after(before, applied(1)), before);
  });

  it("asks for the keyboard to be given once a frame drew what holds it, and keeps the model until it was", () => {
    const before = freeze(after(initialModel, click));
    const [next, commands] = update(before, drawnFrame(2));
    assert.deepEqual(commands, [{ type: "keyboard.give", seq: 2, tiedPane: undefined }]);
    assert.strictEqual(next, before);
  });

  it("asks nothing for a frame drawn for an ask that a later one replaced, or that was applied", () => {
    for (const model of [after(initialModel, click), after(initialModel, applied(1))]) {
      const [next, commands] = update(freeze(model), drawnFrame(1));
      assert.deepEqual(commands, []);
      assert.strictEqual(next, model);
    }
  });
});

describe("the asks of the pane's part", () => {
  it("has one when the focus arrives at a pane the claims give the copy", () => {
    const before = holding();
    const next = after(before, arrival({ p1: "me" }));
    assert.deepEqual(next.keyboard, { asks: 2, due: 2, picked: false, endsAtAnotherPane: true });
    onlyChanged(before, next, ["ownPane", "keyboardLanding"]);
  });

  it("has none at a pane the claims do not give the copy yet, and one once the claim is answered as held", () => {
    const before = holding();
    const looked = after(before, arrival({}));
    assert.strictEqual(looked.keyboard, before.keyboard);
    const next = after(looked, claimed(true));
    assert.deepEqual(next.keyboard, { asks: 2, due: 2, picked: false, endsAtAnotherPane: true });
    onlyChanged(looked, next, ["ownPane"]);
  });

  it("has none when the claim is refused", () => {
    const looked = after(holding(), arrival({}));
    const next = after(looked, claimed(false));
    assert.strictEqual(next.keyboard, looked.keyboard);
  });

  it("has one at a focus command on the copy's pane", () => {
    const before = holding();
    const next = after(before, commanded);
    assert.deepEqual(next.keyboard, { asks: 2, due: 2, picked: false, endsAtAnotherPane: true });
    onlyChanged(before, next, ["ownPane"]);
  });
});

describe("the asks of the request card", () => {
  it("has one when a card shows", () => {
    const before = settled();
    const next = after(before, cardShows);
    assert.deepEqual(next.keyboard, { asks: 2, due: 2, picked: false, endsAtAnotherPane: false });
    onlyChanged(before, next, ["request"]);
  });

  it("has another when the card goes", () => {
    const before = after(after(settled(), cardShows), applied(2));
    const next = after(before, cardGoes);
    assert.deepEqual(next.keyboard, { asks: 3, due: 3, picked: false, endsAtAnotherPane: false });
    onlyChanged(before, next, ["request"]);
  });
});

describe("a click's ask", () => {
  it("stays a click's for one that replaces it before it is applied", () => {
    const next = after(after(settled(), click), cardShows);
    assert.deepEqual(next.keyboard, { asks: 3, due: 3, picked: true, endsAtAnotherPane: false });
  });

  it("says nothing of an ask made after it was applied", () => {
    const next = after(after(after(settled(), click), applied(2)), cardShows);
    assert.deepEqual(next.keyboard, { asks: 3, due: 3, picked: false, endsAtAnotherPane: false });
  });
});

/** A tick over claims that give the copy p1, with the focus on this pane, or on none, and on p1 at the look before. */
const focusOn = (focused: string | undefined, seen: Partial<PaneLook> = {}): Msg => {
  const tick = arrival({ p1: "me" });
  assert.ok(tick.type === "look");
  return { ...tick, pane: { ...tick.pane, before: "p1", ...seen, focused } };
};

/** A tick at which a terminal in no pane has the focus, such as a terminal block of the layout. */
const onTerminalInNoPane = (seen: Partial<PaneLook> = {}): Msg =>
  focusOn(undefined, { terminalInNoPane: "t9", ...seen });

/** The asks the pane's part makes while none waits, by what made each. */
const PANE_ASKS: readonly { readonly from: string; readonly made: () => Model }[] = [
  { from: "an arrival of the focus", made: () => after(holding(), arrival({ p1: "me" })) },
  { from: "a claim answered as held", made: () => after(after(holding(), arrival({})), claimed(true)) },
  { from: "a focus command", made: () => after(holding(), commanded) },
];

describe("an ask of the pane's part that waits", () => {
  for (const { from, made } of PANE_ASKS) {
    it(`, made by ${from}, ends at a look with another pane focused`, () => {
      const before = made();
      assert.equal(before.keyboard.due, 2);
      const next = after(before, focusOn("p2"));
      assert.deepEqual(next.keyboard, { asks: 2, due: undefined, picked: false, endsAtAnotherPane: false });
    });

    it(`, made by ${from}, stays with no pane focused and with its own pane focused`, () => {
      const before = made();
      for (const focused of [undefined, "p1"]) {
        assert.strictEqual(after(before, focusOn(focused)).keyboard, before.keyboard);
      }
    });

    it(`, made by ${from} and ended, is made anew when the focus arrives at its pane again`, () => {
      const ended = after(made(), focusOn("p2"));
      const next = after(ended, focusOn("p1", { before: "p2" }));
      assert.deepEqual(next.keyboard, { asks: 3, due: 3, picked: false, endsAtAnotherPane: true });
    });

    it(`, made by ${from}, ends at a look with a terminal in no pane focused`, () => {
      const next = after(made(), onTerminalInNoPane());
      assert.deepEqual(next.keyboard, { asks: 2, due: undefined, picked: false, endsAtAnotherPane: false });
    });

    it(`, made by ${from} and ended at a terminal in no pane, is made anew when the focus is back on its pane`, () => {
      const ended = after(made(), onTerminalInNoPane());
      assert.equal(ended.keyboard.due, undefined);
      const next = after(ended, focusOn("p1", { before: undefined }));
      assert.deepEqual(next.keyboard, { asks: 3, due: 3, picked: false, endsAtAnotherPane: true });
    });
  }

  it("still ends at another pane when the one it replaced was the pane's part's too", () => {
    const next = after(after(after(holding(), arrival({ p1: "me" })), commanded), focusOn("p2"));
    assert.equal(next.keyboard.due, undefined);
  });

  it("ends at another pane when made after a click's was applied", () => {
    const made = after(after(after(holding(), click), applied(2)), commanded);
    assert.equal(after(made, focusOn("p2")).keyboard.due, undefined);
  });

  it("stays while the copy's own pane is not known", () => {
    const made = after(settled(), commanded);
    const next = after(made, focusOn("px", { before: "px" }));
    assert.equal(next.ownPane.own, undefined);
    assert.strictEqual(next.keyboard, made.keyboard);
  });

  it("stays at a terminal in no pane while the copy's own pane is not known", () => {
    const made = after(settled(), commanded);
    const next = after(made, onTerminalInNoPane({ before: undefined }));
    assert.equal(next.ownPane.own, undefined);
    assert.strictEqual(next.keyboard, made.keyboard);
  });

  it("stays when the copy's pane becomes the one focused at the same look", () => {
    const made = after(holding(), commanded);
    const next = after(made, focusOn("p3", { before: "p3", chatPanes: ["p1", "p3"] }));
    assert.equal(next.ownPane.own, "p3");
    assert.strictEqual(next.keyboard, made.keyboard);
  });

  it("leaves the asks' state alone at a look with another pane focused when none waits", () => {
    const before = holding();
    assert.strictEqual(after(before, focusOn("p2")).keyboard, before.keyboard);
  });

  it("leaves the model the same as the focus moves between nothing and a terminal in no pane when none waits", () => {
    const idle = after(holding(), focusOn(undefined, { before: undefined }));
    const onTerminal = after(idle, onTerminalInNoPane({ before: undefined }));
    assert.strictEqual(onTerminal, idle);
    assert.strictEqual(after(onTerminal, focusOn(undefined, { before: undefined })), idle);
  });
});

describe("an ask that stays when another pane is focused", () => {
  const kept: readonly { readonly from: string; readonly made: () => Model }[] = [
    { from: "the opening", made: () => ({ ...initialModel, ownPane: holding().ownPane }) },
    { from: "a click", made: () => after(holding(), click) },
    { from: "the request card", made: () => after(holding(), cardShows) },
    {
      from: "the pane's part in place of the opening's",
      made: () => after({ ...initialModel, ownPane: holding().ownPane }, commanded),
    },
    { from: "the pane's part in place of a click's", made: () => after(after(holding(), click), commanded) },
    { from: "a click in place of the pane's part's", made: () => after(after(holding(), commanded), click) },
    {
      from: "the request card in place of the pane's part's",
      made: () => after(after(holding(), commanded), cardShows),
    },
  ];

  for (const { from, made } of kept) {
    it(`, made by ${from}`, () => {
      const before = made();
      assert.notEqual(before.keyboard.due, undefined);
      assert.strictEqual(after(before, focusOn("p2")).keyboard, before.keyboard);
    });

    it(`, made by ${from}, at a terminal in no pane`, () => {
      const before = made();
      assert.strictEqual(after(before, onTerminalInNoPane()).keyboard, before.keyboard);
    });
  }
});

/** The asks a frame can be drawn for, by the pane the give is tied to: the one whose loss of the focus refuses it. */
const TIES: readonly { readonly from: string; readonly made: () => Model; readonly tiedPane: string | undefined }[] = [
  ...PANE_ASKS.map(({ from, made }) => ({
    from: `the pane's part's, made by ${from}, in a copy that holds p1`,
    made,
    tiedPane: "p1",
  })),
  {
    from: "that of a view that had the keyboard, in a copy that holds p1",
    made: () => after(holding(), viewHeld),
    tiedPane: "p1",
  },
  {
    from: "the pane's part's made before the copy knew its pane, which it knows as the frame is drawn",
    made: () => after(after(settled(), commanded), focusOn("p1", { before: "p1" })),
    tiedPane: "p1",
  },
  {
    from: "the pane's part's, in a copy that knows no pane",
    made: () => after(settled(), commanded),
    tiedPane: undefined,
  },
  {
    from: "that of a view that had the keyboard, in a copy that knows no pane",
    made: () => after(settled(), viewHeld),
    tiedPane: undefined,
  },
  {
    from: "the opening's, in a copy that holds p1",
    made: () => ({ ...initialModel, ownPane: holding().ownPane }),
    tiedPane: undefined,
  },
  { from: "a click's, in a copy that holds p1", made: () => after(holding(), click), tiedPane: undefined },
  { from: "the request card's, in a copy that holds p1", made: () => after(holding(), cardShows), tiedPane: undefined },
  {
    from: "the pane's part's that replaced a waiting click's",
    made: () => after(after(holding(), click), commanded),
    tiedPane: undefined,
  },
];

describe("the pane the give of a drawn frame is tied to", () => {
  for (const { from, made, tiedPane } of TIES) {
    it(`is ${tiedPane ?? "none"} for ${from}`, () => {
      const before = freeze(made());
      const seq = before.keyboard.due;
      assert.ok(seq !== undefined, "no ask waits");
      const [, commands] = update(before, drawnFrame(seq));
      assert.deepEqual(commands, [{ type: "keyboard.give", seq, tiedPane }]);
    });
  }
});

describe("a press that moves the keyboard itself", () => {
  const waiting = (): Model => after(settled(), click);

  it("leaves the ask waiting when it goes to what the ask gives: another view, or a queued message's field", () => {
    for (const press of [choose("toolu_agent_1"), editQueued("t1")]) {
      assert.equal(after(waiting(), press).keyboard.due, 2);
    }
  });

  it("ends a waiting ask when the card's key asks for the own-words field", () => {
    assert.equal(after(after(settled(), ownCardShows), cardKey("2")).keyboard.due, undefined);
  });

  it("leaves the ask waiting at a card key that asks for no field", () => {
    assert.equal(after(after(settled(), ownCardShows), cardKey("1")).keyboard.due, 2);
  });
});
