// The workspace popup as a program for the shared view loop: what it reads from Herdr as subscriptions, then the program.
// The loop looks at each reading when the view is drawn and sends a message only when the value changed. The store it
// draws is followed through `#ui/store-follow/program.ts`, which the header chip's program uses too.
import { reading, type Program, type Sub } from "@herdr-ade/view-program";
import { followSubscriptions, type StoreSource } from "#ui/store-follow/program.ts";
import { init, type SwitcherCommand, type SwitcherModel, type SwitcherMsg } from "./model.ts";
import type { FollowReads } from "./store-follow.ts";
import { update } from "./update.ts";
import { view } from "./view.ts";
import type { Theme } from "./workspace-look.ts";

/** The values the popup reads from Herdr, each a plain value. */
export type SwitcherReads = FollowReads & {
  readonly theme: () => Theme;
  /** What the shared state holds for the active workspace. */
  readonly activeId: () => unknown;
  /** What the shared state holds for the open-in-new-window request. */
  readonly openRequest: () => unknown;
};

/**
 * The popup's subscriptions.
 *
 * @param {SwitcherReads} reads - What the readings read.
 * @param {StoreSource} source - Follows the store's file.
 * @returns {(model: SwitcherModel) => readonly Sub<SwitcherMsg>[]} The subscriptions wanted for a model.
 */
function subscriptionsOf(
  reads: SwitcherReads,
  source: StoreSource,
): (model: SwitcherModel) => readonly Sub<SwitcherMsg>[] {
  return (model) => [
    reading("theme", reads.theme, (theme): SwitcherMsg => ({ type: "themeRead", theme })),
    reading("active", reads.activeId, (id): SwitcherMsg => ({ type: "activeRead", id })),
    reading("open-request", reads.openRequest, (request): SwitcherMsg => ({ type: "openRequestRead", request })),
    ...followSubscriptions(model, reads, source),
  ];
}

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
