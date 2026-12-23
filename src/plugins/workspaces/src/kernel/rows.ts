// The rows the sidebar draws: the agents and the terminals a workspace lists, the machine headers, the sections and the
// folds of the spaces list, and the machine rule. Pure: it imports no Herdr, so it runs under Node.

import { parseChatPanePairs } from "@herdr-ade/kernel";
import {
  activeWorkspace,
  coreNames,
  spaceGroup,
  visibleSpaces,
  workspaceGroups,
  type Group,
  type SpaceRef,
  type Store,
} from "#kernel/store.ts";

/** An agent as Herdr's `agents()` lists it, or as a chat pane stands in for one. */
export type Agent = {
  address: string;
  pane: string | null;
  space: string;
  space_name: string;
  tab: string;
  tab_index?: number;
  tab_name?: string;
  status: string;
  since?: number | null;
  app?: string | null;
  program?: unknown;
  title?: string;
  pane_name?: string | null;
  seq?: number;
  pinned?: boolean;
  focused?: boolean;
  chat?: boolean;
};

/** A space as `spaces()` lists it, with the tabs a chat pane may sit in. */
export type SpaceWithTabs = SpaceRef & {
  name: string;
  tabs: readonly { id: string; index: number; name: string }[];
};

/** A pane as `panes()` lists it. */
export type PaneRef = { pane: string; mod?: string; tab: string; name?: string | null; focused?: boolean };

/** A terminal as `terminals()` lists it. */
export type TerminalRef = {
  address: string;
  state: string;
  status?: string;
  report?: { app?: string };
  program?: unknown;
  title?: string;
  labels?: unknown;
};

/** A machine as the parsed `hc machine ls --json` lists it. */
export type MachineRow = { name?: string | null; target?: string; layout?: string };

const CHAT_MOD = "chat-view";
const AGENT_STATUSES: ReadonlySet<string> = new Set(["working", "blocked", "done", "idle"]);

/**
 * The agents of the spaces `visibleSpaces` lists; an agent whose space is not among `spaces` is dropped.
 *
 * @param {Store} store - The store that names the cores and the assignments.
 * @param {string | null | undefined} activeId - The active workspace's id; none or null for Default.
 * @param {A[]} agents - Every agent Herdr lists.
 * @param {SpaceRef[]} spaces - Every space Herdr lists.
 * @returns {A[]} The agents of the listed spaces, in order.
 */
export function visibleAgents<A extends { space: string }>(
  store: Store,
  activeId: string | null | undefined,
  agents: readonly A[],
  spaces: readonly SpaceRef[],
): A[] {
  const shown = new Set(visibleSpaces(store, activeId, spaces).map((s) => s.id));
  return agents.filter((a) => shown.has(a.space));
}

/** The listed pane `paneId` names when it is a chat pane; undefined when it is gone or is another kind of pane. */
function chatPaneOf<P extends { pane: string; mod?: string }>(paneId: string, panes: readonly P[]): P | undefined {
  return panes.find((p) => p.pane === paneId && p.mod === CHAT_MOD);
}

/**
 * The addresses of the terminals parked behind a chat pane that is listed: the second of each shared pair whose first
 * is a listed chat pane. A pair whose chat pane is gone or is no chat pane stands in for nothing.
 *
 * @param {unknown} shared - What the chat toggle shared under `CHAT_PANES_SHARED`; anything but a list of pairs gives none.
 * @param {{ pane: string; mod?: string }[]} panes - What panes() lists.
 * @returns {ReadonlySet<string>} The parked terminals' addresses.
 */
export function chatParkedAddresses(
  shared: unknown,
  panes: readonly { pane: string; mod?: string }[],
): ReadonlySet<string> {
  return new Set(
    parseChatPanePairs(shared)
      .filter(([paneId]) => chatPaneOf(paneId, panes) !== undefined)
      .map(([, address]) => address),
  );
}

/**
 * The agent a chat pane stands in for, as agents() would list it, with the chat pane as its pane and `chat` set;
 * undefined when the chat pane is gone, its terminal has ended or reports no agent status, or no listed space holds
 * the chat pane's tab.
 */
function chatAgent(
  [paneId, address]: readonly [string, string],
  terminals: readonly TerminalRef[],
  panes: readonly PaneRef[],
  spaces: readonly SpaceWithTabs[],
): Agent | undefined {
  const pane = chatPaneOf(paneId, panes);
  const terminal = terminals.find((t) => t.address === address);
  if (
    pane === undefined ||
    terminal === undefined ||
    terminal.state !== "live" ||
    !AGENT_STATUSES.has(terminal.status ?? "")
  )
    return undefined;
  const space = spaces.find((s) => s.tabs.some((tab) => tab.id === pane.tab));
  const tab = space?.tabs.find((t) => t.id === pane.tab);
  if (space === undefined || tab === undefined) return undefined;
  return {
    address,
    pane: paneId,
    space: space.id,
    space_name: space.name,
    tab: tab.id,
    tab_index: tab.index,
    tab_name: tab.name,
    status: terminal.status ?? "",
    since: null,
    app: terminal.report?.app ?? null,
    program: terminal.program,
    title: terminal.title ?? "",
    pane_name: pane.name ?? null,
    seq: 0,
    pinned: false,
    focused: Boolean(pane.focused),
    chat: true,
  };
}

/**
 * The agents with those parked behind a chat pane added. Turning an agent's pane into its chat parks its terminal, and
 * agents() lists no parked terminal; the chat toggle shares which chat pane stands in for which terminal, and
 * terminals() still reports the parked terminal's status. An added agent takes the chat pane as its pane, so a click
 * focuses the chat the person sees, and its place among its space's agents by tab, as agents() orders them.
 *
 * @param {Agent[]} agents - What agents() lists.
 * @param {TerminalRef[]} terminals - What terminals() lists.
 * @param {PaneRef[]} panes - What panes() lists.
 * @param {SpaceWithTabs[]} spaces - What spaces() lists.
 * @param {unknown} shared - What the chat toggle shared under `CHAT_PANES_SHARED`; anything but a list of pairs adds nothing.
 * @returns {Agent[]} The agents, with each parked one added once.
 */
export function withChatAgents(
  agents: readonly Agent[],
  terminals: readonly TerminalRef[],
  panes: readonly PaneRef[],
  spaces: readonly SpaceWithTabs[],
  shared: unknown,
): readonly Agent[] {
  const listed = new Set(agents.map((a) => a.address));
  const added = parseChatPanePairs(shared)
    .filter(([, address]) => !listed.has(address))
    .map((pair) => chatAgent(pair, terminals, panes, spaces))
    .filter((a): a is Agent => a !== undefined);
  if (added.length === 0) return agents;
  const order = new Map(spaces.map((s, i) => [s.id, i]));
  const key = (a: Agent): [number, number] => [order.get(a.space) ?? spaces.length, a.tab_index ?? 0];
  return [...agents, ...added]
    .map((a, i) => ({ a, i, k: key(a) }))
    .sort((x, y) => x.k[0] - y.k[0] || x.k[1] - y.k[1] || x.i - y.i)
    .map(({ a }) => a);
}

/**
 * The machine an address belongs to: the part before "/".
 *
 * @param {string} address - A terminal's address.
 * @returns {string | null} The machine's name, or null for this computer.
 */
export function machineOf(address: string): string | null {
  return address.includes("/") ? address.slice(0, address.indexOf("/")) : null;
}

/**
 * Whether a machine runs on this computer through a plain `sh -c`, sharing its files, paths and programs, by the
 * parsed rows of `hc machine ls --json`. The rows are already parsed by their caller, so the rule is applied to them
 * rather than parsing the listing's text again with `localMachines`.
 *
 * @param {MachineRow[] | undefined} machines - The parsed `hc machine ls` list; anything but a list is not loaded.
 * @param {string} name - The machine's name.
 * @returns {boolean} True when the list shows the machine reached by `sh -c`; false for any other target, an unlisted machine, or a list not loaded.
 */
export function runsOnThisComputer(
  machines: readonly (MachineRow | null | undefined)[] | undefined,
  name: string,
): boolean {
  return Array.isArray(machines) && machines.some((m) => m?.name === name && m.target === "sh -c");
}

const ownId = (machine: string | null, label: string): string => (machine === null ? label : `${machine}/${label}`);

const spaceLabel = (terminal: TerminalRef): string | undefined => {
  const labels = terminal.labels;
  const label =
    typeof labels === "object" && labels !== null && "herdr.space" in labels ? labels["herdr.space"] : undefined;
  return typeof label === "string" ? label : undefined;
};

/** The terminals behind a chat pane of a machine whose layout is not ready: its panes are not listed, so nothing says the chat pane is gone. */
function awaitedAddresses(shared: unknown, machines: readonly MachineRow[]): readonly string[] {
  const ready = new Set(machines.filter((m) => m.layout === "ready").map((m) => m.name ?? null));
  return parseChatPanePairs(shared)
    .filter(([paneId]) => !ready.has(machineOf(paneId)))
    .map(([, address]) => address);
}

/** Whether no listed space holds the terminal: it has no space label, or one naming no space of its own machine, which is stale once that machine's layout is ready. */
function isUnheld(terminal: TerminalRef, spaces: readonly SpaceRef[], machines: readonly MachineRow[]): boolean {
  const machine = machineOf(terminal.address);
  const label = spaceLabel(terminal);
  if (label === undefined) return true;
  const ids = spaces.map((s) => s.id);
  if (ids.includes(ownId(machine, label))) return false;
  return machines.some((m) => (m.name ?? null) === machine && m.layout === "ready");
}

/**
 * The live terminals no space holds, in `terminals` order: Default covers every core, a workspace its own core only
 * (none when it names no core). A label naming no listed space counts only once its machine's layout is ready. A
 * terminal parked behind a listed chat pane is left out: its chat pane stands in for it.
 *
 * @param {Store} store - The store that names the cores.
 * @param {string | null | undefined} activeId - The active workspace's id; none or null for Default.
 * @param {T[]} terminals - What terminals() lists.
 * @param {SpaceRef[]} spaces - Every space Herdr lists.
 * @param {MachineRow[]} machines - What machines() lists.
 * @param {unknown} shared - What the chat toggle shared under `CHAT_PANES_SHARED`; anything but a list of pairs parks nothing.
 * @param {{ pane: string; mod?: string }[]} panes - What panes() lists.
 * @returns {T[]} The terminals no space holds.
 */
export function unplacedTerminals<T extends TerminalRef>(
  store: Store,
  activeId: string | null | undefined,
  terminals: readonly T[],
  spaces: readonly SpaceRef[],
  machines: readonly MachineRow[],
  shared: unknown,
  panes: readonly { pane: string; mod?: string }[],
): T[] {
  const active = activeWorkspace(store, activeId);
  const parked = new Set([...chatParkedAddresses(shared, panes), ...awaitedAddresses(shared, machines)]);
  return terminals.filter((t) => {
    if (t.state !== "live" || parked.has(t.address)) return false;
    if (active && (!active.machine || machineOf(t.address) !== active.machine)) return false;
    return isUnheld(t, spaces, machines);
  });
}

/**
 * The `hc` arguments that place a terminal in a space by label.
 *
 * @param {{ address: string }} terminal - The terminal to place.
 * @param {SpaceRef} space - The space to place it in.
 * @returns {string[] | undefined} The arguments, or undefined when the space is on another machine.
 */
export function placeLabelArgs(terminal: { address: string }, space: SpaceRef): string[] | undefined {
  const machine = machineOf(terminal.address);
  if ((space.machine ?? null) !== machine) return undefined;
  const prefix = machine === null ? "" : `${machine}/`;
  return ["label", terminal.address, `herdr.space=${space.id.slice(prefix.length)}`];
}

/** A folder's path with no slash at its end; undefined for none. */
const folderOf = (path: string | null | undefined): string | undefined => path?.replace(/\/+$/, "") || undefined;

/** A space a terminal may be added to: its tabs say which panes it holds. */
type AddableSpace = SpaceRef & { active?: boolean; tabs?: readonly { id: string }[] };

/**
 * The space a terminal is added to: of the spaces on its machine, the one with most panes in the terminal's own folder,
 * the shown one before another with as many. A space's own folder says nothing here: Herdr keeps the one it was opened
 * from, which is often another project's. With no pane in that folder it is the shown space.
 *
 * @param {{ address: string; cwd?: string | null }} terminal - The terminal to add.
 * @param {AddableSpace[]} spaces - Every space Herdr lists.
 * @param {{ tab: string; cwd?: string | null }[]} panes - What panes() lists.
 * @returns {AddableSpace | undefined} The space; undefined when none works in the folder and none of its machine is shown.
 */
export function addTarget<S extends AddableSpace>(
  terminal: { address: string; cwd?: string | null },
  spaces: readonly S[],
  panes: readonly { tab: string; cwd?: string | null }[] = [],
): S | undefined {
  const folder = folderOf(terminal.cwd);
  const tabs = panes.filter(({ cwd }) => folder !== undefined && folderOf(cwd) === folder).map(({ tab }) => tab);
  const panesThere = ({ tabs: own = [] }: S): number => tabs.filter((tab) => own.some(({ id }) => id === tab)).length;
  const reachable = spaces.filter((space) => placeLabelArgs(terminal, space) !== undefined);
  const shown = reachable.find((space) => space.active);
  return reachable.reduce(
    (best, space) => (panesThere(space) > (best === undefined ? 0 : panesThere(best)) ? space : best),
    shown,
  );
}

/**
 * The `hc` arguments that remove a terminal's space label.
 *
 * @param {{ address: string }} terminal - The terminal.
 * @returns {string[]} The arguments.
 */
export function unplaceLabelArgs(terminal: { address: string }): string[] {
  return ["label", terminal.address, "herdr.space="];
}

/**
 * The machine headers the sidebar draws: other machines that hold a listed space, sorted; never a core.
 *
 * @param {Store} store - The store that names the cores.
 * @param {SpaceRef[]} visible - The spaces the sidebar lists.
 * @returns {string[]} The machines' names.
 */
export function sidebarMachines(store: Store, visible: readonly SpaceRef[]): string[] {
  const cores = coreNames(store);
  const names = visible.map((s) => s.machine ?? null).filter((m): m is string => m !== null && !cores.has(m));
  return [...new Set(names)].sort();
}

/** A space of the sidebar's list with what its row needs: its tree glyph, and the git it was read in. */
export type ListedRow = { w: SpaceRef; i?: number; g?: { repo: string; linked?: boolean } | null };

/** A listed row arranged for the sidebar: its tree glyph, and the space whose group entry it acts on. */
export type ArrangedRow<R extends ListedRow = ListedRow> = R & { tree: string | null; groupSpace: string };

/** One section of the spaces list: the rows of a group, or the rows in no group. */
export type Section<R> = { group: Group | undefined; rows: R[] };

/**
 * The sidebar's sections for the listed `rows` ({ w: space, tree }, in Herdr's order): first the rows in no group,
 * then one section per group of the active workspace in group order, an empty group included. A worktree row (`tree`
 * set) goes with the main checkout above it.
 *
 * @param {Store} store - The store that holds the groups.
 * @param {string | null | undefined} activeId - The active workspace's id.
 * @param {R[]} rows - The arranged rows.
 * @returns {Section<R>[]} The sections, the rows in no group first.
 */
export function sidebarSections<R extends { w: SpaceRef; tree?: string | null }>(
  store: Store,
  activeId: string | null | undefined,
  rows: readonly R[],
): Section<R>[] {
  const groups = workspaceGroups(store, activeId);
  const loose: Section<R> = { group: undefined, rows: [] };
  const sections = [loose, ...groups.map((group): Section<R> => ({ group, rows: [] }))];
  const byGroup = new Map(sections.map((s) => [s.group?.id, s]));
  let current = loose;
  for (const row of rows) {
    if (!row.tree) current = byGroup.get(spaceGroup(store, activeId, row.w.id)) ?? loose;
    current.rows.push(row);
  }
  return sections;
}

/**
 * Orders the listed spaces `list` ({ w: space, i, g: git or null }) for the sidebar: each linked worktree goes under
 * the main checkout of its repo (under the first main one when a repo has several), marked with its tree glyph. Every
 * row gets `groupSpace`, the id of the space whose group entry it acts on: its main checkout for a nested worktree,
 * itself otherwise.
 *
 * @param {R[]} list - The listed spaces with the git each was read in.
 * @returns {ArrangedRow<R>[]} The rows in sidebar order.
 */
export function arrangeRows<R extends ListedRow>(list: readonly R[]): ArrangedRow<R>[] {
  const mains = firstMainCheckouts(list);
  const nestedRepo = (r: R): string | undefined => (r.g?.linked && mains.has(r.g.repo) ? r.g.repo : undefined);
  const mainRepo = (r: R): string | undefined =>
    r.g && !r.g.linked && mains.get(r.g.repo) === r.w.id ? r.g.repo : undefined;
  const out: ArrangedRow<R>[] = [];
  for (const r of list) {
    if (nestedRepo(r) !== undefined) continue;
    out.push({ ...r, tree: null, groupSpace: r.w.id });
    const repo = mainRepo(r);
    if (repo === undefined) continue;
    const kids = list.filter((k) => nestedRepo(k) === repo);
    kids.forEach((k, n) => out.push({ ...k, tree: n === kids.length - 1 ? "└─" : "├─", groupSpace: r.w.id }));
  }
  return out;
}

/** The id of the first main checkout (a space whose git is not a linked worktree) of each repo. */
function firstMainCheckouts(list: readonly ListedRow[]): Map<string, string> {
  const mains = new Map<string, string>();
  for (const r of list) if (r.g && !r.g.linked && !mains.has(r.g.repo)) mains.set(r.g.repo, r.w.id);
  return mains;
}

/**
 * The id of the first space the sidebar draws for `rows` (from `arrangeRows`): the rows in no group, then each group;
 * in a section the local rows precede the other machines'.
 *
 * @param {Store} store - The store that holds the groups and names the cores.
 * @param {string | null | undefined} activeId - The active workspace's id.
 * @param {R[]} rows - The arranged rows.
 * @returns {string | undefined} The first listed space's id, undefined when no row is listed.
 */
export function firstListedSpace<R extends { w: SpaceRef; tree?: string | null }>(
  store: Store,
  activeId: string | null | undefined,
  rows: readonly R[],
): string | undefined {
  for (const { rows: section } of sidebarSections(store, activeId, rows)) {
    const machines = sidebarMachines(
      store,
      section.map((r) => r.w),
    );
    const first =
      section.find((r) => !machines.some((m) => m === r.w.machine)) ?? section.find((r) => r.w.machine === machines[0]);
    if (first) return first.w.id;
  }
  return undefined;
}

/**
 * The fold key of a machine header in a section.
 *
 * @param {string | undefined} groupId - The section's group; none for the rows in no group.
 * @param {string | null | undefined} machine - The machine of the header.
 * @returns {string} The key the set of folded headers holds.
 */
export const machineFoldKey = (groupId: string | undefined, machine: string | null | undefined): string =>
  `${groupId ?? ""}/${machine}`;

/**
 * Whether the section a space is listed in holds its machine's header folded, so its row is hidden.
 *
 * @param {Store} store - The store that holds the groups.
 * @param {string | null | undefined} activeId - The active workspace's id.
 * @param {ReadonlySet<string>} folded - The fold keys of the headers folded.
 * @param {SpaceRef} space - The space.
 * @returns {boolean} True when its row is hidden.
 */
export function foldedAway(
  store: Store,
  activeId: string | null | undefined,
  folded: ReadonlySet<string>,
  space: SpaceRef,
): boolean {
  return folded.has(machineFoldKey(spaceGroup(store, activeId, space.id), space.machine));
}

/**
 * What the sidebar's list shows.
 *
 * @param {boolean} coreLoading - Whether the core is still being read.
 * @param {number} rowCount - How many rows are listed.
 * @returns {"loading" | "empty" | "rows"} "loading" while the core is being read and nothing is listed, "empty" once it is read and nothing is listed, else "rows".
 */
export function spaceListState(coreLoading: boolean, rowCount: number): "loading" | "empty" | "rows" {
  if (rowCount > 0) return "rows";
  return coreLoading ? "loading" : "empty";
}
