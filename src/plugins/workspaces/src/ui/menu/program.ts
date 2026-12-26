// The context menu as a program for the shared view loop: what it reads from Herdr as subscriptions, then the program. The
// loop looks at each reading when the view is drawn and sends a message only when the value changed. The store it lists is
// followed through `#ui/store-follow/program.ts`, which the workspace popup and the header chip use too.
import { reading, type Program, type Sub } from "@herdr-ade/view-program";
import type { SpaceRef } from "#kernel/store.ts";
import { followSubscriptions, type StoreSource } from "#ui/store-follow/program.ts";
import type { FollowReads } from "#ui/switcher/store-follow.ts";
import type { Theme } from "#ui/switcher/workspace-look.ts";
import type { MenuTerminal, Shortcut } from "./items.ts";
import { init, type MenuCommand, type MenuModel, type MenuMsg, type Place } from "./model.ts";
import { update } from "./update.ts";
import { view, type MenuHandles } from "./view.ts";

/** The values the menu reads from Herdr, each a plain value. */
export type MenuReads = FollowReads & {
  readonly theme: () => Theme;
  /** What the shared state holds for the active workspace. */
  readonly activeId: () => unknown;
  /** Every space Herdr lists, with the machine it runs on. */
  readonly spaces: () => readonly SpaceRef[];
  /** The live terminals, for the pane menu. */
  readonly terminals: () => readonly MenuTerminal[];
  /** Whether a pane is one of a tab, not a block of the layout that shows a terminal. */
  readonly inTab: (pane: string) => boolean;
  /** The global key bindings. */
  readonly shortcuts: () => readonly Shortcut[];
  /** What the shared state holds for the folder-picker request. */
  readonly folderRequest: () => unknown;
  /** What the shared state holds for the open-in-new-window request. */
  readonly openRequest: () => unknown;
  /** Where a space is now: the folder of its first terminal, else where it was made; undefined when it has none. */
  readonly placeOf: (spaceId: string) => Place | undefined;
};

/**
 * The menu's subscriptions: a menu asks the host only for what it draws or acts on.
 *
 * @param {MenuReads} reads - What the readings read.
 * @param {StoreSource} source - Follows the store's file.
 * @returns {(model: MenuModel) => readonly Sub<MenuMsg>[]} The subscriptions wanted for a model.
 */
function subscriptionsOf(reads: MenuReads, source: StoreSource): (model: MenuModel) => readonly Sub<MenuMsg>[] {
  return (model) => {
    const subs: Sub<MenuMsg>[] = [
      reading("theme", reads.theme, (theme): MenuMsg => ({ type: "themeRead", theme })),
      reading("active", reads.activeId, (id): MenuMsg => ({ type: "activeRead", id })),
      reading("spaces", reads.spaces, (spaces): MenuMsg => ({ type: "spacesRead", spaces })),
      reading("shortcuts", reads.shortcuts, (shortcuts): MenuMsg => ({ type: "shortcutsRead", shortcuts })),
    ];
    if (model.tab === "pane")
      subs.push(reading("terminals", reads.terminals, (terminals): MenuMsg => ({ type: "terminalsRead", terminals })));
    if (model.tab === "space")
      subs.push(
        reading("open-request", reads.openRequest, (request): MenuMsg => ({
          type: "requestRead",
          of: "openRequest",
          request,
        })),
      );
    const pane = model.target.pane;
    if (model.tab === "pane" && pane !== undefined)
      subs.push(
        reading(
          "in-tab",
          () => reads.inTab(pane),
          (inTab): MenuMsg => ({ type: "inTabRead", inTab }),
        ),
      );
    if (model.tab === "spaces-new")
      subs.push(
        reading("folder-request", reads.folderRequest, (request): MenuMsg => ({
          type: "requestRead",
          of: "folderRequest",
          request,
        })),
      );
    const space = model.target.id;
    if (model.awaitingPlace && space !== undefined)
      subs.push(
        reading(
          "place",
          () => reads.placeOf(space),
          (place): MenuMsg => ({ type: "placeRead", place }),
        ),
      );
    return [...subs, ...followSubscriptions(model, reads, source)];
  };
}

/**
 * The menu's program. Its focus handle is made when the view starts, and takes the keyboard, so the keys reach the menu.
 *
 * @param {MenuReads} reads - What its readings read from Herdr.
 * @param {StoreSource} source - Follows the store's file.
 * @returns {Program<MenuModel, MenuMsg, MenuCommand, MenuHandles>} The program to mount.
 */
export function menuProgram(
  reads: MenuReads,
  source: StoreSource,
): Program<MenuModel, MenuMsg, MenuCommand, MenuHandles> {
  return {
    init,
    update,
    view,
    subscriptions: subscriptionsOf(reads, source),
    handles: (cx) => {
      const focus = cx.focus_handle();
      focus.focus();
      return { focus };
    },
  };
}
