// What the input card draws that is data, as a table of the facts the chat holds at a draw: neither the kit nor Herdr is
// imported. Each case names the rule it proves: which keys the field gives away, whether Send is drawn off, when the
// status line says "Esc interrupt", the running label and the account's email.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { initialMenu, menuView, type MenuModel } from "#ui/composer/menu.ts";
import { initialComposer, type ComposerModel } from "#ui/composer/model.ts";
import type { Card } from "#ui/composer/store.ts";
import { cardInputs, type CardFacts } from "#ui/composer/card-inputs.ts";

const T1 = "t1";
const MAIN = "main";
const SUB = "toolu_agent_1";
const ONE_SUB_AGENT = [MAIN, SUB];

/** The store's card for a terminal whose agent is idle with nothing typed: Send is on and no stop waits. */
const card: Card = {
  button: "send",
  enabled: true,
  stopping: false,
  stopWaits: false,
  state: "Idle",
  hint: undefined,
  shell: false,
  error: undefined,
  chips: [],
  notice: undefined,
  held: undefined,
  mode: "steer",
  switchable: false,
  queued: [],
};

/** A menu that is open for the commands of the terminal, with no row to show yet, and the account it read, if any. */
const openMenu = (email?: string): MenuModel => ({
  ...initialMenu,
  terminal: T1,
  shownKind: "command",
  lists: new Map([[T1, { commands: {}, files: {}, email }]]),
});

/** The composer as the last draw showed it, with the changes the case makes. */
const composerWith = (over: Partial<ComposerModel>): ComposerModel => ({ ...initialComposer, ...over });

/** The facts of a draw for an idle agent, the field empty, the menu closed and the list holding only `main`. */
const facts = (over: Partial<CardFacts> = {}): CardFacts => ({
  composer: initialComposer,
  terminal: T1,
  fieldText: "",
  entries: [MAIN],
  card,
  status: "idle",
  running: 0,
  subAgentShown: false,
  pinned: false,
  ...over,
});

/** The facts of a draw for a working agent, which is where "Esc interrupt" can show. */
const working = (over: Partial<CardFacts> = {}): CardFacts => facts({ status: "working", ...over });

describe("the menu the card draws", () => {
  it("is closed while the composer's menu is closed", () => {
    assert.deepEqual(cardInputs(facts()).menu, { kind: "closed" });
  });

  it("is what the composer's menu shows while it is open", () => {
    const menu = openMenu();
    const inputs = cardInputs(facts({ composer: composerWith({ menu }) }));
    assert.deepEqual(inputs.menu, menuView(menu));
    assert.notEqual(inputs.menu.kind, "closed");
  });
});

describe("the account's email", () => {
  it("is the one the terminal's last commands answer carried", () => {
    const inputs = cardInputs(facts({ composer: composerWith({ menu: openMenu("me@example.com") }) }));
    assert.equal(inputs.email, "me@example.com");
  });

  it("is none when no answer carried one", () => {
    assert.equal(cardInputs(facts({ composer: composerWith({ menu: openMenu() }) })).email, undefined);
  });
});

describe("whether the list of sub-agents takes the keys", () => {
  const cases: { name: string; over: Partial<CardFacts>; expected: boolean }[] = [
    { name: "no: the field is empty and only main is listed", over: {}, expected: false },
    { name: "yes: the field is empty and a sub-agent is listed", over: { entries: ONE_SUB_AGENT }, expected: true },
    {
      name: "no: a sub-agent is listed and the field holds text",
      over: { entries: ONE_SUB_AGENT, fieldText: "x" },
      expected: false,
    },
    {
      name: "no: the field is empty, a sub-agent is listed and the menu is open",
      over: { entries: ONE_SUB_AGENT, composer: composerWith({ menu: openMenu() }) },
      expected: false,
    },
  ];
  for (const { name, over, expected } of cases)
    it(name, () => assert.equal(cardInputs(facts(over)).listKeys, expected));
});

describe("whether the field takes the arrows for the sent messages", () => {
  const browsing = (shown: string): ComposerModel =>
    composerWith({ browsing: new Map([[T1, { index: 0, saved: "", shown }]]) });
  const cases: { name: string; over: Partial<CardFacts>; expected: boolean }[] = [
    { name: "yes: the field is empty and nothing is browsed", over: {}, expected: true },
    { name: "no: the field holds a typed draft", over: { fieldText: "x" }, expected: false },
    {
      name: "yes: the field still shows the message the arrows brought back",
      over: { fieldText: "x", composer: browsing("x") },
      expected: true,
    },
    {
      name: "no: the field was edited after the arrows brought a message back",
      over: { fieldText: "xy", composer: browsing("x") },
      expected: false,
    },
    {
      name: "no: another terminal's browsing is not this one's",
      over: { fieldText: "x", terminal: "t2", composer: browsing("x") },
      expected: false,
    },
    {
      name: "no: the menu is open over an empty field",
      over: { composer: composerWith({ menu: openMenu() }) },
      expected: false,
    },
    {
      name: "no: the list takes the arrows over an empty field",
      over: { entries: ONE_SUB_AGENT },
      expected: false,
    },
  ];
  for (const { name, over, expected } of cases)
    it(name, () => assert.equal(cardInputs(facts(over)).historyKeys, expected));
});

describe("whether Send is drawn on", () => {
  it("is off while a press waits for the store, though the store says it is on", () => {
    const inputs = cardInputs(facts({ composer: composerWith({ pressed: true }), card: { ...card, enabled: true } }));
    assert.equal(inputs.card.enabled, false);
  });

  it("is what the store says once no press waits: on", () => {
    assert.equal(cardInputs(facts({ card: { ...card, enabled: true } })).card.enabled, true);
  });

  it("is what the store says once no press waits: off", () => {
    assert.equal(cardInputs(facts({ card: { ...card, enabled: false } })).card.enabled, false);
  });

  it("leaves the rest of the card as the store has it while a press waits", () => {
    const stored: Card = { ...card, state: "Working", button: "stop" };
    const inputs = cardInputs(facts({ composer: composerWith({ pressed: true }), card: stored }));
    assert.deepEqual(inputs.card, { ...stored, enabled: false });
  });
});

describe("the hint that Esc interrupts", () => {
  it("shows while the agent works, the menu is closed, no stop waits and no highlight is listed", () => {
    assert.equal(cardInputs(working()).escHint, "Esc interrupt");
  });

  it("shows for a working agent with text typed in the field", () => {
    assert.equal(cardInputs(working({ fieldText: "more" })).escHint, "Esc interrupt");
  });

  const hidden: { name: string; over: Partial<CardFacts> }[] = [
    { name: "the agent does not work", over: { status: "idle" } },
    { name: "the agent reports no status", over: { status: undefined } },
    { name: "the completion menu is open", over: { composer: composerWith({ menu: openMenu() }) } },
    { name: "a stop that succeeded waits for the agent to leave work", over: { card: { ...card, stopWaits: true } } },
    {
      name: "a highlighted entry is still listed",
      over: { entries: ONE_SUB_AGENT, composer: composerWith({ highlighted: SUB }) },
    },
    {
      name: "the main entry is highlighted",
      over: { entries: ONE_SUB_AGENT, composer: composerWith({ highlighted: MAIN }) },
    },
    { name: "a sub-agent's view is shown, which Esc leaves", over: { subAgentShown: true } },
  ];
  for (const { name, over } of hidden)
    it(`is hidden while ${name}`, () => assert.equal(cardInputs(working(over)).escHint, undefined));

  it("shows when the highlight names an entry that left the list", () => {
    const inputs = cardInputs(working({ entries: [MAIN], composer: composerWith({ highlighted: SUB }) }));
    assert.equal(inputs.escHint, "Esc interrupt");
  });

  it("is hidden for a pinned sub-agent's view, which has no main agent to go back to and no interrupt", () => {
    assert.equal(cardInputs(working({ subAgentShown: true, pinned: true })).escHint, undefined);
  });
});

describe("the running label", () => {
  const cases: { running: number; label: string | undefined }[] = [
    { running: 0, label: undefined },
    { running: 1, label: "1 sub-agent running" },
    { running: 2, label: "2 sub-agents running" },
  ];
  for (const { running, label } of cases)
    it(`for ${running} running is ${label ?? "none"}`, () =>
      assert.equal(cardInputs(facts({ running })).running, label));
});
