// What the window chrome reads from Herdr, as subscriptions: the loop looks at each reading when the view is drawn and sends a
// message only when the value changed. Each block of the layout asks only for what it draws from.
import { reading, type Sub } from "@herdr-ade/view-program";
import { followSubscriptions, type FollowReads, type StoreSource } from "#ui/switcher/store-follow.ts";
import type { Theme } from "#ui/switcher/workspace-look.ts";
import type { ChromeModel, ChromeMsg } from "./model.ts";
import type { LayoutFacts } from "./rail.ts";

/** The values the chrome reads from Herdr, each a plain value. */
export type ChromeReads = FollowReads & {
  readonly theme: () => Theme;
  /** `window()?.platform`. */
  readonly platform: () => string | null;
  /** The sidebar's width and its views, from the shown layout. */
  readonly layout: () => LayoutFacts;
  /** What the shared state keeps for the width the sidebar had before it became the rail. */
  readonly sidebarWidth: () => unknown;
  /** Whether Herdr has an update staged for restart. */
  readonly updateReady: () => boolean;
  /** What the shared state holds for the active workspace. */
  readonly activeId: () => unknown;
  /** What the shared state holds for the open-in-new-window request. */
  readonly openRequest: () => unknown;
  /** What the shared state holds for the tab bar's panel list. */
  readonly panels: () => unknown;
};

/**
 * The chrome's subscriptions.
 *
 * @param {ChromeReads} reads - What the readings read.
 * @param {StoreSource} source - Follows the store's file.
 * @returns {(model: ChromeModel) => readonly Sub<ChromeMsg>[]} The subscriptions wanted for a model.
 */
export function subscriptionsOf(
  reads: ChromeReads,
  source: StoreSource,
): (model: ChromeModel) => readonly Sub<ChromeMsg>[] {
  return (model) => {
    const shared: Sub<ChromeMsg>[] = [
      reading("theme", reads.theme, (theme): ChromeMsg => ({ type: "themeRead", theme })),
      reading("layout", reads.layout, ({ sidebarPx, rail }): ChromeMsg => ({ type: "layoutRead", sidebarPx, rail })),
    ];
    switch (model.variant) {
      case "header":
        return [
          ...shared,
          reading("active", reads.activeId, (id): ChromeMsg => ({ type: "activeRead", id })),
          reading("open-request", reads.openRequest, (request): ChromeMsg => ({ type: "openRequestRead", request })),
          reading("panels", reads.panels, (value): ChromeMsg => ({ type: "panelsRead", value })),
          ...followSubscriptions(model, reads, source),
        ];
      case "footer":
        return [
          ...shared,
          reading("update-ready", reads.updateReady, (ready): ChromeMsg => ({ type: "updateReadyRead", ready })),
        ];
      case "brand":
        return [
          ...shared,
          reading("platform", reads.platform, (platform): ChromeMsg => ({ type: "platformRead", platform })),
          reading("sidebar-width", reads.sidebarWidth, (width): ChromeMsg => ({ type: "sidebarWidthRead", width })),
        ];
    }
  };
}
