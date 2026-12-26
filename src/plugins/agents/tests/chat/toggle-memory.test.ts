// What the toggle's memory does with the intents and the runner with a swap whose pane is gone, over a storage and a host
// that are fakes: the cases the block's own tests cannot time.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { ToggleMemory } from "../../src/adapters/toggle-memory.ts";
import { runToggle, type RunnerHost } from "../../src/adapters/toggle-runner.ts";

/** A memory over a storage that is a map, and the lines it logged. */
function made(shared = new Map<string, unknown>()) {
  const stored = new Map<string, string>();
  const lines: string[] = [];
  const memory = new ToggleMemory({
    storage: { getItem: (key) => stored.get(key) ?? null, setItem: (key, value) => void stored.set(key, value) },
    shared: (key) => shared.get(key),
    setShared: (key, value) => void shared.set(key, value),
    say: (line) => lines.push(line),
  });
  return { memory, lines, shared };
}

describe("the chats another window opened", () => {
  it("are known from the shared pairs the window was opened with, and stay when the memory writes its own", () => {
    const { memory, shared } = made(new Map([["chat.panes", [["p1", "7"], "broken"]]]));
    assert.deepEqual([...memory.chats()], [["p1", "7"]]);
    assert.ok(memory.unsaved(), "they are still to be stored");
    memory.remember(new Map([...memory.chats(), ["p2", "8"]]));
    assert.deepEqual(shared.get("chat.panes"), [
      ["p1", "7"],
      ["p2", "8"],
    ]);
    assert.ok(!memory.unsaved());
  });
});

const park = (terminal: string) => ({ command: "terminal.park", args: { terminal } }) as const;

describe("intents settled after a look", () => {
  it("leave the one a toggle stored since for the same terminal, and the ones not named", () => {
    const { memory } = made();
    memory.beforeStep(park("t1"), [], 1000);
    memory.beforeStep(park("t2"), [], 1000);
    memory.beforeStep(park("t3"), [], 1000);
    const [first, second] = memory.pending(2000);
    assert.ok(first !== undefined && second !== undefined);
    memory.beforeStep(park("t1"), [], 1500);
    memory.settle([first, second], 2000);
    assert.deepEqual(memory.pending(2000), [
      { terminal: "t3", at: 1000 },
      { terminal: "t1", at: 1500 },
    ]);
  });
});

describe("a failure", () => {
  it("is logged once for each reason", () => {
    const { memory, lines } = made();
    for (const why of ["quota exceeded", "quota exceeded", "locked", "quota exceeded"]) memory.failed(why);
    assert.deepEqual(lines, ["error: quota exceeded", "error: locked"]);
  });
});

describe("a swap whose pane is not listed", () => {
  it("stops the toggle with a warning and its end", async () => {
    const told: string[] = [];
    const host: RunnerHost = {
      panes: () => [{ pane: "p2", tab: "A", terminal: "t2" }],
      focus: () => undefined,
      run: (command) => told.push(`run ${command}`),
      stopped: (reason) => told.push(`warned ${reason}`),
      failed: (error) => told.push(`failed ${String(error)}`),
      say: (toggle, line) => told.push(`#${toggle} ${line.replace(/\d+ ms/, "0 ms")}`),
      memory: made().memory,
      splits: { last: undefined },
    };
    const steps = [{ swapLeft: "chat", terminal: "t1" }] as const;
    const run = { id: 4, steps, startedAt: 0, overriddenAfter: undefined, repairs: undefined };
    await runToggle(host, run, { id: 4, sleep: async () => undefined, progressed: () => undefined });
    assert.deepEqual(told.slice(1), [
      "#4 stopped: Herdr did not list the pane to move left.",
      "warned Herdr did not list the pane to move left.",
      "#4 ended after 0 ms",
    ]);
  });
});
