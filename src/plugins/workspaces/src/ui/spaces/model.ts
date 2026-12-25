// The spaces list as a program: what it holds (the model), what can happen to it (the messages) and what it asks of the
// host (the commands). Pure: it imports no Herdr and no kit, so it runs under Node.

import type { MachineRow, TerminalRef } from "#kernel/rows.ts";
import type { Store, Workspace } from "#kernel/store.ts";

/** The app's named theme colors. */
export type Theme = Readonly<Record<string, string>>;

/** A space as the list reads it from the host: what its row and its place need. */
export type SpaceFacts = {
  readonly id: string;
  readonly name: string;
  readonly machine: string | null;
  readonly folder: string;
  readonly active: boolean;
  readonly status: string | null;
  readonly tabs: readonly { readonly id: string }[];
};

/** A pane as the list reads it: where its terminal is now, and whether something is running in front of the shell. A mod pane names its mod. */
export type PaneFacts = {
  readonly pane: string;
  readonly terminal: string | null;
  readonly mod?: string;
  readonly tab: string;
  readonly cwd: string | null;
  readonly status: string | null;
  readonly shell: boolean;
  readonly agent: boolean;
};

/** A live terminal as the "Unplaced" rows read it. */
export type TerminalFacts = Omit<TerminalRef, "program"> & {
  readonly program?: { readonly name?: string };
  readonly name?: string | null;
  readonly cwd?: string | null;
};

/** One machine's layout state, as the host lists it; a null name is this computer. */
export type MachineLayout = { readonly name: string | null; readonly layout: string };

/** A machine as `hc machine ls --json` lists it. */
export type HcMachine = MachineRow & { readonly state?: string; readonly temporary?: boolean };

/** What git said about one place: its repo's name, the branch, the commits ahead and behind, and the repo's own folder. */
export type GitInfo = {
  readonly name: string;
  readonly branch: string | null;
  readonly ahead: number;
  readonly behind: number;
  /** `JSON.stringify([machine, git folder])`: places that share it are the same repo. */
  readonly repo: string;
  /** Whether the place is a linked worktree, not the repo's main checkout. */
  readonly linked: boolean;
};

/** Where the workspace store lives: the shared `workspaces.home` value and this window's own app home. */
export type StoreHome = { readonly shared: unknown; readonly app: string };

/** What one look at a place's git gave, before it is read into a `GitInfo`. */
export type GitAnswer =
  | { readonly kind: "read"; readonly status: string; readonly top: string; readonly common: string }
  | { readonly kind: "refused"; readonly stderr: string }
  | { readonly kind: "unreachable" };

/** The values the host holds at one look: the clock reads them itself, since a list off screen is not drawn when they change. */
export type LiveFacts = {
  readonly spaces: readonly SpaceFacts[];
  readonly panes: readonly PaneFacts[];
  readonly layouts: readonly MachineLayout[];
  /** Whether the window is in front and shows the list: only then is a place looked at for its age alone. */
  readonly inFront: boolean;
  readonly active: string | undefined;
  readonly focusFlag: unknown;
};

/** What the list is started with: the host's values at that moment and the folds saved by an earlier run. */
export type Seed = {
  readonly theme: Theme;
  readonly narrow: boolean;
  readonly spaces: readonly SpaceFacts[];
  readonly panes: readonly PaneFacts[];
  readonly terminals: readonly TerminalFacts[];
  readonly chatPanes: unknown;
  readonly layouts: readonly MachineLayout[];
  readonly active: string | undefined;
  readonly home: StoreHome;
  readonly sharedColors: Readonly<Record<string, string>>;
  readonly focusFlag: unknown;
  /** The seq of the folder request an earlier run left in shared state; it is not this list's to open. */
  readonly handledFolderSeq: number;
  readonly foldedMachines: readonly string[];
  readonly foldedGroups: readonly string[];
};

/** The spaces list's whole state. Sets and records are replaced, never edited. */
export type Model = {
  readonly theme: Theme;
  readonly narrow: boolean;
  readonly spaces: readonly SpaceFacts[];
  readonly panes: readonly PaneFacts[];
  readonly terminals: readonly TerminalFacts[];
  /** What the chat toggle shared: the [chat pane, terminal] pairs of the terminals parked behind a chat pane; read as shared, so it is unparsed. */
  readonly chatPanes: unknown;
  readonly layouts: readonly MachineLayout[];
  readonly active: string | undefined;
  readonly home: StoreHome;
  /** The colors as the shared key holds them. */
  readonly sharedColors: Readonly<Record<string, string>>;
  /** The colors the badges are drawn in: the shared ones, plus the ones given to spaces that had none. */
  readonly colors: Readonly<Record<string, string>>;
  /** Whether a write of the colors was asked for and the shared key has not been read back since. */
  readonly colorsPending: boolean;
  readonly focusFlag: unknown;
  readonly store: Store;
  /** Whether the store file was read once, found or absent. */
  readonly storeRead: boolean;
  /** The machines `hc machine ls` lists, without the temporary ones. */
  readonly machines: readonly HcMachine[];
  /** Whether the machine list came due while nobody saw the list; it is asked for once the list is back. */
  readonly machinesOwed: boolean;
  /** The spaces already drawn: a new space waits a moment for its git, so a worktree appears under its repo. */
  readonly shown: ReadonlySet<string>;
  /** When each space not yet drawn was first seen, in milliseconds. */
  readonly born: Readonly<Record<string, number>>;
  /** Git by place key (`JSON.stringify([machine, folder])`); null: not a repo or not known yet. */
  readonly git: Readonly<Record<string, GitInfo | null>>;
  /** When each place's git was last looked at, in milliseconds. */
  readonly checked: Readonly<Record<string, number>>;
  /** The places git could not answer for (a machine away). */
  readonly unsure: ReadonlySet<string>;
  /** The places to look at after the batch being looked at. */
  readonly pending: readonly string[];
  /** The places left in the batch being looked at, the one in flight first. */
  readonly batch: readonly string[];
  /** Whether a look at some place is in flight or queued. */
  readonly refreshing: boolean;
  /** The local repos' git folders being watched. */
  readonly watching: ReadonlySet<string>;
  /** Each pane: an agent working or a program in front of its shell. */
  readonly busy: Readonly<Record<string, boolean>>;
  /** Each machine: its layout was readable at the last look. */
  readonly machineReady: Readonly<Record<string, boolean>>;
  /** Each space: its place key at the last look. */
  readonly spacePlace: Readonly<Record<string, string>>;
  /** The index (in the host's list) of the space the pointer is down on, for a drag. */
  readonly pressed: number | null;
  /** The index of the row the drag is over. */
  readonly over: number | null;
  /** The space whose card the pointer is over; its card offers the focus. */
  readonly hovered: string | null;
  /** The fold keys of the machine headers folded. */
  readonly folded: ReadonlySet<string>;
  /** The ids of the groups folded. */
  readonly foldedGroups: ReadonlySet<string>;
  /** The seq of the last folder request this list handled. */
  readonly handledFolderSeq: number;
};

/** Where the saved fold lists are kept. */
export type FoldKey = "machines.folded" | "groups.folded";

/** What a popup or dialog is opened with. */
export type OverlayRequest = {
  readonly mod: "workspaces";
  readonly kind: "popup" | "dialog";
  readonly width: number;
  readonly height: number;
  readonly props: Readonly<Record<string, unknown>>;
};

/** What the host's readings and timers, the commands' answers and the person's actions can tell the list. */
export type Msg =
  | { readonly type: "themeRead"; readonly theme: Theme }
  | { readonly type: "narrowRead"; readonly narrow: boolean }
  | { readonly type: "spacesRead"; readonly spaces: readonly SpaceFacts[] }
  | { readonly type: "panesRead"; readonly panes: readonly PaneFacts[] }
  | { readonly type: "terminalsRead"; readonly terminals: readonly TerminalFacts[] }
  | { readonly type: "chatPanesRead"; readonly chatPanes: unknown }
  | { readonly type: "layoutsRead"; readonly layouts: readonly MachineLayout[] }
  | { readonly type: "activeRead"; readonly active: string | undefined }
  | { readonly type: "homeRead"; readonly home: StoreHome }
  | { readonly type: "colorsRead"; readonly colors: Readonly<Record<string, string>> }
  | { readonly type: "focusFlagRead"; readonly flag: unknown }
  | { readonly type: "folderRequestRead"; readonly request: unknown }
  | { readonly type: "storeFollowed"; readonly store: Store; readonly read: boolean }
  | { readonly type: "tick"; readonly now: number; readonly live: LiveFacts }
  /** The clock of the machine list, or the first draw of a list that owes one; `seen` is whether the list is on screen. */
  | { readonly type: "machinesRefreshAsked"; readonly seen: boolean }
  | { readonly type: "machinesListed"; readonly machines: readonly HcMachine[] | null }
  | { readonly type: "storeSettled"; readonly store: Store }
  | { readonly type: "folderPicked"; readonly folder: string | null; readonly create: { readonly machine?: string } }
  | { readonly type: "gitChecked"; readonly key: string; readonly startedAt: number; readonly answer: GitAnswer }
  | { readonly type: "repoChanged"; readonly repo: string }
  | { readonly type: "watchFailed"; readonly repo: string }
  | { readonly type: "commandFailed"; readonly command: string; readonly key?: string }
  | { readonly type: "newSpaceMenuAsked" }
  | { readonly type: "spaceMenuAsked"; readonly id: string; readonly groupSpace: string }
  | { readonly type: "groupMenuAsked"; readonly id: string }
  | { readonly type: "rowPressed"; readonly index: number }
  | { readonly type: "rowReleased"; readonly index: number; readonly id: string; readonly groupId: string | undefined }
  | { readonly type: "compactRowClicked"; readonly id: string }
  | { readonly type: "rowHovered"; readonly id: string; readonly on: boolean }
  | { readonly type: "focusAsked"; readonly id: string }
  | { readonly type: "listReleased" }
  | { readonly type: "groupHeaderReleased"; readonly groupId: string }
  | { readonly type: "machineHeaderClicked"; readonly key: string }
  | { readonly type: "machineSpaceRequested"; readonly machine: string }
  | { readonly type: "unplacedAddRequested"; readonly address: string }
  | { readonly type: "unplacedCloseRequested"; readonly address: string }
  | { readonly type: "coreRowClicked" };

/** What the list asks the host to do; an adapter runs each by its `type`. */
export type Command =
  | { readonly type: "run"; readonly name: string; readonly args: Readonly<Record<string, unknown>> }
  | { readonly type: "setShared"; readonly key: string; readonly value: unknown }
  | { readonly type: "openOverlay"; readonly spec: OverlayRequest }
  | { readonly type: "focusSpace"; readonly space: string }
  | { readonly type: "openWorkspaceDialog"; readonly workspace: Workspace }
  | { readonly type: "listMachines" }
  | { readonly type: "settleStore"; readonly store: Store; readonly path: string }
  | { readonly type: "pickFolder"; readonly create: { readonly machine?: string } }
  | {
      readonly type: "setGroup";
      readonly path: string;
      readonly active: string | undefined;
      readonly spaces: readonly { readonly id: string; readonly machine: string | null }[];
      readonly spaceId: string;
      readonly groupId: string | undefined;
    }
  | { readonly type: "placeTerminal"; readonly args: readonly string[]; readonly spaceId: string }
  | { readonly type: "checkGit"; readonly key: string; readonly on: string | null; readonly cwd: string }
  | { readonly type: "watchRepo"; readonly repo: string }
  | { readonly type: "saveFolds"; readonly key: FoldKey; readonly ids: readonly string[] };

/** What `update` and `init` give: the model and the commands to run. */
export type Step = readonly [Model, readonly Command[]];
