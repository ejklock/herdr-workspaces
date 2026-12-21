import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { decideRepair, pendingAt, pendingFromText, withoutPending, withPending } from "../../src/chat/toggle-intent.ts";
import type { PendingToggle } from "../../src/chat/toggle-intent.ts";
import type { PaneRow, Step } from "../../src/chat/pane-swap.ts";

const terminalPane = (pane: string, terminal: string, tab = "tab-1"): PaneRow => ({ pane, tab, terminal });
const chatPane = (pane: string, tab = "tab-1"): PaneRow => ({ pane, tab, terminal: null, mod: "chat-view" });
const focus = (pane: string): Step => ({ command: "pane.focus", args: { pane } });
const keep = (terminal: string): Step => ({ command: "terminal.keep", args: { terminal, place: "right" } });

type Case = {
  name: string;
  pending: readonly PendingToggle[];
  panes: readonly PaneRow[];
  chats?: readonly (readonly [string, string])[];
  terminals: readonly string[];
  repairs: readonly { terminal: string; steps: readonly Step[] }[];
  cleared: readonly string[];
};

const parked: PendingToggle = { terminal: "dev/t5", anchor: "p2" };
const beside = [terminalPane("p2", "t9")];
const known = ["dev/t5", "t9"];

const cases: readonly Case[] = [
  { name: "does nothing with no intent", pending: [], panes: beside, terminals: known, repairs: [], cleared: [] },
  {
    name: "keeps a terminal with no pane and no chat pane beside the pane it stood beside, and clears its intent",
    pending: [parked],
    panes: beside,
    terminals: known,
    repairs: [{ terminal: "dev/t5", steps: [focus("p2"), keep("dev/t5")] }],
    cleared: ["dev/t5"],
  },
  {
    name: "keeps it beside the focused pane when the pane it stood beside is gone",
    pending: [{ terminal: "dev/t5", anchor: "gone" }],
    panes: beside,
    terminals: known,
    repairs: [{ terminal: "dev/t5", steps: [keep("dev/t5")] }],
    cleared: ["dev/t5"],
  },
  {
    name: "keeps it beside the focused pane when the intent names no pane",
    pending: [{ terminal: "dev/t5" }],
    panes: beside,
    terminals: known,
    repairs: [{ terminal: "dev/t5", steps: [keep("dev/t5")] }],
    cleared: ["dev/t5"],
  },
  {
    name: "runs nothing for a terminal that has a pane, and clears its intent",
    pending: [parked],
    panes: [...beside, terminalPane("p3", "dev/t5", "tab-2")],
    terminals: known,
    repairs: [],
    cleared: ["dev/t5"],
  },
  {
    name: "runs nothing for a terminal behind a listed chat pane, and clears its intent",
    pending: [parked],
    panes: [...beside, chatPane("pChat")],
    chats: [["pChat", "dev/t5"]],
    terminals: known,
    repairs: [],
    cleared: ["dev/t5"],
  },
  {
    name: "keeps a terminal whose chat pane is paired but no longer listed",
    pending: [parked],
    panes: beside,
    chats: [["pChat", "dev/t5"]],
    terminals: known,
    repairs: [{ terminal: "dev/t5", steps: [focus("p2"), keep("dev/t5")] }],
    cleared: ["dev/t5"],
  },
  {
    name: "keeps a terminal when the listed chat pane stands for another one",
    pending: [parked],
    panes: [...beside, chatPane("pChat")],
    chats: [["pChat", "t9"]],
    terminals: known,
    repairs: [{ terminal: "dev/t5", steps: [focus("p2"), keep("dev/t5")] }],
    cleared: ["dev/t5"],
  },
  {
    name: "runs nothing for a terminal that no longer exists, and clears its intent",
    pending: [parked],
    panes: beside,
    terminals: ["t9"],
    repairs: [],
    cleared: ["dev/t5"],
  },
  {
    name: "decides nothing and keeps the intent while the pane list is empty",
    pending: [parked],
    panes: [],
    terminals: known,
    repairs: [],
    cleared: [],
  },
  {
    name: "decides each of two intents alone",
    pending: [{ terminal: "t9", anchor: "p2" }, parked],
    panes: beside,
    terminals: known,
    repairs: [{ terminal: "dev/t5", steps: [focus("p2"), keep("dev/t5")] }],
    cleared: ["t9", "dev/t5"],
  },
  {
    name: "repairs both of two parked terminals",
    pending: [parked, { terminal: "t7" }],
    panes: beside,
    terminals: [...known, "t7"],
    repairs: [
      { terminal: "dev/t5", steps: [focus("p2"), keep("dev/t5")] },
      { terminal: "t7", steps: [keep("t7")] },
    ],
    cleared: ["dev/t5", "t7"],
  },
];

describe("what a starting toggle does with the intents an earlier one left", () => {
  for (const { name, pending, panes, chats = [], terminals, repairs, cleared } of cases) {
    it(name, () => {
      const found = decideRepair(pending, { panes, chats: new Map(chats), terminals });
      assert.deepEqual(found, { repairs, cleared });
    });
  }
});

describe("the stored intents", () => {
  it("reads back an intent with and without the pane it stood beside", () => {
    const text = withPending(withPending(null, parked), { terminal: "t7" });
    assert.deepEqual(pendingFromText(text), [parked, { terminal: "t7" }]);
  });

  it("holds one intent for a terminal, the latest", () => {
    const text = withPending(withPending(null, parked), { terminal: "dev/t5", anchor: "p8" });
    assert.deepEqual(pendingFromText(text), [{ terminal: "dev/t5", anchor: "p8" }]);
  });

  it("drops the intents of the terminals cleared and keeps the others", () => {
    const text = withPending(withPending(null, parked), { terminal: "t7" });
    assert.deepEqual(pendingFromText(withoutPending(text, ["dev/t5"])), [{ terminal: "t7" }]);
  });

  const malformed: readonly (readonly [string, string])[] = [
    ["is not JSON", "{oops"],
    ["is not a list", '{"terminal":"t1"}'],
    ["holds entries of the wrong shape", '[null, 3, "t1", ["t1"], {}, {"terminal": 7}, {"terminal": ""}]'],
  ];
  for (const [name, stored] of malformed) {
    it(`ignores and clears a stored text that ${name}, never throwing`, () => {
      assert.deepEqual(pendingFromText(stored), []);
      assert.equal(withoutPending(stored, []), "[]");
    });
  }

  it("keeps the good intents among malformed ones, without a pane name that is not text", () => {
    const stored = '[{"terminal":"t1","anchor":4}, 9, {"terminal":"t2","anchor":"p2","extra":true}]';
    assert.equal(withoutPending(stored, []), '[{"terminal":"t1"},{"terminal":"t2","anchor":"p2"}]');
  });
});

describe("the intent a toggle stores before it parks a terminal", () => {
  const row = [terminalPane("pA", "tA"), terminalPane("pB", "tB"), terminalPane("pC", "tC")];

  it("names the pane that takes the terminal's width, the one before it in its tab", () => {
    assert.deepEqual(pendingAt("tB", row), { terminal: "tB", anchor: "pA" });
  });

  it("names the pane after it for the first of its tab", () => {
    assert.deepEqual(pendingAt("tA", row), { terminal: "tA", anchor: "pB" });
  });

  it("names no pane for a terminal alone in its tab, or in no pane", () => {
    assert.deepEqual(pendingAt("tA", [terminalPane("pA", "tA"), terminalPane("pX", "tX", "tab-2")]), {
      terminal: "tA",
    });
    assert.deepEqual(pendingAt("tZ", row), { terminal: "tZ" });
  });
});
