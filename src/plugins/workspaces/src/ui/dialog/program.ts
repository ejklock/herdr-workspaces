// The workspace dialog as a program for the shared view loop. Its name field is a handle of the view; the loop reads from it
// what the field's events leave (the text, the keyboard, the Enter presses), as readings, and the theme from Herdr. A dialog's
// program is made for one dialog, because its readings and its command that moves the keyboard are about that dialog's field.
import { reading, type Program, type Sub } from "@herdr-ade/view-program";
import type { Theme } from "#ui/switcher/workspace-look.ts";
import { init, type DialogCommand, type DialogModel, type DialogMsg } from "./model.ts";
import { REFOCUS_MS, type NameEntry, type NameEntryMsg, type SubmitsReadMsg } from "./name-entry.ts";
import { update } from "./update.ts";
import { view } from "./view.ts";
import { makeNameField, type NameField } from "./view/name-field.ts";

/** The values a dialog reads from Herdr, each a plain value. */
export type DialogReads = {
  readonly theme: () => Theme;
};

/**
 * The readings every dialog with a name field wants: the theme, the field's text and its Enter presses, and, until it is done,
 * the wait after which the field takes the keyboard once more. The text is read before the presses, so an Enter acts on what
 * was typed with it.
 *
 * @param {() => NameField} field - Gives the dialog's field, which exists from the start of the view.
 * @param {DialogReads} reads - What the readings read from Herdr.
 * @param {NameEntry} model - The dialog's model.
 * @returns {readonly Sub<NameEntryMsg | SubmitsReadMsg>[]} The subscriptions wanted for this model.
 */
export function nameEntrySubscriptions(
  field: () => NameField,
  reads: DialogReads,
  model: NameEntry,
): readonly Sub<NameEntryMsg | SubmitsReadMsg>[] {
  const subs: Sub<NameEntryMsg | SubmitsReadMsg>[] = [
    reading("theme", reads.theme, (theme): NameEntryMsg => ({ type: "themeRead", theme })),
    reading(
      "name",
      () => field().input.value(),
      (text): NameEntryMsg => ({ type: "nameRead", text }),
    ),
    reading(
      "submits",
      () => field().seen.submits,
      (count): SubmitsReadMsg => ({ type: "submitsRead", count }),
    ),
  ];
  if (model.refocusPending) {
    subs.push({ key: "refocus", kind: "tick", ms: REFOCUS_MS, toMsg: (): NameEntryMsg => ({ type: "refocusDue" }) });
  }
  return subs;
}

/** A dialog's program, and the function its adapter runs to give the keyboard back to the field. */
export type DialogProgram = {
  readonly program: Program<DialogModel, DialogMsg, DialogCommand, NameField>;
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
  let held: NameField | undefined;
  const field = (): NameField => {
    if (held === undefined) throw new Error("the name field was read before the view started");
    return held;
  };
  const program: DialogProgram["program"] = {
    init,
    update,
    view,
    handles: (cx) => {
      held = makeNameField(cx, start.name);
      return held;
    },
    subscriptions: (model) => [
      ...nameEntrySubscriptions(field, reads, model),
      reading(
        "name-focus",
        () => field().seen.focused,
        (focused): DialogMsg => ({ type: "nameFocusRead", focused }),
      ),
    ],
  };
  return { program, focusName: () => held?.input.focus() };
}
