// Workspaces: one mod, a role per block. The layout and the overlays give each copy
// props { role }:
//   spaces    the sidebar's spaces list, filtered by the active workspace
//   agents    the sidebar's agents list, filtered by the active workspace, and its sort popup
//   chrome    the brand row, (header: true) the workspace chip with the view icons, and (footer: true) Settings and Add machine
//   status    the status bar
//   menu      a popup menu: a space's right-click menu, and the workspace list to move it to
//   switcher  the popup that picks, creates and edits workspaces
//   dialog    the create, edit and delete dialog
//   group-dialog  the dialog that names a new group or renames one
//   folder-chooser  the dialog that lists a remote machine's folders and makes a space in the one chosen

import { View, div } from "gpui-kit";
import { props } from "herdr";
import Spaces from "#mods/workspaces/roles/spaces.ts";
import Agents from "#mods/workspaces/roles/agents.ts";
import Chrome from "#mods/workspaces/roles/chrome.ts";
import Status from "#mods/workspaces/roles/status.ts";
import Menu from "#mods/workspaces/roles/menu.ts";
import Switcher from "#mods/workspaces/roles/switcher.ts";
import Dialog from "#mods/workspaces/roles/dialog.ts";
import GroupDialog from "#mods/workspaces/roles/group-dialog.ts";
import FolderChooser from "#mods/workspaces/roles/folder-chooser.ts";

const ROLES = {
  spaces: Spaces,
  agents: Agents,
  chrome: Chrome,
  status: Status,
  menu: Menu,
  switcher: Switcher,
  dialog: Dialog,
  "group-dialog": GroupDialog,
  "folder-chooser": FolderChooser,
};

export default class Workspaces extends View {
  init(p, cx) {
    const pr = props() ?? p ?? {};
    const Role = ROLES[pr.role];
    this.role = Role ? new Role() : null;
    this.role?.init?.(pr, cx);
  }

  render(cx) {
    if (!this.role) return div().child(`workspaces: no role "${props()?.role}"`);
    return this.role.render(cx);
  }

  async close(cx) {
    await this.role?.close?.(cx);
  }
}
