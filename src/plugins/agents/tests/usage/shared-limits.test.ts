import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { LimitsReading, LimitsTarget } from "@herdr-ade/agent-claude-code";
import { SharedLimits } from "../../src/usage/shared-limits.ts";

// The limits read shared by every watch of one account: a fake ask and a time that moves only when a test sets it.

const ROOT_TRANSCRIPT = "/home/me/.claude/projects/-work/11111111-2222-4333-8444-555555555555.jsonl";
const OTHER_ROOT_TRANSCRIPT = "/home/me/.claude-work/projects/-work/11111111-2222-4333-8444-555555555555.jsonl";
const FIVE_HOUR = { id: "five_hour", label: "5h", usedPercent: 40, resetsAt: null, minutes: 300 };
const WINDOWS: LimitsReading = { kind: "windows", windows: [FIVE_HOUR] };
const FAILED: LimitsReading = { kind: "failed", message: "timed out" };
const NO_PLAN: LimitsReading = { kind: "unavailable", reason: "no-plan-limits" };

const targetOf = (on: string | null, folder: string, transcript?: string): LimitsTarget => ({
  on,
  folder,
  foreground: { pid: 1, name: "claude", argv: ["claude"], cwd: folder },
  ...(transcript === undefined ? {} : { transcript }),
});
const here = (folder = "/work"): LimitsTarget => targetOf(null, folder, ROOT_TRANSCRIPT);

/** A shared read over an ask that gives the answers in turn, the last one again, and records what it was asked. */
function rig(...answers: (LimitsReading | Promise<LimitsReading>)[]) {
  const asked: LimitsTarget[] = [];
  const clock = { time: 0 };
  const shared = new SharedLimits(
    (target) => {
      asked.push(target);
      return Promise.resolve((answers.length > 1 ? answers.shift() : answers[0]) ?? WINDOWS);
    },
    () => clock.time,
  );
  return { asked, clock, shared };
}

describe("the limits read shared by the watches of one account", () => {
  it("asks once for two terminals on one machine under one config root, and gives both the windows and when to read again", async () => {
    const { asked, shared } = rig(WINDOWS);
    const first = await shared.read(targetOf("box", "/work", ROOT_TRANSCRIPT));
    const second = await shared.read(targetOf("box", "/other", ROOT_TRANSCRIPT));
    assert.equal(asked.length, 1);
    assert.deepEqual(first, { windows: [FIVE_HOUR], note: null, nextAt: 180_000 });
    assert.deepEqual(second, first);
  });

  it("asks again once 3 minutes passed since the answer, and not before", async () => {
    const { asked, clock, shared } = rig(WINDOWS);
    await shared.read(here());
    clock.time = 179_900 - 1;
    await shared.read(here());
    assert.equal(asked.length, 1);
    clock.time = 180_000;
    assert.equal((await shared.read(here())).nextAt, 360_000);
    assert.equal(asked.length, 2);
  });

  it("reads at once a reader that wakes within 100 ms of the time it was given", async () => {
    const { asked, clock, shared } = rig(WINDOWS);
    await shared.read(here());
    clock.time = 179_900;
    assert.equal((await shared.read(here())).nextAt, 359_900);
    assert.equal(asked.length, 2);
  });

  it("gives a failure again until 5 minutes passed since it, then asks again", async () => {
    const { asked, clock, shared } = rig(FAILED, WINDOWS);
    assert.deepEqual(await shared.read(here()), { windows: [], note: "timed out", nextAt: 300_000 });
    clock.time = 299_900 - 1;
    assert.deepEqual(await shared.read(here("/other")), { windows: [], note: "timed out", nextAt: 300_000 });
    assert.equal(asked.length, 1);
    clock.time = 300_000;
    assert.deepEqual(await shared.read(here()), { windows: [FIVE_HOUR], note: null, nextAt: 480_000 });
    assert.equal(asked.length, 2);
  });

  it("gives a terminal that joins after a failure the windows last read, with the failure's reason", async () => {
    const { clock, shared } = rig(WINDOWS, FAILED);
    await shared.read(here());
    clock.time = 180_000;
    await shared.read(here());
    clock.time = 200_000;
    assert.deepEqual(await shared.read(here("/other")), { windows: [FIVE_HOUR], note: "timed out", nextAt: 480_000 });
  });

  it("drops the windows last read when the account says it has none to show, and says why", async () => {
    const { clock, shared } = rig(WINDOWS, NO_PLAN, FAILED);
    await shared.read(here());
    clock.time = 180_000;
    await shared.read(here());
    clock.time = 200_000;
    assert.deepEqual(await shared.read(here("/other")), {
      windows: [],
      note: "The account has no plan limits",
      nextAt: 360_000,
    });
    clock.time = 360_000;
    assert.deepEqual((await shared.read(here())).windows, []);
  });

  it("drops the windows last read when the service sends none now, with no note", async () => {
    const { clock, shared } = rig(WINDOWS, { kind: "windows", windows: [] }, FAILED);
    await shared.read(here());
    clock.time = 180_000;
    assert.deepEqual(await shared.read(here()), { windows: [], note: null, nextAt: 360_000 });
    clock.time = 360_000;
    assert.deepEqual(await shared.read(here()), { windows: [], note: "timed out", nextAt: 660_000 });
  });

  it("names each reason an account has no windows", async () => {
    const notes = {
      "no-plan-limits": "The account has no plan limits",
      "program-too-old": "This claude is too old to tell its limits",
      "program-missing": "No claude was found to ask for the limits",
    } as const;
    for (const reason of ["no-plan-limits", "program-too-old", "program-missing"] as const) {
      const { shared } = rig({ kind: "unavailable", reason });
      assert.equal((await shared.read(here())).note, notes[reason], reason);
    }
  });

  it("asks on its own for another machine, another config root, or a terminal with no transcript", async () => {
    const { asked, shared } = rig(WINDOWS);
    await shared.read(targetOf("box", "/work", ROOT_TRANSCRIPT));
    await shared.read(targetOf(null, "/work", ROOT_TRANSCRIPT));
    await shared.read(targetOf("box", "/work", OTHER_ROOT_TRANSCRIPT));
    await shared.read(targetOf("box", "/work"));
    assert.equal(asked.length, 4);
  });

  it("joins an ask still on its way rather than asking again", async () => {
    let answer: (reading: LimitsReading) => void = () => undefined;
    const { asked, shared } = rig(new Promise<LimitsReading>((resolve) => (answer = resolve)));
    const first = shared.read(here());
    const second = shared.read(here("/other"));
    answer(WINDOWS);
    const [one, two] = await Promise.all([first, second]);
    assert.deepEqual(one, two);
    assert.deepEqual(one.windows, [FIVE_HOUR]);
    assert.equal(asked.length, 1);
  });
});
