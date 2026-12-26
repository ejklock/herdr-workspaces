// What a message does to the menu's model, and the commands it asks for. Pure: no Herdr, no kit.
import { FOLDER_SPACE_REQUEST_KEY } from "#kernel/new-space.ts";
import type { Store } from "#kernel/store.ts";
import { nextWindowRequestSeq } from "#kernel/window.ts";
import type { CloseThenCommand } from "#ui/switcher/host-commands.ts";
import { OPEN_REQUEST_KEY } from "#ui/switcher/keys.ts";
import { newSpaceCommand } from "#ui/switcher/new-space.ts";
import { followStore, isStoreFollowMsg } from "#ui/switcher/store-follow.ts";
import {
  FOCUS_SPACE,
  NEW_SPACE_FROM_FOLDER,
  OPEN_WINDOW,
  type Checkout,
  type ItemArgs,
  type MenuItem,
} from "./items.ts";
import { itemsOf, type CheckoutAnswer, type MenuCommand, type MenuModel, type MenuMsg, type Place } from "./model.ts";
import { overlayFor } from "./overlays.ts";
import type { StoreChange } from "./store-change.ts";

type Step = readonly [MenuModel, readonly MenuCommand[]];

const MOVE_TITLE = "Could not move the space";
const DELETE_GROUP_TITLE = "Could not delete the group";
const UNPLACE_TITLE = "Could not remove the terminal from its space";

/** The text an item's argument holds, or undefined when it holds none. */
function argText(args: ItemArgs, key: string): string | undefined {
  const value = args[key];
  return typeof value === "string" ? value : undefined;
}

/** The checkout a look gave: a repo's own when its git folder is the toplevel's own, else a linked worktree; none when git refused. */
function checkoutOf(answer: CheckoutAnswer): Checkout {
  if (answer.kind !== "read") return null;
  return answer.common.trim() === `${answer.top.trim()}/.git` ? "main" : "linked";
}

/** The store change an item makes, with the title of the toast that shows its failure; undefined for an item that makes none. */
function storeChangeOf(
  model: MenuModel,
  [, command, args]: MenuItem,
): { readonly change: StoreChange; readonly title: string } | undefined {
  const space = argText(args, "space");
  switch (command) {
    case "workspaces.assign":
      return space === undefined
        ? undefined
        : { change: { kind: "assign", space, workspace: argText(args, "workspace") }, title: MOVE_TITLE };
    case "workspaces.group":
      return space === undefined
        ? undefined
        : {
            change: {
              kind: "group",
              space,
              group: argText(args, "group"),
              active: model.activeId,
              spaces: model.spaces,
            },
            title: MOVE_TITLE,
          };
    case "workspaces.group-delete": {
      const group = argText(args, "group");
      return group === undefined ? undefined : { change: { kind: "deleteGroup", group }, title: DELETE_GROUP_TITLE };
    }
    default:
      return undefined;
  }
}

/** Closes the menu's overlay, after whatever came before it in the same list of commands. */
const closing = (model: MenuModel): MenuCommand => ({ type: "closeOverlay", id: model.overlay });

/** Closes the menu's overlay and then does `action`, as one command. */
const closingThen = (model: MenuModel, action: CloseThenCommand["action"]): MenuCommand => ({
  type: "closeThen",
  id: model.overlay,
  action,
});

/**
 * The request an item leaves in shared state for a block that stays, since Herdr cancels a closed popup's tasks: the folder
 * picker for the Spaces block, and the open of a window for the header.
 */
function requestOf(model: MenuModel, command: string, args: ItemArgs): MenuCommand | undefined {
  if (command === NEW_SPACE_FROM_FOLDER) {
    const value = { seq: nextWindowRequestSeq(model.folderRequest) };
    return { type: "setShared", key: FOLDER_SPACE_REQUEST_KEY, value };
  }
  if (command !== OPEN_WINDOW) return undefined;
  const value = { id: model.activeId, space: argText(args, "space"), seq: nextWindowRequestSeq(model.openRequest) };
  return { type: "setShared", key: OPEN_REQUEST_KEY, value };
}

/**
 * What choosing an item does. A change of the store, and the removal of a terminal's label, keep the menu open until they
 * settle, because Herdr cancels an overlay's unfinished tasks once it closes; every other item closes the menu and then acts, in one command.
 *
 * @param {MenuModel} model - The menu's model.
 * @param {number} index - The position of the item chosen.
 * @returns {Step} The model and the commands.
 */
function choose(model: MenuModel, index: number): Step {
  const item = itemsOf(model)[index];
  if (item === undefined) return [model, []];
  const [, command, args] = item;
  if (command === "space.new") return [model, [{ type: "settleStore", store: model.store }]];
  const request = requestOf(model, command, args);
  if (request !== undefined) return [model, [request, closing(model)]];
  if (command === FOCUS_SPACE) {
    const space = argText(args, "space");
    return [model, space === undefined ? [] : [closingThen(model, { type: "focusSpace", space })]];
  }
  if (command === "workspaces.unplace") {
    const terminal = argText(args, "terminal");
    return terminal === undefined ? [model, []] : [model, [{ type: "unplaceTerminal", terminal }]];
  }
  const write = storeChangeOf(model, item);
  if (write !== undefined) return [model, [{ type: "writeStore", ...write }]];
  const spec = overlayFor(item, model.store);
  return [
    model,
    [closingThen(model, spec === undefined ? { type: "run", name: command, args } : { type: "openOverlay", spec })],
  ];
}

/**
 * What a key does: Down and Up move the selection and wrap, Enter chooses the selected item, Escape closes the menu.
 *
 * @param {MenuModel} model - The menu's model.
 * @param {string} key - The key pressed.
 * @returns {Step} The model and the commands.
 */
function press(model: MenuModel, key: string): Step {
  const count = itemsOf(model).length;
  switch (key) {
    case "down":
      return count === 0 ? [model, []] : [{ ...model, at: (model.at + 1) % count }, []];
    case "up":
      return count === 0 ? [model, []] : [{ ...model, at: (model.at + count - 1) % count }, []];
    case "enter":
      return choose(model, model.at);
    case "escape":
      return [model, [closing(model)]];
    default:
      return [model, []];
  }
}

/**
 * The commands that end a command which may have failed: its toast when it did, then the close.
 *
 * @param {MenuModel} model - The menu's model.
 * @param {string} title - The toast's title.
 * @param {string | undefined} error - Why it failed; none when it did not.
 * @returns {Step} The model and the commands.
 */
function settled(model: MenuModel, title: string, error: string | undefined): Step {
  const toast: MenuCommand[] = error === undefined ? [] : [{ type: "notifyError", title, body: error }];
  return [model, [...toast, closing(model)]];
}

/**
 * A terminal whose space label is gone leaves its pane, still running, and the menu closes. The label goes first: Herdr
 * puts a terminal that has a space label and no pane into a pane of that space. A label that could not be cleared leaves the
 * terminal where it is, with a toast.
 *
 * @param {MenuModel} model - The menu's model.
 * @param {string} terminal - The terminal.
 * @param {string | undefined} error - Why its label could not be cleared; undefined when it was.
 * @returns {Step} The model and the commands.
 */
function unplaced(model: MenuModel, terminal: string, error: string | undefined): Step {
  if (error !== undefined) return settled(model, UNPLACE_TITLE, error);
  return [model, [closingThen(model, { type: "run", name: "terminal.park", args: { terminal } })]];
}

/**
 * The model after a reading of the host changed, or undefined when the message is not a reading.
 *
 * @param {MenuModel} model - The menu's model.
 * @param {MenuMsg} msg - The message.
 * @returns {MenuModel | undefined} The model holding the value read.
 */
function withReading(model: MenuModel, msg: MenuMsg): MenuModel | undefined {
  switch (msg.type) {
    case "themeRead":
      return { ...model, theme: msg.theme };
    case "activeRead":
      return { ...model, activeId: typeof msg.id === "string" ? msg.id : null };
    case "spacesRead":
      return { ...model, spaces: msg.spaces };
    case "terminalsRead":
      return { ...model, terminals: msg.terminals };
    case "inTabRead":
      return { ...model, target: { ...model.target, inTab: msg.inTab } };
    case "shortcutsRead":
      return { ...model, shortcuts: msg.shortcuts };
    case "requestRead":
      return { ...model, [msg.of]: msg.request };
    default:
      return undefined;
  }
}

/**
 * The checkout is looked at once, in the first folder the host gives; a later change of the folder does not look again.
 *
 * @param {MenuModel} model - The menu's model.
 * @param {Place | undefined} place - Where the space is now; none while the host gives no folder.
 * @returns {Step} The model and the look to make.
 */
function lookedAt(model: MenuModel, place: Place | undefined): Step {
  if (!model.awaitingPlace || place === undefined) return [model, []];
  return [{ ...model, awaitingPlace: false }, [{ type: "lookAtCheckout", folder: place.folder, on: place.machine }]];
}

/**
 * Makes the new space once the store is read: on the active workspace's core, or in the dialog that edits the workspace when it
 * names none. The overlay closes only now, because Herdr cancels an overlay's unfinished tasks once it closes.
 *
 * @param {MenuModel} model - The menu's model.
 * @param {Store} store - The store the settle gave.
 * @returns {Step} The model and the commands.
 */
function newSpace(model: MenuModel, store: Store): Step {
  return [model, [closingThen(model, newSpaceCommand(store, model.activeId))]];
}

/**
 * What a message does when it reports something the host or the store gave: a reading, a follow of the store, the folder of the
 * space, or the answer of the checkout look. Undefined when the message is a person's key or choice or the answer of a change.
 *
 * @param {MenuModel} model - The menu's model.
 * @param {MenuMsg} msg - The message.
 * @returns {Step | undefined} The model and the commands.
 */
function observe(model: MenuModel, msg: MenuMsg): Step | undefined {
  if (isStoreFollowMsg(msg)) return followStore(model, msg);
  const read = withReading(model, msg);
  if (read !== undefined) return [read, []];
  switch (msg.type) {
    case "placeRead":
      return lookedAt(model, msg.place);
    case "checkoutLooked":
      return [{ ...model, checkout: checkoutOf(msg.answer) }, []];
    default:
      return undefined;
  }
}

/**
 * The model after one message and the commands it asks for.
 *
 * @param {MenuModel} model - The menu's model.
 * @param {MenuMsg} msg - The message.
 * @returns {Step} The model, the same object when nothing changed, and the commands.
 */
export function update(model: MenuModel, msg: MenuMsg): Step {
  const observed = observe(model, msg);
  if (observed !== undefined) return observed;
  switch (msg.type) {
    case "keyPressed":
      return press(model, msg.key);
    case "itemChosen":
      return choose(model, msg.index);
    case "storeSettled":
      return newSpace(model, msg.store);
    case "storeWritten":
      return settled(model, msg.title, msg.error);
    case "terminalUnplaced":
      return unplaced(model, msg.terminal, msg.error);
    default:
      return [model, []];
  }
}
