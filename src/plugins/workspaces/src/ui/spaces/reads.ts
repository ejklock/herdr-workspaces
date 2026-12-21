// What the spaces list reads from the host. The list imports no Herdr, so each read is a function an adapter gives it; the
// program takes them as one value. A read gives plain data: the loop compares what a read gave with the last value.

import type { Store } from "#kernel/store.ts";
import type {
  FoldKey,
  MachineLayout,
  PaneFacts,
  SpaceFacts,
  StoreHome,
  TerminalFacts,
  Theme,
} from "#ui/spaces/model.ts";

/** The host's values the spaces list reads, one function each. */
export type Reads = {
  /** The time now, in milliseconds. */
  readonly now: () => number;
  readonly theme: () => Theme;
  /** Whether the sidebar is the narrow rail. */
  readonly narrow: () => boolean;
  readonly spaces: () => SpaceFacts[];
  readonly panes: () => PaneFacts[];
  readonly terminals: () => TerminalFacts[];
  readonly layouts: () => MachineLayout[];
  /** The active workspace's id; none under Default. */
  readonly active: () => string | undefined;
  readonly home: () => StoreHome;
  /** The badge colors the shared key holds, by space id. */
  readonly sharedColors: () => Record<string, string>;
  /** The shared flag a window opened for a workspace sets. */
  readonly focusFlag: () => unknown;
  /** The shared request the "New space from folder…" menu item writes. */
  readonly folderRequest: () => unknown;
  /** Whether the window is in front. */
  readonly windowActive: () => boolean;
  /** The ids a fold list saved by an earlier run holds. */
  readonly folds: (key: FoldKey) => string[];
  /** The workspace store as this copy follows it, and whether the file was read once (found or absent). */
  readonly store: () => { readonly store: Store; readonly read: boolean };
};
