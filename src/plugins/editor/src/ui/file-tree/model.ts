// The file tree's model, the messages that change it and the commands it asks for. Pure: no Herdr, no kit.
import type { Entry, TreeClaims } from "#files/tree.ts";

/** The app's named theme colors, as Herdr gives them. */
export type Theme = Record<string, string>;

/**
 * How long the tree waits before it lists its folders again, in milliseconds: long while a watch tells of each change, which
 * then leaves out only what Herdr does not watch (a folder git ignores), short while none does.
 */
export const REFRESH_MS = { watched: 30_000, alone: 10_000 } as const;

/** What Herdr holds that decides which folder the tree shows: the focused pane and its pane, and the active space. */
export type Where = {
  /** The pane that has the focus: a mod pane (an editor) carries its `mod`, unless it is the chat of a terminal. */
  readonly pane: { readonly pane: string; readonly mod?: string; readonly cwd: string | null } | undefined;
  readonly focused: {
    readonly pane: string | null;
    readonly terminal: string | null;
    readonly cwd: string | null;
  } | null;
  readonly space: { readonly id: string; readonly folder: string | null; readonly machine: string | null } | undefined;
};

/** One folder's listing, by its path under the root (empty for the root itself). */
export type Listing = { readonly path: string; readonly entries: readonly Entry[] };

/** One open folder a refresh could not list, by its path under the root, and why. */
export type FailedListing = { readonly path: string; readonly error: string };

/** What the tree shows and where it stands; a message that changes nothing gives back the same object. */
export type FileTreeModel = {
  /** Names the folder and machine shown; an answer that carries another name is for a view that is gone. */
  readonly context: string | undefined;
  /** The space the folder was read in: a mod pane keeps the folder only within it. */
  readonly space: string | undefined;
  /** The folder shown, or none when the focus gives no folder. */
  readonly root: string | undefined;
  /** The machine the folder is on, null for this computer. */
  readonly on: string | null;
  /** What was listed, by folder path under the root. */
  readonly entries: ReadonlyMap<string, readonly Entry[]>;
  /** The folders shown open. */
  readonly folders: ReadonlySet<string>;
  /** The folders whose listing was asked and has not come. */
  readonly pending: ReadonlySet<string>;
  /** The git marks of the files under the root, by absolute path. */
  readonly marks: Readonly<Record<string, string>>;
  /** Whether a refresh of the root and the open folders is running. */
  readonly loading: boolean;
  /** Whether the folder changed while a refresh ran, which may have listed it before the change: one more runs after it. */
  readonly changedMeanwhile: boolean;
  /** Whether a refresh was asked while the window was not on screen, so one runs when it is back. */
  readonly owed: boolean;
  /** Whether the watch of the folder sees all that changes the marks: the git folder lies inside it, or there is none. */
  readonly gitInside: boolean;
  /** Whether a folder or the whole tree went past the limits and lists less than it holds. */
  readonly limited: boolean;
  /** What went wrong the last time, until the next refresh succeeds. */
  readonly error: string | undefined;
  /** The folder whose watch ended in an error; it is watched again once a refresh succeeds. */
  readonly lostWatch: string | undefined;
  readonly theme: Theme;
  /** Whether the app is dark: the icons have a light variant. */
  readonly dark: boolean;
};

/** Which pane of the focused tab shows which file, and where the focus is: what decides where a file opens in the editor. */
export type Placement = {
  readonly panes: readonly { pane: string; mod?: string; tab: string }[];
  readonly claims: TreeClaims;
  readonly focused: { tab: string; pane: string | null } | undefined;
};

/** Lists the root and every folder in `folders`, and reads the git marks. */
export type RefreshCommand = {
  readonly type: "refresh";
  readonly context: string;
  readonly root: string;
  readonly on: string | null;
  readonly folders: readonly string[];
};

/** Lists one folder under the root. */
export type ListFolderCommand = {
  readonly type: "listFolder";
  readonly context: string;
  readonly root: string;
  readonly on: string | null;
  readonly path: string;
};

/** A request of the host that the program makes by name. */
export type RunCommand = { readonly type: "run"; readonly name: string; readonly args: Record<string, unknown> };

/** Reads where the focus is, to decide how the file at `path` opens. */
export type ReadPlacementCommand = { readonly type: "readPlacement"; readonly path: string };

/** What the program asks the host to do, after the screen is drawn. */
export type FileTreeCommand = RefreshCommand | ListFolderCommand | RunCommand | ReadPlacementCommand;

/** What reaches the program: what Herdr holds, what a command answered, and what the person did. */
export type FileTreeMsg =
  | { readonly type: "whereRead"; readonly where: Where }
  | { readonly type: "lookRead"; readonly theme: Theme; readonly dark: boolean }
  /** The tick, or a change in the watched folder. */
  | { readonly type: "refreshAsked"; readonly shown: boolean; readonly changed: boolean }
  | { readonly type: "shownRead"; readonly shown: boolean }
  | { readonly type: "watchLost"; readonly root: string }
  | { readonly type: "folderToggled"; readonly path: string }
  | { readonly type: "fileOpened"; readonly path: string }
  | {
      readonly type: "refreshed";
      readonly context: string;
      /** What the refresh made of the root and of each open folder it asked for: its listing, or why it could not list it. */
      readonly listings: readonly (Listing | FailedListing)[];
      readonly marks: Readonly<Record<string, string>>;
      readonly gitInside: boolean;
    }
  | { readonly type: "listed"; readonly context: string; readonly path: string; readonly entries: readonly Entry[] }
  | ({ readonly type: "placementRead"; readonly path: string } & Placement)
  | { readonly type: "commandFailed"; readonly command: FileTreeCommand; readonly error: unknown };

/** The model before anything is read from Herdr: no folder, no rows. */
const START: FileTreeModel = {
  context: undefined,
  space: undefined,
  root: undefined,
  on: null,
  entries: new Map(),
  folders: new Set(),
  pending: new Set(),
  marks: {},
  loading: false,
  changedMeanwhile: false,
  owed: false,
  gitInside: false,
  limited: false,
  error: undefined,
  lostWatch: undefined,
  theme: {},
  dark: true,
};

/**
 * The model the tree starts from.
 *
 * @param {unknown} _props - What the host gave the view; the folder is read from Herdr's focus and spaces by a reading.
 * @returns {readonly [FileTreeModel, readonly FileTreeCommand[]]} The starting model and no commands.
 */
export function init(_props: unknown): readonly [FileTreeModel, readonly FileTreeCommand[]] {
  return [START, []];
}
