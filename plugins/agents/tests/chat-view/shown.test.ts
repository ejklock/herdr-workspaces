import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { localMachines, machineToReach } from "../../src/chat-view/machines.ts";
import { focusedTerminalOf, shownTerminalOf, type ShownInput } from "../../src/chat-view/shown.ts";
import type { AgentRow, FocusRow, PaneRow } from "../../src/chat-view/state.ts";

const pane = (over: Partial<PaneRow> = {}): PaneRow => ({
  pane: "p7",
  terminal: "t7",
  tab: "tab-1",
  focused: true,
  status: null,
  program: { name: "Claude Code", key: "claude", agent: true },
  ...over,
});
const focus = (over: Partial<FocusRow> = {}): FocusRow => ({ tab: "tab-1", pane: "p7", terminal: "t7", agent: null, ...over });
const agent = (over: Partial<AgentRow> = {}): AgentRow => ({ address: "t7", tab: "tab-1", status: "working", focused: true, program: { name: "Claude Code" }, ...over });

const input = (over: Partial<ShownInput> = {}): ShownInput => ({
  focus: focus(),
  agents: [],
  panes: [pane()],
  terminals: [{ address: "t7", turn: 3, program: { key: "claude" } }],
  local: new Set(),
  ...over,
});

describe("the terminal the chat shows", () => {
  it("is the focused pane's terminal, with the program Herdr detects in it and the turns it finished", () => {
    assert.deepEqual(shownTerminalOf(input()), { terminal: "t7", machine: null, local: true, programKey: "claude", turn: 3 });
  });

  it("takes the program from the app's terminal list when the pane lists none", () => {
    const shown = shownTerminalOf(input({ panes: [], focus: focus({ pane: null }) }));
    assert.equal(shown?.programKey, "claude");
  });

  it("counts no finished turn when the app's list carries none", () => {
    const shown = shownTerminalOf(input({ terminals: [{ address: "t7", program: { key: "claude" } }] }));
    assert.equal(shown?.turn, 0);
  });

  it("names the terminal of the focused agent when the focus names none", () => {
    const shown = shownTerminalOf(input({ focus: focus({ terminal: null, pane: null, agent: "t7" }), panes: [], agents: [agent()] }));
    assert.equal(shown?.terminal, "t7");
    assert.equal(shown?.programKey, "claude");
  });

  it("is nothing when nothing is focused or the focus names no terminal", () => {
    assert.equal(shownTerminalOf(input({ focus: null })), undefined);
    assert.equal(shownTerminalOf(input({ focus: focus({ terminal: null, pane: null }), panes: [] })), undefined);
  });

  it("has an empty program key for a terminal no list describes, which no adapter reads", () => {
    const shown = shownTerminalOf(input({ terminals: [], panes: [pane({ program: { name: "?", key: "", agent: false } })] }));
    assert.equal(shown?.programKey, "");
  });

  it("is on another machine for an address with a machine's name, which is reached through herdr-core", () => {
    const remote = shownTerminalOf(input({ focus: focus({ terminal: "box/t3", pane: "box/p3" }), panes: [pane({ pane: "box/p3", terminal: "box/t3" })], terminals: [{ address: "box/t3", turn: 1, program: { key: "claude" } }], local: new Set(["other"]) }));
    assert.deepEqual(remote, { terminal: "box/t3", machine: "box", local: false, programKey: "claude", turn: 1 });
  });

  it("is on this computer for a machine that runs here through sh -c", () => {
    const shown = shownTerminalOf(input({ focus: focus({ terminal: "acme/t3", pane: "acme/p3" }), panes: [pane({ pane: "acme/p3", terminal: "acme/t3" })], local: new Set(["acme"]) }));
    assert.deepEqual([shown?.machine, shown?.local], [null, true]);
  });

  it("waits for the list of machines before it names a terminal on one", () => {
    const shown = shownTerminalOf(input({ focus: focus({ terminal: "box/t3", pane: "box/p3" }), panes: [pane({ pane: "box/p3", terminal: "box/t3" })], local: undefined }));
    assert.equal(shown, undefined);
  });

  it("does not wait for it for a terminal on this computer", () => {
    assert.notEqual(shownTerminalOf(input({ local: undefined })), undefined);
  });
});

describe("the terminal the person is in, whatever machine it runs on", () => {
  it("is the one the chat shows, so a terminal on another machine is named before the machines are known", () => {
    const remote = { focus: focus({ terminal: "box/t3", pane: "box/p3" }), agents: [], panes: [pane({ pane: "box/p3", terminal: "box/t3" })] };
    assert.equal(focusedTerminalOf(remote), "box/t3");
  });

  it("is the focused pane's terminal when the focus still names the tab's earlier terminal", () => {
    const stale = { focus: focus({ terminal: "t2", pane: "p6" }), agents: [], panes: [pane({ pane: "p6", terminal: "t6" })] };
    assert.equal(focusedTerminalOf(stale), "t6");
  });

  it("is null when nothing is focused", () => {
    assert.equal(focusedTerminalOf({ focus: null, agents: [], panes: [] }), null);
  });
});

describe("machines on this computer", () => {
  const listing = (...machines: unknown[]) => JSON.stringify({ machines });
  const machine = (name: string, target: string, extra: Record<string, unknown> = {}) => ({ name, target, via: true, state: "connected", ...extra });

  it("names each machine reached through a plain sh -c, connected or not", () => {
    const found = localMachines(listing(machine("acme", "sh -c"), machine("down", "sh -c", { state: "unreachable" })));
    assert.deepEqual([...found].sort(), ["acme", "down"]);
  });

  it("leaves out machines reached over ssh or any other command", () => {
    const found = localMachines(listing(machine("stg", "abby-stg", { via: false }), machine("hop", "sh -c ssh box")));
    assert.deepEqual([...found], []);
  });

  it("names none for output that is not a machine listing", () => {
    for (const text of ["", "not json", "[]", "null", JSON.stringify({ machines: "x" })]) assert.deepEqual([...localMachines(text)], [], text);
  });

  it("reaches a machine that runs here as this computer and any other machine by its name", () => {
    const local = new Set(["acme"]);
    assert.deepEqual([machineToReach("acme", local), machineToReach("box", local), machineToReach(null, local)], [null, "box", null]);
  });
});
