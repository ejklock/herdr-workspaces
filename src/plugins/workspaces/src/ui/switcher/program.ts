// The workspace popup as a program for the shared view loop.
import type { Program } from "@herdr-ade/view-program";
import { init, type SwitcherCommand, type SwitcherModel, type SwitcherMsg } from "./model.ts";
import type { StoreSource } from "./store-follow.ts";
import { subscriptionsOf, type SwitcherReads } from "./subscriptions.ts";
import { update } from "./update.ts";
import { view } from "./view.ts";

/**
 * The popup's program.
 *
 * @param {SwitcherReads} reads - What its readings read from Herdr.
 * @param {StoreSource} source - Follows the store's file.
 * @returns {Program<SwitcherModel, SwitcherMsg, SwitcherCommand>} The program to mount.
 */
export function switcherProgram(
  reads: SwitcherReads,
  source: StoreSource,
): Program<SwitcherModel, SwitcherMsg, SwitcherCommand> {
  return { init, update, view, subscriptions: subscriptionsOf(reads, source) };
}
