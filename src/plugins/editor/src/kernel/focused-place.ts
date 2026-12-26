// What the sidebar's Files and Changes views read of the focus: the focused pane and the shown space, with a chat pane read as the
// terminal it stands in for.
import { parseChatFolders, parseChatPanePairs } from "@herdr-ade/kernel";

type Focus = {
  readonly space: string;
  readonly pane: string | null;
  readonly terminal: string | null;
  readonly cwd: string | null;
};
type Pane = { readonly pane: string; readonly mod?: string; readonly tab: string; readonly cwd?: string | null };
type Space = {
  readonly id: string;
  readonly folder: string | null;
  readonly machine: string | null;
  readonly active: boolean;
  readonly tabs: readonly { readonly id: string }[];
};

/** The values of Herdr the place is told from. */
export type PlaceReads = {
  readonly focus: (Focus & { readonly tab: string }) | null;
  readonly panes: readonly Pane[];
  readonly spaces: readonly Space[];
  /** What the chat toggle shared under `CHAT_PANES_SHARED`; anything but a list of pairs names no chat. */
  readonly chatPanes: unknown;
  /** What the chats shared under `CHAT_FOLDERS_SHARED`; anything but a list of pairs tells no folder. */
  readonly chatFolders: unknown;
  /** Herdr's terminals; asked only while a mod pane has the focus, since a view is drawn again when they change. */
  readonly terminals: () => readonly Readonly<Record<string, unknown>>[];
};

/** Where the focus is. */
export type FocusedPlace = {
  readonly focus: Focus | null;
  /** The pane that has the focus; it carries its `mod` unless it is the chat of a terminal. */
  readonly pane: { readonly pane: string; readonly mod?: string; readonly cwd: string | null } | undefined;
  /** The shown space; `folder` is one a pane of it works in while a mod pane has the focus, else the one Herdr keeps. */
  readonly space: { readonly id: string; readonly folder: string | null; readonly machine: string | null } | undefined;
};

type Behind = { readonly address: string; readonly cwd: string };

/**
 * The terminal behind each chat pane, for the terminals that have a folder: the one the chat told its agent works in, else the one the
 * terminal was opened in, which is all Herdr's list knows.
 */
function terminalsBehind({ chatPanes, chatFolders, terminals }: PlaceReads): Map<string, Behind> {
  const told = parseChatFolders(chatFolders);
  const cwds = new Map(terminals().map((row) => [row["address"], row["cwd"]]));
  return new Map(
    parseChatPanePairs(chatPanes).flatMap(([pane, address]) => {
      const cwd = cwds.has(address) ? told.get(address) || cwds.get(address) : undefined;
      return typeof cwd === "string" && cwd !== "" ? [[pane, { address, cwd }] as const] : [];
    }),
  );
}

/** The folder of a pane of the space, one of the focused tab before one of another tab; undefined when none has a folder. */
function folderIn(space: Space, tab: string, panes: readonly Pane[], behind: ReadonlyMap<string, Behind>) {
  const tabs = new Set(space.tabs.map(({ id }) => id));
  const located = panes.flatMap((pane) => {
    const cwd = pane.cwd || behind.get(pane.pane)?.cwd;
    return cwd !== undefined && tabs.has(pane.tab) ? [{ tab: pane.tab, cwd }] : [];
  });
  return (located.find((pane) => pane.tab === tab) ?? located[0])?.cwd;
}

/**
 * Where the focus is. A chat pane reads as the terminal it stands in for, since Herdr gives a mod's pane no terminal and no
 * folder. While another mod's pane has the focus, the space's folder is that of a pane that works in it: the one Herdr keeps for a
 * space is where its new terminals start, which is often another project's.
 *
 * @param {PlaceReads} reads - The values of Herdr.
 * @returns {FocusedPlace} The focus, its pane and the shown space.
 */
export function focusedPlace(reads: PlaceReads): FocusedPlace {
  const { focus, panes, spaces } = reads;
  const shown = spaces.find((space) => space.active);
  const space = shown && { id: shown.id, folder: shown.folder, machine: shown.machine };
  if (focus === null) return { focus, pane: undefined, space };
  const at = { space: focus.space, pane: focus.pane, terminal: focus.terminal, cwd: focus.cwd };
  const pane = panes.find((row) => row.pane === focus.pane);
  if (pane?.mod === undefined) {
    return { focus: at, pane: pane && { pane: pane.pane, cwd: pane.cwd ?? null }, space };
  }
  const behind = terminalsBehind(reads);
  const chat = behind.get(pane.pane);
  if (chat !== undefined) {
    return { focus: { ...at, terminal: chat.address, cwd: chat.cwd }, pane: { pane: pane.pane, cwd: chat.cwd }, space };
  }
  const folder = shown && folderIn(shown, focus.tab, panes, behind);
  return {
    focus: at,
    pane: { pane: pane.pane, mod: pane.mod, cwd: pane.cwd ?? null },
    space: space && { ...space, folder: folder ?? space.folder },
  };
}
