import type { Clock as EffectClock } from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";

/** What a mod reads the time and pauses with: the runtime has no timers, so a pause is the mod context's own `sleep`. */
export type ModClock = { now: () => number; sleep: (milliseconds: number) => Promise<void> };

/**
 * An Effect clock that reads the time from `clock.now` and waits with `clock.sleep`, never with a timer function.
 *
 * @param {ModClock} clock - The mod's time and pause.
 * @returns {EffectClock} The clock an Effect program is given in place of its default, which waits with `setTimeout`.
 */
export function effectClockOf(clock: ModClock): EffectClock {
  const nanos = (): bigint => BigInt(Math.trunc(clock.now())) * 1_000_000n;
  return {
    currentTimeMillisUnsafe: clock.now,
    currentTimeMillis: Effect.sync(clock.now),
    currentTimeNanosUnsafe: nanos,
    currentTimeNanos: Effect.sync(nanos),
    monotonicTimeNanosUnsafe: nanos,
    monotonicTimeNanos: Effect.sync(nanos),
    sleep: (duration) => {
      const milliseconds = Duration.toMillis(duration);
      if (milliseconds <= 0) return Effect.void;
      // A rejected sleep ends the wait as a defect: Effect's own clock cannot fail, so the type has no room for the error.
      return Effect.callback<void>(
        (resume) =>
          void clock.sleep(milliseconds).then(
            () => resume(Effect.void),
            (error) => resume(Effect.die(error)),
          ),
      );
    },
  };
}
