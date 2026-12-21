import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  decideRepair,
  pendingBefore,
  pendingFromText,
  withKeepSent,
  withoutPending,
  withPending,
  withTimesNotAfter,
} from "../../src/chat/toggle-intent.ts";
import type { PendingToggle } from "../../src/chat/toggle-intent.ts";
import type { PaneRow, Step } from "../../src/chat/pane-swap.ts";

const terminalPane = (pane: string, terminal: string, tab = "tab-1"): PaneRow => ({ pane, tab, terminal });
const chatPane = (pane: string, tab = "tab-1"): PaneRow => ({ pane, tab, terminal: null, mod: "chat-view" });
const focus = (pane: string): Step => ({ command: "pane.focus", args: { pane } });
const keep = (terminal: string): Step => ({ command: "terminal.keep", args: { terminal, place: "right" } });
const park = (terminal: string): Step => ({ command: "terminal.park", args: { terminal } });
const close = (pane: string): Step => ({ command: "pane.close", args: { pane } });

const NOW = 1_000_000;
/** This computer and the machine `dev`, each with its layout state. */
const machines = (dev = "ready", here = "ready"): readonly { name: string | null; layout: string }[] => [
  { name: null, layout: here },
  { name: "dev", layout: dev },
];

type Case = {
  name: string;
  pending: readonly PendingToggle[];
  panes: readonly PaneRow[];
  chats?: readonly (readonly [string, string])[];
  terminals: readonly string[];
  machines?: readonly { name: string | null; layout: string }[];
  repairs?: readonly { terminal: string; steps: readonly Step[] }[];
  cleared?: readonly string[];
  waiting?: readonly string[];
};

const parked: PendingToggle = { terminal: "dev/t5", anchor: "p2", at: NOW };
const turnedBack: PendingToggle = { ...parked, closing: "pChat" };
const stoodFor = (age: number, intent: PendingToggle = parked): PendingToggle => ({ ...intent, at: NOW - age });
const keptFor = (age: number, intent: PendingToggle): PendingToggle => ({ ...intent, keptAt: NOW - age });
const beside = [terminalPane("p2", "t9")];
const inItsPane = [...beside, terminalPane("p3", "dev/t5", "tab-2")];
const known = ["dev/t5", "t9"];
const keptBesideAnchor = [{ terminal: "dev/t5", steps: [focus("p2"), keep("dev/t5")] }];
const gone = { repairs: keptBesideAnchor, cleared: ["dev/t5"] };

const cases: readonly Case[] = [
  { name: "does nothing with no intent", pending: [], panes: beside, terminals: known },
  {
    name: "keeps a terminal with no pane and no chat pane beside the pane it stood beside, and clears its intent",
    pending: [parked],
    panes: beside,
    terminals: known,
    ...gone,
  },
  {
    name: "keeps such a terminal however long ago its intent was stored",
    pending: [stoodFor(60_000)],
    panes: beside,
    terminals: known,
    ...gone,
  },
  {
    name: "keeps it beside the focused pane when the pane it stood beside is gone",
    pending: [{ ...parked, anchor: "gone" }],
    panes: beside,
    terminals: known,
    repairs: [{ terminal: "dev/t5", steps: [keep("dev/t5")] }],
    cleared: ["dev/t5"],
  },
  {
    name: "keeps it beside the focused pane when the intent names no pane",
    pending: [{ terminal: "dev/t5", at: NOW }],
    panes: beside,
    terminals: known,
    repairs: [{ terminal: "dev/t5", steps: [keep("dev/t5")] }],
    cleared: ["dev/t5"],
  },
  {
    name: "waits for a terminal that still has its pane while its park may still apply",
    pending: [parked],
    panes: inItsPane,
    terminals: known,
    waiting: ["dev/t5"],
  },
  {
    name: "waits for it up to the last millisecond of 5 s",
    pending: [stoodFor(4999)],
    panes: inItsPane,
    terminals: known,
    waiting: ["dev/t5"],
  },
  {
    name: "clears the intent of a terminal that still has its pane after 5 s",
    pending: [stoodFor(5000)],
    panes: inItsPane,
    terminals: known,
    cleared: ["dev/t5"],
  },
  {
    name: "runs nothing for a terminal behind a listed chat pane, and clears its intent",
    pending: [parked],
    panes: [...beside, chatPane("pChat")],
    chats: [["pChat", "dev/t5"]],
    terminals: known,
    cleared: ["dev/t5"],
  },
  {
    name: "keeps a terminal whose chat pane is paired but no longer listed",
    pending: [parked],
    panes: beside,
    chats: [["pChat", "dev/t5"]],
    terminals: known,
    ...gone,
  },
  {
    name: "keeps a terminal when the listed chat pane stands for another one",
    pending: [parked],
    panes: [...beside, chatPane("pChat")],
    chats: [["pChat", "t9"]],
    terminals: known,
    ...gone,
  },
  {
    name: "keeps a terminal whose turn-back closed the chat pane and placed nothing",
    pending: [turnedBack],
    panes: beside,
    chats: [["pChat", "dev/t5"]],
    terminals: known,
    ...gone,
  },
  {
    name: "waits while the chat pane a turn-back is closing is still listed",
    pending: [stoodFor(4999, turnedBack)],
    panes: [...beside, chatPane("pChat")],
    chats: [["pChat", "dev/t5"]],
    terminals: known,
    waiting: ["dev/t5"],
  },
  {
    name: "clears a turn-back whose chat pane is still listed after 5 s",
    pending: [stoodFor(5000, turnedBack)],
    panes: [...beside, chatPane("pChat")],
    chats: [["pChat", "dev/t5"]],
    terminals: known,
    cleared: ["dev/t5"],
  },
  {
    name: "clears the intent of a terminal that is gone while other terminals of its machine are listed",
    pending: [parked],
    panes: beside,
    terminals: ["t9", "dev/t1"],
    cleared: ["dev/t5"],
  },
  {
    name: "waits while its machine is ready and no terminal of that machine is listed yet, however old the intent",
    pending: [stoodFor(60_000)],
    panes: beside,
    terminals: ["t9"],
    waiting: ["dev/t5"],
  },
  {
    name: "waits for this computer's terminal while no terminal of this computer is listed yet",
    pending: [{ terminal: "t7", at: NOW }],
    panes: beside,
    terminals: ["dev/t5"],
    waiting: ["t7"],
  },
  {
    name: "waits for a keep on its way to a terminal with no pane, up to the last millisecond of 5 s after it was sent",
    pending: [keptFor(4999, stoodFor(60_000, turnedBack))],
    panes: beside,
    terminals: known,
    waiting: ["dev/t5"],
  },
  {
    name: "keeps the terminal once its keep has not shown 5 s after it was sent",
    pending: [keptFor(5000, stoodFor(60_000, turnedBack))],
    panes: beside,
    terminals: known,
    ...gone,
  },
  {
    name: "waits for the anchor pane of a machine still loading",
    pending: [parked],
    panes: [terminalPane("pZ", "t9")],
    terminals: known,
    machines: machines("loading"),
    waiting: ["dev/t5"],
  },
  {
    name: "never clears a terminal that a machine still loading does not list yet, however old the intent",
    pending: [stoodFor(60_000)],
    panes: beside,
    terminals: ["t9"],
    machines: machines("loading"),
    waiting: ["dev/t5"],
  },
  {
    name: "waits for a terminal of a machine that is unavailable, even with its pane listed after 5 s",
    pending: [stoodFor(60_000)],
    panes: inItsPane,
    terminals: known,
    machines: machines("unavailable"),
    waiting: ["dev/t5"],
  },
  {
    name: "waits for a terminal of a machine that is not listed",
    pending: [parked],
    panes: beside,
    terminals: known,
    machines: [{ name: null, layout: "ready" }],
    waiting: ["dev/t5"],
  },
  {
    name: "waits for this computer's terminal while this computer's layout loads",
    pending: [{ terminal: "t7", at: NOW }],
    panes: beside,
    terminals: [...known, "t7"],
    machines: machines("ready", "loading"),
    waiting: ["t7"],
  },
  {
    name: "decides nothing and keeps the intent while the pane list is empty",
    pending: [stoodFor(60_000)],
    panes: [],
    terminals: known,
    waiting: ["dev/t5"],
  },
  {
    name: "decides each of several intents alone",
    pending: [{ terminal: "t9", at: NOW - 5000 }, parked, { terminal: "dev/t6", at: NOW }],
    panes: [...beside, terminalPane("p4", "dev/t6", "tab-2")],
    terminals: [...known, "dev/t6"],
    repairs: keptBesideAnchor,
    cleared: ["t9", "dev/t5"],
    waiting: ["dev/t6"],
  },
  {
    name: "repairs each of two parked terminals on its own",
    pending: [parked, { terminal: "t7", at: NOW }],
    panes: beside,
    terminals: [...known, "t7"],
    repairs: [...keptBesideAnchor, { terminal: "t7", steps: [keep("t7")] }],
    cleared: ["dev/t5", "t7"],
  },
];

describe("what a starting toggle does with the intents an earlier one left", () => {
  for (const { name, repairs = [], cleared = [], waiting = [], ...given } of cases) {
    it(name, () => {
      const { pending, panes, chats = [], terminals, machines: listed = machines() } = given;
      const seen = { panes, chats: new Map(chats), terminals, machines: listed, now: NOW };
      assert.deepEqual(decideRepair(pending, seen), { repairs, cleared, waiting });
    });
  }
});

describe("the stored intents", () => {
  const other: PendingToggle = { terminal: "t7", at: 8 };

  it("reads back an intent with and without the panes it names", () => {
    const text = withPending(withPending(null, turnedBack), other);
    assert.deepEqual(pendingFromText(text), [turnedBack, other]);
  });

  it("holds one intent for a terminal, the latest", () => {
    const later: PendingToggle = { terminal: "dev/t5", anchor: "p8", at: NOW + 1 };
    assert.deepEqual(pendingFromText(withPending(withPending(null, turnedBack), later)), [later]);
  });

  it("drops the intents of the terminals cleared and keeps the others", () => {
    const text = withPending(withPending(null, parked), other);
    assert.deepEqual(pendingFromText(withoutPending(text, ["dev/t5"])), [other]);
  });

  it("marks when a terminal's keep was sent, on that terminal's intent alone", () => {
    const text = withPending(withPending(null, turnedBack), other);
    assert.deepEqual(pendingFromText(withKeepSent(text, "dev/t5", NOW + 9)), [
      { ...turnedBack, keptAt: NOW + 9 },
      other,
    ]);
  });

  it("marks nothing for the keep of a terminal with no intent", () => {
    const text = withPending(null, other);
    assert.deepEqual(pendingFromText(withKeepSent(text, "dev/t5", NOW)), [other]);
  });

  it("forgets the keep of an earlier command when the terminal's pane is taken again", () => {
    const sent = withKeepSent(withPending(null, turnedBack), "dev/t5", NOW);
    assert.deepEqual(pendingFromText(withPending(sent, parked)), [parked]);
  });

  it("counts a time an hour ahead of the clock as now, so it waits 5 s and not an hour", () => {
    const hour = NOW + 3_600_000;
    const ahead = withKeepSent(withPending(null, { ...parked, at: hour }), "dev/t5", hour);
    const stored = pendingFromText(withTimesNotAfter(ahead, NOW, new Map()));
    assert.deepEqual(stored, [{ ...parked, at: NOW, keptAt: NOW }]);
    const seen = { panes: inItsPane, chats: new Map(), terminals: known, machines: machines() };
    assert.deepEqual(decideRepair(stored, { ...seen, now: NOW + 4999 }).waiting, ["dev/t5"]);
    assert.deepEqual(decideRepair(stored, { ...seen, now: NOW + 5000 }).cleared, ["dev/t5"]);
  });

  it("leaves the times that are not ahead of the clock as they are", () => {
    const text = withKeepSent(withPending(null, stoodFor(60_000)), "dev/t5", NOW);
    assert.equal(withTimesNotAfter(text, NOW, new Map()), text);
  });

  const hourAhead = NOW + 3_600_000;
  const readAhead = withPending(null, { ...parked, at: hourAhead });
  const later: readonly (readonly [string, number, number])[] = [
    ["holds a time ahead of the clock at what it was first counted as", NOW + 5000, NOW],
    ["holds it there once the clock has passed the stored time", hourAhead + 1, NOW],
    ["counts it as now again when the clock is set back before what it was counted as", NOW - 60_000, NOW - 60_000],
  ];
  for (const [name, now, countedAs] of later)
    it(name, () => {
      const counted = new Map<number, number>();
      withTimesNotAfter(readAhead, NOW, counted);
      const again = pendingFromText(withTimesNotAfter(readAhead, now, counted));
      assert.deepEqual(again, [{ ...parked, at: countedAs }]);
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

  it("keeps the good intents among malformed ones: a pane that is not text is dropped, a bad time reads as long ago", () => {
    const stored =
      '[{"terminal":"t1","anchor":4,"closing":5,"at":"now","keptAt":"then"}, 9, {"terminal":"t2","anchor":"p2","at":7,"extra":true}]';
    assert.deepEqual(JSON.parse(withoutPending(stored, [])), [
      { terminal: "t1", at: 0 },
      { terminal: "t2", anchor: "p2", at: 7 },
    ]);
  });
});

describe("the intent a toggle stores before a command that takes a pane away", () => {
  const row = [terminalPane("pA", "tA"), terminalPane("pB", "tB"), terminalPane("pC", "tC")];
  const before = (step: Step, panes: readonly PaneRow[], chats: readonly (readonly [string, string])[] = []) =>
    pendingBefore(step, { panes, chats: new Map(chats), now: NOW });

  it("names, for a park, the pane that takes the terminal's width, the one before it in its tab", () => {
    assert.deepEqual(before(park("tB"), row), { terminal: "tB", anchor: "pA", at: NOW });
  });

  it("names the pane after it for the first of its tab", () => {
    assert.deepEqual(before(park("tA"), row), { terminal: "tA", anchor: "pB", at: NOW });
  });

  it("names no pane for a terminal alone in its tab, or in no pane", () => {
    const alone = [terminalPane("pA", "tA"), terminalPane("pX", "tX", "tab-2")];
    assert.deepEqual(before(park("tA"), alone), { terminal: "tA", at: NOW });
    assert.deepEqual(before(park("tZ"), row), { terminal: "tZ", at: NOW });
  });

  it("names, for the close of a chat pane, its terminal, the pane that takes the width and the chat pane", () => {
    const panes = [terminalPane("pA", "tA"), chatPane("pChat")];
    assert.deepEqual(before(close("pChat"), panes, [["pChat", "tB"]]), {
      terminal: "tB",
      anchor: "pA",
      closing: "pChat",
      at: NOW,
    });
  });

  it("stores none for the close of a pane that stands in for no terminal", () => {
    assert.equal(before(close("pB"), row), undefined);
  });

  it("stores none for a command that takes no pane away", () => {
    const steps: readonly Step[] = [
      focus("pA"),
      keep("tA"),
      { command: "pane.split", args: { pane: "pA", direction: "right", mod: "chat-view", props: { terminal: "tA" } } },
      { command: "pane.swap", args: { pane: "pB", direction: "left" } },
    ];
    for (const step of steps) assert.equal(before(step, row, [["pA", "tA"]]), undefined, step.command);
  });
});
