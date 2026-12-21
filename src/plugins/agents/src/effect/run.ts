import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import { MixedScheduler } from "effect/Scheduler";
import { effectClockOf, type ModClock } from "./clock.ts";

/** Where Effect's fibers yield to each other: a microtask, since Effect's own choice falls back to it after a timer function throws. */
const microtaskScheduler = new MixedScheduler("sync");

/**
 * Runs an Effect program with every wait and every reading of the time going through the mod's own clock, and its
 * fibers yielding to each other through microtasks, so no timer function is called.
 *
 * @param {ModClock | undefined} clock - The mod's time and pause; undefined leaves Effect's own clock and scheduler, which
 *   wait and yield with timer functions, for a runtime that has them.
 * @param {Effect.Effect<A, E>} program - The program to run.
 * @returns {Promise<A>} The program's value. A failure or a throw inside it rejects with the original error.
 */
export function runOnClock<A, E>(clock: ModClock | undefined, program: Effect.Effect<A, E>): Promise<A> {
  if (clock === undefined) return Effect.runPromise(program);
  return Effect.runPromise(Effect.provideService(program, Clock.Clock, effectClockOf(clock)), {
    scheduler: microtaskScheduler,
  });
}
