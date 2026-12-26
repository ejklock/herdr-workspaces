// Workspaces: one mod, a role per block. The layout and the overlays give each copy
// props { role }:
//   spaces    the sidebar's spaces list, filtered by the active workspace
//   agents    the sidebar's agents list, filtered by the active workspace, (focus: true) the list of the project in focus, and its sort popup
//   chrome    the brand row, (header: true) the workspace chip with the view icons, and (footer: true) Settings and Add machine
//   status    the status bar
//   menu      a popup menu: a space's right-click menu, the workspace list to move it to, and a terminal's right-click
//             menu, which Herdr opens with no role (the layout's terminal_menu)
//   switcher  the popup that picks, creates and edits workspaces
//   dialog    the create, edit and delete dialog
//   group-dialog  the dialog that names a new group or renames one
//   folder-chooser  the dialog that lists a remote machine's folders and makes a space in the one chosen
//   projects  the popup that lists the projects the focus can move to

import { View, div } from "gpui-kit";
import type { AsyncContext, Context, Element, Entity } from "gpui-kit";
import { props } from "herdr";
import type { Delegate } from "@herdr-ade/view-program";
import Spaces from "#roles/spaces.ts";
import Agents from "#roles/agents.ts";
import Chrome from "#roles/chrome.ts";
import Status from "#roles/status.ts";
import Menu from "#roles/menu.ts";
import Switcher from "#roles/switcher.ts";
import Dialog from "#roles/dialog.ts";
import GroupDialog from "#roles/group-dialog.ts";
import Projects from "#roles/projects.ts";
import FolderChooser from "#roles/folder-chooser.ts";

/** The role of each name the layout and the overlays give in `props.role`: a delegate, never a view, the entry hands its life to. */
const ROLES: Readonly<Record<string, new () => Delegate>> = {
  spaces: Spaces,
  agents: Agents,
  chrome: Chrome,
  status: Status,
  menu: Menu,
  switcher: Switcher,
  dialog: Dialog,
  "group-dialog": GroupDialog,
  "folder-chooser": FolderChooser,
  projects: Projects,
};

/**
 * The role a copy's props ask for. Herdr opens the layout's `terminal_menu` with a menu's `tab` and `target` and no role.
 *
 * @param {Record<string, unknown>} given - The props of the copy.
 * @returns {unknown} The role's name, or whatever the props hold in its place.
 */
const roleOf = (given: Record<string, unknown>): unknown =>
  given["role"] ?? (given["tab"] === "pane" ? "menu" : undefined);

export default class Workspaces extends View {
  #role: Delegate | null = null;

  /** Starts the role the host's props name, or the one named by the argument when the host gives none. */
  override init(given: Record<string, unknown> | undefined, cx: AsyncContext): void {
    const pr: Record<string, unknown> = props() ?? given ?? {};
    const name = roleOf(pr);
    const Role = typeof name === "string" && Object.hasOwn(ROLES, name) ? ROLES[name] : undefined;
    this.#role = Role ? new Role() : null;
    this.#role?.init?.(pr, cx);
  }

  render(cx: Context): Element | Entity | string {
    if (!this.#role) return div().child(`workspaces: no role "${props()?.role}"`);
    return this.#role.render(cx);
  }

  override async close(cx: AsyncContext): Promise<void> {
    await this.#role?.close?.(cx);
  }
}
