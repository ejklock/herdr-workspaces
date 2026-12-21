// The group dialog's model, its messages and its starting state. Pure: no Herdr, no kit.
import {
  startingEntry,
  type NameEntry,
  type NameEntryCommand,
  type NameEntryMsg,
  type NameSubmittedMsg,
} from "#ui/dialog/name-entry.ts";
import type { ChangeStoreCommand, StoreWrittenMsg } from "#ui/dialog/store-change.ts";

/** What the dialog knows: the group it renames, or the space it makes a group for, beside the name being typed. */
export type GroupDialogModel = NameEntry & {
  /** The group being renamed; none while a new group is made. */
  readonly group: string | undefined;
  /** The space a new group is made for, which is put in it; none for a group made alone. */
  readonly space: string | undefined;
};

/** What happens to the dialog: the theme was read, the name field did something, or a person chose something. */
export type GroupDialogMsg = NameEntryMsg | NameSubmittedMsg | StoreWrittenMsg | { readonly type: "saveRequested" };

/** What the dialog asks of Herdr. */
export type GroupDialogCommand = NameEntryCommand | ChangeStoreCommand;

const textOf = (value: unknown): string | undefined => (typeof value === "string" ? value : undefined);

/**
 * The dialog before anything happened in it. It renames the group the props name, and otherwise makes a group, with the space they name
 * in it; a prop that is not text is ignored.
 *
 * @param {unknown} props - The props of the overlay: `{ role: "group-dialog", overlay, group?, name?, space? }`.
 * @returns {readonly [GroupDialogModel, readonly GroupDialogCommand[]]} The starting model and no commands.
 */
export function init(props: unknown): readonly [GroupDialogModel, readonly GroupDialogCommand[]] {
  const given: Record<string, unknown> = typeof props === "object" && props !== null ? { ...props } : {};
  return [
    {
      ...startingEntry(props, textOf(given["name"]) ?? ""),
      group: textOf(given["group"]),
      space: textOf(given["space"]),
    },
    [],
  ];
}
