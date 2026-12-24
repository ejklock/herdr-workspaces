// The diff pane's model, the messages that change it and the commands it asks for. Pure: no Herdr, no kit.
import type { Row } from "#changes/diff.ts";
import type { EditorClaims } from "#changes/nav.ts";
import type { DisplayRow, RowMark, View as DiffView, ViewTarget } from "#changes/rows.ts";
import { sideTexts, type SyntaxSpan } from "#changes/syntax.ts";

/** The app's named theme colors, as Herdr gives them. */
export type Theme = Record<string, string>;

/** The syntax colors of each side of the diff, one list of spans per line. */
export type Tokens = { old: SyntaxSpan[][]; new: SyntaxSpan[][] };

/** Unchanged rows kept around each change when a run of them is folded. */
export const CONTEXT = 3;

/** How long a file on another machine waits before it is read again, in milliseconds. */
export const RELOAD_MS = 10_000;

/** Tokens of a file nothing has coloured yet. */
export const NO_TOKENS: Tokens = { old: [], new: [] };

/** What the pane shows and where it stands; a message that changes nothing gives back the same object. */
export type DiffPaneModel = {
  /** The file shown, or none before the first target. */
  readonly target: ViewTarget | undefined;
  /** The rows of the file or diff, unfolded. */
  readonly rows: readonly Row[];
  /** The rows as drawn: unchanged runs far from a change folded into one hidden row. */
  readonly shown: readonly DisplayRow[];
  /** The ids of the hidden runs the person unfolded. */
  readonly expanded: ReadonlySet<number>;
  /** What stands in place of the rows: a state of the load, or nothing while rows show. */
  readonly message: string | undefined;
  /** The folder whose watch ended in an error; it is watched again once another file is shown. */
  readonly lostWatch: string | undefined;
  /** The number of the newest load; an answer for another number is ignored. */
  readonly generation: number;
  readonly loading: boolean;
  /** Whether a read was asked while the window was not on screen; one read pays for all of them once it is back. */
  readonly owed: boolean;
  /** The change block the cursor is on, as an index among the stops. */
  readonly cursor: number | undefined;
  /** The height of the rows' body, as the host measured it. */
  readonly bodyHeight: number;
  /** Whether the file no longer exists in the working tree. */
  readonly deleted: boolean;
  /** What went wrong the last time the file was opened in the editor. */
  readonly notice: string | undefined;
  readonly tokens: Tokens;
  /** Which file `tokens` colour: a different file starts plain, the same file keeps its colours until new ones arrive. */
  readonly tokensOf: string | undefined;
  /** The ranges to mark, by row. */
  readonly marks: ReadonlyMap<number, RowMark>;
  /** Whether the row to centre on has not been scrolled to yet. */
  readonly centerPending: boolean;
  readonly wrap: boolean;
  readonly theme: Theme;
  readonly font: string;
};

/** Which pane of the focused tab shows which file, and where the focus is: what decides where a file opens in the editor. */
export type Placement = {
  readonly panes: readonly { pane: string; mod?: string; tab: string }[];
  readonly claims: EditorClaims;
  readonly focused: { tab: string; pane: string | null } | undefined;
};

/** A request of the host that the program makes by name. */
export type RunCommand = { readonly type: "run"; readonly name: string; readonly args: Record<string, unknown> };
export type LoadViewCommand = { readonly type: "loadView"; readonly target: ViewTarget; readonly generation: number };

/** What the program asks the host to do, after the screen is drawn. */
export type DiffPaneCommand =
  | LoadViewCommand
  | {
      readonly type: "colourLines";
      readonly generation: number;
      readonly path: string;
      readonly old: string;
      readonly new: string;
    }
  | { readonly type: "scrollTo"; readonly row: number }
  | { readonly type: "readPlacement" }
  | RunCommand
  | { readonly type: "writeWrap"; readonly wrap: boolean };

/** What reaches the program: what Herdr holds, what a command answered, and what the person did. */
export type DiffPaneMsg =
  | { readonly type: "targetRead"; readonly target: ViewTarget | undefined }
  | { readonly type: "wrapRead"; readonly wrap: boolean }
  | { readonly type: "themeRead"; readonly theme: Theme }
  | { readonly type: "fontRead"; readonly font: string }
  | {
      readonly type: "loaded";
      readonly generation: number;
      readonly view: DiffView;
      readonly cached: Tokens | undefined;
    }
  | { readonly type: "coloured"; readonly generation: number; readonly tokens: Tokens }
  /** The tick of a file on another machine. */
  | { readonly type: "reloadTicked"; readonly shown: boolean }
  | { readonly type: "folderChanged"; readonly shown: boolean }
  /** Whether the window is on screen, read only while a read is owed. */
  | { readonly type: "shownRead"; readonly shown: boolean }
  | { readonly type: "watchLost"; readonly root: string }
  | { readonly type: "stepped"; readonly direction: "previous" | "next" }
  | { readonly type: "stopChosen"; readonly stop: number }
  | { readonly type: "rowToggled"; readonly key: string }
  | { readonly type: "resized"; readonly height: number }
  | { readonly type: "wrapToggled" }
  | { readonly type: "openRequested" }
  | ({ readonly type: "placementRead" } & Placement)
  | { readonly type: "commandFailed"; readonly command: RunCommand | LoadViewCommand; readonly error: unknown };

/** The model before any target: no file selected, wrapping on, nothing read from Herdr yet. */
const START: DiffPaneModel = {
  target: undefined,
  rows: [],
  shown: [],
  expanded: new Set(),
  message: "No file selected",
  lostWatch: undefined,
  generation: 0,
  loading: false,
  owed: false,
  cursor: undefined,
  bodyHeight: 0,
  deleted: false,
  notice: undefined,
  tokens: NO_TOKENS,
  tokensOf: undefined,
  marks: new Map(),
  centerPending: false,
  wrap: true,
  theme: {},
  font: "JetBrains Mono",
};

/**
 * The model the pane starts from.
 *
 * @param {unknown} _props - What the host gave the view; the target is read from Herdr's shared values and props by a reading.
 * @returns {readonly [DiffPaneModel, readonly DiffPaneCommand[]]} The starting model and no commands.
 */
export function init(_props: unknown): readonly [DiffPaneModel, readonly DiffPaneCommand[]] {
  return [START, []];
}

/**
 * The text each side of the diff is coloured from: a file shown at a line has its one side, a diff both.
 *
 * @param {ViewTarget | undefined} target - The file shown.
 * @param {readonly Row[]} rows - The rows of the file or diff.
 * @returns {{ old: string; new: string }} The old and the new text.
 */
export function colourTexts(target: ViewTarget | undefined, rows: readonly Row[]): { old: string; new: string } {
  const text = sideTexts(rows);
  return target?.kind === "at" ? { old: "", new: text.new } : text;
}

/**
 * What names the file the colours belong to.
 *
 * @param {ViewTarget | undefined} target - The file shown.
 * @returns {string | undefined} The machine, folder and path as one text; nothing without a target.
 */
export function tokensKey(target: ViewTarget | undefined): string | undefined {
  return target === undefined ? undefined : JSON.stringify([target.on ?? null, target.root, target.path]);
}

/**
 * The folder whose changes the pane watches: the working tree of a file on this machine. A file on another machine is
 * read again on a timer, and a commit does not change.
 *
 * @param {ViewTarget | undefined} target - The file shown.
 * @returns {string | undefined} The folder to watch, or nothing.
 */
export function watchRootOf(target: ViewTarget | undefined): string | undefined {
  if (target === undefined || target.on) return undefined;
  return target.kind === undefined && target.commit !== undefined ? undefined : target.root;
}
