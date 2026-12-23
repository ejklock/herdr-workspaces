// The usage bar of a chat pane, what moves it and what it asks of the host: whether it is shown, the last usage snapshot
// of its terminal, the time, its width, and how close each limit window is to its limit. Pure: it imports no Herdr and no
// kit.
import type { UsageSnapshot } from "@herdr-ade/agent-port";

/** The bar's state. Never changed in place: the update answers the model that follows. */
export type UsageBarModel = { shown: boolean; snapshot: UsageSnapshot | null; now: number; width: number };

export const initialUsageBar: UsageBarModel = { shown: false, snapshot: null, now: 0, width: 0 };

/** What moves the state: the bar being shown or hidden, the terminal's usage, a tick of the time and a new width. */
export type UsageBarMsg =
  | { type: "usageBar.shown" }
  | { type: "usageBar.unshown" }
  /** The usage of the bar's terminal now; null when there is none. */
  | { type: "usageBar.snapshot"; snapshot: UsageSnapshot | null }
  | { type: "usageBar.tick"; now: number }
  | { type: "usageBar.resized"; width: number };

/** What the host is to do after a message: start or stop asking for the terminal's usage. */
export type UsageBarCommand = { type: "usageBar.want" } | { type: "usageBar.unwant" };

/** The model after a message, and the commands it asks for, in order. */
export type UsageBarStep = readonly [UsageBarModel, readonly UsageBarCommand[]];

/** How close a limit window is to its limit. */
export type WindowLevel = "calm" | "warm" | "hot";

const WARM_FROM = 80;
const HOT_FROM = 90;

/**
 * The level of a limit window by how much of it is used.
 *
 * @param {number} usedPercent - The share of the window used, in percent; above 100 when the limit is exceeded.
 * @returns {WindowLevel} `calm` below 80, `warm` from 80 to below 90, `hot` from 90.
 */
export function levelOf(usedPercent: number): WindowLevel {
  if (usedPercent >= HOT_FROM) return "hot";
  return usedPercent >= WARM_FROM ? "warm" : "calm";
}
