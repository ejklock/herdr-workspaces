// The workspace dialog as a program for the shared view loop. Its name field is a handle of the view, heard through the
// subscription it shares with the group dialog (`#ui/name-dialog/index.ts`); a program is made for one dialog, because its
// subscription and its command that moves the keyboard are about that dialog's field.
import type { Program } from "@herdr-ade/view-program";
import { makeFieldHandles, type FieldHandles } from "#ui/field/view/handles.ts";
import { nameEntrySubscriptions, type DialogReads } from "#ui/name-dialog/index.ts";
import { init, type DialogCommand, type DialogModel, type DialogMsg } from "./model.ts";
import { update } from "./update.ts";
import { view } from "./view.ts";

/** A dialog's program, and the function its adapter runs to give the keyboard back to the field. */
export type DialogProgram = {
  readonly program: Program<DialogModel, DialogMsg, DialogCommand, FieldHandles>;
  readonly focusName: () => void;
};

/**
 * The program of one workspace dialog.
 *
 * @param {unknown} props - The props the host gave the overlay; the field starts with the name they hold.
 * @param {DialogReads} reads - What its readings read from Herdr.
 * @returns {DialogProgram} The program to mount, and what moves its field's keyboard.
 */
export function dialogProgram(props: unknown, reads: DialogReads): DialogProgram {
  const [start] = init(props);
  let held: FieldHandles | undefined;
  const program: DialogProgram["program"] = {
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
