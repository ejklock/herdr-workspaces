// The group dialog as a program for the shared view loop. Its name field is a handle of the view, heard through the same
// subscription as the workspace dialog's (`#ui/name-dialog/index.ts`); a program is made for one dialog, because its subscription
// and its command that moves the keyboard are about that dialog's field.
import type { Program } from "@herdr-ade/view-program";
import { nameEntrySubscriptions, type DialogReads } from "#ui/name-dialog/index.ts";
import { makeFieldHandles, type FieldHandles } from "#ui/field/view/handles.ts";
import { init, type GroupDialogCommand, type GroupDialogModel, type GroupDialogMsg } from "./model.ts";
import { update } from "./update.ts";
import { view } from "./view.ts";

/** A group dialog's program, and the function its adapter runs to give the keyboard back to the field. */
export type GroupDialogProgram = {
  readonly program: Program<GroupDialogModel, GroupDialogMsg, GroupDialogCommand, FieldHandles>;
  readonly focusName: () => void;
};

/**
 * The program of one group dialog.
 *
 * @param {unknown} props - The props the host gave the overlay; the field starts with the name they hold.
 * @param {DialogReads} reads - What its readings read from Herdr.
 * @returns {GroupDialogProgram} The program to mount, and what moves its field's keyboard.
 */
export function groupDialogProgram(props: unknown, reads: DialogReads): GroupDialogProgram {
  const [start] = init(props);
  let held: FieldHandles | undefined;
  const program: GroupDialogProgram["program"] = {
    init,
    update,
    view,
    handles: (cx) => {
      held = makeFieldHandles(cx, start.name);
      return held;
    },
    subscriptions: (model) => nameEntrySubscriptions(() => held?.field, reads, model),
  };
  return { program, focusName: () => held?.field.focus() };
}
