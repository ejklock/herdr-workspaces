// The window chrome as a program for the shared view loop.
import type { Program } from "@herdr-ade/view-program";
import type { StoreSource } from "#ui/switcher/store-follow.ts";
import { init, type ChromeCommand, type ChromeModel, type ChromeMsg } from "./model.ts";
import { subscriptionsOf, type ChromeReads } from "./subscriptions.ts";
import { update } from "./update.ts";
import { view } from "./view/index.ts";

/**
 * The chrome's program.
 *
 * @param {ChromeReads} reads - What its readings read from Herdr.
 * @param {StoreSource} source - Follows the store's file.
 * @returns {Program<ChromeModel, ChromeMsg, ChromeCommand>} The program to mount.
 */
export function chromeProgram(reads: ChromeReads, source: StoreSource): Program<ChromeModel, ChromeMsg, ChromeCommand> {
  return { init, update, view, subscriptions: subscriptionsOf(reads, source) };
}
