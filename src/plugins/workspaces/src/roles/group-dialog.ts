// The group dialog role: the dialog that names a new group or renames one, as a program on the shared view loop. This is where
// the program meets Herdr: its theme reads from Herdr's functions, and its commands run through the host interpreter; the write
// of a change to the store file is the store-file adapter's.
import { theme } from "herdr";
import { programDelegate, startProgram, type Adapters } from "@herdr-ade/view-program";
import { roleWarning } from "#adapters/host.ts";
import { failTheTask, hostAdapters } from "#adapters/host-adapters.ts";
import { changeStoreForDialog } from "#adapters/store-file.ts";
import { groupDialogProgram } from "#ui/group-dialog/index.ts";
import type { GroupDialogCommand, GroupDialogMsg } from "#ui/group-dialog/index.ts";
import type { DialogReads } from "#ui/name-dialog/index.ts";
import type { Theme } from "#ui/switcher/workspace-look.ts";

const reads: DialogReads = { theme: () => theme() as Theme };

export default programDelegate("the group dialog", (props, cx) => {
  const dialog = groupDialogProgram(props, reads);
  const adapters: Adapters<GroupDialogCommand, GroupDialogMsg> = {
    closeOverlay: hostAdapters.closeOverlay,
    changeStore: changeStoreForDialog,
    focusName: dialog.focusName,
  };
  return startProgram(
    dialog.program,
    { adapters, commandFailed: failTheTask, warn: roleWarning("group-dialog") },
    props,
    cx,
  );
});
