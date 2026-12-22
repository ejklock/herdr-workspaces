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
  pane: {
    token: "me",
    focused: "p1",
    before: "p0",
    likelyAt: undefined,
    chatPanes: ["p1"],
    claims,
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
    assert.deepEqual(initialModel.keyboard, { asks: 1, due: 1, picked: false });
  });

  it("has a new one, with a new number, at a click anywhere in the chat", () => {
    const before = settled();
    const next = after(before, click);
    assert.deepEqual(next.keyboard, { asks: 2, due: 2, picked: true });
    onlyChanged(before, next);
  });

  it("replaces one not applied yet with the new number", () => {
    const next = after(initialModel, click);
    assert.deepEqual(next.keyboard, { asks: 2, due: 2, picked: true });
    onlyChanged(initialModel, next);
  });

  it("has none once the one waiting was applied", () => {
    const next = after(initialModel, applied(1));
    assert.deepEqual(next.keyboard, { asks: 1, due: undefined, picked: false });
    onlyChanged(initialModel, next);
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
    assert.deepEqual(commands, [{ type: "keyboard.give", seq: 2 }]);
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
    assert.deepEqual(next.keyboard, { asks: 2, due: 2, picked: false });
    onlyChanged(before, next, ["ownPane"]);
  });

  it("has none at a pane the claims do not give the copy yet, and one once the claim is answered as held", () => {
    const before = holding();
    const looked = after(before, arrival({}));
    assert.strictEqual(looked.keyboard, before.keyboard);
    const next = after(looked, claimed(true));
    assert.deepEqual(next.keyboard, { asks: 2, due: 2, picked: false });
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
    assert.deepEqual(next.keyboard, { asks: 2, due: 2, picked: false });
    onlyChanged(before, next, ["ownPane"]);
  });
});

describe("the asks of the request card", () => {
  it("has one when a card shows", () => {
    const before = settled();
    const next = after(before, cardShows);
    assert.deepEqual(next.keyboard, { asks: 2, due: 2, picked: false });
    onlyChanged(before, next, ["request"]);
  });

  it("has another when the card goes", () => {
    const before = after(after(settled(), cardShows), applied(2));
    const next = after(before, cardGoes);
    assert.deepEqual(next.keyboard, { asks: 3, due: 3, picked: false });
    onlyChanged(before, next, ["request"]);
  });
});

describe("a click's ask", () => {
  it("stays a click's for one that replaces it before it is applied", () => {
    const next = after(after(settled(), click), cardShows);
    assert.deepEqual(next.keyboard, { asks: 3, due: 3, picked: true });
  });

  it("says nothing of an ask made after it was applied", () => {
    const next = after(after(after(settled(), click), applied(2)), cardShows);
    assert.deepEqual(next.keyboard, { asks: 3, due: 3, picked: false });
  });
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
