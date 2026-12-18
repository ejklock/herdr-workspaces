export type Status = "working" | "blocked" | "done" | "idle";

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

/** The part of the app's focus the chat view reads. */
export type FocusRow = {
  tab: string;
  pane: string | null;
  terminal: string | null;
  agent: string | null;
};

export type ChatState =
  | { kind: "unlinked"; program: string; status: Status | undefined; headline: string; hint: string; action: "Terminal" }
  | { kind: "no-agent"; headline: string; action: "Terminal" };

const NO_AGENT: ChatState = { kind: "no-agent", headline: "No agent in this tab", action: "Terminal" };

const unlinked = (program: string, status: Status | undefined): ChatState => ({
  kind: "unlinked",
  program,
  status,
  headline: "No conversation linked",
  hint: "Start or /resume the session once the chat's session hook is installed to link it.",
  action: "Terminal",
});

/** The agent the person is in: found by the focus's agent, else the tab's focused agent. */
export function focusedAgent(focus: FocusRow, agents: readonly AgentRow[]): AgentRow | undefined {
  return agents.find(a => a.address === focus.agent) ?? agents.find(a => a.focused && a.tab === focus.tab);
}

/** The pane the person is in: found by its terminal, else its id, else the tab's focused pane. */
export function focusedPane(focus: FocusRow, panes: readonly PaneRow[]): PaneRow | undefined {
  const inTab = panes.filter(pane => pane.tab === focus.tab);
  return (
    inTab.find(pane => focus.terminal !== null && pane.terminal === focus.terminal) ??
    inTab.find(pane => focus.pane !== null && pane.pane === focus.pane) ??
    inTab.find(pane => pane.focused)
  );
}

/**
 * The status of one terminal, whichever agent or pane has the focus: what its own agent reports, else what its pane does.
 *
 * @param {string} terminal - The terminal's address.
 * @param {readonly AgentRow[]} agents - The agents that report a status.
 * @param {readonly PaneRow[]} panes - Every pane with the program it runs.
 * @returns {Status | undefined} The status; undefined when nothing reports one for the terminal.
 */
export function statusOfTerminal(terminal: string, agents: readonly AgentRow[], panes: readonly PaneRow[]): Status | undefined {
  return agents.find(agent => agent.address === terminal)?.status ?? panes.find(pane => pane.terminal === terminal)?.status ?? undefined;
}

/** What the chat view reads from the app to pick its state. */
export type ChatInput = {
  focus: FocusRow | null;
  agents: readonly AgentRow[];
  panes: readonly PaneRow[];
  /** Keys of the app's known agent programs. */
  agentPrograms: ReadonlySet<string>;
};

/**
 * Picks what the chat view shows for the focused agent: an agent that reports its status, else a pane whose program the
 * app's program table flags as an agent or lists among its known agents (an agent on its setup screen sends no report
 * and its program is not flagged, but the table still names it). An agent on a workspace's core or another machine, whose
 * ids carry that machine's name, is named the same way.
 *
 * @param {ChatInput} input - The app's focus, the agents that report a status, every pane with the program it runs and the known agent programs.
 * @returns {ChatState} The state to draw: an agent with no conversation linked, or no agent in the tab.
 */
export function chatStateOf({ focus, agents, panes, agentPrograms }: ChatInput): ChatState {
  if (focus === null) return NO_AGENT;
  const agent = focusedAgent(focus, agents);
  const pane = focusedPane(focus, panes);
  if (agent !== undefined) return unlinked(agent.program.name, agent.status);
  if (pane !== undefined && (pane.program.agent || agentPrograms.has(pane.program.key))) {
    return unlinked(pane.program.name, pane.status ?? undefined);
  }
  return NO_AGENT;
}
