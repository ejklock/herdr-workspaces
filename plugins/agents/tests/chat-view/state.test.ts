import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { chatStateOf, statusOfTerminal, type AgentRow, type FocusRow, type PaneRow } from "../../src/chat-view/state.ts";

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
  program: { name: "Claude Code", key: "[MASKED by secret-mask: original value hidden for security]", agent: true },
  ...over,
});

const shellPane = (over: Partial<PaneRow> = {}): PaneRow =>
  pane({ pane: "p7", terminal: "t7", program: { name: "zsh", key: "[MASKED by secret-mask: original value hidden for security]", agent: false }, ...over });

/** The pane of an agent that has sent no status report: the program table names it but does not flag it. */
const unreportedPane = (key: string, name: string, over: Partial<PaneRow> = {}): PaneRow =>
  pane({ program: { name, key, agent: false }, ...over });

const focus = (over: Partial<FocusRow> = {}): FocusRow => ({ tab: "tab-1", pane: "p3", terminal: "t3", agent: "t3", ...over });

const stateOf = (
  focusRow: FocusRow | null,
  agents: readonly AgentRow[],
  panes: readonly PaneRow[],
  agentPrograms: readonly string[] = [],
) => chatStateOf({ focus: focusRow, agents, panes, agentPrograms: new Set(agentPrograms) });

const NO_AGENT = { kind: "no-agent", headline: "No agent in this tab", action: "Terminal" };
const HINT = "Start or /resume the session once the chat's session hook is installed to link it.";

describe("the state the chat view shows for a reporting agent", () => {
  it("names the program and status of a focused agent on this machine and says no conversation is linked", () => {
    const state = stateOf(focus(), [agent()], [pane({ status: "working" })]);
    assert.deepEqual(state, {
      kind: "unlinked",
      program: "Claude Code",
      status: "working",
      headline: "No conversation linked",
      hint: HINT,
      action: "Terminal",
    });
  });

  it("carries the status the agent has now", () => {
    const state = stateOf(focus(), [agent({ status: "blocked", program: { name: "Pi" } })], []);
    assert.equal(state.kind === "unlinked" ? state.status : undefined, "blocked");
    assert.equal(state.kind === "unlinked" ? state.program : undefined, "Pi");
  });

  it("finds the agent of the focused pane when the app names no agent in the focus", () => {
    const state = stateOf(focus({ agent: null }), [agent({ address: "t9", focused: true })], []);
    assert.equal(state.kind, "unlinked");
  });

  it("prefers the agent's own report over the program table when both describe the pane", () => {
    const state = stateOf(focus({ agent: null }), [agent({ status: "blocked", program: { name: "Pi" } })], [pane()]);
    assert.equal(state.kind === "unlinked" ? state.status : undefined, "blocked");
    assert.equal(state.kind === "unlinked" ? state.program : undefined, "Pi");
  });
});

describe("the state the chat view shows for an agent that sends no status report", () => {
  it("names the program of the focused pane, with no status, when the program table flags it an agent", () => {
    const state = stateOf(focus({ agent: null }), [], [pane()]);
    assert.deepEqual(state, {
      kind: "unlinked",
      program: "Claude Code",
      status: undefined,
      headline: "No conversation linked",
      hint: HINT,
      action: "Terminal",
    });
  });

  it("recognizes a pane whose program is one of the app's known agents although the table does not flag it", () => {
    const state = stateOf(focus({ agent: null }), [], [unreportedPane("opencode", "OpenCode")], ["claude", "pi", "opencode"]);
    assert.equal(state.kind === "unlinked" ? state.program : undefined, "OpenCode");
    assert.equal(state.kind === "unlinked" ? state.status : "no state", undefined);
  });

  it("does not take a program that is neither flagged nor a known agent for an agent", () => {
    const state = stateOf(focus({ agent: null }), [], [unreportedPane("nvim", "Neovim")], ["claude", "pi", "opencode"]);
    assert.deepEqual(state, NO_AGENT);
  });

  it("finds the pane through the focused terminal when the focus names no pane", () => {
    const state = stateOf(focus({ agent: null, pane: null }), [], [shellPane({ focused: false }), pane({ focused: false })]);
    assert.equal(state.kind === "unlinked" ? state.program : undefined, "Claude Code");
  });

  it("ignores an agent program running in a pane that is not the focused one", () => {
    const state = stateOf(focus({ agent: null, terminal: "t7", pane: "p7" }), [], [shellPane(), pane({ focused: false })]);
    assert.deepEqual(state, NO_AGENT);
  });
});

describe("the state the chat view shows when no agent is focused", () => {
  it("says there is no agent in the tab when nothing is focused", () => {
    assert.deepEqual(stateOf(null, [agent()], [pane()]), NO_AGENT);
  });

  it("says there is no agent in the tab when the focused terminal is not an agent", () => {
    const state = stateOf(focus({ terminal: "t7", pane: "p7", agent: null }), [agent({ focused: false })], [shellPane()]);
    assert.deepEqual(state, NO_AGENT);
  });

  it("says there is no agent in the tab when the focused program is a shell", () => {
    assert.deepEqual(stateOf(focus({ terminal: "t7", pane: "p7", agent: null }), [], [shellPane()]), NO_AGENT);
  });

  it("says there is no agent in the tab when the only agent runs in another tab", () => {
    const state = stateOf(focus({ agent: null }), [agent({ tab: "tab-2" })], [pane({ tab: "tab-2" })]);
    assert.deepEqual(state, NO_AGENT);
  });
});

describe("the state the chat view shows for an agent on a workspace core or another machine", () => {
  it("names a reporting agent whose id carries its core's name, as one on this computer", () => {
    const state = stateOf(focus({ terminal: "base-digital/t3", agent: "base-digital/t3" }), [agent({ address: "base-digital/t3" })], []);
    assert.deepEqual(state, { kind: "unlinked", program: "Claude Code", status: "working", headline: "No conversation linked", hint: HINT, action: "Terminal" });
  });

  it("names the listed agent when the focus names no agent and only the agent's address carries the machine prefix", () => {
    const state = stateOf(focus({ terminal: null, agent: null }), [agent({ address: "box/t3", focused: true })], []);
    assert.equal(state.kind, "unlinked");
  });

  it("names an unreported agent whose pane belongs to another machine by its program", () => {
    const state = stateOf(focus({ terminal: "box/t3", pane: "box/p3", agent: null }), [], [unreportedPane("pi", "Pi", { pane: "box/p3", terminal: "box/t3" })], ["pi"]);
    assert.deepEqual(state, { kind: "unlinked", program: "Pi", status: undefined, headline: "No conversation linked", hint: HINT, action: "Terminal" });
  });

  it("says there is no agent in the tab when the focus names a remote agent the lists have not caught up with", () => {
    assert.deepEqual(stateOf(focus({ terminal: "box/t3", agent: "box/t3" }), [], []), NO_AGENT);
  });
});

describe("the action offered by every state", () => {
  it("offers the Terminal action in every state", () => {
    const states = [
      stateOf(focus(), [agent()], []),
      stateOf(focus({ agent: null }), [], [pane()]),
      stateOf(null, [], []),
      stateOf(focus({ agent: "box/t3", terminal: "box/t3" }), [agent({ address: "box/t3" })], []),
    ];
    assert.deepEqual(states.map(state => state.action), ["Terminal", "Terminal", "Terminal", "Terminal"]);
  });
});

describe("the status of one terminal", () => {
  it("is the status of the terminal's own agent, which wins over the status of its pane", () => {
    assert.equal(statusOfTerminal("t3", [agent({ address: "t3", status: "working" })], [pane({ terminal: "t3", status: "idle" })]), "working");
  });

  it("is the status of the terminal's pane when no agent reports one for it", () => {
    assert.equal(statusOfTerminal("t3", [], [pane({ terminal: "t3", status: "done" })]), "done");
  });

  it("is none when neither an agent nor a pane reports a status for it", () => {
    assert.equal(statusOfTerminal("t3", [agent({ address: "t9" })], [pane({ terminal: "t3", status: null })]), undefined);
  });

  it("ignores another terminal's agent, even when that agent has the focus", () => {
    const focused = agent({ address: "t4", status: "blocked", focused: true });
    assert.equal(statusOfTerminal("t3", [focused], [pane({ terminal: "t3", status: "done" })]), "done");
  });
});
