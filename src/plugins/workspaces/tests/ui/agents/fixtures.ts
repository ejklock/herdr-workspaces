// What the agents list reads from Herdr, as plain data a test composes.
import type { AgentFact, Fleet, Layout, Look, Stored, TerminalFact } from "#ui/agents/model.ts";

export const emptyStore = { version: 1 as const, workspaces: [], assign: {} };

/** An agent as Herdr lists it, with the fields the list reads. */
export function agent(address: string, status: string, extra: Partial<AgentFact> = {}): AgentFact {
  return {
    address,
    pane: `pane-${address}`,
    space: "s1",
    space_name: "One",
    tab: "tab-1",
    status,
    seq: 1,
    focused: false,
    program: { name: "Claude Code", key: "claude", agent: true },
    title: "",
    ...extra,
  };
}

/** A live terminal as Herdr lists it. */
export function terminal(address: string, extra: Partial<TerminalFact> = {}): TerminalFact {
  return { address, state: "live", status: "idle", ...extra };
}

/** Everything the list reads about the fleet, with one space and nothing else unless given. */
export function fleet(agents: readonly AgentFact[], extra: Partial<Fleet> = {}): Fleet {
  return {
    agents,
    terminals: agents.map((a) => terminal(a.address)),
    panes: [],
    spaces: [{ id: "s1", name: "One", tabs: [] }],
    chatPanes: undefined,
    active: undefined,
    shown: undefined,
    ...extra,
  };
}

export const look: Look = {
  theme: {
    foreground: "#eeeeee",
    popover: "#111111",
    border: "#222222",
    dim: "#777777",
    muted: "#999999",
    hover: "#333333",
    selected: "#444444",
    raised: "#555555",
    chrome: "#101010",
    input: "#666666",
    working: "#00aa00",
    blocked: "#ff0000",
    done: "#0000ff",
    accent: "#00ffff",
  },
  fontFamily: "",
};

export const layout: Layout = {
  collapsed: false,
  chat: false,
  sidebarWidth: 268,
  cardStyle: "task",
  spaceColors: {},
};

export const noStored: Stored = { pins: [], changed: {} };
