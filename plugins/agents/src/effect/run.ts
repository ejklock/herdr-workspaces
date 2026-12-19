import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import { effectClockOf, type ModClock } from "./clock.ts";

/**
 * Runs an Effect program with every wait and every reading of the time going through the mod's own clock.
 *
 * @param {ModClock | undefined} clock - The mod's time and pause; undefined leaves Effect's own clock, which waits with
 *   `setTimeout`, for a runtime that has timers.
 * @param {Effect.Effect<A, E>} program - The program to run.
 * @returns {Promise<A>} The program's value. A failure or a throw inside it rejects with the original error.
 */
export function runOnClock<A, E>(clock: ModClock | undefined, program: Effect.Effect<A, E>): Promise<A> {
  return Effect.runPromise(clock === undefined ? program : Effect.provideService(program, Clock.Clock, effectClockOf(clock)));
}
