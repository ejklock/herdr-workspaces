// The agents role as the sidebar's main entry runs it: the real role, wired to a stand-in Herdr and the recording kit.
import { afterEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { CHAT_PANES_SHARED } from "@herdr-ade/kernel";
import { ScriptedHost, type ElementNode } from "@herdr-ade/view-program/testing";
import { PROJECT_FOCUS_KEY } from "#kernel/focus.ts";
import { SPACE_REPOS_KEY } from "#kernel/project-spaces.ts";
import { agent } from "./fixtures.ts";

const HERDR = new URL("./herdr-world.ts", import.meta.url).href;
registerHooks({
  resolve: (specifier, context, nextResolve) =>
    specifier === "herdr" ? { url: HERDR, shortCircuit: true } : nextResolve(specifier, context),
});

const stored: Record<string, string> = {};
Object.assign(globalThis, {
  localStorage: {
    getItem: (key: string) => stored[key] ?? null,
    setItem: (key: string, value: string) => {
      stored[key] = value;
    },
  },
});

const { default: Agents } = await import("#roles/agents.ts");
const { world, reset } = await import("./herdr-world.ts");

const STORE_FILE = "/home/app/workspaces/workspaces.json";

afterEach(() => {
  reset();
  for (const key of Object.keys(stored)) delete stored[key];
});

function nodes(node: ElementNode | string): ElementNode[] {
  return typeof node === "string" ? [] : [node, ...node.children.flatMap(nodes)];
}

const idOf = (node: ElementNode): string | undefined =>
  node.calls.find((c) => c.name === "id")?.args[0] as string | undefined;

function drawn(host: ScriptedHost): ElementNode {
  assert.ok(host.drawn !== null && typeof host.drawn !== "string", "the role drew no element");
  return host.drawn;
}

/** The ids of the rows of the list, in the order they are drawn. */
function listIds(host: ScriptedHost): string[] {
  const list = nodes(drawn(host)).find((n) => idOf(n) === "ag-list");
  assert.ok(list, "no list");
  return list.children.map((n) => (typeof n === "string" ? "" : (idOf(n) ?? "")));
}

function press(host: ScriptedHost, id: string): void {
  const node = nodes(drawn(host)).find((n) => idOf(n) === id);
  assert.ok(node, `no element with the id ${id}`);
  const handler = node.calls.find((c) => c.name === "on_click")?.args[0] as (...args: unknown[]) => void;
  handler({}, { stop_propagation: () => {} });
}

function startRole(props: Record<string, unknown> = {}): ScriptedHost {
  world.props = props;
  const host = new ScriptedHost(Agents as never, props, {}, []);
  host.settle();
  return host;
}

const tabs = [{ id: "tab-1", index: 1, name: "Local work" }];

function twoMachines(): void {
  world.spaces = [
    { id: "s1", name: "Local", machine: null, tabs },
    { id: "far/f1", name: "Far", machine: "far", tabs: [{ id: "far/tab-9", index: 1, name: "Far work" }] },
  ];
  world.agents = [
    agent("t1", "working", { space: "s1", tab: "tab-1" }),
    agent("far/t9", "idle", { space: "far/f1", tab: "far/tab-9", space_name: "Far" }),
  ];
  world.terminals = [
    { address: "t1", state: "live", status: "working" },
    { address: "far/t9", state: "live", status: "idle" },
  ];
}

describe("the agents role in the sidebar", () => {
  it("lists the agents of the space Herdr lists, and no other workspace's", () => {
    twoMachines();
    const host = startRole();
    assert.deepEqual(listIds(host), ["sec-2", "ag-t1"]);
  });

  it("lists in focus the agents of every space at the shown one's repository", () => {
    world.spaces = ["app", "fix", "site"].map((id) => ({
      id,
      name: id,
      active: id === "app",
      machine: null,
      tabs: [],
    }));
    world.agents = ["app", "fix", "site"].map((space) => agent(`t-${space}`, "working", { space }));
    world.shared[PROJECT_FOCUS_KEY] = true;
    world.shared[SPACE_REPOS_KEY] = { app: "repo", fix: "repo", site: "other" };
    assert.deepEqual(listIds(startRole({ focus: true })), ["sec-2", "ag-t-app", "ag-t-fix"]);
  });

  it("lists an agent shown as a chat as done until a person looks at its turn", () => {
    twoMachines();
    world.agents = [];
    world.panes = [{ pane: "p9", mod: "chat-view", tab: "tab-1" }];
    world.shared[CHAT_PANES_SHARED] = [["p9", "t1"]];
    const ended = { address: "t1", state: "live", status: "done", turn: 4 };
    world.terminals = [{ ...ended, labels: { "herdr.seen": "3" } }];
    const host = startRole();
    assert.deepEqual(listIds(host), ["sec-3", "ag-t1"]);
    world.terminals = [{ ...ended, labels: { "herdr.seen": "4" } }];
    host.invalidate();
    host.settle();
    assert.deepEqual(listIds(host), ["sec-1", "ag-t1"]);
  });

  it("lists the agents of the workspace the window shows once it has read the workspace store", async () => {
    twoMachines();
    world.shared["workspaces.active"] = "w1";
    world.files[STORE_FILE] = JSON.stringify({
      version: 1,
      workspaces: [{ id: "w1", name: "Far", icon: "server", color: "ansi1", machine: "far" }],
      assign: {},
    });
    const host = startRole();
    assert.deepEqual(listIds(host), ["sec-2", "ag-t1"], "before the file is read, the store is empty");
    await host.idle();
    assert.deepEqual(listIds(host), ["sec-1", "ag-far/t9"]);
  });

  it("reads the workspace store again when its folder changes, and stops following it when the view closes", async () => {
    twoMachines();
    world.shared["workspaces.active"] = "w1";
    world.files[STORE_FILE] = JSON.stringify({ version: 1, workspaces: [], assign: {} });
    const host = startRole();
    await host.idle();
    assert.deepEqual(listIds(host), ["sec-2", "ag-t1"]);
    world.files[STORE_FILE] = JSON.stringify({
      version: 1,
      workspaces: [{ id: "w1", name: "Far", icon: "server", color: "ansi1", machine: "far" }],
      assign: {},
    });
    world.watchers.at(-1)?.wake(["/changed"]);
    await host.idle();
    assert.deepEqual(listIds(host), ["sec-1", "ag-far/t9"]);
    host.close();
    assert.equal(host.activeTasks, 0);
    assert.equal(world.watchers.at(-1)?.cancelled, true);
    const reads = world.calls.filter((c) => c.name === "readTextFile").length;
    world.files[STORE_FILE] = JSON.stringify({ version: 1, workspaces: [], assign: {} });
    world.watchers.at(-1)?.wake(["/changed"]);
    await host.idle();
    assert.equal(world.calls.filter((c) => c.name === "readTextFile").length, reads);
  });

  it("focuses the agent's pane through Herdr when its card is clicked", async () => {
    twoMachines();
    const host = startRole();
    press(host, "ag-t1");
    host.settle();
    await host.idle();
    assert.deepEqual(
      world.calls.filter((c) => c.name === "run"),
      [{ name: "run", args: ["pane.focus", { pane: "pane-t1" }] }],
    );
  });

  it("tells Herdr the order to navigate the agents in, and keeps the stamps in storage", async () => {
    twoMachines();
    world.agents = [
      agent("t1", "idle", { space: "s1", tab: "tab-1" }),
      agent("t2", "blocked", { space: "s1", tab: "tab-1" }),
    ];
    const host = startRole();
    await host.idle();
    assert.deepEqual(
      world.calls.filter((c) => c.name === "setAgentOrder"),
      [{ name: "setAgentOrder", args: [["t2", "t1"]] }],
    );
    const stamps = JSON.parse(stored["changed"] ?? "{}") as Record<string, { s: string }>;
    assert.deepEqual(Object.keys(stamps).toSorted(), ["t1", "t2"]);
  });

  it("starts with the pins an earlier run kept", () => {
    twoMachines();
    stored["pins"] = JSON.stringify(["t1"]);
    const host = startRole();
    assert.deepEqual(listIds(host), ["pinned", "ag-t1"]);
  });

  it("does not draw a card's new time while the window is hidden", (t) => {
    t.mock.timers.enable({ apis: ["Date"], now: 1_000_000 });
    twoMachines();
    const host = startRole();
    world.windowVisible = false;
    const before = host.renders;
    t.mock.timers.setTime(1_000_000 + 120_000);
    host.advance(3000);
    assert.equal(host.renders, before);
    world.windowVisible = true;
    host.advance(1000);
    assert.equal(host.renders, before + 1);
  });

  it("draws the section's sort button, and stops its clock when the view closes", () => {
    twoMachines();
    const host = startRole();
    assert.ok(nodes(drawn(host)).some((n) => idOf(n) === "ag-sort"));
    host.close();
    assert.equal(host.activeTimers, 0);
  });
});

describe("the agents role as the popup of the sort and the card style", () => {
  it("draws the menu with the card style the layout's options chose, and follows no store", async () => {
    world.layoutOptions = { agent_cards: "activity" };
    const host = startRole({ sortMenu: true, overlay: "o9" });
    await host.idle();
    const row = nodes(drawn(host)).find((n) => idOf(n) === "style-settings");
    assert.ok(row);
    assert.ok(row.children.some((c) => typeof c !== "string" && c.children.includes("Activity cards · Settings")));
    assert.deepEqual(
      world.calls.filter((c) => c.name === "readTextFile" || c.name === "exec"),
      [],
    );
  });

  it("shares the sort that was picked and closes its own overlay", async () => {
    const host = startRole({ sortMenu: true, overlay: "o9" });
    press(host, "sort-grouped");
    host.settle();
    await host.idle();
    assert.deepEqual(world.calls, [
      { name: "setShared", args: ["agents.sort", "grouped"] },
      { name: "closeOverlay", args: ["o9"] },
    ]);
  });
});
