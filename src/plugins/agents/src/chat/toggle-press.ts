// Whether a press may start a toggle while another one may still run. One toggle at a time keeps two sets of steps from
// interleaving over the same panes, but a toggle whose task stopped without finishing would block every later press, so
// a toggle that has run for the limit no longer holds the next press back.

/** How long a toggle may run before a press starts another one anyway, in milliseconds. */
export const STUCK_TOGGLE_MS = 30_000;

/** What a press does: it starts a toggle, or it does nothing; `overriddenAfter` is how long the earlier toggle had run when this one starts over it. */
export type Press = { starts: false } | { starts: true; overriddenAfter?: number };

/**
 * Decides whether a press starts a toggle.
 *
 * @param {{ steps: number; runningSince: number | undefined; now: number }} input - How many steps the press's decision has, when the toggle that still runs started (undefined when none runs), and the time now, both in milliseconds on one clock.
 * @returns {Press} Nothing starts for a decision with no steps, for a running toggle younger than the limit, and for a running toggle that began after now, which means the clock went backwards; otherwise a toggle starts, over a running one when the limit is reached.
 */
export function pressOutcome(input: { steps: number; runningSince: number | undefined; now: number }): Press {
  if (input.steps === 0) return { starts: false };
  if (input.runningSince === undefined) return { starts: true };
  const ran = input.now - input.runningSince;
  return ran >= STUCK_TOGGLE_MS ? { starts: true, overriddenAfter: ran } : { starts: false };
}
