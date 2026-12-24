// Test design: the terminals of the project in focus, from what Herdr lists.
//
// | Case              | Scenario                                                        | Asserts                                   |
// | which             | an agent's, another space's, a mod's pane, a plain terminal     | only the plain terminal of the project    |
// | parked agent      | a terminal behind a chat pane, listed as an agent               | left out                                  |
// | title             | named pane, named tab, numbered tab, two in one tab, nothing    | the most telling name                     |
// | running           | a shell, another program, a program not known                   | idle at the shell's prompt, else running  |
// | order and unknown | two tabs; a project Herdr does not list                         | tab order; no rows                        |
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { PaneFact } from "#ui/agents/model.ts";
import { terminalRows } from "#ui/agents/terminals.ts";
import { agent, fleet } from "./fixtures.ts";

const ZSH = { key: "shell", name: "zsh", shell: true };
const NODE = { key: "node", name: "node", shell: false };
const pane = (id: string, tab: string, extra: Partial<PaneFact> = {}): PaneFact => ({
  pane: id,
  tab,
  terminal: `t-${id}`,
  title: "",
  program: ZSH,
  ...extra,
});

const tabs = [
  { id: "one", index: 1, name: "npm test" },
  { id: "two", index: 2, name: "2" },
];
const spaces = [
  { id: "s1", name: "One", tabs },
  { id: "s2", name: "Two", tabs: [{ id: "far", index: 1, name: "far" }] },
];

const rowsOf = (panes: readonly PaneFact[], listed: readonly string[] = [], project = "s1") =>
  terminalRows(fleet([agent("a", "idle")], { panes, spaces }), project, new Map(listed.map((t) => [t, "idle"])));

describe("the terminals of a project", () => {
  it("are the panes of its tabs that run no agent and are no mod", () => {
    const panes = [
      pane("p1", "one"),
      pane("p2", "two", { terminal: "t-agent" }),
      pane("p3", "two", { terminal: null, mod: "chat-view" }),
      pane("p4", "far"),
    ];
    assert.deepEqual(
      rowsOf(panes, ["t-agent"]).map((row) => row.pane),
      ["p1"],
    );
  });

  it("follow the order of the tabs, and are none for a space Herdr does not list", () => {
    const panes = [pane("p2", "two"), pane("p1", "one")];
    assert.deepEqual(
      rowsOf(panes).map((row) => row.pane),
      ["p1", "p2"],
    );
    assert.deepEqual(rowsOf(panes, [], "gone"), []);
  });

  it("are called by the pane's name, the tab's when alone in it, or what they run", () => {
    const titleOf = (...panes: PaneFact[]) => rowsOf(panes).map((row) => row.title);
    assert.deepEqual(titleOf(pane("p", "one", { name: "server" })), ["server"]);
    assert.deepEqual(titleOf(pane("p", "one")), ["npm test"]);
    assert.deepEqual(titleOf(pane("p", "two")), ["zsh"]);
    assert.deepEqual(titleOf(pane("p", "one"), pane("q", "one", { program: NODE })), ["zsh", "node"]);
    const { program: _program, ...bare } = pane("p", "two", { title: "~/work" });
    assert.deepEqual(titleOf(bare), ["~/work"]);
    assert.deepEqual(titleOf({ ...bare, title: "" }), ["Terminal"]);
  });

  it("are idle at a shell's prompt and running otherwise, and say which one has the keyboard", () => {
    const rows = rowsOf([pane("p", "one", { focused: true }), pane("q", "two", { program: NODE })]);
    assert.deepEqual(
      rows.map(({ running, focused }) => [running, focused]),
      [
        [false, true],
        [true, false],
      ],
    );
  });
});
