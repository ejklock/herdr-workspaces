// The overlays a menu item opens instead of running a Herdr action. Pure: it imports no Herdr.
import type { Store } from "#kernel/store.ts";
import type { OverlayRequest } from "#ui/switcher/host-commands.ts";
import type { MenuItem } from "./items.ts";

/** A menu popup of the sidebar, listing `tab` for the space. */
const popup = (tab: string, space: unknown): OverlayRequest => ({
  mod: "workspaces",
  kind: "popup",
  width: 220,
  height: 300,
  props: { role: "menu", tab, target: { id: space } },
});

/** The dialog that names a new group or renames one. */
const groupDialog = (given: Record<string, unknown>): OverlayRequest => ({
  mod: "workspaces",
  kind: "dialog",
  width: 380,
  height: 190,
  props: { role: "group-dialog", ...given },
});

/**
 * The overlay a menu item opens instead of running a command.
 *
 * @param {MenuItem} item - The item chosen.
 * @param {Store} store - The store, which holds the name a group dialog starts from.
 * @returns {OverlayRequest | undefined} The overlay to open; undefined for an item that runs a command.
 */
export function overlayFor([, command, args]: MenuItem, store: Store): OverlayRequest | undefined {
  switch (command) {
    case "workspaces.move":
      return popup("workspace-move", args["space"]);
    case "workspaces.group-move":
      return popup("group-move", args["space"]);
    case "workspaces.group-new":
      return groupDialog({ space: args["space"] });
    case "workspaces.group-rename":
      return groupDialog({ group: args["group"], name: store.groups?.find((g) => g.id === args["group"])?.name });
    case "worktree":
      return {
        mod: "worktree",
        kind: "dialog",
        ...(args["action"] === "open" ? { width: 560, height: 480 } : { width: 440, height: 260 }),
        props: { ...args },
      };
    default:
      return undefined;
  }
}
