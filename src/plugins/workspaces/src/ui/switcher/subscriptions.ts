// What the workspace popup reads from Herdr, as subscriptions: the loop looks at each reading when the view is drawn and
// sends a message only when the value changed.
import { reading, type Sub } from "@herdr-ade/view-program";
import type { SwitcherModel, SwitcherMsg } from "./model.ts";
import { followSubscriptions, type FollowReads, type StoreSource } from "./store-follow.ts";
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
export function subscriptionsOf(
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
