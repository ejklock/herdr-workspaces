// The window chrome as a program for the shared view loop: what it reads from Herdr as subscriptions, then the program. The
// loop looks at each reading when the view is drawn and sends a message only when the value changed. Each block of the
// layout asks only for what it draws from.
import { reading, type Program, type Sub } from "@herdr-ade/view-program";
import { followSubscriptions, type StoreSource } from "#ui/store-follow/program.ts";
import type { FollowReads } from "#ui/switcher/store-follow.ts";
import type { Theme } from "#ui/switcher/workspace-look.ts";
import type { NeedsElsewhere } from "#kernel/focus.ts";
import type { FocusFacts } from "./focus.ts";
import { init, type ChromeCommand, type ChromeModel, type ChromeMsg } from "./model.ts";
import type { LayoutFacts } from "./rail.ts";
import { update } from "./update.ts";
import { view } from "./view/index.ts";

/** The values the chrome reads from Herdr, each a plain value. */
export type ChromeReads = FollowReads & {
  readonly theme: () => Theme;
  /** `window()?.platform`. */
  readonly platform: () => string | null;
  /** The sidebar's width and its views, from the shown layout. */
  readonly layout: () => LayoutFacts;
  /** The project in focus, and the height of the blocks that follow it. */
  readonly focus: () => FocusFacts;
  /** The agents of other spaces that need the person; none while no project is in focus. */
  readonly needs: () => NeedsElsewhere | undefined;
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
function subscriptionsOf(reads: ChromeReads, source: StoreSource): (model: ChromeModel) => readonly Sub<ChromeMsg>[] {
  return (model) => {
    const shared: Sub<ChromeMsg>[] = [
      reading("theme", reads.theme, (theme): ChromeMsg => ({ type: "themeRead", theme })),
      reading("layout", reads.layout, ({ sidebarPx, rail }): ChromeMsg => ({ type: "layoutRead", sidebarPx, rail })),
    ];
    const focus = reading("focus", reads.focus, (facts): ChromeMsg => ({ type: "focusRead", focus: facts }));
    switch (model.variant) {
      case "header":
        return [
          ...shared,
          focus,
          reading("active", reads.activeId, (id): ChromeMsg => ({ type: "activeRead", id })),
          reading("open-request", reads.openRequest, (request): ChromeMsg => ({ type: "openRequestRead", request })),
          reading("panels", reads.panels, (value): ChromeMsg => ({ type: "panelsRead", value })),
          ...followSubscriptions(model, reads, source),
        ];
      case "footer":
        return [
          ...shared,
          focus,
          reading("needs", reads.needs, (needs): ChromeMsg => ({ type: "needsRead", needs })),
          reading("update-ready", reads.updateReady, (ready): ChromeMsg => ({ type: "updateReadyRead", ready })),
        ];
      case "brand":
        return [
          ...shared,
          reading("platform", reads.platform, (platform): ChromeMsg => ({ type: "platformRead", platform })),
        ];
    }
  };
}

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
