import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { SharedComposer, type ComposerView, type HcAnswer } from "#ui/composer/store.ts";
import { LaterActions, startLooking, type LookTask } from "../../src/chat-view/looks.ts";
import type { Shown } from "../../src/chat-view/pending.ts";
import type { Status } from "../../src/chat-view/state.ts";

// A chat pane's own timer looks at the agents for the messages queued behind a turn. The timers are a fake registry
// whose tasks can be killed without any callback, as a pane that closes at the wrong moment leaves its timer.

const OK: HcAnswer = { code: 0, stdout: "", stderr: "" };
const SHOWN: Shown = { session: "s", turns: [] };
const settle = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

/** The timers of the panes: each task runs on `tick` until it is cancelled or killed. */
class FakeTimers {
  private readonly tasks: { run: () => void; alive: boolean }[] = [];

  /** The `every` of one pane: the task it starts is that pane's. */
  every(_milliseconds: number, run: () => void): LookTask {
    const task = { run, alive: true };
    this.tasks.push(task);
    return { cancel: () => void (task.alive = false) };
  }

  /** Stops a task with no callback, as a timer that never ticks again. */
  kill(index: number): void {
    const task = this.tasks[index];
    if (task !== undefined) task.alive = false;
  }

  /** One turn of every timer that is still alive. */
  tick(): void {
    for (const task of this.tasks.filter((candidate) => candidate.alive)) task.run();
  }
}

type World = {
  shared: SharedComposer;
  timers: FakeTimers;
  later: LaterActions;
  sends: () => string[][];
  /** The agent's status as the app lists it now. */
  agent: { status: Status | undefined };
  /** The clock `later` judges by. */
  clock: { now: number };
  /** What the looks reported as failed, in order. */
  reports: unknown[];
  /** Starts looking from a pane's own timer. */
  startPane(terminals?: () => readonly (readonly [string, Status | undefined])[]): LookTask;
};

function world(): World {
  const calls: string[][] = [];
  const agent: World["agent"] = { status: "working" };
  const clock = { now: 0 };
  const timers = new FakeTimers();
  const later = new LaterActions(() => clock.now);
  const reports: unknown[] = [];
  const shared = new SharedComposer({
    hc: async (args) => {
      calls.push(args);
      return OK;
    },
    pickFiles: async () => null,
    sizeOf: async () => 1000,
    isLocal: () => true,
    after: (milliseconds, action) => later.after(milliseconds, action),
    now: () => clock.now,
    sendMode: () => "steer",
    promptReader: () => undefined,
  });
  const startPane: World["startPane"] = (terminals = () => [["t1", agent.status]]) =>
    startLooking({
      every: (milliseconds, tick) => timers.every(milliseconds, tick),
      terminals,
      shared,
      later,
      report: (error) => void reports.push(error),
    });
  return {
    shared,
    timers,
    later,
    sends: () => calls.filter((call) => call[0] === "send"),
    agent,
    clock,
    reports,
    startPane,
  };
}

/** A chat pane for `t1`, which draws the shown conversation. */
const paneOf = (terminal: string): ComposerView => ({
  terminal: () => terminal,
  shown: () => SHOWN,
  changed: () => undefined,
});

async function queue(made: World, text: string): Promise<void> {
  made.shared.composer.edit("t1", text);
  await made.shared.composer.submitOther("t1", made.shared.composer.draft("t1"), "send", "working", "!", SHOWN);
}

describe("a chat pane's look at the queued messages", () => {
  it("sends a message queued under a pane whose timer died, once, when another pane opens after the turn ended", async () => {
    const made = world();
    const closeA = made.shared.open(paneOf("t1"));
    made.startPane();
    await queue(made, "one");
    made.timers.tick();
    await settle();
    made.timers.kill(0);
    closeA();
    made.agent.status = "working";
    made.timers.tick();
    made.agent.status = "done";
    made.timers.tick();
    await settle();
    assert.deepEqual(made.sends(), []);
    made.shared.open(paneOf("t1"));
    made.startPane();
    made.timers.tick();
    await settle();
    made.timers.tick();
    await settle();
    assert.deepEqual(made.sends(), [["send", "t1", "--", "one"]]);
    assert.deepEqual(made.shared.composer.card("t1", "done").queued, []);
  });

  it("sends once when two panes look in the same tick", async () => {
    const made = world();
    made.shared.open(paneOf("t1"));
    made.shared.open(paneOf("t1"));
    made.startPane();
    made.startPane();
    await queue(made, "one");
    made.agent.status = "done";
    made.timers.tick();
    await settle();
    made.timers.tick();
    await settle();
    assert.deepEqual(made.sends(), [["send", "t1", "--", "one"]]);
  });

  it("looks at nothing while no message waits", async () => {
    const made = world();
    made.shared.open(paneOf("t1"));
    made.startPane();
    made.agent.status = "done";
    made.timers.tick();
    await settle();
    assert.deepEqual(made.sends(), []);
  });

  it("stops looking once its task was cancelled", async () => {
    const made = world();
    made.shared.open(paneOf("t1"));
    const task = made.startPane();
    await queue(made, "one");
    task.cancel();
    made.agent.status = "done";
    made.timers.tick();
    await settle();
    assert.deepEqual(made.sends(), []);
  });

  it("keeps the queue when the app lists no terminal at all", async () => {
    const made = world();
    made.shared.open(paneOf("t1"));
    made.startPane(() => []);
    await queue(made, "one");
    made.timers.tick();
    await settle();
    assert.deepEqual(
      made.shared.composer.card("t1", "working").queued.map((row) => row.text),
      ["one"],
    );
  });
});

describe("the actions that run after a wait", () => {
  it("run on a pane's tick once they are due, each once, and not before", () => {
    const made = world();
    made.shared.open(paneOf("t1"));
    made.startPane();
    const ran: string[] = [];
    made.later.after(100, () => void ran.push("a"));
    made.later.after(300, () => void ran.push("b"));
    made.clock.now = 99;
    made.timers.tick();
    assert.deepEqual(ran, []);
    made.clock.now = 100;
    made.timers.tick();
    made.timers.tick();
    assert.deepEqual(ran, ["a"]);
    made.clock.now = 400;
    made.timers.tick();
    assert.deepEqual(ran, ["a", "b"]);
  });

  it("wait for a pane to tick when none is open, and run when one does", () => {
    const made = world();
    const ran: string[] = [];
    made.later.after(100, () => void ran.push("a"));
    made.clock.now = 5000;
    assert.deepEqual(ran, []);
    made.startPane();
    made.timers.tick();
    assert.deepEqual(ran, ["a"]);
  });

  it("run every due action even when one of them throws, and say so afterwards", () => {
    const made = world();
    const ran: string[] = [];
    made.later.after(0, () => {
      throw new Error("boom");
    });
    made.later.after(0, () => void ran.push("after the throw"));
    assert.throws(() => made.later.runDue(), /boom/);
    assert.deepEqual(ran, ["after the throw"]);
  });
});

describe("a pane's look when something throws", () => {
  it("looks again and sends on the next tick when the terminals reader threw on one tick", async () => {
    const made = world();
    made.shared.open(paneOf("t1"));
    let reads = 0;
    made.startPane(() => {
      reads += 1;
      if (reads === 1) throw new Error("terminals unreadable");
      return [["t1", "done"]];
    });
    await queue(made, "one");
    assert.doesNotThrow(() => made.timers.tick());
    assert.deepEqual(made.sends(), []);
    made.timers.tick();
    await settle();
    made.timers.tick();
    await settle();
    assert.deepEqual(made.sends(), [["send", "t1", "--", "one"]]);
  });

  it("runs the other due actions and the next tick when a due action throws", () => {
    const made = world();
    made.shared.open(paneOf("t1"));
    made.startPane();
    const ran: string[] = [];
    made.later.after(0, () => {
      throw new Error("boom");
    });
    made.later.after(0, () => void ran.push("after the throw"));
    assert.doesNotThrow(() => made.timers.tick());
    assert.deepEqual(ran, ["after the throw"]);
    made.later.after(0, () => void ran.push("next tick"));
    assert.doesNotThrow(() => made.timers.tick());
    assert.deepEqual(ran, ["after the throw", "next tick"]);
    assert.equal(made.reports.length, 1);
  });

  it("still looks at the agents on the tick whose due action threw", async () => {
    const made = world();
    made.shared.open(paneOf("t1"));
    made.startPane();
    await queue(made, "one");
    made.agent.status = "done";
    made.later.after(0, () => {
      throw new Error("boom");
    });
    assert.doesNotThrow(() => made.timers.tick());
    await settle();
    assert.deepEqual(made.sends(), [["send", "t1", "--", "one"]]);
  });

  it("reports three throwing ticks in a row once, and reports again for a throw after a good tick", async () => {
    const made = world();
    made.shared.open(paneOf("t1"));
    const state = { fail: true };
    made.startPane(() => {
      if (state.fail) throw new Error("terminals unreadable");
      return [["t1", "working"]];
    });
    await queue(made, "one");
    made.timers.tick();
    made.timers.tick();
    made.timers.tick();
    assert.equal(made.reports.length, 1);
    state.fail = false;
    made.timers.tick();
    assert.equal(made.reports.length, 1);
    state.fail = true;
    made.timers.tick();
    assert.equal(made.reports.length, 2);
  });
});
