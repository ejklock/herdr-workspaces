// What the workspace dialog and the group dialog share of their programs: the subscriptions of a name field. The field is a handle
// of the view; the loop hears each event of it (a change of the text, Enter, the keyboard arriving or leaving) as a message of
// its own, and reads the theme from Herdr.
import { reading, type Sub } from "@herdr-ade/view-program";
import { fieldSource, type TextField } from "#ui/field/index.ts";
import type { Theme } from "#ui/switcher/workspace-look.ts";
import { REFOCUS_MS, type NameEntry, type NameEntryMsg, type NameSubmittedMsg } from "./name-entry.ts";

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
