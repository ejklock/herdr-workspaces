import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  chatStateOf,
  programOf,
  statusOfTerminal,
  type AgentRow,
  type PaneRow,
  type TerminalRow,
} from "../../src/chat-view/state.ts";

const agent = (over: Partial<AgentRow> = {}): AgentRow => ({
  address: "t3",
  tab: "tab-1",
  status: "working",
  focused: true,
  program: { name: "Claude Code" },
  ...over,
});

const pane = (over: Partial<PaneRow> = {}): PaneRow => ({
  pane: "p3",
  terminal: "t3",
  tab: "tab-1",
  focused: true,
  status: null,
  program: { name: "Claude Code", key: "claude", agent: true },
  ...over,
});

const terminal = (
  address: string,
  program: { name: string; key: string; agent: boolean } | null,
  over: Partial<TerminalRow> = {},
): TerminalRow => ({
  address,
  program,
  ...over,
});
const claudeTerminal = (address = "t3", over: Partial<TerminalRow> = {}) =>
  terminal(address, { name: "Claude Code", key: "claude", agent: true }, over);
const shellTerminal = (address = "t7") => terminal(address, { name: "zsh", key: "shell", agent: false });

const stateOf = (
  shown: string | undefined,
  agents: readonly AgentRow[],
  terminals: readonly TerminalRow[],
  agentPrograms: readonly string[] = [],
) =>
  chatStateOf({
    terminal: shown,
    agents,
    terminals: terminals.map((row) => ({ ...row, program: programOf(row) })),
    agentPrograms: new Set(agentPrograms),
  });

const NO_AGENT = { kind: "no-agent", headline: "No agent in this pane", action: "Terminal" };
const HINT = "Start or /resume the session once the chat's session hook is installed to link it.";

describe("the state a chat view shows for the terminal its props name", () => {
  it("names the program and status of that terminal's reporting agent and says no conversation is linked", () => {
    assert.deepEqual(stateOf("t3", [agent()], [claudeTerminal()]), {
      kind: "unlinked",
      program: "Claude Code",
      icon: undefined,
      status: "working",
      headline: "No conversation linked",
      hint: HINT,
      action: "Terminal",
    });
  });

  it("shows the agent of the terminal its props name while another agent has the focus", () => {
    const agents = [
      agent({ address: "t3", focused: true }),
      agent({ address: "t2", focused: false, status: "blocked", program: { name: "Pi" } }),
    ];
    const state = stateOf("t2", agents, [claudeTerminal("t3"), claudeTerminal("t2")]);
    assert.equal(state.kind === "unlinked" ? `${state.program} ${state.status}` : state.kind, "Pi blocked");
  });

  it("shows the same whichever agent the focus moves to", () => {
    const terminals = [claudeTerminal("t3"), claudeTerminal("t2")];
    const onThree = stateOf(
      "t2",
      [agent({ address: "t3", focused: true }), agent({ address: "t2", focused: false, program: { name: "Pi" } })],
      terminals,
    );
    const onTwo = stateOf(
      "t2",
      [agent({ address: "t3", focused: false }), agent({ address: "t2", focused: true, program: { name: "Pi" } })],
      terminals,
    );
    assert.deepEqual(onThree, onTwo);
  });

  it("says there is no agent when its props name a terminal the app no longer lists, even while the agent list still names it", () => {
    assert.deepEqual(stateOf("t3", [agent()], [shellTerminal()]), NO_AGENT);
  });

  it("says there is no agent when its props name no terminal", () => {
    assert.deepEqual(stateOf(undefined, [agent()], [claudeTerminal()]), NO_AGENT);
  });

  it("prefers the agent's own report over the program the terminal list names", () => {
    const state = stateOf("t3", [agent({ status: "blocked", program: { name: "Pi" } })], [claudeTerminal()]);
    assert.equal(state.kind === "unlinked" ? `${state.program} ${state.status}` : state.kind, "Pi blocked");
  });
});

describe("the state a chat view shows for an agent that sends no status report", () => {
  it("names the program the terminal list flags as an agent, with the terminal's status when it is one an agent reports", () => {
    const state = stateOf("t3", [], [claudeTerminal("t3", { status: "idle" })]);
    assert.deepEqual(state, {
      kind: "unlinked",
      program: "Claude Code",
      icon: undefined,
      status: "idle",
      headline: "No conversation linked",
      hint: HINT,
      action: "Terminal",
    });
  });

  it("carries the icon the terminal list has for the program, whether or not its agent reports", () => {
    const icon = { path: "icons/claude.svg", tint: false };
    const row = claudeTerminal();
    const listed = { ...row, program: { ...(row.program as object), icon: icon.path, tint: icon.tint } };
    for (const agents of [[], [agent()]]) {
      const state = stateOf("t3", agents, [listed]);
      assert.deepEqual(state.kind === "unlinked" ? state.icon : state.kind, icon);
    }
  });

  it("carries no status when the terminal's status is not one an agent reports", () => {
    const state = stateOf("t3", [], [claudeTerminal("t3", { status: "running" })]);
    assert.equal(state.kind === "unlinked" ? state.status : "no state", undefined);
  });

  it("recognizes a program that is one of the app's known agents although the list does not flag it", () => {
    const state = stateOf(
      "t3",
      [],
      [terminal("t3", { name: "OpenCode", key: "opencode", agent: false })],
      ["claude", "pi", "opencode"],
    );
    assert.equal(state.kind === "unlinked" ? state.program : undefined, "OpenCode");
  });

  it("does not take a program that is neither flagged nor a known agent for an agent", () => {
    assert.deepEqual(
      stateOf("t3", [], [terminal("t3", { name: "Neovim", key: "nvim", agent: false })], ["claude", "pi", "opencode"]),
      NO_AGENT,
    );
  });

  it("says there is no agent for a shell, or for a terminal whose row names no program", () => {
    assert.deepEqual(
      [stateOf("t7", [], [shellTerminal()]), stateOf("t3", [], [terminal("t3", null)])],
      [NO_AGENT, NO_AGENT],
    );
  });
});

describe("the state a chat view shows for an agent on a workspace core or another machine", () => {
  it("names a reporting agent whose id carries its core's name, as one on this computer", () => {
    const state = stateOf(
      "base-digital/t3",
      [agent({ address: "base-digital/t3" })],
      [claudeTerminal("base-digital/t3")],
    );
    assert.deepEqual(state, {
      kind: "unlinked",
      program: "Claude Code",
      icon: undefined,
      status: "working",
      headline: "No conversation linked",
      hint: HINT,
      action: "Terminal",
    });
  });

  it("names an unreported agent on another machine by its program", () => {
    const state = stateOf("box/t3", [], [terminal("box/t3", { name: "Pi", key: "pi", agent: false })], ["pi"]);
    assert.equal(state.kind === "unlinked" ? state.program : undefined, "Pi");
  });
});

describe("the action offered by every state", () => {
  it("offers the Terminal action in every state", () => {
    const states = [
      stateOf("t3", [agent()], [claudeTerminal()]),
      stateOf("t3", [], [claudeTerminal()]),
      stateOf(undefined, [], []),
    ];
    assert.deepEqual(
      states.map((state) => state.action),
      ["Terminal", "Terminal", "Terminal"],
    );
  });
});

describe("the status of one terminal", () => {
  it("is the status of the terminal's own agent, which wins over the status of its pane", () => {
    const lists = {
      agents: [agent({ address: "t3", status: "working" })],
      panes: [pane({ terminal: "t3", status: "idle" })],
      terminals: [],
    };
    assert.equal(statusOfTerminal("t3", lists), "working");
  });

  it("is the status of the terminal's pane when no agent reports one for it", () => {
    assert.equal(
      statusOfTerminal("t3", { agents: [], panes: [pane({ terminal: "t3", status: "done" })], terminals: [] }),
      "done",
    );
  });

  it("is the status the terminal list gives a terminal with no pane, as a parked one", () => {
    assert.equal(
      statusOfTerminal("t3", { agents: [], panes: [], terminals: [claudeTerminal("t3", { status: "blocked" })] }),
      "blocked",
    );
  });

  it("is none when nothing reports a status an agent has for it", () => {
    const lists = {
      agents: [agent({ address: "t9" })],
      panes: [pane({ terminal: "t3", status: null })],
      terminals: [claudeTerminal("t3", { status: "running" })],
    };
    assert.equal(statusOfTerminal("t3", lists), undefined);
  });

  it("ignores another terminal's agent, even when that agent has the focus", () => {
    const focused = agent({ address: "t4", status: "blocked", focused: true });
    assert.equal(
      statusOfTerminal("t3", { agents: [focused], panes: [pane({ terminal: "t3", status: "done" })], terminals: [] }),
      "done",
    );
  });
});
