import type { ProgramIcon } from "#ui/program-icon.ts";

export type Status = "working" | "blocked" | "done" | "idle";

const STATUSES: ReadonlySet<string> = new Set<Status>(["working", "blocked", "done", "idle"]);

/** The part of the app's agent list the chat view reads. */
export type AgentRow = {
  address: string;
  tab: string;
  status: Status;
  focused: boolean;
  program: { name: string };
};

/** The part of the app's pane list the chat view reads: the program table's view of each pane. */
export type PaneRow = {
  pane: string;
  terminal: string | null;
  tab: string;
  focused: boolean;
  status: Status | null;
  program: { name: string; key: string; agent: boolean };
};

/**
 * The part of one entry of the app's terminal list the chat view reads: its address, its finished turns, its status
 * word, its program and its labels. The list holds a terminal whether or not a pane shows it, so a parked terminal is found here.
 */
export type TerminalRow = {
  address: string;
  turn?: unknown;
  status?: unknown;
  program?: unknown;
  labels?: unknown;
};

/** The program of a terminal row, as the program table names it. */
export type TerminalProgram = { name: string; key: string; agent: boolean; icon: ProgramIcon | undefined };

export type ChatState =
  | {
      kind: "unlinked";
      program: string;
      icon: ProgramIcon | undefined;
      status: Status | undefined;
      headline: string;
      hint: string;
      action: "Terminal";
    }
  | { kind: "no-agent"; headline: string; action: "Terminal" };

const NO_AGENT: ChatState = { kind: "no-agent", headline: "No agent in this pane", action: "Terminal" };

const unlinked = (program: string, icon: ProgramIcon | undefined, status: Status | undefined): ChatState => ({
  kind: "unlinked",
  program,
  icon,
  status,
  headline: "No conversation linked",
  hint: "Start or /resume the session once the chat's session hook is installed to link it.",
  action: "Terminal",
});

/**
 * A status word as an agent's status, when it is one.
 *
 * @param {unknown} word - The word a list gives.
 * @returns {Status | undefined} The status; undefined for any other word or value.
 */
const statusOf = (word: unknown): Status | undefined =>
  typeof word === "string" && STATUSES.has(word) ? (word as Status) : undefined;

/**
 * The program a terminal row names, read from the app's untyped row.
 *
 * @param {TerminalRow} row - One entry of the app's terminal list.
 * @returns {TerminalProgram | undefined} The program; undefined when the row names none or names it in another shape.
 */
export function programOf(row: TerminalRow): TerminalProgram | undefined {
  const program = row.program;
  if (typeof program !== "object" || program === null) return undefined;
  const { name, key, agent, icon, tint } = program as Record<string, unknown>;
  if (typeof name !== "string" || typeof key !== "string") return undefined;
  const drawn = typeof icon === "string" && icon !== "" ? { path: icon, tint: tint === true } : undefined;
  return { name, key, agent: agent === true, icon: drawn };
}

/** The lists a terminal's status is read from. */
export type StatusLists = { agents: readonly AgentRow[]; panes: readonly PaneRow[]; terminals: readonly TerminalRow[] };

/**
 * The status of one terminal, whichever agent or pane has the focus: what its own agent reports, else what its pane
 * does, else what the terminal list says of it (a parked terminal has no pane).
 *
 * @param {string} terminal - The terminal's address.
 * @param {StatusLists} lists - The agents that report a status, every pane with the program it runs, and every terminal.
 * @returns {Status | undefined} The status; undefined when nothing reports one an agent has for the terminal.
 */
export function statusOfTerminal(terminal: string, lists: StatusLists): Status | undefined {
  // Each list only when the one before says nothing: asking for one may read it from the app.
  return (
    lists.agents.find((agent) => agent.address === terminal)?.status ??
    lists.panes.find((pane) => pane.terminal === terminal)?.status ??
    statusOf(lists.terminals.find((row) => row.address === terminal)?.status)
  );
}

/** What the chat view reads from the app to pick its state. */
export type ChatInput = {
  /** The terminal the chat pane was opened for, from its props; undefined when the props name none. */
  terminal: string | undefined;
  agents: readonly Pick<AgentRow, "address" | "status" | "program">[];
  /** Every terminal, its program already read with `programOf`. */
  terminals: readonly { address: string; status?: unknown; program: TerminalProgram | undefined }[];
  /** Keys of the app's known agent programs. */
  agentPrograms: ReadonlySet<string>;
};

/**
 * Picks what the chat view shows for the terminal its props name, whichever pane has the focus: the terminal's agent
 * when it reports its status, else the terminal's program when the app's program table flags it as an agent or lists
 * it among its known agents (an agent on its setup screen sends no report and its program is not flagged, but the
 * table still names it). An agent on a workspace's core or another machine, whose ids carry that machine's name, is
 * named the same way.
 *
 * @param {ChatInput} input - The terminal named, the agents that report a status, every terminal and the known agent programs.
 * @returns {ChatState} The state to draw: an agent with no conversation linked, or no agent, also when the terminal is gone.
 */
export function chatStateOf({ terminal, agents, terminals, agentPrograms }: ChatInput): ChatState {
  if (terminal === undefined) return NO_AGENT;
  const row = terminals.find((candidate) => candidate.address === terminal);
  if (row === undefined) return NO_AGENT;
  const agent = agents.find((candidate) => candidate.address === terminal);
  const { program } = row;
  if (agent !== undefined) return unlinked(agent.program.name, program?.icon, agent.status);
  if (program !== undefined && (program.agent || agentPrograms.has(program.key)))
    return unlinked(program.name, program.icon, statusOf(row.status));
  return NO_AGENT;
}
