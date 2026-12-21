// The status bar as a program for the shared view loop.
import type { Program } from "@herdr-ade/view-program";
import { init, type StatusCommand, type StatusModel, type StatusMsg } from "./model.ts";
import { subscriptionsOf, type StatusReads } from "./subscriptions.ts";
import { update } from "./update.ts";
import { view } from "./view.ts";

/**
 * The status bar's program.
 *
 * @param {StatusReads} reads - What its readings read from Herdr.
 * @returns {Program<StatusModel, StatusMsg, StatusCommand>} The program to mount.
 */
export function statusProgram(reads: StatusReads): Program<StatusModel, StatusMsg, StatusCommand> {
  return { init, update, view, subscriptions: subscriptionsOf(reads) };
}
