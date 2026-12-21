// The group dialog as a program for the shared view loop. Its name field is a handle of the view, read through the same
// readings as the workspace dialog's (`#ui/dialog/program.ts`); a program is made for one dialog, because its readings and its
// command that moves the keyboard are about that dialog's field.
import type { Program } from "@herdr-ade/view-program";
import { nameEntrySubscriptions, type DialogReads } from "#ui/dialog/program.ts";
import { makeNameField, type NameField } from "#ui/dialog/view/name-field.ts";
import { init, type GroupDialogCommand, type GroupDialogModel, type GroupDialogMsg } from "./model.ts";
import { update } from "./update.ts";
import { view } from "./view.ts";

/** A group dialog's program, and the function its adapter runs to give the keyboard back to the field. */
export type GroupDialogProgram = {
  readonly program: Program<GroupDialogModel, GroupDialogMsg, GroupDialogCommand, NameField>;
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
  let held: NameField | undefined;
  const field = (): NameField => {
    if (held === undefined) throw new Error("the name field was read before the view started");
    return held;
  };
  const program: GroupDialogProgram["program"] = {
    init,
    update,
    view,
    handles: (cx) => {
      held = makeNameField(cx, start.name);
      return held;
    },
    subscriptions: (model) => nameEntrySubscriptions(field, reads, model),
  };
  return { program, focusName: () => held?.input.focus() };
}
