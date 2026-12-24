import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  choiceFor,
  clickOption,
  clickOwnWords,
  onOwnWords,
  OWN_FIELD_CONTEXT,
  pressCardKey,
  REQUEST_ACTIONS,
  REQUEST_BINDINGS,
  REQUEST_CONTEXT,
  type CardChoice,
} from "../../src/chat-view/request-card.ts";
import type { AgentRequest, RequestOption } from "@herdr-ade/agent-port";

// The request card's own state (which option is highlighted, which are ticked) and what a key or a click on it answers.
// The requests are written as an adapter reads them; the card never looks at the agent.

const option = (label: string, ticked: boolean | undefined = undefined): RequestOption => ({
  label,
  description: undefined,
  ticked,
  chosen: false,
});
const tabs = [
  { label: "Tests", answered: false },
  { label: "Branch", answered: false },
];

const several: AgentRequest = {
  kind: "question",
  tabs,
  tab: 0,
  text: "Which suites?",
  multiple: true,
  options: [option("Unit", false), option("Integration", true), option("End-to-end", false)],
  ownAnswer: false,
  ownOpen: false,
  cursor: 0,
  same: "several",
};
const one: AgentRequest = {
  kind: "question",
  tabs,
  tab: 1,
  text: "Where?",
  multiple: false,
  options: [option("New branch"), option("Main")],
  ownAnswer: true,
  ownOpen: false,
  cursor: 0,
  same: "one",
};
const firstOfOne: AgentRequest = { ...one, tab: 0, same: "first" };
const permission: AgentRequest = {
  kind: "permission",
  title: "Bash command",
  detail: undefined,
  subject: ["rm -rf build"],
  question: "Proceed?",
  options: [option("Yes"), option("Always"), option("No")],
  cursor: 0,
  same: "permission",
};
const review: AgentRequest = {
  kind: "review",
  tabs,
  answers: [],
  options: [option("Submit answers"), option("Cancel")],
  cursor: 0,
  same: "review",
};

describe("choiceFor", () => {
  it("starts a new request on the option the agent highlights, with the ticks the agent shows", () => {
    assert.deepEqual(choiceFor(several, undefined), { same: "several", highlighted: 0, ticked: [1] });
    assert.deepEqual(choiceFor({ ...permission, cursor: 2 }, undefined), {
      same: "permission",
      highlighted: 2,
      ticked: [],
    });
    assert.deepEqual(choiceFor({ ...permission, cursor: undefined }, undefined), {
      same: "permission",
      highlighted: 0,
      ticked: [],
    });
  });

  it("keeps the person's highlight and ticks while the same request is read again", () => {
    const mine: CardChoice = { same: "several", highlighted: 2, ticked: [0, 2] };
    assert.deepEqual(choiceFor(several, mine), mine);
  });

  it("keeps the person on their own words while the same question is read again", () => {
    const mine: CardChoice = { same: "one", highlighted: 2, ticked: [] };
    assert.deepEqual(choiceFor(one, mine), mine);
  });

  it("puts the person back on the last option once the question takes no own words", () => {
    const mine: CardChoice = { same: "one", highlighted: 2, ticked: [] };
    assert.equal(choiceFor({ ...one, ownAnswer: false } as AgentRequest, mine).highlighted, 1);
  });

  it("starts over when another request is read", () => {
    assert.deepEqual(choiceFor(permission, { same: "several", highlighted: 2, ticked: [0, 2] }), {
      same: "permission",
      highlighted: 0,
      ticked: [],
    });
  });
});

describe("pressCardKey", () => {
  const start = (request: AgentRequest): CardChoice => choiceFor(request, undefined);

  it("moves the highlight with the arrows and stops at either end", () => {
    let choice = start(permission);
    choice = pressCardKey(permission, choice, "up").choice;
    assert.equal(choice.highlighted, 0);
    choice = pressCardKey(permission, choice, "down").choice;
    choice = pressCardKey(permission, choice, "down").choice;
    choice = pressCardKey(permission, choice, "down").choice;
    assert.equal(choice.highlighted, 2);
  });

  it("answers a question of one option, a permission and the review with the digit or Enter on the highlight", () => {
    assert.deepEqual(pressCardKey(one, start(one), "2").answer, { kind: "choose", option: 1 });
    assert.deepEqual(pressCardKey(permission, { ...start(permission), highlighted: 2 }, "enter").answer, {
      kind: "choose",
      option: 2,
    });
    assert.deepEqual(pressCardKey(review, start(review), "1").answer, { kind: "choose", option: 0 });
  });

  it("ticks with a digit or Space on a question of several, and sends the ticks with Enter or →", () => {
    let press = pressCardKey(several, start(several), "1");
    assert.equal(press.answer, undefined);
    assert.deepEqual(press.choice.ticked, [0, 1]);
    press = pressCardKey(several, press.choice, "2");
    assert.deepEqual(press.choice.ticked, [0]);
    press = pressCardKey(several, { ...press.choice, highlighted: 2 }, "space");
    assert.deepEqual(press.choice.ticked, [0, 2]);
    assert.deepEqual(pressCardKey(several, press.choice, "enter").answer, { kind: "tick", options: [0, 2] });
    assert.deepEqual(pressCardKey(several, press.choice, "right").answer, { kind: "tick", options: [0, 2] });
  });

  it("asks for the person's own words with the digit after the last option, where the question takes them", () => {
    const press = pressCardKey(one, start(one), "3");
    assert.equal(press.answer, undefined);
    assert.equal(press.own, true);
    assert.equal(onOwnWords(one, press.choice), true, "no option stays highlighted");
    assert.equal(pressCardKey(permission, start(permission), "4").own, false, "a permission takes no own words");
    assert.equal(pressCardKey(permission, start(permission), "4").answer, undefined, "no fourth option");
  });

  it("reaches the person's own words with ↓ from the last option, stops there, and leaves them with ↑", () => {
    const last = pressCardKey(one, start(one), "down");
    assert.deepEqual([last.choice.highlighted, last.own], [1, false]);
    const own = pressCardKey(one, last.choice, "down");
    assert.deepEqual([onOwnWords(one, own.choice), own.own], [true, true]);
    const still = pressCardKey(one, own.choice, "down");
    assert.deepEqual([onOwnWords(one, still.choice), still.own], [true, true]);
    const back = pressCardKey(one, own.choice, "up");
    assert.deepEqual([back.choice.highlighted, back.own], [1, false]);
  });

  it("chooses no option with Enter or Space while the person is on their own words", () => {
    const own = pressCardKey(one, start(one), "3").choice;
    for (const pressed of ["enter", "space"] as const) assert.equal(pressCardKey(one, own, pressed).answer, undefined);
  });

  it("goes back from a later question and the review, never from the first question or a permission", () => {
    assert.deepEqual(pressCardKey(one, start(one), "left").answer, { kind: "back" });
    assert.deepEqual(pressCardKey(review, start(review), "left").answer, { kind: "back" });
    assert.equal(pressCardKey(firstOfOne, start(firstOfOne), "left").answer, undefined);
    assert.equal(pressCardKey(permission, start(permission), "left").answer, undefined);
  });

  it("moves on without an answer with → on a question of one, and does nothing with → on a permission", () => {
    assert.deepEqual(pressCardKey(one, start(one), "right").answer, { kind: "skip" });
    assert.equal(pressCardKey(permission, start(permission), "right").answer, undefined);
  });

  it("dismisses any request with Esc", () => {
    for (const request of [several, one, permission, review])
      assert.deepEqual(pressCardKey(request, start(request), "escape").answer, { kind: "dismiss" });
  });

  it("ignores Space where nothing is ticked", () => {
    const press = pressCardKey(one, start(one), "space");
    assert.equal(press.answer, undefined);
    assert.deepEqual(press.choice, start(one));
  });
});

describe("clickOption", () => {
  it("chooses on a question of one and a permission, ticks on a question of several", () => {
    assert.deepEqual(clickOption(one, choiceFor(one, undefined), 1).answer, { kind: "choose", option: 1 });
    assert.deepEqual(clickOption(permission, choiceFor(permission, undefined), 2).answer, {
      kind: "choose",
      option: 2,
    });
    const press = clickOption(several, choiceFor(several, undefined), 2);
    assert.equal(press.answer, undefined);
    assert.deepEqual(press.choice, { same: "several", highlighted: 2, ticked: [1, 2] });
  });

  it("puts the person on their own words at a click on their field, giving no answer", () => {
    const press = clickOwnWords(one, choiceFor(one, undefined));
    assert.deepEqual([onOwnWords(one, press.choice), press.answer, press.own], [true, undefined, true]);
    const none = clickOwnWords(permission, choiceFor(permission, undefined));
    assert.deepEqual([onOwnWords(permission, none.choice), none.own], [false, false]);
  });

  it("ignores a click past the options", () => {
    assert.equal(clickOption(permission, choiceFor(permission, undefined), 5).answer, undefined);
  });
});

describe("REQUEST_BINDINGS", () => {
  const inField = REQUEST_BINDINGS.filter((binding) => binding.context === `${OWN_FIELD_CONTEXT} > Input`);

  it("binds every key of the card while the card holds the keyboard", () => {
    const inCard = REQUEST_BINDINGS.filter((binding) => binding.context === REQUEST_CONTEXT);
    assert.equal(inCard.length, 16, "the arrows, Enter, Space, ← → Esc and the digits 1 to 9");
    for (const binding of inCard) assert.equal(binding.action, `chat-request-card.${binding.keystroke}`);
  });

  it("brings Esc and ↑ from the own-words field's input to the card's actions, and no other key", () => {
    assert.deepEqual(inField, [
      { keystroke: "up", action: REQUEST_ACTIONS.up, context: `${OWN_FIELD_CONTEXT} > Input` },
      { keystroke: "escape", action: REQUEST_ACTIONS.escape, context: `${OWN_FIELD_CONTEXT} > Input` },
    ]);
  });
});
