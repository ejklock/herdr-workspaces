import { afterEach, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import * as Clock from "effect/Clock";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Schedule from "effect/Schedule";
import { runOnClock } from "../../src/effect/run.ts";
import type { ModClock } from "../../src/effect/clock.ts";

type Timers = { setTimeout: unknown; setInterval: unknown };
const globals = globalThis as unknown as Timers;

/** A mod clock that records every pause and moves its own time by it, as a runtime without timers would. */
function fakeClock() {
  const sleeps: number[] = [];
  let time = 5_000;
  const clock: ModClock = {
    now: () => time,
    sleep: async (milliseconds) => {
      sleeps.push(milliseconds);
      time += milliseconds;
    },
  };
  return { clock, sleeps };
}

describe("an Effect program run on the mod's clock", () => {
  let saved: Timers;

  beforeEach(() => {
    saved = { setTimeout: globals.setTimeout, setInterval: globals.setInterval };
    delete (globals as Partial<Timers>).setTimeout;
    delete (globals as Partial<Timers>).setInterval;
  });

  afterEach(() => {
    globals.setTimeout = saved.setTimeout;
    globals.setInterval = saved.setInterval;
  });

  it("sleeps through the mod's sleep, where the runtime has no timers", async () => {
    const { clock, sleeps } = fakeClock();
    await runOnClock(clock, Effect.sleep("250 millis"));
    assert.deepEqual(sleeps, [250]);
    assert.equal(typeof globalThis.setTimeout, "undefined");
  });

  it("reads the time from the mod's now", async () => {
    const { clock } = fakeClock();
    const before = await runOnClock(clock, Clock.currentTimeMillis);
    const after = await runOnClock(clock, Effect.andThen(Effect.sleep("40 millis"), Clock.currentTimeMillis));
    assert.equal(before, 5_000);
    assert.equal(after, 5_040);
  });

  it("pauses an exponential retry through the mod's sleep, doubling each time", async () => {
    const { clock, sleeps } = fakeClock();
    let attempts = 0;
    const flaky = Effect.suspend(() => {
      attempts += 1;
      return attempts <= 3 ? Effect.fail(`failure ${attempts}`) : Effect.succeed(attempts);
    });
    const result = await runOnClock(
      clock,
      Effect.retry(flaky, { schedule: Schedule.exponential("100 millis"), times: 3 }),
    );
    assert.equal(result, 4);
    assert.deepEqual(sleeps, [100, 200, 400]);
  });

  it("ends a pending sleep and runs the finalizers when it is interrupted", async () => {
    const finalized: string[] = [];
    const pending = new Promise<void>(() => {});
    const clock: ModClock = { now: () => 0, sleep: () => pending };
    const stop = Deferred.makeUnsafe<string>();
    const sleeping = Effect.sleep("1 hour").pipe(
      Effect.ensuring(Effect.sync(() => void finalized.push("finalized"))),
      Effect.as("slept"),
    );
    const running = runOnClock(clock, Effect.raceFirst(sleeping, Deferred.await(stop)));
    await new Promise<void>((done) => setImmediate(done));
    assert.deepEqual(finalized, []);
    Deferred.doneUnsafe(stop, Effect.succeed("stopped"));
    assert.equal(await running, "stopped");
    assert.deepEqual(finalized, ["finalized"]);
  });

  it("rejects with the original error when the program fails", async () => {
    const { clock } = fakeClock();
    const failure = new Error("the helper said no");
    await assert.rejects(runOnClock(clock, Effect.fail(failure)), (error) => error === failure);
  });

  it("rejects with the original error when the program throws", async () => {
    const { clock } = fakeClock();
    const thrown = new Error("a bug");
    await assert.rejects(
      runOnClock(
        clock,
        Effect.sync(() => {
          throw thrown;
        }),
      ),
      (error) => error === thrown,
    );
  });
});

describe("an Effect program run on a mod clock whose sleep rejects", () => {
  /** Settles with what `running` settles with, or fails the test when it is still waiting after a second. */
  const within = async <T>(running: Promise<T>): Promise<T> => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error("the program was still waiting after a second")), 1_000);
    });
    try {
      return await Promise.race([running, late]);
    } finally {
      clearTimeout(timer);
    }
  };

  it("fails with the error the sleep rejected with, instead of waiting for ever", async () => {
    const refused = new Error("the sleep was refused");
    const clock: ModClock = { now: () => 0, sleep: () => Promise.reject(refused) };
    const unobserved: unknown[] = [];
    const listener = (reason: unknown): void => void unobserved.push(reason);
    process.on("unhandledRejection", listener);
    try {
      await assert.rejects(within(runOnClock(clock, Effect.sleep("5 seconds"))), (error) => error === refused);
      await new Promise<void>((done) => setImmediate(done));
    } finally {
      process.off("unhandledRejection", listener);
    }
    assert.deepEqual(unobserved, []);
  });

  it("fails with the rejection's reason when it is not an Error", async () => {
    const clock: ModClock = { now: () => 0, sleep: () => Promise.reject("no sleep today") };
    await assert.rejects(within(runOnClock(clock, Effect.sleep("5 seconds"))), (error) => error === "no sleep today");
  });
});

describe("an Effect program run on the mod's clock where every timer function throws", () => {
  type TimerName = "setTimeout" | "setInterval" | "setImmediate";
  const names: TimerName[] = ["setTimeout", "setInterval", "setImmediate"];
  const timers = globalThis as unknown as Record<TimerName, unknown>;
  const saved = {} as Record<TimerName, unknown>;
  let called: TimerName[] = [];

  beforeEach(() => {
    called = [];
    for (const name of names) {
      saved[name] = timers[name];
      timers[name] = () => {
        called.push(name);
        throw new Error(`${name} is not available`);
      };
    }
  });

  afterEach(() => {
    for (const name of names) timers[name] = saved[name];
  });

  it("calls no timer function while it sleeps and yields past Effect's own yield threshold", async () => {
    const { clock, sleeps } = fakeClock();
    const program = Effect.gen(function* () {
      for (let round = 0; round < 3; round += 1) {
        yield* Effect.sleep("10 millis");
        for (let step = 0; step < 2_000; step += 1) yield* Effect.yieldNow;
      }
      return "done";
    });
    assert.equal(await runOnClock(clock, program), "done");
    assert.deepEqual(sleeps, [10, 10, 10]);
    assert.deepEqual([...new Set(called)], []);
  });
});

describe("an Effect program run with no mod clock", () => {
  it("waits on Effect's own clock", async () => {
    const started = Date.now();
    const result = await runOnClock(undefined, Effect.andThen(Effect.sleep("30 millis"), Effect.succeed("done")));
    assert.equal(result, "done");
    assert.ok(Date.now() - started >= 25);
  });
});
