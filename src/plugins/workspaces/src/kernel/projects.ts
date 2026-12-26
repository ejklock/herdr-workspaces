// The projects the focus can move to: the spaces of the active workspace with what their agents do, the order they are listed
// in, and which of them a typed text finds. Pure: it imports no Herdr.
import type { Agent } from "#kernel/rows.ts";

/** The states of an agent the list counts, the most urgent first; an idle one is not counted. */
export const COUNTED = ["blocked", "done", "working"] as const;

/** One of the states the list counts. */
export type Counted = (typeof COUNTED)[number];

/** A project of the list. */
export type Project = {
  readonly id: string;
  readonly name: string;
  readonly branch: string | undefined;
  /** The stored color of its badge; none when the person chose none. */
  readonly color: string | undefined;
  /** Whether the window shows it. */
  readonly shown: boolean;
  /** How many of its agents are in each state. */
  readonly agents: Readonly<Record<Counted, number>>;
};

/** A space as `spaces()` lists it, as far as the list reads it. */
export type ProjectSpace = {
  readonly id: string;
  readonly name: string;
  readonly branch?: string | null;
  readonly active?: boolean;
};

const isCounted = (status: string): status is Counted => COUNTED.some((state) => state === status);

/**
 * The projects of the spaces given, in their order, with their agents counted. O(spaces + agents).
 *
 * @param {readonly ProjectSpace[]} spaces - The spaces of the active workspace.
 * @param {readonly Pick<Agent, "space" | "status">[]} agents - Every agent, those behind a chat included.
 * @param {Readonly<Record<string, string>>} colors - The stored color of each space's badge.
 * @returns {Project[]} The projects.
 */
export function projectsOf(
  spaces: readonly ProjectSpace[],
  agents: readonly Pick<Agent, "space" | "status">[],
  colors: Readonly<Record<string, string>>,
): Project[] {
  const counts = new Map(spaces.map((space) => [space.id, { blocked: 0, done: 0, working: 0 }]));
  for (const { space, status } of agents) {
    const count = counts.get(space);
    if (count !== undefined && isCounted(status)) count[status] += 1;
  }
  return spaces.map((space) => ({
    id: space.id,
    name: space.name,
    branch: space.branch ?? undefined,
    color: colors[space.id],
    shown: space.active === true,
    agents: counts.get(space.id) ?? { blocked: 0, done: 0, working: 0 },
  }));
}

/**
 * The order the list keeps while it is open: the projects with an agent that waits for the person first, then the others, each
 * part as the sidebar lists it. A project already in the order keeps its place, so no row moves under the pointer; one that
 * came later goes to the end.
 *
 * @param {readonly string[]} order - The ids in order so far; none before the first projects.
 * @param {readonly Project[]} projects - The projects there are now.
 * @returns {readonly string[]} The ids in order, the same list when no project came.
 */
export function keptOrder(order: readonly string[], projects: readonly Project[]): readonly string[] {
  const known = new Set(order);
  const came = projects.filter((project) => !known.has(project.id));
  if (came.length === 0) return order;
  const waits = came.filter((project) => project.agents.blocked > 0);
  const others = came.filter((project) => project.agents.blocked === 0);
  return [...order, ...[...waits, ...others].map((project) => project.id)];
}

/** A text as the search compares it: with no accents and in lower case. */
const plain = (text: string): string => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

/**
 * The projects a typed text finds, in the order given: each word of the text is somewhere in the name or the branch, in any
 * case and with or without its accents.
 *
 * @param {readonly Project[]} projects - The projects.
 * @param {readonly string[]} order - Their ids in the order they are listed.
 * @param {string} query - What was typed; a blank text finds every project.
 * @returns {Project[]} The projects found.
 */
export function foundProjects(projects: readonly Project[], order: readonly string[], query: string): Project[] {
  const words = plain(query).split(/\s+/).filter(Boolean);
  const byId = new Map(projects.map((project) => [project.id, project]));
  return order.flatMap((id) => {
    const project = byId.get(id);
    if (project === undefined) return [];
    const text = plain(`${project.name} ${project.branch ?? ""}`);
    return words.every((word) => text.includes(word)) ? [project] : [];
  });
}
