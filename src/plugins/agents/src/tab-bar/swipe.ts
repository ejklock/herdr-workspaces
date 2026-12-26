// How the wheel over the tab bar changes tabs. Pure.

/** A gesture of a touchpad or a smooth wheel so far: the pixels not used yet, the tabs it changed, and when. */
export type Swipe = { readonly pixels: number; readonly steps: number; readonly at: number; readonly stepAt: number };

/** No gesture yet. */
export const NO_SWIPE: Swipe = { pixels: 0, steps: 0, at: 0, stepAt: 0 };

/** The pixels of the first tab of a gesture, about one smoothed notch, and of each one after it. */
const FIRST_STEP = 20;
const NEXT_STEP = 60;
/** The least time between two tabs, so that each shows. */
const STEP_MS = 100;
/** The pause after which a move starts a new gesture: phases often arrive only as moves, a macOS touchpad's included. */
const PAUSE_MS = 250;

/**
 * Takes in one move of the wheel: a short swipe changes one tab, a longer one keeps going.
 *
 * @param {Swipe} swipe - The gesture so far.
 * @param {number} pixels - How far this move goes; above zero is towards the tabs before.
 * @param {boolean} starts - Whether the host says that a gesture starts.
 * @param {number} now - The time in milliseconds.
 * @returns {readonly [Swipe, "tab.prev" | "tab.next" | undefined]} The gesture, and the command to run when it changes a tab.
 */
export function swiped(
  swipe: Swipe,
  pixels: number,
  starts: boolean,
  now: number,
): readonly [Swipe, "tab.prev" | "tab.next" | undefined] {
  const anew = starts || now - swipe.at > PAUSE_MS || pixels * swipe.pixels < 0;
  const steps = anew ? 0 : swipe.steps;
  const sum = (anew ? 0 : swipe.pixels) + pixels;
  const need = steps > 0 ? NEXT_STEP : FIRST_STEP;
  if (Math.abs(sum) < need || now - swipe.stepAt < STEP_MS)
    return [{ ...swipe, pixels: sum, steps, at: now }, undefined];
  const left = sum - Math.sign(sum) * need;
  return [{ pixels: left, steps: steps + 1, at: now, stepAt: now }, pixels > 0 ? "tab.prev" : "tab.next"];
}
