// The space the "+" of an "Unplaced" row adds a terminal to, told from the folders each space works in.
import { parseChatPanePairs } from "@herdr-ade/kernel";
import { placeLabelArgs } from "#kernel/rows.ts";
import type { SpaceRef } from "#kernel/store.ts";

/** A terminal, by its address, and the folder it is in. */
type Located = { address: string; cwd?: string | null };

/** A space a terminal may be added to: its tabs say which panes it holds. */
type AddableSpace = SpaceRef & { active?: boolean; tabs?: readonly { id: string }[] };

/** What tells where each space works: panes() and terminals(), and the pairs the chat toggle shares. */
export type Work = {
  panes: readonly { pane: string; tab: string; cwd?: string | null }[];
  terminals: readonly Located[];
  /** What the chat toggle shared under `CHAT_PANES_SHARED`; anything but a list of pairs tells nothing. */
  chatPanes: unknown;
};

/** A folder's path with no slash at its end; undefined for none. */
const folderOf = (path: string | null | undefined): string | undefined => path?.replace(/\/+$/, "") || undefined;

const isInside = (folder: string, outer: string): boolean => folder.startsWith(`${outer}/`);

/** The folder of each pane of the spaces. Herdr gives a chat pane none, so it counts with that of the terminal behind it. */
function foldersOf<S extends AddableSpace>(spaces: readonly S[], work: Work): Map<S, string[]> {
  const spaceOfTab = new Map(spaces.flatMap((space) => (space.tabs ?? []).map((tab) => [tab.id, space] as const)));
  const cwds = new Map(work.terminals.map(({ address, cwd }) => [address, cwd]));
  const behind = new Map(parseChatPanePairs(work.chatPanes).map(([pane, address]) => [pane, cwds.get(address)]));
  const folders = new Map<S, string[]>(spaces.map((space) => [space, []]));
  for (const { pane, tab, cwd } of work.panes) {
    const space = spaceOfTab.get(tab);
    const folder = folderOf(cwd ?? behind.get(pane));
    if (space !== undefined && folder !== undefined) folders.get(space)?.push(folder);
  }
  return folders;
}

/** The space with the highest score above zero, the first of those with as many; undefined when none scores. */
function highest<S>(folders: ReadonlyMap<S, readonly string[]>, score: (own: readonly string[]) => number) {
  let best: { space: S; score: number } | undefined;
  for (const [space, own] of folders) {
    const reached = score(own);
    if (reached > (best?.score ?? 0)) best = { space, score: reached };
  }
  return best?.space;
}

/**
 * The space a terminal is added to, of those on its machine: the one with most panes in the terminal's own folder; else
 * the one that works in the nearest folder around it, as for a worktree kept inside its project; else the only one that
 * works beneath it; else the shown one. The shown space comes first among equals. A space's own `folder` says nothing
 * here: Herdr keeps the one it was opened from, which is often another project's.
 *
 * @param {Located} terminal - The terminal to add.
 * @param {AddableSpace[]} spaces - Every space Herdr lists.
 * @param {Work} work - What tells where each space works.
 * @returns {AddableSpace | undefined} The space; undefined when none works near the terminal's folder and none of its machine is shown.
 */
export function addTarget<S extends AddableSpace>(terminal: Located, spaces: readonly S[], work: Work): S | undefined {
  const reachable = spaces.filter((space) => placeLabelArgs(terminal, space) !== undefined);
  const shown = reachable.find((space) => space.active);
  const folder = folderOf(terminal.cwd);
  if (folder === undefined) return shown;
  const ordered = shown === undefined ? reachable : [shown, ...reachable.filter((space) => space !== shown)];
  const folders = foldersOf(ordered, work);
  const beneath = ordered.filter((space) => folders.get(space)?.some((own) => isInside(own, folder)));
  return (
    highest(folders, (own) => own.filter((path) => path === folder).length) ??
    highest(folders, (own) =>
      Math.max(0, ...own.filter((path) => isInside(folder, path)).map((path) => path.length)),
    ) ??
    (beneath.length === 1 ? beneath[0] : shown)
  );
}
