// The workspace dialog as a program for the shared view loop. Its name field is a handle of the view; the loop hears each
// event of the field (a change of the text, Enter, the keyboard arriving or leaving) as a message of its own, and reads the
// theme from Herdr. A dialog's program is made for one dialog, because its subscription and its command that moves the
// keyboard are about that dialog's field.
import { reading, type Program, type Sub } from "@herdr-ade/view-program";
import { fieldSource, type TextField } from "#ui/field/index.ts";
import { makeFieldHandles, type FieldHandles } from "#ui/field/view/handles.ts";
import type { Theme } from "#ui/switcher/workspace-look.ts";
import { init, type DialogCommand, type DialogModel, type DialogMsg } from "./model.ts";
import { REFOCUS_MS, type NameEntry, type NameEntryMsg, type NameSubmittedMsg } from "./name-entry.ts";
import { update } from "./update.ts";
import { view } from "./view.ts";

/** The values a dialog reads from Herdr, each a plain value. */
export type DialogReads = {
  readonly theme: () => Theme;
};

/**
 * The subscriptions every dialog with a name field wants: the theme, the field's events, and, until it is done, the wait after
 * which the field takes the keyboard once more. The field's events arrive in the order they happen, so an Enter acts on the
 * text typed before it.
 *
 * @param {() => TextField | undefined} field - Gives the dialog's field, once the view made it.
 * @param {DialogReads} reads - What the readings read from Herdr.
 * @param {NameEntry} model - The dialog's model.
 * @returns {readonly Sub<NameEntryMsg | NameSubmittedMsg>[]} The subscriptions wanted for this model.
 */
export function nameEntrySubscriptions(
  field: () => TextField | undefined,
  reads: DialogReads,
  model: NameEntry,
): readonly Sub<NameEntryMsg | NameSubmittedMsg>[] {
  const subs: Sub<NameEntryMsg | NameSubmittedMsg>[] = [
    reading("theme", reads.theme, (theme): NameEntryMsg => ({ type: "themeRead", theme })),
    fieldSource<NameEntryMsg | NameSubmittedMsg>("name", field, {
      changed: (text) => ({ type: "nameChanged", text }),
      submitted: () => ({ type: "nameSubmitted" }),
      focused: (focused) => ({ type: "nameFocused", focused }),
    }),
  ];
  if (model.refocusPending) {
    subs.push({ key: "refocus", kind: "tick", ms: REFOCUS_MS, toMsg: (): NameEntryMsg => ({ type: "refocusDue" }) });
  }
  return subs;
}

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
