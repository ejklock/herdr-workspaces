// Where the space of an agent shown as a chat is, and its name. Herdr tells a terminal's pane its folder, and names a space nobody named after
// the repository, or else the folder, its first terminal is in. A chat parks that terminal: its pane has no folder, and the space falls back
// to the one it was opened from, often another project's. Pure: it imports no Herdr.
import { parseChatFolders, parseChatPanePairs } from "@herdr-ade/kernel";
import { spotsOf, type PlacedPane } from "#kernel/project-spaces.ts";

/** A space as `spaces()` lists it, as far as its name goes. */
type NamedSpace = {
  readonly id: string;
  readonly name: string;
  /** Whether a person named it. */
  readonly named?: boolean;
  readonly tabs: readonly { readonly id: string }[];
};

/** A terminal as `terminals()` lists it: a loose record, of which the address, the folder and the labels are read. */
type HousedTerminal = Readonly<Record<string, unknown>>;

/** What tells where a chat's agent works, each read only when it is needed: a mod draws again whenever something it read changes. */
export type ChatReads = {
  /** What the chat toggle shared under `CHAT_PANES_SHARED`. */
  readonly chatPanes: () => unknown;
  /** What the chats shared under `CHAT_FOLDERS_SHARED`. */
  readonly chatFolders: () => unknown;
  readonly terminals: () => readonly HousedTerminal[];
};

/** What tells the spaces' names. */
export type NameReads = ChatReads & { readonly panes: () => readonly PlacedPane[] };

/** The folder the agent of a terminal works in, and the labels of the terminal. */
type Workplace = { readonly folder: string; readonly labels: unknown };

/** What gives the workplace of a terminal: the folder its chat told, else the one it was opened in; undefined for a terminal that is gone. */
function workplaces({ chatFolders, terminals }: ChatReads): (address: string) => Workplace | undefined {
  const told = parseChatFolders(chatFolders());
  const listed = new Map(terminals().map((terminal) => [terminal["address"], terminal]));
  return (address) => {
    const terminal = listed.get(address);
    const folder = told.get(address) ?? terminal?.["cwd"];
    return terminal === undefined || typeof folder !== "string" ? undefined : { folder, labels: terminal["labels"] };
  };
}

/**
 * The name Herdr gave the space a terminal was last in: Herdr 0.1.21 labels each terminal `where` with "<space> / <tab>", and leaves the
 * label as it was once the terminal is parked.
 */
function lastSpaceName(labels: unknown): string | undefined {
  const where = typeof labels === "object" && labels !== null && "where" in labels ? labels.where : undefined;
  return typeof where === "string" ? where.split(" / ")[0] : undefined;
}

/**
 * The name a space takes from the terminal behind its chat. The last name Herdr gave it stands when it is one of the folders on the path
 * the agent works in, as a repository's is; any other is of a space the terminal was put in by mistake or has left.
 */
function nameFrom({ folder, labels }: Workplace): string | undefined {
  const path = folder.split("/").filter(Boolean);
  const last = lastSpaceName(labels);
  return last !== undefined && path.includes(last) ? last : path.at(-1);
}

/**
 * The spaces with the name each would have were its agent shown as a terminal. A space a person named keeps its name, and so does one whose
 * first pane that works somewhere is a terminal. O(1) with no chat open, else O(spaces + tabs + panes + terminals).
 *
 * @param {readonly S[]} spaces - The spaces Herdr lists.
 * @param {NameReads} reads - What tells the names.
 * @returns {readonly S[]} The spaces, in order; the same list while no agent is shown as a chat.
 */
export function withChatNames<S extends NamedSpace>(spaces: readonly S[], reads: NameReads): readonly S[] {
  const behind = new Map(parseChatPanePairs(reads.chatPanes()));
  if (behind.size === 0) return spaces;
  const spaceOfTab = new Map(spaces.flatMap((space) => space.tabs.map((tab) => [tab.id, space.id] as const)));
  const spots = spotsOf(reads.panes(), spaceOfTab, behind);
  const workplaceOf = workplaces(reads);
  return spaces.map((space) => {
    const address = space.named === true ? undefined : spots.get(space.id)?.terminal;
    const workplace = address === undefined ? undefined : workplaceOf(address);
    const name = workplace && nameFrom(workplace);
    return name === undefined ? space : { ...space, name };
  });
}

/**
 * The panes with the folder of the agent behind each chat, as its terminal's pane had it. O(1) with no chat open, else O(panes + terminals).
 *
 * @param {readonly P[]} panes - The panes Herdr lists.
 * @param {ChatReads} reads - What tells where a chat's agent works.
 * @returns {readonly P[]} The panes, in order; the same list while no agent is shown as a chat.
 */
export function withChatFolders<P extends { readonly pane: string; readonly cwd: string | null }>(
  panes: readonly P[],
  reads: ChatReads,
): readonly P[] {
  const behind = new Map(parseChatPanePairs(reads.chatPanes()));
  if (behind.size === 0) return panes;
  const workplaceOf = workplaces(reads);
  return panes.map((pane) => {
    const address = pane.cwd ? undefined : behind.get(pane.pane);
    const workplace = address === undefined ? undefined : workplaceOf(address);
    return workplace === undefined ? pane : { ...pane, cwd: workplace.folder };
  });
}
