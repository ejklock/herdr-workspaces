// Test design: the status bar program, driven through its public entry (`#ui/status/index.ts`).
//
// | Case                            | Level           | Scenario                                        | Asserts                                              |
// | agents counted by status        | unit (facts)    | blocked x2, working, idle, done, unknown        | total 6, needs you 2                                 |
// | machine and branch              | unit (facts)    | active space on a machine with a branch / none  | machine and branch of the active space, else null    |
// | agent parked behind a chat pane | unit (facts)    | chat pane stands in for a terminal              | counted once, and counted as needing you when blocked|
// | a project in focus              | unit, mounted   | the switch on, agents in two spaces             | the project named, only its agents counted           |
// | draws a local space             | mounted, scripted host | no machine, no branch, Linux             | texts: default, 0 agents, Ctrl shortcut              |
// | draws a remote space            | mounted         | machine, branch, one blocked agent, macOS       | machine, branch, count, needs you, the Command mark  |
// | palette click                   | mounted         | click the shortcut                              | the run command for app.palette reaches the adapter  |
// | a reading changes               | mounted         | the host's facts change, then a render          | the redraw shows the new count                       |
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mountOnScriptedHost } from "@herdr-ade/view-program/testing";
import { THEME, noFailureExpected, recordingAdapters } from "../switcher/rig.ts";
import { byId, callArgs, click, texts } from "../switcher/tree.ts";

const { statusProgram, statusFacts } = await import("#ui/status/index.ts");

const agent = (address: string, status: string, space = "s1") => ({
  address,
  pane: `p-${address}`,
  space,
  space_name: space,
  tab: "tab1",
  status,
});

const space = (id: string, extra: object = {}) => ({
  id,
  name: id,
  active: false,
  machine: null,
  branch: null,
  tabs: [{ id: "tab1", index: 1, name: "One" }],
  ...extra,
});

describe("the status bar's facts", () => {
  it("counts every agent, and counts as needing you only the blocked ones", () => {
    const agents = ["blocked", "blocked", "working", "idle", "done", "unknown"].map((status, i) =>
      agent(`t${i}`, status),
    );
    const facts = statusFacts(agents, [], [], [space("s1", { active: true })], undefined, null, undefined);
    assert.equal(facts.total, 6);
    assert.equal(facts.needs, 2);
  });

  it("names the active space's machine and branch, and none for a space that has neither", () => {
    const spaces = [space("s0"), space("s1", { active: true, machine: "abby", branch: "main" })];
    assert.deepEqual(
      [
        statusFacts([], [], [], spaces, undefined, null, undefined).machine,
        statusFacts([], [], [], spaces, undefined, null, undefined).branch,
      ],
      ["abby", "main"],
    );
    const plain = statusFacts([], [], [], [space("s1", { active: true })], undefined, null, undefined);
    assert.deepEqual([plain.machine, plain.branch], [null, null]);
    const none = statusFacts([], [], [], [space("s1")], undefined, null, undefined);
    assert.deepEqual([none.machine, none.branch], [null, null]);
  });

  it("counts an agent whose pane turned into its chat once, with the status its terminal reports", () => {
    const spaces = [space("s1", { active: true })];
    const panes = [{ pane: "chat1", mod: "chat-view", tab: "tab1" }];
    const terminals = [{ address: "t9", state: "live", status: "blocked" }];
    const facts = statusFacts([], terminals, panes, spaces, [["chat1", "t9"]], null, undefined);
    assert.deepEqual([facts.total, facts.needs], [1, 1]);
    const listed = statusFacts([agent("t9", "blocked")], terminals, panes, spaces, [["chat1", "t9"]], null, undefined);
    assert.deepEqual([listed.total, listed.needs], [1, 1]);
  });
});

describe("the status bar while a project is in focus", () => {
  const spaces = [space("s1", { active: true, name: "Herdr" }), space("s2")];
  const agents = [agent("a", "working"), agent("b", "blocked", "s2")];

  it("names the project and counts only its agents", () => {
    const facts = statusFacts(agents, [], [], spaces, undefined, true, undefined);
    assert.deepEqual([facts.project, facts.total, facts.needs], ["Herdr", 1, 0]);
    const off = statusFacts(agents, [], [], spaces, undefined, null, undefined);
    assert.deepEqual([off.project, off.total, off.needs], [null, 2, 1]);
  });

  it("counts the agents of a space at the same repository", () => {
    const shared = { s1: "repo", s2: "repo" };
    const facts = statusFacts(agents, [], [], spaces, undefined, true, shared);
    assert.deepEqual([facts.project, facts.total, facts.needs], ["Herdr", 2, 1]);
  });

  it("draws the project's name and says the agents are its own", () => {
    const { host, state } = mountStatus();
    const drawn = (total: number) => {
      state.facts = { project: "Herdr", machine: null, branch: null, total, needs: 0 };
      host.invalidate();
      host.settle();
      return texts(host.drawn!);
    };
    assert.ok(drawn(1).includes("Herdr"));
    assert.ok(drawn(1).includes("1 agent here"));
    assert.ok(drawn(2).includes("2 agents here"));
  });
});

/** A status bar mounted on the scripted host with the host's state in `state`. */
function mountStatus() {
  const state = {
    theme: THEME,
    platform: "linux" as string | null,
    facts: {
      project: null as string | null,
      machine: null as string | null,
      branch: null as string | null,
      total: 0,
      needs: 0,
    },
  };
  const program = statusProgram({ theme: () => state.theme, platform: () => state.platform, facts: () => state.facts });
  const seen: unknown[] = [];
  const host = mountOnScriptedHost(program, { adapters: recordingAdapters(seen), commandFailed: noFailureExpected });
  host.settle();
  return { state, seen, host, program };
}

describe("the status bar drawn on the scripted host", () => {
  it("shows a local space: the default machine, no branch, no agents, the Ctrl shortcut", () => {
    const { host } = mountStatus();
    assert.deepEqual(texts(host.drawn!), ["default", "0 agents", "Ctrl Shift P  commands"]);
  });

  it("shows a remote space: its machine and branch, the agent count, how many need you, the Command mark", () => {
    const { host, state } = mountStatus();
    state.facts = { project: null, machine: "abby", branch: "main", total: 3, needs: 1 };
    state.platform = "macos";
    host.invalidate();
    host.settle();
    // The stand-in cannot say where a `when` branch sits among its siblings, so the texts are compared as a set.
    assert.deepEqual(
      texts(host.drawn!).toSorted(),
      ["abby", "main", "3 agents", "· 1 needs you", "⌘ Shift P  commands"].toSorted(),
    );
  });

  it("shows no needs-you mark while nothing is blocked", () => {
    const { host, state } = mountStatus();
    state.facts = { project: null, machine: null, branch: null, total: 2, needs: 0 };
    host.invalidate();
    host.settle();
    assert.equal(
      texts(host.drawn!).some((text) => text.includes("needs you")),
      false,
    );
  });

  it("draws the bar from the theme: the chrome fill, the border above, the muted text", () => {
    const { host } = mountStatus();
    assert.deepEqual(callArgs(host.drawn!, "bg"), [THEME.chrome]);
    assert.deepEqual(callArgs(host.drawn!, "border_color"), [THEME.border]);
    assert.deepEqual(callArgs(host.drawn!, "text_color"), [THEME.muted]);
    assert.deepEqual(callArgs(host.drawn!, "text_size"), [11.8]);
  });

  it("asks the host to open the command palette when the shortcut is clicked", () => {
    const { host, seen } = mountStatus();
    click(byId(host.drawn!, "palette"));
    host.settle();
    assert.deepEqual(seen, [{ type: "run", name: "app.palette" }]);
  });

  it("draws the new count when what the host holds changes", () => {
    const { host, state } = mountStatus();
    state.facts = { project: null, machine: null, branch: null, total: 5, needs: 0 };
    host.invalidate();
    host.settle();
    assert.ok(texts(host.drawn!).includes("5 agents"));
  });
});
