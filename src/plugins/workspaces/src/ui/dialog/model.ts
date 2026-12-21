// The workspace dialog's model, its messages and its starting state. Pure: no Herdr, no kit.
import { WORKSPACE_COLORS } from "@herdr-ade/look";
import { DEFAULT_ICON, WORKSPACE_ICONS } from "#kernel/store.ts";
import type { SetSharedCommand } from "#ui/switcher/host-commands.ts";
import {
  startingEntry,
  type NameEntry,
  type NameEntryCommand,
  type NameEntryMsg,
  type SubmitsReadMsg,
} from "./name-entry.ts";
import type { ChangeStoreCommand, StoreWrittenMsg } from "./store-change.ts";

/** A core the dialog offers: an attached machine, and its connection state. */
export type CoreChoice = { readonly name: string; readonly state: string };

/** The Core row: waiting for the machines, the cores on offer, or why there are none. */
export type Cores =
  | { readonly kind: "loading" }
  | { readonly kind: "listed"; readonly cores: readonly CoreChoice[] }
  | { readonly kind: "failed"; readonly message: string };

/** What the dialog knows: the fields of the workspace it makes or edits, and the cores it can bind. */
export type DialogModel = NameEntry & {
  /** The workspace being edited; none while a new one is made. */
  readonly id: string | undefined;
  readonly icon: string;
  readonly color: string;
  /** The core the workspace is bound to; none for no core. */
  readonly machine: string | undefined;
  readonly cores: Cores;
  /** Whether Delete was pressed and Confirm delete is shown. */
  readonly confirming: boolean;
  /** Whether the name field holds the keyboard. */
  readonly nameFocused: boolean;
};

/** What happens to the dialog: a reading changed, or a person chose something. */
export type DialogMsg =
  | NameEntryMsg
  | SubmitsReadMsg
  | StoreWrittenMsg
  | { readonly type: "nameFocusRead"; readonly focused: boolean }
  | { readonly type: "iconChosen"; readonly icon: string }
  | { readonly type: "colorChosen"; readonly color: string }
  | { readonly type: "coreChosen"; readonly machine: string | undefined }
  | { readonly type: "coresListed"; readonly cores: readonly CoreChoice[] }
  | { readonly type: "coresFailed"; readonly message: string }
  | { readonly type: "saveRequested" }
  | { readonly type: "deleteRequested" }
  | { readonly type: "deleteConfirmed" };

/** Lists the cores to pick from; it only reads, never starts a core. `id` is the edited workspace, which keeps its own core on offer. */
export type ListCoresCommand = { readonly type: "listCores"; readonly id: string | undefined };

/** Moves the active workspace to Default when it is the one named. */
export type ReleaseActiveCommand = { readonly type: "releaseActive"; readonly id: string };

/** What the dialog asks of Herdr. */
export type DialogCommand =
  | NameEntryCommand
  | ChangeStoreCommand
  | SetSharedCommand
  | ListCoresCommand
  | ReleaseActiveCommand;

const [FIRST_ICON = DEFAULT_ICON] = WORKSPACE_ICONS;
const [FIRST_COLOR = "accent"] = Object.keys(WORKSPACE_COLORS);

const textOf = (value: unknown): string | undefined => (typeof value === "string" ? value : undefined);

/**
 * The dialog before any reading. It makes a workspace when the props name none, and edits the one they name otherwise; the
 * icon and color default to the first of each, and a prop that is not text is ignored.
 *
 * @param {unknown} props - The props of the overlay: `{ role: "dialog", overlay, id?, name?, icon?, color?, machine? }`.
 * @returns {readonly [DialogModel, readonly DialogCommand[]]} The starting model and the command that lists the cores.
 */
export function init(props: unknown): readonly [DialogModel, readonly DialogCommand[]] {
  const given: Record<string, unknown> = typeof props === "object" && props !== null ? { ...props } : {};
  const id = textOf(given["id"]);
  const model: DialogModel = {
    ...startingEntry(props, textOf(given["name"]) ?? ""),
    id,
    icon: textOf(given["icon"]) ?? FIRST_ICON,
    color: textOf(given["color"]) ?? FIRST_COLOR,
    machine: textOf(given["machine"]),
    cores: { kind: "loading" },
    confirming: false,
    nameFocused: true,
  };
  return [model, [{ type: "listCores", id }]];
}
