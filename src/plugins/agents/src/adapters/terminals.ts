// What the chat view reads of the app's terminals: the lists a status is read from, what the drawing shows of the one
// terminal a pane is for, and which harness's reading of a prompt or a request answers for a terminal. Every reading
// takes the lists afresh. It imports nothing from Herdr or the kit, so a node test runs it over lists that are fakes.
import { agentTurnsOf } from "@herdr-ade/kernel";
import type { Observed } from "#chat-view/looks.ts";
import {
  programOf,
  statusOfTerminal,
  type AgentRow,
  type PaneRow,
  type StatusLists,
  type TerminalRow,
} from "#chat-view/state.ts";
import type { AppSeen, SeenAgent, SeenRow } from "#ui/conversation/model.ts";
import { promptReaderFor, requestAdapterFor } from "./registry.ts";

/** What the readings take from the host. */
export type TerminalHost = {
  readonly agents: () => AgentRow[];
  readonly panes: () => (PaneRow & { branch: string | null })[];
  /** The app's terminal list, parked terminals included, whose rows the app does not type. */
  readonly terminals: () => Record<string, unknown>[];
  readonly settings: () => Record<string, unknown>;
  readonly layoutOptions: () => Record<string, boolean | string>;
  readonly theme: () => Record<string, string>;
  readonly window: () => { readonly active: boolean } | null;
  /** The machines last listed as running on this computer; undefined until a listing answered. */
  readonly local: () => readonly string[] | undefined;
};

/** The readings of the app's terminals, each of the lists as they are when it is called. */
export type TerminalReads = {
  /** Each terminal's address, finished turns, status word, program and labels, parked ones included. */
  readonly rows: () => TerminalRow[];
  /** The lists a terminal's status is read from, each read from the app when it is first asked for: at most once a call. */
  readonly statusLists: () => StatusLists;
  /** What the drawing shows of the app, narrowed to one terminal; undefined for a pane that names none. */
  readonly appSeen: (terminal: string | undefined) => AppSeen;
  /** Every terminal's address and its agent's status. */
  readonly observed: () => Observed;
  /** The reading of the prompt of the program in the terminal; undefined for a program with none. */
  readonly promptReader: (terminal: string) => ReturnType<typeof promptReaderFor>;
  /** How the requests of the program in the terminal are read and answered; undefined for a program with none. */
  readonly requestAdapter: (terminal: string) => ReturnType<typeof requestAdapterFor>;
};

/** A terminal's row as the drawing reads it, with no other field of the app's row. */
const seenRow = (row: TerminalRow): SeenRow => ({
  address: row.address,
  status: typeof row.status === "string" ? row.status : undefined,
  program: programOf(row),
});

/** A terminal's agent as the drawing reads it, with no other field of the app's entry. */
const seenAgent = ({ address, status, program }: AgentRow): SeenAgent => ({
  address,
  status,
  program: { name: program.name },
});

/** A read of the host made when its value is first asked for, and never again. */
function onFirstAsk<Value>(read: () => Value): () => Value {
  let held: { readonly value: Value } | undefined;
  return () => (held ??= { value: read() }).value;
}

/**
 * The readings of the app's terminals.
 *
 * @param {TerminalHost} host - The app's lists, its settings and look, and the machines last listed.
 * @returns {TerminalReads} The readings; none keeps anything between two calls.
 */
export function terminalReads(host: TerminalHost): TerminalReads {
  const rows = (): TerminalRow[] =>
    host.terminals().map((row) => ({
      address: String(row["address"]),
      turn: row["turn"],
      status: row["status"],
      program: row["program"],
      labels: row["labels"],
    }));
  // An agent's own report answers for its terminal, which leaves the panes and the terminals, the longer lists, unread.
  const statusLists = (): StatusLists => {
    const given = { agents: onFirstAsk(host.agents), panes: onFirstAsk(host.panes), terminals: onFirstAsk(rows) };
    return {
      get agents() {
        return given.agents();
      },
      get panes() {
        return given.panes();
      },
      get terminals() {
        return given.terminals();
      },
    };
  };
  const programKeyOf = (terminal: string): string | undefined => {
    const row = rows().find((candidate) => candidate.address === terminal);
    return row && programOf(row)?.key;
  };

  return {
    rows,
    statusLists,
    appSeen: (terminal) => {
      const given = host.settings();
      const panes = host.panes();
      const lists: StatusLists = { agents: host.agents(), panes, terminals: rows() };
      const row = lists.terminals.find((candidate) => candidate.address === terminal);
      const agent = lists.agents.find((candidate) => candidate.address === terminal);
      return {
        options: host.layoutOptions(),
        theme: host.theme(),
        zoom: Number(given["zoom"] ?? 1) || 1,
        mono: String(given["font_family"] ?? ""),
        branch: panes.find((pane) => pane.terminal !== null && pane.terminal === terminal)?.branch,
        row: row && seenRow(row),
        agent: agent && seenAgent(agent),
        status: terminal === undefined ? undefined : statusOfTerminal(terminal, lists),
        turns: { active: host.window()?.active === true, ...agentTurnsOf(row ?? {}) },
        local: host.local(),
      };
    },
    observed: () => {
      const lists = statusLists();
      return lists.terminals.map((row) => [row.address, statusOfTerminal(row.address, lists)] as const);
    },
    promptReader: (terminal) => {
      const key = programKeyOf(terminal);
      return key === undefined ? undefined : promptReaderFor(key);
    },
    requestAdapter: (terminal) => {
      const key = programKeyOf(terminal);
      return key === undefined ? undefined : requestAdapterFor(key);
    },
  };
}
