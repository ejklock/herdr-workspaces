// What the workspace dialog and the group dialog share: a name typed in a field, the theme it is drawn in, a write in flight and
// the overlay each closes. The field itself is a handle of the view; each thing it does reaches the model as a message of its own.
// Pure: no Herdr, no kit.
import type { CloseOverlayCommand } from "#ui/switcher/host-commands.ts";
import { UNREAD_THEME, type Theme } from "#ui/switcher/workspace-look.ts";
import type { StoreRefusedMsg } from "./store-change.ts";

/** What a dialog with a name field knows. */
export type NameEntry = {
  /** The id of this dialog's overlay, which the dialog closes. */
  readonly overlay: string;
  readonly theme: Theme;
  /** The text in the field. */
  readonly name: string;
  /** Why the last write was refused; none while the name changes. */
  readonly error: string | undefined;
  /** Whether a write is in flight; the dialog stays open until it settles. */
  readonly saving: boolean;
  /** Whether the field holds the keyboard. */
  readonly nameFocused: boolean;
  /** Whether the field has still to take the keyboard once more, after the overlay is up. */
  readonly refocusPending: boolean;
};

/** The messages of a name field that every dialog answers alike: what the field did, and what a person did around it. */
export type NameEntryMsg =
  | { readonly type: "themeRead"; readonly theme: Theme }
  | { readonly type: "nameChanged"; readonly text: string }
  | { readonly type: "nameFocused"; readonly focused: boolean }
  | { readonly type: "refocusDue" }
  | { readonly type: "cancelRequested" }
  | StoreRefusedMsg;

/** Enter was pressed in the field; each dialog answers it by saving what it holds. */
export type NameSubmittedMsg = { readonly type: "nameSubmitted" };

/** Gives the keyboard to the field. */
export type FocusNameCommand = { readonly type: "focusName" };

/** What a name field asks of Herdr. */
export type NameEntryCommand = CloseOverlayCommand | FocusNameCommand;

/** How long after the dialog starts the field takes the keyboard once more, in milliseconds. */
export const REFOCUS_MS = 600;

/**
 * The dialog before anything happened in the field: the overlay id comes from the props the host gave it.
 *
 * @param {unknown} props - The props of the overlay.
 * @param {string} name - The text the field starts with.
 * @returns {NameEntry} The starting state.
 */
export function startingEntry(props: unknown, name: string): NameEntry {
  const overlay = typeof props === "object" && props !== null && "overlay" in props ? props.overlay : undefined;
  return {
    overlay: typeof overlay === "string" ? overlay : "",
    theme: UNREAD_THEME,
    name,
    error: undefined,
    saving: false,
    nameFocused: true,
    refocusPending: true,
  };
}

/**
 * What a message of the name field does to a dialog's model. Each change of the text takes the text and clears the reason
 * shown, a refused write shows its reason, and Esc closes the dialog unless a write is in flight, because Herdr cancels an
 * overlay's unfinished tasks once it closes.
 *
 * @param {Model} model - The dialog's model.
 * @param {NameEntryMsg} msg - The message.
 * @returns {readonly [Model, readonly NameEntryCommand[]]} The model, the same object when nothing changed, and the commands.
 */
export function followNameEntry<Model extends NameEntry>(
  model: Model,
  msg: NameEntryMsg,
): readonly [Model, readonly NameEntryCommand[]] {
  switch (msg.type) {
    case "themeRead":
      return [{ ...model, theme: msg.theme }, []];
    case "nameChanged":
      return [{ ...model, name: msg.text, error: undefined }, []];
    case "nameFocused":
      return msg.focused === model.nameFocused ? [model, []] : [{ ...model, nameFocused: msg.focused }, []];
    case "refocusDue":
      return [{ ...model, refocusPending: false }, [{ type: "focusName" }]];
    case "cancelRequested":
      return [model, model.saving ? [] : [{ type: "closeOverlay", id: model.overlay }]];
    case "storeRefused":
      return [{ ...model, saving: false, error: msg.error }, []];
  }
}

/**
 * Whether a message is one the name field answers.
 *
 * @param {{ type: string }} msg - The message.
 * @returns {boolean} True for the messages of `NameEntryMsg`.
 */
export const isNameEntryMsg = (msg: { readonly type: string }): msg is NameEntryMsg =>
  msg.type === "themeRead" ||
  msg.type === "nameChanged" ||
  msg.type === "nameFocused" ||
  msg.type === "refocusDue" ||
  msg.type === "cancelRequested" ||
  msg.type === "storeRefused";
