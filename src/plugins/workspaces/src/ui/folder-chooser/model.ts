// The remote folder chooser's model, its messages, its commands and its starting state. Pure: no Herdr, no kit.
import type { FolderRow } from "#kernel/folders.ts";
import type { CloseOverlayCommand, RunCommand } from "#ui/switcher/host-commands.ts";

/** The theme's named colors, as the host gives them. */
export type Theme = Readonly<Record<string, string>>;

/** What the field holds and the chooser lists when it opens. */
export const START_FOLDER = "~";

/** How long a listing may wait for the machine before the chooser says the machine did not answer, in milliseconds. */
export const LIST_TIMEOUT_MS = 10000;

/** How long after opening the field takes the keyboard once more, in milliseconds. */
export const REFOCUS_MS = 600;

/** What the chooser knows: the machine and the space it makes, the last listing, the path field's text and what is pending. */
export type FolderChooserModel = {
  /** The id of this dialog's overlay, which choosing and cancelling close. */
  readonly overlay: string;
  /** The machine whose folders are listed. */
  readonly machine: string;
  /** What `space.new` is given besides the folder. */
  readonly create: Readonly<Record<string, unknown>>;
  readonly theme: Theme;
  /** The folder the last successful listing resolved; none before the first one. */
  readonly folder: string | undefined;
  readonly rows: readonly FolderRow[];
  /** How many child folders the last listing left out. */
  readonly more: number;
  /** Whether the dot folders are listed too. */
  readonly hidden: boolean;
  /** Whether a listing was asked and has neither answered nor been replaced. */
  readonly pending: boolean;
  /** Why the last listing failed; none when it succeeded. */
  readonly message: string | undefined;
  /** The index of the selected row in `entries`; -1 for none. */
  readonly at: number;
  /** The number of the newest listing asked; an answer for another number is ignored. */
  readonly request: number;
  /** The path the newest listing was asked for. */
  readonly requested: string;
  /** Whether the space is being made, so a second click makes nothing. */
  readonly made: boolean;
  /** What the path field holds. */
  readonly text: string;
  /** Whether the path field has the keyboard. */
  readonly fieldFocused: boolean;
  /** Whether the field is still to take the keyboard once more after opening. */
  readonly refocusing: boolean;
};

/** What happens to the chooser: a reading changed, the field was used, a listing answered, or a person chose something. */
export type FolderChooserMsg =
  | { readonly type: "themeRead"; readonly theme: Theme }
  | { readonly type: "typed"; readonly text: string }
  | { readonly type: "submitted" }
  | { readonly type: "fieldFocusChanged"; readonly focused: boolean }
  | { readonly type: "listed"; readonly request: number; readonly outcome: unknown }
  | { readonly type: "listWaitedTooLong"; readonly request: number }
  | { readonly type: "refocusDue" }
  | { readonly type: "hiddenToggled" }
  | { readonly type: "arrowPressed"; readonly direction: "up" | "down" }
  | { readonly type: "rowSelected"; readonly index: number }
  | { readonly type: "folderEntered"; readonly path: string }
  | { readonly type: "spaceRequested" }
  | { readonly type: "cancelled" };

/** Lists a folder on the machine; the answer comes back as `listed` with the same request number. */
export type ListFolderCommand = {
  readonly type: "listFolder";
  readonly machine: string;
  readonly path: string;
  readonly hidden: boolean;
  readonly request: number;
};

/** Puts text in the path field. */
export type SetFieldCommand = { readonly type: "setField"; readonly text: string };

/** Gives the path field the keyboard. */
export type FocusFieldCommand = { readonly type: "focusField" };

/** What the chooser asks of Herdr and of the machine. */
export type FolderChooserCommand =
  | ListFolderCommand
  | SetFieldCommand
  | FocusFieldCommand
  | RunCommand
  | CloseOverlayCommand;

/**
 * The chooser before any reading, listing `~` on the machine it was opened for.
 *
 * @param {unknown} props - The props of the overlay: `{ role, overlay, machine, create }`.
 * @returns {readonly [FolderChooserModel, readonly FolderChooserCommand[]]} The starting model and the first listing.
 */
export function init(props: unknown): readonly [FolderChooserModel, readonly FolderChooserCommand[]] {
  const given: Record<string, unknown> = typeof props === "object" && props !== null ? { ...props } : {};
  const machine = typeof given.machine === "string" ? given.machine : "";
  const create =
    typeof given.create === "object" && given.create !== null ? (given.create as Record<string, unknown>) : {};
  return [
    {
      overlay: typeof given.overlay === "string" ? given.overlay : "",
      machine,
      create,
      theme: {},
      folder: undefined,
      rows: [],
      more: 0,
      hidden: false,
      pending: true,
      message: undefined,
      at: -1,
      request: 1,
      requested: START_FOLDER,
      made: false,
      text: START_FOLDER,
      fieldFocused: true,
      refocusing: true,
    },
    [{ type: "listFolder", machine, path: START_FOLDER, hidden: false, request: 1 }],
  ];
}
