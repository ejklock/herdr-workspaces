import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { localMachines, machineToReach } from "../../src/chat-view/machines.ts";
import { shownTerminalOf, type ShownInput } from "../../src/chat-view/shown.ts";
import type { TerminalRow } from "../../src/chat-view/state.ts";

const CLAUDE = { key: "claude", name: "Claude Code", agent: true };
const row = (address: string, over: Partial<TerminalRow> = {}): TerminalRow => ({
  address,
  turn: 3,
  program: CLAUDE,
  ...over,
});

const input = (over: Partial<ShownInput> = {}): ShownInput => ({
  terminal: "t7",
  terminals: [row("t7")],
  local: new Set(),
  ...over,
});

describe("the terminal the chat shows", () => {
  it("is the terminal its props name, with the program Herdr detects in it and the turns it finished", () => {
    assert.deepEqual(shownTerminalOf(input()), {
      terminal: "t7",
      machine: null,
      local: true,
      programKey: "claude",
      turn: 3,
    });
  });

  it("is the terminal its props name and not another one listed beside it", () => {
    const terminals = [row("t3", { turn: 9, program: { key: "pi", name: "Pi", agent: true } }), row("t2", { turn: 1 })];
    assert.deepEqual(shownTerminalOf(input({ terminal: "t2", terminals })), {
      terminal: "t2",
      machine: null,
      local: true,
      programKey: "claude",
      turn: 1,
    });
  });

  it("is nothing when its props name a terminal the app no longer lists", () => {
    assert.equal(shownTerminalOf(input({ terminal: "t7", terminals: [row("t3")] })), undefined);
  });

  it("is nothing when its props name no terminal", () => {
    assert.equal(shownTerminalOf(input({ terminal: undefined })), undefined);
  });

  it("counts no finished turn when the app's list carries none", () => {
    assert.equal(shownTerminalOf(input({ terminals: [{ address: "t7", program: CLAUDE }] }))?.turn, 0);
  });

  it("has an empty program key for a terminal whose row names no program, which no adapter reads", () => {
    assert.equal(shownTerminalOf(input({ terminals: [{ address: "t7", program: null }] }))?.programKey, "");
  });

  it("is on another machine for an address with a machine's name, which is reached through herdr-core", () => {
    const remote = shownTerminalOf(
      input({ terminal: "box/t3", terminals: [row("box/t3", { turn: 1 })], local: new Set(["other"]) }),
    );
    assert.deepEqual(remote, { terminal: "box/t3", machine: "box", local: false, programKey: "claude", turn: 1 });
  });

  it("is on this computer for a machine that runs here through sh -c", () => {
    const shown = shownTerminalOf(
      input({ terminal: "acme/t3", terminals: [row("acme/t3")], local: new Set(["acme"]) }),
    );
    assert.deepEqual([shown?.machine, shown?.local], [null, true]);
  });

  it("waits for the list of machines before it names a terminal on one", () => {
    assert.equal(
      shownTerminalOf(input({ terminal: "box/t3", terminals: [row("box/t3")], local: undefined })),
      undefined,
    );
  });

  it("does not wait for it for a terminal on this computer", () => {
    assert.notEqual(shownTerminalOf(input({ local: undefined })), undefined);
  });
});

describe("machines on this computer", () => {
  const listing = (...machines: unknown[]) => JSON.stringify({ machines });
  const machine = (name: string, target: string, extra: Record<string, unknown> = {}) => ({
    name,
    target,
    via: true,
    state: "connected",
    ...extra,
  });

  it("names each machine reached through a plain sh -c, connected or not", () => {
    const found = localMachines(listing(machine("acme", "sh -c"), machine("down", "sh -c", { state: "unreachable" })));
    assert.deepEqual([...found].sort(), ["acme", "down"]);
  });

  it("leaves out machines reached over ssh or any other command", () => {
    const found = localMachines(listing(machine("stg", "abby-stg", { via: false }), machine("hop", "sh -c ssh box")));
    assert.deepEqual([...found], []);
  });

  it("names none for output that is not a machine listing", () => {
    for (const text of ["", "not json", "[]", "null", JSON.stringify({ machines: "x" })])
      assert.deepEqual([...localMachines(text)], [], text);
  });

  it("reaches a machine that runs here as this computer and any other machine by its name", () => {
    const local = new Set(["acme"]);
    assert.deepEqual(
      [machineToReach("acme", local), machineToReach("box", local), machineToReach(null, local)],
      [null, "box", null],
    );
  });
});
