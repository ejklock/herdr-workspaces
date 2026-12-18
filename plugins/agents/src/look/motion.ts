import type { TransitionPolicy, LoopPolicy } from "gpui-shell";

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

/** The pulse of a working agent's status dot: its opacity swings and returns over the period. */
export const PULSE: LoopPolicy = { from: 0.35, to: 1, period: 1200, easing: "ease-in-out" };
