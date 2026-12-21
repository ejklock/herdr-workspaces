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
import Spaces from "#roles/spaces.ts";
import Agents from "#roles/agents.ts";
import Chrome from "#roles/chrome.ts";
import Status from "#roles/status.ts";
import Menu from "#roles/menu.ts";
import Switcher from "#roles/switcher.ts";
import Dialog from "#roles/dialog.ts";
import GroupDialog from "#roles/group-dialog.ts";
import FolderChooser from "#roles/folder-chooser.ts";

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
