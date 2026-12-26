// The chat toggle's `update` as tables: what each message does to the state and what it asks for. It imports neither the kit
// nor Herdr.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { PaneButton } from "../../../src/chat/pane-buttons.ts";
import { decide, decideBack, type PaneRow } from "../../../src/chat/pane-swap.ts";
import type { PendingToggle } from "../../../src/chat/toggle-intent.ts";
import { isHeld, STUCK_TOGGLE_MS } from "../../../src/chat/toggle-lock.ts";
import { initialModel, type SeenPanes, type ToggleModel, type ToggleMsg } from "../../../src/ui/chat-toggle/model.ts";
import { update } from "../../../src/ui/chat-toggle/update.ts";

const T0 = 1_000_000;
const row = (pane: string, terminal: string | null, mod?: string): PaneRow => ({
  pane,
  tab: "A",
  terminal,
  ...(mod === undefined ? {} : { mod }),
});
const PANES = [row("p2", "t2"), row("p1", "t1"), row("c1", null, "chat-view")];
const CHATS = new Map([["c1", "t3"]]);
const seenWith = (over: Partial<SeenPanes> = {}): SeenPanes => ({ panes: PANES, chats: CHATS, ...over });
const FOCUS = { pane: "p1", terminal: "t1" };

const heard = (command: string, now = T0, seen = seenWith()): ToggleMsg => ({
  type: "heard",
  command,
  focus: FOCUS,
  seen,
  now,
});
const after = (model: ToggleModel, ...msgs: readonly ToggleMsg[]): ToggleModel =>
  msgs.reduce((current, msg) => update(current, msg)[0], model);
const running = after(initialModel, heard("toggle"));

describe("a command the toggle hears", () => {
  const turned = (pane: string, terminal: string) => decide({ focus: { pane, terminal }, panes: PANES, chats: CHATS });
  const cases = [
    ["toggle", "the focused pane", turned("p1", "t1")],
    ["pane:p2", "the pane its button sits on", turned("p2", "t2")],
    ["back:t3", "the chat pane of its terminal", decideBack("t3", PANES, CHATS)],
  ] as const;
  for (const [command, what, steps] of cases)
    it(`starts the steps for ${what} on "${command}"`, () => {
      const [model, commands] = update(initialModel, heard(command));
      assert.ok(steps.length > 0);
      assert.deepEqual(model.runs, [{ id: 1, steps, startedAt: T0, overriddenAfter: undefined, repairs: undefined }]);
      assert.deepEqual([model.lock, commands], [{ claims: 1, holder: { id: 1, progressAt: T0 } }, []]);
    });

  for (const command of ["", "toggles", "pane:", "pane:p9", "back:", "back:t9"])
    it(`changes nothing on "${command}"`, () => {
      const [model, commands] = update(initialModel, heard(command));
      assert.equal(model, initialModel);
      assert.deepEqual(commands, []);
    });
});

describe("a press while a toggle runs", () => {
  const cases = [
    ["is refused just below the limit since its start", [], STUCK_TOGGLE_MS - 1, [1]],
    ["starts over it at the limit", [], STUCK_TOGGLE_MS, [1, 2]],
    [
      "is refused just below the limit since its last progress",
      [{ type: "progressed", id: 1, now: T0 + 20_000 }],
      STUCK_TOGGLE_MS + 19_999,
      [1],
    ],
    ["starts once it ended", [{ type: "ended", id: 1, intentsLeft: false }], 1, [2]],
  ] as const satisfies readonly (readonly [string, readonly ToggleMsg[], number, readonly number[]])[];
  for (const [name, between, late, ids] of cases)
    it(name, () => {
      const model = after(running, ...between, heard("pane:p2", T0 + late));
      assert.deepEqual(
        model.runs.map(({ id }) => id),
        ids,
      );
    });

  it("is the same state when refused", () => {
    assert.equal(after(running, heard("pane:p2", T0 + 5)), running);
  });

  it("says how long the toggle it starts over was idle, and keeps its claim when that one ends", () => {
    const over = after(running, heard("pane:p2", T0 + STUCK_TOGGLE_MS));
    assert.equal(over.runs[1]?.overriddenAfter, STUCK_TOGGLE_MS);
    const late = after(
      over,
      { type: "progressed", id: 1, now: T0 + 50_000 },
      { type: "ended", id: 1, intentsLeft: false },
    );
    assert.deepEqual(late.lock.holder, { id: 2, progressAt: T0 + STUCK_TOGGLE_MS });
    assert.deepEqual(
      late.runs.map(({ id }) => id),
      [2],
    );
    assert.equal(after(late, heard("toggle", T0 + STUCK_TOGGLE_MS + 1)), late);
  });
});

describe("a look at the pane list", () => {
  const buttons: Record<string, PaneButton> = {
    p1: { icon: "i.svg", label: "Show chat", tooltip: "Show chat", command: "chat.pane:p1" },
  };
  const looked = (over: Partial<Extract<ToggleMsg, { type: "looked" }>> = {}): ToggleMsg => ({
    type: "looked",
    seen: seenWith(),
    buttons: undefined,
    unsaved: false,
    placed: [],
    machines: [{ name: null, layout: "ready" }],
    now: T0,
    ...over,
  });
  const noChat = seenWith({ panes: PANES.slice(0, 2) });
  const forget = (...panes: string[]) => ({ type: "chats.forget", panes });
  /** What is listed while a chat pane of the machine "dev" is known and not listed. */
  const remote = (panes: readonly PaneRow[]) => seenWith({ panes, chats: new Map([["dev/c1", "dev/t3"]]) });
  const machines = (layout: string) => [
    { name: null, layout: "ready" },
    { name: "dev", layout },
  ];
  const cases = [
    ["asks for nothing when nothing changed", initialModel, looked(), []],
    ["shares the buttons that changed", initialModel, looked({ buttons }), [{ type: "buttons.share", buttons }]],
    ["forgets a chat pane that is gone", initialModel, looked({ seen: noChat }), [forget("c1")]],
    [
      "drops the intents left for terminals that have a pane again",
      initialModel,
      looked({ placed: ["t1"] }),
      [{ type: "intents.drop", terminals: ["t1"] }],
    ],
    ["writes again what is not written", initialModel, looked({ unsaved: true }), [forget()]],
    [
      "forgets nothing while no pane is listed",
      initialModel,
      looked({ seen: seenWith({ panes: [] }), unsaved: true }),
      [],
    ],
    [
      "forgets nothing of another machine whose layout is still loading",
      initialModel,
      looked({ seen: remote([row("p1", "t1")]), machines: machines("loading") }),
      [],
    ],
    [
      "forgets nothing of another machine that went away",
      initialModel,
      looked({ seen: remote([row("p1", "t1")]), machines: machines("unavailable") }),
      [],
    ],
    [
      "forgets nothing of another machine that is not listed yet",
      initialModel,
      looked({ seen: remote([row("p1", "t1")]) }),
      [],
    ],
    [
      "forgets nothing of another machine that is ready with no pane listed",
      initialModel,
      looked({ seen: remote([row("p1", "t1")]), machines: machines("ready") }),
      [],
    ],
    [
      "forgets a chat pane that is gone from another machine that lists its panes",
      initialModel,
      looked({ seen: remote([row("dev/p1", "dev/t1")]), machines: machines("ready") }),
      [forget("dev/c1")],
    ],
    [
      "forgets nothing of this computer while its layout is loading and another machine lists its panes",
      initialModel,
      looked({
        seen: seenWith({ panes: [row("dev/p1", "dev/t1")], chats: new Map([["c1", "t3"]]) }),
        machines: [
          { name: null, layout: "loading" },
          { name: "dev", layout: "ready" },
        ],
      }),
      [],
    ],
    ["forgets nothing while a toggle runs", running, looked({ seen: noChat, unsaved: true }), []],
    ["shares the buttons while a toggle runs", running, looked({ buttons }), [{ type: "buttons.share", buttons }]],
  ] as const;
  for (const [name, model, msg, commands] of cases)
    it(name, () => {
      const [next, asked] = update(model, msg);
      assert.equal(next, model);
      assert.deepEqual(asked, commands);
    });
});

describe("a look at a chat pane no pair names", () => {
  const strays = [row("c1", null, "chat-view"), row("dev/c2", null, "chat-view"), row("dev/c3", null, "chat-view")];
  const looked = (
    now = T0,
    panes: readonly PaneRow[] = [...PANES.slice(0, 2), ...strays],
    chats = new Map(),
  ): ToggleMsg => ({
    type: "looked",
    seen: { panes, chats },
    buttons: undefined,
    unsaved: false,
    placed: [],
    machines: [{ name: null, layout: "ready" }],
    now,
  });
  const read = (links: Readonly<Record<string, { terminal?: string }>>): ToggleMsg => ({
    type: "linksRead",
    links: new Map(Object.entries(links)),
  });
  const reads = [
    { type: "links.read", machine: null, panes: ["c1"] },
    { type: "links.read", machine: "dev", panes: ["dev/c2", "dev/c3"] },
  ];

  it("asks each machine once for its layout, and again a minute later while it is not told", () => {
    const [asked, commands] = update(initialModel, looked());
    assert.deepEqual(commands, reads);
    const [still, none] = update(asked, looked(T0 + 59_999));
    assert.equal(still, asked);
    assert.deepEqual(none, []);
    assert.deepEqual(update(asked, looked(T0 + 60_000))[1], reads);
  });

  it("asks at once for one that opened since", () => {
    const asked = after(initialModel, looked());
    const more = [...PANES.slice(0, 2), ...strays, row("c9", null, "chat-view")];
    assert.deepEqual(update(asked, looked(T0 + 1, more))[1], [{ type: "links.read", machine: null, panes: ["c9"] }]);
  });

  it("ties the panes told, and asks no more for one that stands in for nothing", () => {
    const told = after(initialModel, looked(), read({ c1: { terminal: "t7" }, "dev/c2": {}, "dev/c3": {} }));
    assert.deepEqual(update(told, looked(T0 + 90_000))[1], [{ type: "chats.link", pairs: [["c1", "t7"]] }]);
  });

  for (const [name, model, msg] of [
    ["a toggle runs", running, looked()],
    ["every chat pane has its pair", initialModel, looked(T0, PANES, new Map([["c1", "t3"]]))],
  ] as const)
    it(`asks for nothing while ${name}`, () => {
      const [next, commands] = update(model, msg);
      assert.equal(next, model);
      assert.deepEqual(commands, []);
    });
});

describe("a look at the intents an earlier instance left", () => {
  const intent = (terminal: string, over: Partial<PendingToggle> = {}): PendingToggle => ({ terminal, at: 0, ...over });
  const looked = (
    pending: readonly PendingToggle[],
    over: Partial<Extract<ToggleMsg, { type: "intentsLooked" }>> = {},
  ): ToggleMsg => ({
    type: "intentsLooked",
    seen: seenWith(),
    pending,
    terminals: ["t1", "t2", "t3", "t4", "t5"],
    machines: [{ name: null, layout: "ready" }],
    now: T0,
    ...over,
  });
  const settle = (...done: PendingToggle[]) => [{ type: "intents.settle", done }];

  it("ends the looks when none is left", () => {
    const [model, commands] = update(initialModel, looked([]));
    assert.deepEqual([model, commands], [{ ...initialModel, repairDue: false }, settle()]);
  });

  it("drops the intent of a terminal that has its pane", () => {
    const [model, commands] = update(initialModel, looked([intent("t1")]));
    assert.deepEqual([model.repairDue, model.runs, commands], [false, [], settle(intent("t1"))]);
  });

  it("repairs a terminal that stands nowhere, and leaves its intent to the end of the repair", () => {
    const [model, commands] = update(initialModel, looked([intent("t4", { anchor: "p2" }), intent("t1")]));
    const [run] = model.runs;
    assert.deepEqual(
      [run?.repairs, run?.startedAt, run?.steps.map((step) => ("command" in step ? step.command : "swap"))],
      ["t4", T0, ["pane.focus", "terminal.keep"]],
    );
    assert.deepEqual([model.repairDue, commands], [false, settle(intent("t1"))]);
  });

  it("repairs one terminal at a time and looks again for the other once that ended", () => {
    const both = looked([intent("t4", { anchor: "p2" }), intent("t5", { anchor: "p2" })]);
    const first = after(initialModel, both);
    assert.deepEqual([first.runs.map(({ repairs }) => repairs), first.repairDue], [["t4"], true]);
    assert.equal(after(first, both), first);
    const second = after(first, { type: "ended", id: 1, intentsLeft: false }, looked([intent("t5", { anchor: "p2" })]));
    assert.deepEqual([second.runs.map(({ repairs }) => repairs), second.repairDue], [["t5"], false]);
  });

  it("looks again once a toggle threw and left its intents, and not once one ended well", () => {
    const settled = { ...running, repairDue: false };
    const [still] = update(settled, { type: "ended", id: 1, intentsLeft: false });
    const [again] = update(settled, { type: "ended", id: 1, intentsLeft: true });
    assert.deepEqual([still.repairDue, again.repairDue], [false, true]);
    assert.deepEqual([again.runs, isHeld(again.lock)], [[], false]);
  });

  it("keeps looking while one waits for its machine", () => {
    const [model, commands] = update(initialModel, looked([intent("m/t9")]));
    assert.equal(model, initialModel);
    assert.deepEqual(commands, settle());
  });

  it("repairs a terminal whose chat pane was closed since, though it is not forgotten yet", () => {
    const [model] = update(initialModel, looked([intent("t3")], { seen: seenWith({ panes: PANES.slice(0, 2) }) }));
    assert.deepEqual(
      model.runs.map(({ repairs }) => repairs),
      ["t3"],
    );
  });

  for (const [name, model, over] of [
    ["while a toggle runs", running, {}],
    ["while no pane is listed", initialModel, { seen: seenWith({ panes: [] }) }],
    ["once none is left to wait for", { ...initialModel, repairDue: false }, {}],
  ] as const)
    it(`decides nothing ${name}`, () => {
      const [next, commands] = update(model, looked([intent("t4")], over));
      assert.equal(next, model);
      assert.deepEqual(commands, []);
    });
});

describe("a command that failed", () => {
  it("is logged and changes nothing", () => {
    const [model, commands] = update(running, { type: "commandFailed", why: "no shared values" });
    assert.equal(model, running);
    assert.deepEqual(commands, [{ type: "failure.log", why: "no shared values" }]);
  });
});
