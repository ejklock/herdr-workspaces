// The spaces of one project: the ones that are at the same repository, as a worktree with a space of its own is. Pure: it
// imports no Herdr.
import { parseChatPanePairs } from "@herdr-ade/kernel";
import type { SpaceRef } from "#kernel/store.ts";

/** The shared key of the repository each space is at, by space id: `JSON.stringify([machine, git folder])`. */
export const SPACE_REPOS_KEY = "workspaces.space-repos";

/** What tells which repository a space is at: a folder, or the terminal behind a chat, whose folder only the core knows. */
export type Spot =
  | { readonly folder: string; readonly terminal?: never }
  | { readonly terminal: string; readonly folder?: never };

/**
 * Where a space is: its machine, null for this computer, and the spot there; and the repository shared for it so far, which is
 * all there is to say while no pane tells the spot.
 */
export type Place = (Spot | { readonly folder?: never; readonly terminal?: never }) & {
  readonly space: string;
  readonly on: string | null;
  readonly repo: string | undefined;
};

/** A space, as far as the place is read from it. */
type PlacedSpace = SpaceRef & { readonly folder: string; readonly tabs: readonly { readonly id: string }[] };

/** A pane, as far as the place is read from it. */
export type PlacedPane = {
  readonly pane: string;
  readonly tab: string;
  readonly cwd?: string | null;
  readonly mod?: string;
};

/** The repository of each space in what the shared state holds; anything but a record of names tells none. */
const reposIn = (shared: unknown): Map<string, string> =>
  new Map(
    Object.entries(typeof shared === "object" && shared !== null ? shared : {}).filter(
      (entry): entry is [string, string] => typeof entry[1] === "string",
    ),
  );

/** Where a pane works; undefined for a mod's that stands in for no terminal. */
function spotOf({ pane, cwd }: PlacedPane, behind: ReadonlyMap<string, string>): Spot | undefined {
  if (cwd) return { folder: cwd };
  const terminal = behind.get(pane);
  return terminal === undefined ? undefined : { terminal };
}

/**
 * Where the first pane of each space that says it works, by space id. O(panes).
 *
 * @param {readonly PlacedPane[]} panes - The panes Herdr lists.
 * @param {ReadonlyMap<string, string>} spaceOfTab - The space of each tab.
 * @param {ReadonlyMap<string, string>} behind - The terminal behind each chat pane.
 * @returns {Map<string, Spot>} The spot of each space that has one.
 */
export function spotsOf(
  panes: readonly PlacedPane[],
  spaceOfTab: ReadonlyMap<string, string>,
  behind: ReadonlyMap<string, string>,
): Map<string, Spot> {
  const spots = new Map<string, Spot>();
  for (const pane of panes) {
    const space = spaceOfTab.get(pane.tab);
    const spot = spotOf(pane, behind);
    if (space !== undefined && spot !== undefined && !spots.has(space)) spots.set(space, spot);
  }
  return spots;
}

/**
 * The places to look at for the project in focus: its own, and the one of each space that has an agent, shown as a chat or
 * not. A space with no agent has nothing to add to the project's list. A space is where its first pane works. The folder Herdr
 * keeps for it is the one it was opened from, often another project's: it stands in only while no pane tells and no repository is
 * known, so it takes no space out of its project while its agent turns into a chat, when for a moment neither pane is there. O(spaces + panes + agents).
 *
 * A chat is told by its terminal, not by the folder `terminals()` lists for it: measured in Herdr 0.1.21, a shell opened in one
 * folder and taken to another by `cd` is still listed at the first once its pane is a chat, and `hc get` says the second.
 *
 * @param {string} project - The id of the space in focus.
 * @param {readonly PlacedSpace[]} spaces - The spaces Herdr lists.
 * @param {{ readonly panes: readonly PlacedPane[], readonly chatPanes: unknown }} work - The panes Herdr lists, and what the chat toggle shared under `CHAT_PANES_SHARED`.
 * @param {readonly { readonly space: string }[]} agents - The agents Herdr lists.
 * @param {unknown} repos - What the shared state holds for the spaces' repositories.
 * @returns {Place[]} The places, in the order of the spaces; none for a space with no folder.
 */
export function projectPlaces(
  project: string,
  spaces: readonly PlacedSpace[],
  { panes, chatPanes }: { readonly panes: readonly PlacedPane[]; readonly chatPanes: unknown },
  agents: readonly { readonly space: string }[],
  repos: unknown,
): Place[] {
  const spaceOfTab = new Map(spaces.flatMap((space) => space.tabs.map((tab) => [tab.id, space.id] as const)));
  const chats = panes.filter(({ mod }) => mod === "chat-view").map(({ tab }) => spaceOfTab.get(tab));
  const wanted = new Set([project, ...agents.map((agent) => agent.space), ...chats]);
  const spots = spotsOf(panes, spaceOfTab, new Map(parseChatPanePairs(chatPanes)));
  const known = reposIn(repos);
  return spaces.flatMap((space) => {
    const at = { space: space.id, on: space.machine ?? null, repo: known.get(space.id) };
    if (!wanted.has(space.id)) return [];
    const spot = spots.get(space.id);
    if (spot !== undefined) return [{ ...at, ...spot }];
    if (at.repo !== undefined) return [at];
    return space.folder === "" ? [] : [{ ...at, folder: space.folder }];
  });
}

/**
 * The spaces of the project in focus: the shown one first, then every other at the same repository.
 *
 * @param {string} project - The id of the space in focus.
 * @param {unknown} repos - What the shared state holds for the spaces' repositories; anything but a record names none.
 * @returns {readonly string[]} The ids of the spaces; the shown one alone while its repository is not known, or is none.
 */
export function projectSpaces(project: string, repos: unknown): readonly string[] {
  const known = reposIn(repos);
  const repo = known.get(project);
  if (repo === undefined) return [project];
  return [project, ...[...known].filter(([id, at]) => at === repo && id !== project).map(([id]) => id)];
}
