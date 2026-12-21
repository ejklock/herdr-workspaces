// The group dialog role: the dialog that names a new group or renames one, as a program on the shared view loop. This is where
// the program meets Herdr: its theme reads from Herdr's functions, and its commands run through the host interpreter; the write
// of a change to the store file is the store-file adapter's.
import { View, type AsyncContext, type Context, type Element, type Entity } from "gpui-kit";
import { theme } from "herdr";
import { mount, type Adapters, type MountedView } from "@herdr-ade/view-program";
import { roleWarning, startWarningLog } from "#adapters/host.ts";
import { failTheTask, hostAdapters } from "#adapters/host-adapters.ts";
import { changeStoreForDialog } from "#adapters/store-file.ts";
import { groupDialogProgram } from "#ui/group-dialog/index.ts";
import type { GroupDialogCommand, GroupDialogMsg } from "#ui/group-dialog/index.ts";
import type { DialogReads } from "#ui/name-dialog/index.ts";
import type { Theme } from "#ui/switcher/workspace-look.ts";

const reads: DialogReads = { theme: () => theme() as Theme };

export default class GroupDialog extends View {
  #mounted: InstanceType<MountedView> | undefined;

  override init(props: Record<string, unknown> | undefined, cx: AsyncContext): void {
    const dialog = groupDialogProgram(props, reads);
    const adapters: Adapters<GroupDialogCommand, GroupDialogMsg> = {
      closeOverlay: hostAdapters.closeOverlay,
      changeStore: changeStoreForDialog,
      focusName: dialog.focusName,
    };
    const Mounted = mount(View, dialog.program, {
      adapters,
      commandFailed: failTheTask,
      warn: roleWarning("group-dialog"),
      started: startWarningLog,
    });
    this.#mounted = new Mounted();
    this.#mounted.init(props, cx);
  }

  render(cx: Context): Element | Entity | string {
    if (this.#mounted === undefined) throw new Error("the group dialog was drawn before the host started it");
    return this.#mounted.render(cx);
  }

  override close(cx: AsyncContext): void {
    this.#mounted?.close(cx);
  }
}
