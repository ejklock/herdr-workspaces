// What the chat writes about a sub-agent, apart from how it is drawn: the line naming the call it runs now, its tool uses
// and time, the sub-agents the list under the input card shows, the prompt the main agent gave it (drawn on its own card
// over the sub-agent's conversation), and the field's words while a sub-agent is viewed.
import { subAgentsOf, type SubAgent, type ToolCallItem, type ToolView, type Turn } from "@herdr-ade/agent-port";
import { formatDuration, type ChatRows } from "./rows.ts";
import type { SubAgentLive } from "./subagents.ts";

/**
 * The line naming a call, as the row of a running sub-agent shows the call it runs now.
 *
 * @param {ToolCallItem} call - The call.
 * @returns {string} Its tool's name and what it acts on: a command's first line, a file, a pattern in quotes, a plan's
 *   title, a refused call's command or file; the bare name for questions and another tool.
 */
export function callLabel(call: ToolCallItem): string {
  const target = targetOf(call.view);
  return target === undefined ? call.name : `${call.name} ${target}`;
}

/** What a call acts on, as its label writes it after the tool's name; undefined for questions and another tool. */
function targetOf(view: ToolView): string | undefined {
  switch (view.kind) {
    case "command":
      return view.command.kind === "text" ? (view.command.text.split("\n")[0] ?? "") : "…";
    case "read":
    case "edit":
      return view.path;
    case "search":
      return `"${view.pattern}"`;
    default:
      return otherTarget(view);
  }
}

/** What a sub-agent, a plan or a refused call acts on: its task, its title, its command or file. */
function otherTarget(view: ToolView): string | undefined {
  if (view.kind === "agent") return view.task;
  if (view.kind === "plan") return view.title;
  return view.kind === "denied" ? view.subject : undefined;
}

/**
 * A sub-agent's tool uses and time, as its row and its header write them.
 *
 * @param {number | null} toolUses - How many tool calls it made; null when not known.
 * @param {number | null} milliseconds - How long it ran; null when not known.
 * @returns {string} "7 tool uses · 2 min 10 s", either part alone, or empty when neither is known.
 */
export function usesAndTime(toolUses: number | null, milliseconds: number | null): string {
  const parts: string[] = [];
  if (toolUses !== null) parts.push(`${toolUses} ${toolUses === 1 ? "tool use" : "tool uses"}`);
  if (milliseconds !== null) parts.push(formatDuration(milliseconds));
  return parts.join(" · ");
}

/**
 * How long a sub-agent ran: the time the parent reported once it ended, the time since its own first line while it runs.
 *
 * @returns {number | null} Null while it runs and its own transcript was not read.
 */
export function elapsedOf(
  agent: Pick<SubAgent, "state" | "durationMs">,
  live: SubAgentLive | undefined,
  now: number,
): number | null {
  if (agent.durationMs !== null) return agent.durationMs;
  if (agent.state !== "running" || live?.startedAt === undefined || live.startedAt === null) return null;
  return Math.max(0, now - live.startedAt);
}

/** How many tool calls a sub-agent made: the parent's count once it ended, its own transcript's while it runs. */
export const toolUsesOf = (agent: Pick<SubAgent, "toolUses">, live: SubAgentLive | undefined): number | null =>
  agent.toolUses ?? live?.toolUses ?? null;

/**
 * A sub-agent's tool uses and time now, and, while its time moves, how to write them again later.
 *
 * @param {Pick<SubAgent, "state" | "durationMs" | "toolUses">} agent - The sub-agent as the parent's transcript tells it.
 * @param {SubAgentLive | undefined} live - Its own transcript's reading at this draw.
 * @param {number} now - The time of this draw.
 * @param {() => SubAgentLive | undefined} latest - Reads its own transcript's reading again, at a later time.
 * @returns {{ words: string, later: ((now: number) => string) | undefined }} The words now; `later` only while it runs and
 *   its start is known, so its time moves.
 */
export function statsOf(
  agent: Pick<SubAgent, "state" | "durationMs" | "toolUses">,
  live: SubAgentLive | undefined,
  now: number,
  latest: () => SubAgentLive | undefined,
): { words: string; later: ((now: number) => string) | undefined } {
  const elapsed = elapsedOf(agent, live, now);
  const words = usesAndTime(toolUsesOf(agent, live), elapsed);
  if (agent.state !== "running" || elapsed === null) return { words, later: undefined };
  return {
    words,
    later: (at) => {
      const reading = latest();
      return usesAndTime(toolUsesOf(agent, reading), elapsedOf(agent, reading, at));
    },
  };
}

/**
 * The sub-agents the list under the card shows: those the last turn that started any started, after those still
 * running from earlier turns, in the order they were started.
 *
 * @param {readonly Turn[]} turns - The main conversation's turns.
 * @returns {SubAgent[]} Every one of them; none while no turn started any.
 */
export function listedSubAgents(turns: readonly Turn[]): SubAgent[] {
  let last = turns.length - 1;
  while (last >= 0 && subAgentsOf([turns[last] as Turn]).length === 0) last -= 1;
  if (last < 0) return [];
  const earlier = subAgentsOf(turns.slice(0, last)).filter((agent) => agent.state === "running");
  return [...earlier, ...subAgentsOf([turns[last] as Turn])];
}

/** The states a sub-agent can be in, as the folded list writes them: those that run first. */
const STATES = ["running", "done", "failed"] as const;

/**
 * How many sub-agents are in each state, as the folded list says it.
 *
 * @param {readonly Pick<SubAgent, "state">[]} agents - The sub-agents the list holds.
 * @returns {string} "1 running · 3 done · 2 failed", without a state none is in; empty for no sub-agent.
 */
export function statesLabel(agents: readonly Pick<SubAgent, "state">[]): string {
  return STATES.map((state) => ({ state, count: agents.filter((agent) => agent.state === state).length }))
    .filter(({ count }) => count > 0)
    .map(({ state, count }) => `${count} ${state}`)
    .join(" · ");
}

/**
 * The prompt the main agent gave a sub-agent, which its own transcript holds as the first person's message, taken out
 * of the rows so it is drawn on a card of its own.
 */
export function promptOf(turns: ChatRows): { prompt: string | undefined; turns: ChatRows } {
  const first = turns[0];
  const message = first?.rows[0];
  if (first === undefined || message?.kind !== "person") return { prompt: undefined, turns };
  return { prompt: message.text, turns: [{ ...first, rows: first.rows.slice(1) }, ...turns.slice(1)] };
}

/** The first line of a text that holds anything but spaces, trimmed; undefined when there is none. */
export function firstLine(text: string | null): string | undefined {
  if (text === null) return undefined;
  return text
    .split("\n")
    .map((line) => line.trim())
    .find((line) => line !== "");
}

/** What the field says while a sub-agent is viewed: the field still writes to the main agent. */
export const viewingPlaceholder = (agentType: string): string =>
  `Viewing ${agentType} (read-only) — Esc back to main; messages go to main`;
