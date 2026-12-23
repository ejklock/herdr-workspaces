import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { UsageSnapshot } from "@herdr-ade/agent-port";
import {
  initialUsageBar,
  levelOf,
  type UsageBarModel,
  type UsageBarMsg,
  type UsageBarStep,
  type WindowLevel,
} from "#ui/usage-bar/model.ts";
import { updateUsageBar } from "#ui/usage-bar/update.ts";

const snapshotAt = (at: string): UsageSnapshot => ({
  version: 1,
  agent: "claude-code",
  terminal: "t1",
  at,
  model: null,
  context: null,
  tokens: null,
  costUsd: null,
  limitsNote: null,
  windows: [{ id: "five_hour", label: "5h", usedPercent: 42, resetsAt: null, minutes: 300 }],
});

const OLDER = snapshotAt("2026-01-01T10:00:00Z");
const NEWER = snapshotAt("2026-01-01T10:00:30Z");

const step = (model: UsageBarModel, msg: UsageBarMsg): UsageBarStep => updateUsageBar(Object.freeze(model), msg);

const after = (model: UsageBarModel, ...msgs: UsageBarMsg[]): UsageBarModel =>
  msgs.reduce((held, msg) => step(held, msg)[0], model);

const shown = (): UsageBarModel => after(initialUsageBar, { type: "usageBar.shown" });

/** A step that asks nothing and gives back the very model it was given, so nothing is drawn for it. */
function assertUnmoved(model: UsageBarModel, msg: UsageBarMsg): void {
  const [next, commands] = step(model, msg);
  assert.equal(next, model);
  assert.deepEqual(commands, []);
}

/** A step that asks nothing and gives a model that differs only in what is expected. */
function assertMoved(model: UsageBarModel, msg: UsageBarMsg, expected: Partial<UsageBarModel>): void {
  const [next, commands] = step(model, msg);
  assert.deepEqual(next, { ...model, ...expected });
  assert.deepEqual(commands, []);
}

describe("a bar that asks for its terminal's usage", () => {
  it("starts hidden, holding nothing", () => {
    assert.deepEqual(initialUsageBar, { shown: false, snapshot: null, now: 0, width: 0 });
  });

  it("wants it once when it is shown", () => {
    const [model, commands] = step(initialUsageBar, { type: "usageBar.shown" });
    assert.equal(model.shown, true);
    assert.deepEqual(commands, [{ type: "usageBar.want" }]);
  });

  it("does not want it again while it stays shown", () => {
    assertUnmoved(shown(), { type: "usageBar.shown" });
  });

  it("stops wanting it when it is hidden", () => {
    const [model, commands] = step(shown(), { type: "usageBar.unshown" });
    assert.equal(model.shown, false);
    assert.deepEqual(commands, [{ type: "usageBar.unwant" }]);
  });

  it("has nothing to stop when it was not shown", () => {
    assertUnmoved(initialUsageBar, { type: "usageBar.unshown" });
  });

  it("wants it anew at each showing", () => {
    const msgs: UsageBarMsg[] = [{ type: "usageBar.shown" }, { type: "usageBar.unshown" }, { type: "usageBar.shown" }];
    let model = initialUsageBar;
    const asked = msgs.flatMap((msg) => {
      const [next, commands] = step(model, msg);
      model = next;
      return commands;
    });
    assert.deepEqual(asked, [{ type: "usageBar.want" }, { type: "usageBar.unwant" }, { type: "usageBar.want" }]);
  });
});

describe("the snapshot the bar holds", () => {
  const holding = (): UsageBarModel => after(shown(), { type: "usageBar.snapshot", snapshot: OLDER });

  it("is the one told while shown", () => {
    assertMoved(shown(), { type: "usageBar.snapshot", snapshot: OLDER }, { snapshot: OLDER });
  });

  it("is replaced by a newer one", () => {
    assertMoved(holding(), { type: "usageBar.snapshot", snapshot: NEWER }, { snapshot: NEWER });
  });

  it("is cleared when there is none any more", () => {
    assertMoved(holding(), { type: "usageBar.snapshot", snapshot: null }, { snapshot: null });
  });

  it("stays as it is when the same one is told again", () => {
    assertUnmoved(holding(), { type: "usageBar.snapshot", snapshot: OLDER });
    assertUnmoved(shown(), { type: "usageBar.snapshot", snapshot: null });
  });

  it("is not taken while hidden", () => {
    assertUnmoved(initialUsageBar, { type: "usageBar.snapshot", snapshot: OLDER });
    assertUnmoved(after(holding(), { type: "usageBar.unshown" }), { type: "usageBar.snapshot", snapshot: NEWER });
  });

  it("is forgotten when the bar is hidden", () => {
    assert.equal(holding().snapshot, OLDER);
    assert.equal(after(holding(), { type: "usageBar.unshown" }).snapshot, null);
  });
});

describe("the time told by a tick", () => {
  it("is kept", () => {
    assertMoved(shown(), { type: "usageBar.tick", now: 1000 }, { now: 1000 });
  });

  it("changes nothing when it is the time already held", () => {
    assertUnmoved(after(shown(), { type: "usageBar.tick", now: 1000 }), { type: "usageBar.tick", now: 1000 });
  });
});

describe("a bar that is resized", () => {
  it("keeps its width", () => {
    assertMoved(shown(), { type: "usageBar.resized", width: 640 }, { width: 640 });
  });

  it("changes nothing at the width it already has", () => {
    assertUnmoved(after(shown(), { type: "usageBar.resized", width: 640 }), { type: "usageBar.resized", width: 640 });
  });

  it("keeps a negative width as zero", () => {
    const wide = after(shown(), { type: "usageBar.resized", width: 640 });
    assertMoved(wide, { type: "usageBar.resized", width: -1 }, { width: 0 });
    assertUnmoved(shown(), { type: "usageBar.resized", width: -1 });
  });
});

describe("the level of a limit window", () => {
  const cases: [number, WindowLevel][] = [
    [0, "calm"],
    [79.99, "calm"],
    [80, "warm"],
    [89.99, "warm"],
    [90, "hot"],
    [100, "hot"],
    [140, "hot"],
  ];
  for (const [usedPercent, level] of cases) {
    it(`is ${level} at ${usedPercent} % used`, () => {
      assert.equal(levelOf(usedPercent), level);
    });
  }
});
