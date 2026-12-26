// The context menu's model, its messages and its commands, and its starting state. Pure: no Herdr, no kit.
import type { Store } from "#kernel/store.ts";
import type { FocusSpaceCommand, HostCommand, OpenOverlayCommand, RunCommand } from "#ui/switcher/host-commands.ts";
import { NOT_FOLLOWING, type StoreFollow, type StoreFollowMsg } from "#ui/switcher/store-follow.ts";
import { UNREAD_THEME, type Theme } from "#ui/switcher/workspace-look.ts";
import {
  menuItems,
  type Checkout,
  type MenuItem,
  type MenuTarget,
  type MenuTerminal,
  type NamedSpace,
  type Shortcut,
} from "./items.ts";
import type { StoreChange } from "./store-change.ts";

/** Where a space is now: the folder of its first terminal, else where it was made, and the machine it runs on. */
export type Place = { readonly folder: string; readonly machine: string | null };

/** What one look at a space's checkout gave: the toplevel and the git folder that name it, or why there is none. */
export type CheckoutAnswer =
  | { readonly kind: "read"; readonly top: string; readonly common: string }
  | { readonly kind: "refused" }
  | { readonly kind: "unreachable" };

/** What the menu knows: the store it lists, what the host holds that it draws from, and what the checkout look found. */
export type MenuModel = StoreFollow & {
  /** The id of this menu's overlay, which choosing closes. */
  readonly overlay: string;
  /** Which menu this is: "space", "workspace-move", "group-move", "group", "pane", "tab", "spaces-new", "projects", or none for the global one. */
  readonly tab: string | undefined;
  readonly target: MenuTarget;
  readonly theme: Theme;
  /** The id of the active workspace; null for Default. */
  readonly activeId: string | null;
  /** Every space Herdr lists. */
  readonly spaces: readonly NamedSpace[];
  /** The live terminals; read only for the pane menu. */
  readonly terminals: readonly MenuTerminal[];
  readonly shortcuts: readonly Shortcut[];
  /** The folder-picker request the shared state holds now, which the next request counts up from. */
  readonly folderRequest: unknown;
  /** The open-in-new-window request the shared state holds now, which the next request counts up from. */
  readonly openRequest: unknown;
  /** Whether the menu still waits for the folder of its space to look at its checkout. */
  readonly awaitingPlace: boolean;
  /** The space's checkout, once looked at. */
  readonly checkout: Checkout;
  /** The selected item's position. */
  readonly at: number;
};

/** What happens to the menu: a reading changed, an answer arrived, or a person pressed a key or chose an item. */
export type MenuMsg =
  | StoreFollowMsg
  | { readonly type: "themeRead"; readonly theme: Theme }
  | { readonly type: "activeRead"; readonly id: unknown }
  | { readonly type: "spacesRead"; readonly spaces: readonly NamedSpace[] }
  | { readonly type: "terminalsRead"; readonly terminals: readonly MenuTerminal[] }
  | { readonly type: "inTabRead"; readonly inTab: boolean }
  | { readonly type: "shortcutsRead"; readonly shortcuts: readonly Shortcut[] }
  /** The request the shared state holds now: for the folder picker, or for a window of a space's own. */
  | { readonly type: "requestRead"; readonly of: "folderRequest" | "openRequest"; readonly request: unknown }
  | { readonly type: "placeRead"; readonly place: Place | undefined }
  | { readonly type: "checkoutLooked"; readonly answer: CheckoutAnswer }
  | { readonly type: "keyPressed"; readonly key: string }
  | { readonly type: "itemChosen"; readonly index: number }
  | { readonly type: "storeSettled"; readonly store: Store }
  | { readonly type: "storeWritten"; readonly title: string; readonly error?: string | undefined }
  | { readonly type: "terminalUnplaced"; readonly terminal: string; readonly error?: string | undefined };

/** Shows a failure as a toast. */
export type NotifyErrorCommand = { readonly type: "notifyError"; readonly title: string; readonly body: string };

/** Reads the store file when the followed store holds no workspace yet, and answers with the store to use. */
export type SettleStoreCommand = { readonly type: "settleStore"; readonly store: Store };

/** Applies a change to the store file, and answers once it is written or refused; `title` heads the toast of a failure. */
export type WriteStoreCommand = {
  readonly type: "writeStore";
  readonly change: StoreChange;
  readonly title: string;
};

/** Clears a terminal's space label, and answers with the reason it could not. */
export type UnplaceTerminalCommand = { readonly type: "unplaceTerminal"; readonly terminal: string };

/** Looks at the checkout of a folder, on a machine. */
export type LookAtCheckoutCommand = {
  readonly type: "lookAtCheckout";
  readonly folder: string;
  readonly on: string | null;
};

/**
 * Closes the menu's overlay and then does what an item chose: runs a Herdr action, opens another overlay or puts a space in focus. It is one command
 * because Herdr may end the view inside the close, which would drop a command that came after it in the list.
 */
export type CloseThenCommand = {
  readonly type: "closeThen";
  /** The id of the overlay to close. */
  readonly id: string;
  /** What the item chose, done once the overlay is closed. */
  readonly action: RunCommand | OpenOverlayCommand | FocusSpaceCommand;
};

/** What the menu asks of Herdr. */
export type MenuCommand =
  | HostCommand
  | CloseThenCommand
  | NotifyErrorCommand
  | SettleStoreCommand
  | WriteStoreCommand
  | UnplaceTerminalCommand
  | LookAtCheckoutCommand;

/** The text of a props field when it is text, else undefined. */
function textField(source: unknown, key: string): string | undefined {
  if (typeof source !== "object" || source === null) return undefined;
  const value: unknown = Reflect.get(source, key);
  return typeof value === "string" ? value : undefined;
}

/**
 * The menu before any reading: which menu it is, and what it is about, come from the props the host gave it.
 *
 * @param {unknown} props - The props of the overlay: `{ role: "menu", tab, target, overlay }`.
 * @returns {readonly [MenuModel, readonly MenuCommand[]]} The starting model and no commands.
 */
export function init(props: unknown): readonly [MenuModel, readonly MenuCommand[]] {
  const target: unknown = typeof props === "object" && props !== null ? Reflect.get(props, "target") : undefined;
  const tab = textField(props, "tab");
  const id = textField(target, "id");
  return [
    {
      ...NOT_FOLLOWING,
      overlay: textField(props, "overlay") ?? "",
      tab,
      target: {
        id,
        space: textField(target, "space"),
        groupSpace: textField(target, "groupSpace"),
        pane: textField(target, "pane"),
        terminal: textField(target, "terminal"),
      },
      theme: UNREAD_THEME,
      activeId: null,
      spaces: [],
      terminals: [],
      shortcuts: [],
      folderRequest: undefined,
      openRequest: undefined,
      awaitingPlace: tab === "space" && id !== undefined,
      checkout: null,
      at: 0,
    },
    [],
  ];
}

/**
 * The items the menu lists now.
 *
 * @param {MenuModel} model - The menu's model.
 * @returns {MenuItem[]} The items, in the order they are drawn.
 */
export const itemsOf = (model: MenuModel): MenuItem[] =>
  menuItems(
    { tab: model.tab, target: model.target },
    model.checkout,
    model.store,
    model.activeId,
    model.tab === "pane" ? model.terminals : [],
    model.spaces,
  );
