/** How a value eases: quickly then slowing (`ease-out`), or slowly at both ends (`ease-in-out`). */
export type Easing = "ease-out" | "ease-in-out";

/** How a value eases to its new state when it changes: over `duration` milliseconds. */
export type TransitionPolicy = { duration: number; easing: Easing };

/** How a value swings between `from` and `to` and back, over `period` milliseconds, for as long as it is drawn. */
export type LoopPolicy = { from: number; to: number; period: number; easing: Easing };

/**
 * How the chat's content eases in when it shows: it fades in while rising by `ENTER_RISE` pixels. A turn that arrives,
 * and the jump-to-latest button, ease the same way.
 */
export const ENTER: TransitionPolicy = { duration: 150, easing: "ease-out" };

/** How far below its place the chat's content starts, in pixels. */
export const ENTER_RISE = 6;

/** How long the chat waits after it shows before it starts the entrance, so the first frame is drawn at the start. */
export const ENTER_DELAY_MS = 8;

/** How a tool group or a "Worked for" row opens and closes: its height eases between nothing and its content's. */
export const FOLD: TransitionPolicy = { duration: 200, easing: "ease-out" };

/** How a tab-bar button's highlight eases between its states. */
export const HIGHLIGHT: TransitionPolicy = { duration: 120, easing: "ease-out" };

/** The pulse of a working agent's status dot in the chat: its opacity swings and returns over the period. */
export const STATUS_PULSE: LoopPolicy = { from: 0.35, to: 1, period: 1200, easing: "ease-in-out" };

/** How long a loading spinner takes to turn once, in milliseconds: in the chat's pills and cards and in the sidebar. */
export const SPINNER_PERIOD_MS = 900;

/** How long a working agent's three dots in the sidebar take to swing there and back, in milliseconds. */
const WORKING_DOTS_PERIOD_MS = 1200;

/** The sidebar's two outer working dots, and the outer thirds of an activity card's bar: they brighten while the middle one dims. */
export const WORKING_DOT_BRIGHTENS: LoopPolicy = {
  from: 0.25,
  to: 1,
  period: WORKING_DOTS_PERIOD_MS,
  easing: "ease-in-out",
};

/** The middle working dot, and the middle third of the bar: it dims while the outer two brighten. */
export const WORKING_DOT_DIMS: LoopPolicy = {
  from: 1,
  to: 0.25,
  period: WORKING_DOTS_PERIOD_MS,
  easing: "ease-in-out",
};
