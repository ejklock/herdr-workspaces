// How the agents list is worked out from what Herdr lists: the rows that are visible, their order, their groups and the
// wording of each card, and the state the list keeps about agents (when a state changed, the agent being looked at, the pins).
// Pure: it imports no Herdr and no kit, so it runs under Node.

import { isAgentTerminal } from "#kernel/card.ts";
import { machineOf, visibleAgents, withChatAgents } from "#kernel/rows.ts";
import type { Store } from "#kernel/store.ts";
import { terminalRows } from "#ui/agents/terminals.ts";
import {
  RANK,
  type AgentFact,
  type Derived,
  type Fleet,
  type Group,
  type Held,
  type Mark,
  type PaneFact,
  type SortId,
  type Sub,
  type TerminalFact,
} from "#ui/agents/model.ts";

/** The names the priority sections carry, by rank. */
const SECTION: Readonly<Record<number, string>> = { 4: "Needs you", 3: "Done", 2: "Working", 1: "Idle" };

/** The status a priority section stands for, by rank; the idle section has none. */
const SECTION_STATUS: Readonly<Record<number, string>> = { 4: "blocked", 3: "done", 2: "working" };

/** How long an agent that is gone keeps its stamp, in milliseconds. */
const STAMP_KEEP_MS = 30 * 86_400_000;

const clean = (text: string | undefined): string => (text ?? "").replace(/^[^\p{L}\p{N}]+/u, "").trim();

/**
 * The status a sub-agent's card shows. A sub-agent without a pane is not in agents(): its raw word counts, an error as
 * blocked. It is never done: it reports to its parent, and the parent's done is the news.
 *
 * @param {TerminalFact} kid - The sub-agent's terminal.
 * @param {ReadonlyMap<string, string>} listed - The status of each agent Herdr lists.
 * @returns {string} The status.
 */
export function kidStatus(kid: TerminalFact, listed: ReadonlyMap<string, string>): string {
  const status = listed.get(kid.address) ?? kid.status ?? "";
  if (status === "error") return "blocked";
  return status === "done" ? "idle" : status;
}

/**
 * The live sub-agents of an agent, depth first, each with the tree lines in front of it.
 *
 * @param {readonly TerminalFact[]} all - Every terminal Herdr lists.
 * @param {string} address - The agent's address.
 * @param {readonly string[]} above - The lines of the levels above.
 * @returns {Sub[]} The sub-agents.
 */
export function tree(all: readonly TerminalFact[], address: string, above: readonly string[] = []): Sub[] {
  const kids = all.filter((k) => k.parent === address && k.state === "live");
  return kids.flatMap((k, i): Sub[] => {
    const last = i === kids.length - 1;
    return [{ t: k, lines: [...above, last ? "└" : "├"] }, ...tree(all, k.address, [...above, last ? "" : "│"])];
  });
}

/**
 * The live terminals under agents that are agents themselves and have no pane, with the status their cards show, so their
 * time in that status is kept as a listed agent's is.
 *
 * @param {readonly TerminalFact[]} all - Every terminal Herdr lists.
 * @param {ReadonlyMap<string, string>} listed - The status of each agent Herdr lists.
 * @returns {{ address: string, status: string }[]} The sub-agents that are agents.
 */
export function kidAgents(
  all: readonly TerminalFact[],
  listed: ReadonlyMap<string, string>,
): { address: string; status: string }[] {
  return all
    .filter((k) => k.parent && k.state === "live" && isAgentTerminal(k) && !listed.has(k.address))
    .map((k) => ({ address: k.address, status: kidStatus(k, listed) }));
}

/**
 * Stamps the agents whose state changed. Done and idle count as one: looking at a finished agent turns done into idle,
 * and looking is not the agent doing anything.
 *
 * @param {Readonly<Record<string, Mark>>} changed - The stamps so far.
 * @param {readonly { address: string, status: string }[]} list - The agents and their statuses now.
 * @param {number} now - The time now, in milliseconds.
 * @returns {{ changed: Readonly<Record<string, Mark>>, dirty: boolean }} The stamps, and whether any changed. Agents that are
 *   gone and were last stamped long ago are forgotten whenever a stamp changes: the list alone is empty right after a start.
 */
export function track(
  changed: Readonly<Record<string, Mark>>,
  list: readonly { address: string; status: string }[],
  now: number,
): { changed: Readonly<Record<string, Mark>>; dirty: boolean } {
  const next: Record<string, Mark> = { ...changed };
  let dirty = false;
  for (const a of list) {
    const s = a.status === "done" ? "idle" : a.status;
    if (next[a.address]?.s === s) continue;
    next[a.address] = { s, at: now };
    dirty = true;
  }
  if (!dirty) return { changed, dirty };
  const present = new Set(list.map((a) => a.address));
  for (const [address, mark] of Object.entries(next)) {
    if (!present.has(address) && now - mark.at > STAMP_KEEP_MS) delete next[address];
  }
  return { changed: next, dirty };
}

/**
 * The agent a person is looking at. Looking at a done agent makes it idle; it stays with Done until they leave it rather
 * than drop away under them. Any other change moves it at once.
 *
 * @param {Held | undefined} held - The agent held so far.
 * @param {readonly AgentFact[]} list - The agents now.
 * @returns {Held | undefined} The agent held now, with the rank it had on arriving; the same object when nothing changed.
 */
export function hold(held: Held | undefined, list: readonly AgentFact[]): Held | undefined {
  const current = list.find((a) => a.focused);
  if (current !== undefined && current.address === held?.address && current.status === "idle") return held;
  return current === undefined ? undefined : { address: current.address, rank: RANK[current.status] ?? 0 };
}

/**
 * How urgent an agent is: its status, except that a done agent being looked at keeps the rank of done.
 *
 * @param {AgentFact} agent - The agent.
 * @param {Held | undefined} held - The agent being looked at.
 * @returns {number} The rank.
 */
export function rank(agent: AgentFact, held: Held | undefined): number {
  const sawDone = agent.address === held?.address && held.rank === RANK["done"] && agent.status === "idle";
  return sawDone ? (RANK["done"] ?? 0) : (RANK[agent.status] ?? 0);
}

/**
 * The pins that stay: those of agents that are live, and of machines the list has not heard from. Right after a start, or
 * while a machine connects, its agents are not listed yet.
 *
 * @param {readonly string[]} pins - The pins so far.
 * @param {readonly TerminalFact[]} terminals - Every terminal Herdr lists.
 * @returns {readonly string[]} The pins that stay; the same list when none goes.
 */
export function prunePins(pins: readonly string[], terminals: readonly TerminalFact[]): readonly string[] {
  const heard = new Set(terminals.map((k) => machineOf(k.address)));
  const live = new Set(terminals.filter((k) => k.state === "live").map((k) => k.address));
  const kept = pins.filter((p) => !heard.has(machineOf(p)) || live.has(p));
  return kept.length === pins.length ? pins : kept;
}

/**
 * The agent's pane that leads its tab: the one running an agent, else the focused one, else the first.
 *
 * @param {string} tab - The tab's id.
 * @param {readonly PaneFact[]} panes - Every pane Herdr lists.
 * @returns {PaneFact | undefined} The lead pane; none when the tab has no terminal pane.
 */
function lead(tab: string, panes: readonly PaneFact[]): PaneFact | undefined {
  const mine = panes.filter((p) => p.tab === tab && p.terminal);
  return mine.find((p) => p.program?.agent) ?? mine.find((p) => p.focused) ?? mine[0];
}

/** What a tab says: its name, or the live title of its lead pane when the tab carries only the program's name. */
function tabTitle(tab: { id: string; name: string }, panes: readonly PaneFact[]): string {
  const l = lead(tab.id, panes);
  const prog = l?.program?.name;
  const live = clean(l?.title);
  const telling =
    live !== "" &&
    live !== prog &&
    !/^[~/]|^[A-Za-z]:\\/.test(live) &&
    !live.includes("@") &&
    live.toLowerCase() !== l?.program?.key;
  return tab.name === prog && telling ? live : tab.name;
}

/**
 * What each row's detail says. A row reads "space · detail": the detail is a tab someone named or the agent's own title,
 * never an automatic tab number unless two rows would otherwise read the same.
 *
 * @param {readonly AgentFact[]} list - The rows.
 * @param {Fleet} fleet - What Herdr lists.
 * @returns {Map<string, string | null>} The detail of each row by address; null when there is none to show.
 */
function details(list: readonly AgentFact[], fleet: Fleet): Map<string, string | null> {
  const tabs = fleet.spaces.flatMap((s) => s.tabs);
  const label = (a: AgentFact): string => {
    const tab = tabs.find((t) => t.id === a.tab);
    return tab ? tabTitle(tab, fleet.panes) : a.title || a.program?.name || "";
  };
  const detail = new Map<string, string | null>(list.map((a) => [a.address, /^\d+$/.test(label(a)) ? null : label(a)]));
  const seen: Record<string, number> = {};
  for (const a of list) {
    const key = `${a.space_name}\u0000${detail.get(a.address) ?? ""}`;
    seen[key] = (seen[key] ?? 0) + 1;
  }
  for (const a of list) {
    if (detail.get(a.address) == null && (seen[`${a.space_name}\u0000`] ?? 0) > 1) detail.set(a.address, label(a));
  }
  return detail;
}

/** The groups of the list in its order: the pinned agents, then a section per rank (priority) or a group per run of a space's agents. */
function groupsOf(
  pinned: readonly AgentFact[],
  rest: readonly AgentFact[],
  byPriority: boolean,
  urgency: ReadonlyMap<string, number>,
): Group[] {
  const groups: Group[] = pinned.length
    ? [{ id: "pinned", label: "Pinned", status: undefined, members: [...pinned] }]
    : [];
  for (const a of rest) {
    const r = urgency.get(a.address) || RANK["idle"] || 1;
    const id = byPriority ? `sec-${r}` : `sp-${a.space}`;
    const last = groups.at(-1);
    if (last?.id === id) last.members.push(a);
    else
      groups.push({
        id,
        label: byPriority ? (SECTION[r] ?? "") : a.space_name || "",
        status: byPriority ? SECTION_STATUS[r] : undefined,
        members: [a],
      });
  }
  return groups;
}

/** What the list reads from the person's state when it is worked out. */
export type Inputs = {
  fleet: Fleet;
  store: Store;
  /** The space whose agents alone are listed; none for the agents of every listed space. */
  project: string | undefined;
  sort: SortId;
  pins: readonly string[];
  changed: Readonly<Record<string, Mark>>;
  held: Held | undefined;
};

/** The agents Herdr lists with those parked behind a chat pane added, and the status of each. */
export function everyAgent(fleet: Fleet): { every: readonly AgentFact[]; listed: Map<string, string> } {
  // The kernel types an agent's program as unknown; the fleet's agents carry the program's fields the list reads.
  const every = withChatAgents(
    fleet.agents,
    fleet.terminals,
    fleet.panes,
    fleet.spaces,
    fleet.chatPanes,
  ) as readonly AgentFact[];
  return { every, listed: new Map(every.map((a) => [a.address, a.status])) };
}

/**
 * Works out what the list shows: the agents of the project in focus, or the visible ones of the workspace, in their order (by priority, or as Herdr lists them),
 * the pinned ones first, their groups, and the wording each card needs.
 *
 * @param {Inputs} inputs - What Herdr lists and what the list keeps.
 * @returns {Derived} The rows of the list.
 */
export function derive({ fleet, store, project, sort, pins, changed, held }: Inputs): Derived {
  const { every, listed } = everyAgent(fleet);
  const visible =
    project === undefined
      ? visibleAgents(store, fleet.active, every, fleet.spaces)
      : every.filter((agent) => agent.space === project);
  const subs = new Map(visible.map((a) => [a.address, tree(fleet.terminals, a.address)]));
  const urgency = new Map(
    visible.map((a) => [
      a.address,
      Math.max(rank(a, held), ...(subs.get(a.address) ?? []).map((s) => RANK[kidStatus(s.t, listed)] ?? 0)),
    ]),
  );
  const urgent = (a: AgentFact): number => urgency.get(a.address) ?? 0;
  const since = (a: AgentFact): number => changed[a.address]?.at ?? 0;
  const byPriority = sort === "priority";
  const ordered = byPriority
    ? [...visible].sort((x, y) => urgent(y) - urgent(x) || since(y) - since(x) || (y.seq ?? 0) - (x.seq ?? 0))
    : visible;
  const pinned = pins.flatMap((p) => ordered.find((a) => a.address === p) ?? []);
  const rest = ordered.filter((a) => !pins.includes(a.address));
  const list = [...pinned, ...rest];
  return {
    list,
    terminals: project === undefined ? [] : terminalRows(fleet, project, listed),
    groups: groupsOf(pinned, rest, byPriority, urgency),
    detail: details(list, fleet),
    branches: new Map(fleet.panes.map((p) => [p.pane, p.branch])),
    subs,
    listed,
  };
}
