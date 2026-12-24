import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { initialModel, type AgentFact, type Command, type Fleet, type Model, type Msg } from "#ui/agents/model.ts";
import { update } from "#ui/agents/update.ts";
import { agent, emptyStore, fleet, layout, look, noStored, terminal } from "./fixtures.ts";

const DAY = 86_400_000;

/** Runs messages through `update` one by one; every command asked for is kept, in order. */
function run(msgs: readonly Msg[], from: Model = initialModel({})) {
  let model = from;
  const commands: Command[] = [];
  const models: Model[] = [];
  for (const msg of msgs) {
    const [next, asked] = update(model, msg);
    model = next;
    models.push(next);
    commands.push(...asked);
  }
  return { model, commands, models };
}

/** The messages that bring a list model to the point where it knows the host: its look, layout, store and stored state. */
const known: readonly Msg[] = [
  { type: "storedLoaded", stored: noStored, at: 1000 },
  { type: "lookRead", look },
  { type: "layoutRead", layout },
  { type: "storeRead", store: emptyStore },
  { type: "sortRead", id: undefined },
];

function read(agents: readonly AgentFact[], at: number, extra: Partial<Fleet> = {}): Msg {
  return { type: "fleetRead", fleet: fleet(agents, extra), at };
}

function addresses(model: Model): string[] {
  return model.derived?.list.map((a) => a.address) ?? [];
}

describe("the agents list's pins", () => {
  it("adds a pin: the agent leads the list in a Pinned group and the pins are saved", () => {
    const { model, commands } = run([
      ...known,
      read([agent("a", "idle", { seq: 2 }), agent("b", "working", { seq: 1 })], 2000),
      { type: "togglePin", address: "a" },
    ]);
    assert.deepEqual(model.pins, ["a"]);
    assert.deepEqual(addresses(model), ["a", "b"]);
    assert.equal(model.derived?.groups[0]?.id, "pinned");
    assert.deepEqual(
      commands.filter((c) => c.type === "savePins"),
      [{ type: "savePins", pins: ["a"] }],
    );
  });

  it("removes a pin that is toggled again, and saves the pins", () => {
    const { model, commands } = run([
      ...known,
      read([agent("a", "idle"), agent("b", "working")], 2000),
      { type: "togglePin", address: "a" },
      { type: "togglePin", address: "a" },
    ]);
    assert.deepEqual(model.pins, []);
    assert.equal(
      model.derived?.groups.some((g) => g.id === "pinned"),
      false,
    );
    assert.deepEqual(
      commands.filter((c) => c.type === "savePins"),
      [
        { type: "savePins", pins: ["a"] },
        { type: "savePins", pins: [] },
      ],
    );
  });

  it("keeps the pins in the order they were made", () => {
    const { model } = run([
      ...known,
      read([agent("a", "idle"), agent("b", "working"), agent("c", "blocked")], 2000),
      { type: "togglePin", address: "c" },
      { type: "togglePin", address: "a" },
    ]);
    assert.deepEqual(addresses(model), ["c", "a", "b"]);
  });

  it("ends the hover of the card whose pin was toggled", () => {
    const { model } = run([
      ...known,
      read([agent("a", "idle")], 2000),
      { type: "hover", address: "a", on: true },
      { type: "togglePin", address: "a" },
    ]);
    assert.equal(model.hovered, undefined);
  });

  it("drops a pin whose agent left, and saves what is left", () => {
    const { model, commands } = run([
      { type: "storedLoaded", stored: { pins: ["gone", "a"], changed: {} }, at: 1000 },
      ...known.slice(1),
      read([agent("a", "idle")], 2000, { terminals: [terminal("a")] }),
    ]);
    assert.deepEqual(model.pins, ["a"]);
    assert.deepEqual(
      commands.filter((c) => c.type === "savePins"),
      [{ type: "savePins", pins: ["a"] }],
    );
  });

  it("keeps the pin of a machine the list has not heard from yet", () => {
    const { model, commands } = run([
      { type: "storedLoaded", stored: { pins: ["far/t9", "gone"], changed: {} }, at: 1000 },
      ...known.slice(1),
      read([agent("a", "idle")], 2000, { terminals: [terminal("a")] }),
    ]);
    assert.deepEqual(model.pins, ["far/t9"]);
    assert.equal(commands.filter((c) => c.type === "savePins").length, 1);
  });

  it("saves nothing when no pin has to go", () => {
    const { commands } = run([
      { type: "storedLoaded", stored: { pins: ["a"], changed: {} }, at: 1000 },
      ...known.slice(1),
      read([agent("a", "idle")], 2000, { terminals: [terminal("a")] }),
    ]);
    assert.deepEqual(
      commands.filter((c) => c.type === "savePins"),
      [],
    );
  });
});

describe("the agents list's sort", () => {
  const mixed = [
    agent("idle", "idle", { seq: 9 }),
    agent("work", "working", { seq: 8 }),
    agent("block", "blocked", { seq: 1 }),
    agent("done", "done", { seq: 2 }),
  ];

  it("by priority puts blocked, done, working and idle in that order, in four sections", () => {
    const { model } = run([...known, read(mixed, 2000)]);
    assert.deepEqual(addresses(model), ["block", "done", "work", "idle"]);
    assert.deepEqual(
      model.derived?.groups.map((g) => [g.id, g.label, g.status]),
      [
        ["sec-4", "Needs you", "blocked"],
        ["sec-3", "Done", "done"],
        ["sec-2", "Working", "working"],
        ["sec-1", "Idle", undefined],
      ],
    );
  });

  it("by priority orders agents of one rank by the time since their state changed, then by recency", () => {
    const { model } = run([
      ...known,
      {
        type: "storedLoaded",
        stored: { pins: [], changed: { x: { s: "working", at: 100 }, y: { s: "working", at: 500 } } },
        at: 1000,
      },
      read(
        [agent("x", "working", { seq: 1 }), agent("y", "working", { seq: 1 }), agent("z", "working", { seq: 7 })],
        2000,
      ),
    ]);
    // y changed most recently, z (never stamped before this read) was stamped at the read, x is the oldest
    assert.deepEqual(addresses(model), ["z", "y", "x"]);
  });

  it("grouped keeps Herdr's order and makes one group per run of agents of a space", () => {
    const { model } = run([
      ...known,
      { type: "sortRead", id: "grouped" },
      read(
        [
          agent("a", "idle", { space: "s1", space_name: "One" }),
          agent("b", "blocked", { space: "s1", space_name: "One" }),
          agent("c", "working", { space: "s2", space_name: "Two" }),
        ],
        2000,
        {
          spaces: [
            { id: "s1", name: "One", tabs: [] },
            { id: "s2", name: "Two", tabs: [] },
          ],
        },
      ),
    ]);
    assert.deepEqual(addresses(model), ["a", "b", "c"]);
    assert.deepEqual(
      model.derived?.groups.map((g) => [g.id, g.label, g.members.length]),
      [
        ["sp-s1", "One", 2],
        ["sp-s2", "Two", 1],
      ],
    );
  });

  it("falls back to priority for a shared value that names no sort", () => {
    const { model } = run([...known, { type: "sortRead", id: "newest" }, read(mixed, 2000)]);
    assert.equal(model.sort, "priority");
  });

  it("ranks a parent by its most urgent live sub-agent", () => {
    const { model } = run([
      ...known,
      read([agent("p", "idle", { seq: 5 }), agent("q", "working", { seq: 1 })], 2000, {
        terminals: [terminal("p"), terminal("q"), terminal("kid", { parent: "p", status: "blocked" })],
      }),
    ]);
    assert.deepEqual(addresses(model), ["p", "q"]);
  });

  it("gives the sort picked from the menu to the shared value and closes the menu", () => {
    const menu = initialModel({ sortMenu: true, overlay: "o7" });
    const { commands } = run([{ type: "pickSort", id: "grouped" }], menu);
    assert.deepEqual(commands, [
      { type: "setShared", key: "agents.sort", value: "grouped" },
      { type: "closeOverlay", id: "o7" },
    ]);
  });
});

/** A done agent and a working one; once the done one is looked at, it reads as idle. */
const done = (focused: boolean) => [agent("a", focused ? "idle" : "done", { focused }), agent("b", "working")];

describe("the agents list's hold of a viewed done agent", () => {
  it("keeps an agent in Done while it is looked at and turns idle", () => {
    const { model } = run([
      ...known,
      read([agent("a", "done", { focused: true }), agent("b", "working")], 2000),
      read(done(true), 3000),
    ]);
    assert.deepEqual(addresses(model), ["a", "b"]);
    assert.equal(model.derived?.groups[0]?.id, "sec-3");
  });

  it("releases it to Idle once the focus leaves", () => {
    const { model } = run([
      ...known,
      read([agent("a", "done", { focused: true }), agent("b", "working")], 2000),
      read(done(true), 3000),
      read([agent("a", "idle", { focused: false }), agent("b", "working")], 4000),
    ]);
    assert.deepEqual(addresses(model), ["b", "a"]);
    assert.equal(model.held, undefined);
  });

  it("does not hold an agent that was idle when it was focused", () => {
    const { model } = run([...known, read([agent("a", "idle", { focused: true }), agent("b", "working")], 2000)]);
    assert.deepEqual(addresses(model), ["b", "a"]);
  });

  it("lets a change other than done turning idle move the agent at once", () => {
    const { model } = run([
      ...known,
      read([agent("a", "done", { focused: true }), agent("b", "working")], 2000),
      read([agent("a", "working", { focused: true }), agent("b", "idle")], 3000),
    ]);
    assert.deepEqual(addresses(model), ["a", "b"]);
    assert.equal(model.derived?.groups[0]?.id, "sec-2");
  });
});

describe("the time each agent has been in its state", () => {
  it("stamps an agent at the read that first sees its state, and saves the stamps", () => {
    const { model, commands } = run([...known, read([agent("a", "working")], 2000)]);
    assert.deepEqual(model.changed["a"], { s: "working", at: 2000 });
    assert.deepEqual(commands.filter((c) => c.type === "saveChanged").length, 1);
  });

  it("counts done and idle as one state, so looking at a finished agent keeps its time", () => {
    const { model } = run([...known, read([agent("a", "done")], 2000), read([agent("a", "idle")], 3000)]);
    assert.deepEqual(model.changed["a"], { s: "idle", at: 2000 });
  });

  it("restamps an agent whose state changed", () => {
    const { model } = run([...known, read([agent("a", "working")], 2000), read([agent("a", "blocked")], 3000)]);
    assert.deepEqual(model.changed["a"], { s: "blocked", at: 3000 });
  });

  it("forgets an agent that is gone and was last stamped more than thirty days ago", () => {
    const stale = { s: "idle", at: 1000 };
    const recent = { s: "idle", at: 1000 + 31 * DAY - 10 };
    const { model } = run([
      { type: "storedLoaded", stored: { pins: [], changed: { old: stale, fresh: recent } }, at: 1000 },
      ...known.slice(1),
      read([agent("a", "working")], 1000 + 31 * DAY),
    ]);
    assert.deepEqual(Object.keys(model.changed).toSorted(), ["a", "fresh"]);
  });

  it("saves nothing when no state changed", () => {
    const { commands } = run([...known, read([agent("a", "working")], 2000), read([agent("a", "working")], 3000)]);
    assert.equal(commands.filter((c) => c.type === "saveChanged").length, 1);
  });

  it("stamps a sub-agent that is an agent itself, by the status its card shows", () => {
    const { model } = run([
      ...known,
      read([agent("p", "idle")], 2000, {
        terminals: [terminal("p"), terminal("kid", { parent: "p", status: "done", report: { app: "claude-code" } })],
      }),
    ]);
    assert.deepEqual(model.changed["kid"], { s: "idle", at: 2000 });
  });
});

describe("the order Herdr navigates the agents in", () => {
  it("is sent when the list's order is known, and again only when it changes", () => {
    const { commands } = run([
      ...known,
      read([agent("a", "idle"), agent("b", "working")], 2000),
      read([agent("a", "idle"), agent("b", "working")], 3000),
      read([agent("a", "working"), agent("b", "idle")], 4000),
    ]);
    assert.deepEqual(
      commands.filter((c) => c.type === "setAgentOrder"),
      [
        { type: "setAgentOrder", addresses: ["b", "a"] },
        { type: "setAgentOrder", addresses: ["a", "b"] },
      ],
    );
  });

  it("follows a pin", () => {
    const { commands } = run([
      ...known,
      read([agent("a", "idle"), agent("b", "working")], 2000),
      { type: "togglePin", address: "a" },
    ]);
    assert.deepEqual(
      commands.findLast((c) => c.type === "setAgentOrder"),
      {
        type: "setAgentOrder",
        addresses: ["a", "b"],
      },
    );
  });
});

describe("the folds", () => {
  it("toggles a fold by the key of an agent or a group, and unfolds it again", () => {
    const folded = run([
      { type: "toggleFold", key: "a" },
      { type: "toggleFold", key: "sec-2" },
    ]).model;
    assert.deepEqual([...folded.folded].toSorted(), ["a", "sec-2"]);
    const open = run([{ type: "toggleFold", key: "a" }], folded).model;
    assert.deepEqual([...open.folded], ["sec-2"]);
  });
});

describe("the hover over a card", () => {
  it("is the card the pointer entered", () => {
    assert.equal(run([{ type: "hover", address: "a", on: true }]).model.hovered, "a");
  });

  it("ends when the pointer leaves that card", () => {
    const { model } = run([
      { type: "hover", address: "a", on: true },
      { type: "hover", address: "a", on: false },
    ]);
    assert.equal(model.hovered, undefined);
  });

  it("stays with the card the pointer entered when a card it already left reports leaving", () => {
    const { model } = run([
      { type: "hover", address: "a", on: true },
      { type: "hover", address: "b", on: true },
      { type: "hover", address: "a", on: false },
    ]);
    assert.equal(model.hovered, "b");
  });

  it("asks for no redraw when nothing changed", () => {
    const start = run([{ type: "hover", address: "a", on: true }]).model;
    assert.equal(update(start, { type: "hover", address: "a", on: true })[0], start);
    assert.equal(update(start, { type: "hover", address: "b", on: false })[0], start);
  });

  it("ends when an action is taken on the card", () => {
    const { model, commands } = run([
      ...known,
      read([agent("a", "idle")], 2000),
      { type: "hover", address: "a", on: true },
      { type: "focusAgent", pane: "pane-a" },
    ]);
    assert.equal(model.hovered, undefined);
    assert.deepEqual(
      commands.filter((c) => c.type === "focusPane"),
      [{ type: "focusPane", pane: "pane-a" }],
    );
  });
});

describe("the actions on a card", () => {
  it("Chat focuses the pane, then turns the agent into its chat unless it already is one", () => {
    const open = run([{ type: "showChat", pane: "p1", inChat: false }]).commands;
    assert.deepEqual(open, [{ type: "focusPane", pane: "p1" }, { type: "toggleChat" }]);
    const already = run([{ type: "showChat", pane: "p1", inChat: true }]).commands;
    assert.deepEqual(already, [{ type: "focusPane", pane: "p1" }]);
  });

  it("Terminal focuses the pane, then turns a chat back into the terminal", () => {
    const fromChat = run([{ type: "showTerminal", pane: "p1", inChat: true }]).commands;
    assert.deepEqual(fromChat, [{ type: "focusPane", pane: "p1" }, { type: "toggleChat" }]);
    const plain = run([{ type: "showTerminal", pane: "p1", inChat: false }]).commands;
    assert.deepEqual(plain, [{ type: "focusPane", pane: "p1" }]);
  });

  it("peeks a terminal that has no pane", () => {
    assert.deepEqual(run([{ type: "peek", terminal: "t3" }]).commands, [{ type: "peekTerminal", terminal: "t3" }]);
  });

  it("a click on a rail row only focuses the pane", () => {
    const { model, commands } = run([{ type: "focusPane", pane: "p2" }]);
    assert.deepEqual(commands, [{ type: "focusPane", pane: "p2" }]);
    assert.equal(model.hovered, undefined);
  });

  it("opens the sort menu as a popup of this role", () => {
    assert.deepEqual(run([{ type: "openSortMenu" }]).commands, [
      {
        type: "openOverlay",
        spec: { mod: "workspaces", kind: "popup", width: 200, height: 220, props: { role: "agents", sortMenu: true } },
      },
    ]);
  });

  it("collapses or widens the sidebar", () => {
    assert.deepEqual(run([{ type: "toggleSidebar" }]).commands, [{ type: "toggleSidebar" }]);
  });

  it("opens Settings at the look section from the menu, after closing the menu", () => {
    const menu = initialModel({ sortMenu: true, overlay: "o7" });
    assert.deepEqual(run([{ type: "openLookSettings" }], menu).commands, [
      { type: "closeOverlay", id: "o7" },
      { type: "openSettings", section: "look" },
    ]);
  });
});

describe("the readings and the tick", () => {
  it("a tick brings the clock forward only while the cards are drawn", () => {
    const start = run([...known, read([agent("a", "working")], 2000)]).model;
    assert.equal(update(start, { type: "tick", at: 5000, drawn: true })[0].now, 5000);
    assert.equal(update(start, { type: "tick", at: 5000, drawn: false })[0], start);
  });

  it("a tick draws nothing while every card's time reads the same", () => {
    const start = run([...known, read([agent("a", "working"), agent("b", "idle")], 2000)]).model;
    const at = (model: Model, now: number): Model => update(model, { type: "tick", at: now, drawn: true })[0];
    const minute = at(start, 2000 + 60_000);
    assert.equal(minute.now, 62_000);
    assert.equal(at(minute, 2000 + 119_999), minute, "1m reads the same until the second minute is over");
    assert.equal(at(minute, 2000 + 120_000).now, 122_000);
  });

  it("a tick draws nothing while no agent is listed", () => {
    const start = run([...known, read([], 2000)]).model;
    assert.equal(update(start, { type: "tick", at: 500_000, drawn: true })[0], start);
  });

  it("learns the stored pins and stamps before it reads the fleet", () => {
    const stored = { pins: ["a"], changed: { a: { s: "working", at: 10 } } };
    const { model } = run([{ type: "storedLoaded", stored, at: 1000 }]);
    assert.equal(model.loaded, true);
    assert.deepEqual(model.pins, ["a"]);
    assert.deepEqual(model.changed, stored.changed);
  });

  it("stays without rows until it has read the fleet and the store", () => {
    assert.equal(run([{ type: "storedLoaded", stored: noStored, at: 1 }]).model.derived, undefined);
  });

  it("a failed command changes nothing", () => {
    const start = run([...known, read([agent("a", "idle")], 2000)]).model;
    assert.equal(update(start, { type: "commandFailed", command: "focusPane", why: "x" })[0], start);
  });
});
