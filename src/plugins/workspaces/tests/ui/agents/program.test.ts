import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  findNode,
  mountOnScriptedHost,
  redrawingLoops,
  type ElementNode,
  type ScriptedHost,
} from "@herdr-ade/view-program/testing";
import type { Store } from "#kernel/store.ts";
import type { Command, Fleet, Layout, Msg, Stored } from "#ui/agents/model.ts";
import type { AgentsHost } from "#ui/agents/program.ts";
import { agent, emptyStore, fleet, layout, look, noStored } from "./fixtures.ts";

// Importing the testing entry registered the recording stand-in for the kit, so the program loads after it.
const { agentsProgram } = await import("#ui/agents/program.ts");

/** What the fake Herdr holds: a test changes it, then asks the host to draw. */
type World = {
  fleet: Fleet;
  layout: Layout;
  sort: unknown;
  stored: Stored;
  now: number;
  cardsDrawn: boolean;
  /** The ids of the spaces of the project in focus. */
  project: readonly string[] | undefined;
  /** The shared copy of the store, which seeds the list until the file is read. */
  storeCache: Store;
};

const TYPES: readonly Command["type"][] = [
  "focusPane",
  "peekTerminal",
  "toggleChat",
  "setShared",
  "closeOverlay",
  "openSettings",
  "openOverlay",
  "toggleSidebar",
  "savePins",
  "saveChanged",
  "setAgentOrder",
];

const tabs = [
  { id: "tab-a", index: 1, name: "Fix the login bug" },
  { id: "tab-b", index: 2, name: "Write the docs" },
  { id: "tab-c", index: 3, name: "Review" },
];

function agents() {
  return [
    agent("a", "blocked", { tab: "tab-a", seq: 3 }),
    agent("b", "working", { tab: "tab-b", seq: 2 }),
    agent("c", "idle", { tab: "tab-c", seq: 1 }),
  ];
}

function start(props: unknown = {}, change: (world: World) => void = () => {}) {
  const world: World = {
    fleet: fleet(agents(), { spaces: [{ id: "s1", name: "One", tabs }] }),
    layout,
    sort: undefined,
    stored: noStored,
    now: 10_000,
    cardsDrawn: true,
    project: undefined,
    storeCache: emptyStore,
  };
  change(world);
  const followers: ((store: Store) => void)[] = [];
  let stops = 0;
  const host: AgentsHost = {
    now: () => world.now,
    project: () => world.project,
    look: () => look,
    layout: () => world.layout,
    sort: () => world.sort,
    fleet: () => world.fleet,
    store: () => world.storeCache,
    followStore: (onStore) => {
      followers.push(onStore);
      return () => {
        stops += 1;
      };
    },
    stored: () => world.stored,
    cardsDrawn: () => world.cardsDrawn,
  };
  const commands: Command[] = [];
  const adapters = Object.fromEntries(
    TYPES.map((type) => [
      type,
      (command: Command) => {
        commands.push(command);
      },
    ]),
  );
  const scripted = mountOnScriptedHost(
    agentsProgram(host),
    {
      adapters: adapters as never,
      commandFailed: (command, error): Msg => ({ type: "commandFailed", command: command.type, why: String(error) }),
    },
    {},
    props,
  );
  scripted.settle();
  return { world, host: scripted, commands, followers, stops: () => stops };
}

/** Every element under a node, the node first, depth first. */
function nodes(node: ElementNode | string): ElementNode[] {
  if (typeof node === "string") return [];
  return [node, ...node.children.flatMap(nodes)];
}

function root(host: ScriptedHost): ElementNode {
  const drawn = host.drawn;
  assert.ok(drawn !== null && typeof drawn !== "string", "the view drew no element");
  return drawn;
}

const idOf = (node: ElementNode): string | undefined =>
  node.calls.find((c) => c.name === "id")?.args[0] as string | undefined;

function byId(host: ScriptedHost, id: string): ElementNode {
  const found = nodes(root(host)).find((n) => idOf(n) === id);
  assert.ok(found, `no element with the id ${id}`);
  return found;
}

/** The ids of the cards, headers and rows in the list, in the order they are drawn. */
function listIds(host: ScriptedHost): string[] {
  return (byId(host, "ag-list").children as ElementNode[]).map((n) => idOf(n) ?? "");
}

/** The text the element holds anywhere under it. */
function texts(node: ElementNode | string): string[] {
  return typeof node === "string" ? [node] : node.children.flatMap(texts);
}

function handler(node: ElementNode, name: string): (...args: unknown[]) => void {
  const call = node.calls.find((c) => c.name === name);
  assert.ok(call, `no ${name} on the element`);
  return call.args[0] as (...args: unknown[]) => void;
}

const click = (node: ElementNode) => handler(node, "on_click")({}, { stop_propagation: () => {} });

/** What the element is built of, as each element's tag and child count: it shows which conditional parts were built. */
const shape = (node: ElementNode): string[] => nodes(node).map((n) => `${n.tag}/${n.children.length}`);

describe("the agents list on the loop", () => {
  for (const [cardStyle, mark] of [
    ["task", "ag-dot-b"],
    ["activity", "ag-bar-b"],
  ] as const)
    it(`a working agent's ${cardStyle} card has three marks that pulse, each one Herdr fades in the window as drawn`, () => {
      const { host } = start({}, (world) => {
        world.layout = { ...layout, cardStyle };
      });
      const pulsing = nodes(root(host)).filter((node) => node.calls.some((made) => made.name === "loop"));
      assert.deepEqual(
        pulsing.map(idOf),
        [0, 1, 2].map((i) => `${mark}-${i}`),
      );
      assert.deepEqual(redrawingLoops(root(host)), []);
    });

  it("draws the cards under their priority sections, the most urgent first", () => {
    const { host } = start();
    assert.deepEqual(listIds(host), ["sec-4", "ag-a", "sec-2", "ag-b", "sec-1", "ag-c"]);
  });

  it("says each section's name and its card's title from the tab's name", () => {
    const { host } = start();
    assert.ok(texts(byId(host, "sec-4")).includes("Needs you"));
    assert.ok(texts(byId(host, "ag-a")).includes("Fix the login bug"));
    assert.ok(texts(byId(host, "ag-b")).includes("Write the docs"));
  });

  it("keeps a time over an hour on one line, in a box that grows with it", () => {
    const { host } = start({}, (world) => {
      world.now = 100 * 60_000;
      world.stored = { pins: [], changed: { a: { s: "blocked", at: 26 * 60_000 } } };
    });
    const time = nodes(byId(host, "ag-a")).find((n) => n.children.includes("1h 14m"));
    assert.ok(time, "the card says no 1h 14m");
    const set = time.calls.map((c) => c.name);
    assert.ok(set.includes("whitespace_nowrap"), "the time may wrap");
    assert.ok(!set.includes("w"), "the time's box has a fixed width");
  });

  it("puts a pin kept in the person's storage first, in a Pinned group, from the first draw", () => {
    const { host } = start({}, (world) => {
      world.stored = { pins: ["c"], changed: {} };
    });
    assert.deepEqual(listIds(host), ["pinned", "ag-c", "sec-4", "ag-a", "sec-2", "ag-b"]);
  });

  it("draws the agents grouped by space, with no header, when the sort says so", () => {
    const { host } = start({}, (world) => {
      world.sort = "grouped";
    });
    assert.deepEqual(listIds(host), ["ag-a", "ag-b", "ag-c"]);
  });

  it("draws the rail as one numbered row per agent, with no title and no headers", () => {
    const { host } = start({}, (world) => {
      world.layout = { ...layout, collapsed: true };
    });
    assert.deepEqual(listIds(host), ["ag-a", "ag-b", "ag-c"]);
    // The number, and the "!" mark of an agent that needs the person.
    assert.deepEqual(texts(byId(host, "ag-a")), ["1", "!"]);
    assert.equal(
      nodes(root(host)).some((n) => idOf(n) === "ag-sort"),
      false,
    );
  });

  it("says there is no agent status yet when Herdr lists none", () => {
    const { host } = start({}, (world) => {
      world.fleet = fleet([]);
    });
    assert.ok(texts(root(host)).some((text) => text.startsWith("No agent status yet.")));
  });

  it("draws what Herdr lists later, on the render its change causes", () => {
    const { host, world } = start();
    world.fleet = fleet([agent("d", "done", { tab: "tab-c" }), ...agents()], {
      spaces: [{ id: "s1", name: "One", tabs }],
    });
    host.invalidate();
    host.settle();
    assert.deepEqual(listIds(host), ["sec-4", "ag-a", "sec-3", "ag-d", "sec-2", "ag-b", "sec-1", "ag-c"]);
  });

  it("sends the order the agents are navigated in once, and again only when it changes", async () => {
    const { host, world, commands } = start();
    await host.idle();
    const orders = () => commands.filter((c) => c.type === "setAgentOrder");
    assert.deepEqual(orders(), [{ type: "setAgentOrder", addresses: ["a", "b", "c"] }]);
    host.invalidate();
    host.settle();
    await host.idle();
    assert.equal(orders().length, 1);
    world.fleet = fleet([agent("b", "blocked", { tab: "tab-b" }), agent("a", "working", { tab: "tab-a" })], {
      spaces: [{ id: "s1", name: "One", tabs }],
    });
    host.invalidate();
    host.settle();
    await host.idle();
    assert.deepEqual(orders().at(-1), { type: "setAgentOrder", addresses: ["b", "a"] });
  });

  it("saves the stamps of the agents it saw, once, and no command waits for a draw it asked for", async () => {
    const { host, commands } = start();
    await host.idle();
    const saves = commands.filter((c) => c.type === "saveChanged");
    assert.equal(saves.length, 1);
    assert.deepEqual(saves[0], {
      type: "saveChanged",
      changed: { a: { s: "blocked", at: 10_000 }, b: { s: "working", at: 10_000 }, c: { s: "idle", at: 10_000 } },
    });
  });
});

describe("the branch on an agent's card", () => {
  const LONG = "feat/ek-branch-on-its-own-line-of-the-card";
  /** The column that stacks the line the branch is on, and the texts of that line. */
  const branchLine = (card: ElementNode) => {
    const column = nodes(card).findLast((n) => n.tag === "v_flex" && texts(n).includes(LONG));
    const line = column?.children.find((child) => texts(child).includes(LONG));
    return line === undefined ? undefined : texts(line);
  };
  const heightOf = (card: ElementNode) => card.calls.find((c) => c.name === "h")?.args[0];

  for (const cardStyle of ["task", "activity"] as const) {
    const cards = () =>
      start({}, (world) => {
        world.layout = { ...layout, cardStyle };
        world.fleet = { ...world.fleet, panes: [{ pane: "pane-a", tab: "tab-a", terminal: "a", branch: LONG }] };
      }).host;

    it(`has a line of its own, with its icon, in the ${cardStyle} style, so neither it nor the space's name is squeezed`, () => {
      const card = byId(cards(), "ag-a");
      assert.deepEqual(branchLine(card), [LONG]);
      assert.ok(findNode(card, (n) => String(n.args?.[0]).includes("git-branch")));
    });

    it(`takes no line in the ${cardStyle} style when there is none`, () => {
      const card = byId(cards(), "ag-b");
      assert.equal(
        findNode(card, (n) => String(n.args?.[0]).includes("git-branch")),
        undefined,
      );
      assert.ok(texts(card).includes("default"), "the machine stays");
    });
  }

  it("makes the activity card taller by its line, and leaves a card with no branch as it was", () => {
    const { host } = start({}, (world) => {
      world.layout = { ...layout, cardStyle: "activity" };
      world.fleet = { ...world.fleet, panes: [{ pane: "pane-a", tab: "tab-a", terminal: "a", branch: LONG }] };
    });
    assert.deepEqual([heightOf(byId(host, "ag-a")), heightOf(byId(host, "ag-b"))], [130, 110]);
  });
});

describe("the list while one project is in focus", () => {
  const twoSpaces =
    (...project: string[]) =>
    (world: World) => {
      world.project = project.length === 0 ? undefined : project;
      world.fleet = fleet(
        [
          agent("a", "blocked", { tab: "tab-a" }),
          agent("x", "working", { space: "s2", space_name: "Two" }),
          agent("y", "idle", { space: "s2", space_name: "Two" }),
        ],
        {
          spaces: [
            { id: "s1", name: "One", tabs },
            { id: "s2", name: "Two", tabs: [] },
          ],
        },
      );
    };
  const focusCopy = (...project: string[]) => start({ role: "agents", focus: true }, twoSpaces(...project));
  const redraw = async ({ host }: { host: ScriptedHost }) => {
    host.invalidate();
    host.settle();
    await host.idle();
  };

  it("lists only the project's agents, with how many there are", () => {
    const { host } = focusCopy("s2");
    assert.deepEqual(listIds(host), ["sec-2", "ag-x", "sec-1", "ag-y"]);
    assert.deepEqual(texts(root(host)).slice(0, 2), ["Agents", "2"]);
  });

  it("says so when the project has no agent", () => {
    const { host } = focusCopy("s3");
    assert.ok(texts(root(host)).includes("No agents in this project."));
  });

  it("says only the branch on a card's last line, since the header names the space", () => {
    const { host } = start({ role: "agents", focus: true }, (world) => {
      twoSpaces("s2")(world);
      world.fleet = { ...world.fleet, panes: [{ pane: "pane-x", tab: "tab-1", terminal: "x", branch: "feat/focus" }] };
    });
    assert.ok(texts(byId(host, "ag-x")).includes("feat/focus"));
    for (const id of ["ag-x", "ag-y"]) {
      const said = texts(byId(host, id));
      assert.ok(!said.includes("Two") && !said.includes("default"), id);
    }
  });

  it("lists the agents of every space of the project, and says where the ones of another space are", () => {
    const { host } = start({ role: "agents", focus: true }, (world) => {
      twoSpaces("s1", "s2")(world);
      world.fleet = {
        ...world.fleet,
        panes: [{ pane: "pane-x", tab: "tab-1", terminal: "x", branch: "feat/focus" }],
      };
    });
    assert.deepEqual(listIds(host), ["sec-4", "ag-a", "sec-2", "ag-x", "sec-1", "ag-y"]);
    assert.ok(texts(byId(host, "ag-x")).includes("feat/focus"));
    assert.ok(texts(byId(host, "ag-y")).includes("Two"), "a worktree's card with no branch names its space");
    assert.ok(!texts(byId(host, "ag-a")).includes("One"), "the header names the shown space");
  });

  it("says no branch on a chat's card, since Herdr gives none and the one of its space may be of another tab", () => {
    const { host } = start({ role: "agents", focus: true }, (world) => {
      world.project = ["s1"];
      world.fleet = fleet([], {
        spaces: [{ id: "s1", name: "One", tabs, branch: "main" }],
        panes: [
          { pane: "p1", tab: "tab-b", terminal: "t1", branch: "main" },
          { pane: "p9", tab: "tab-a", mod: "chat-view" },
        ],
        terminals: [{ address: "t9", state: "live", status: "working" }],
        chatPanes: [["p9", "t9"]],
      });
    });
    assert.ok(!texts(byId(host, "ag-t9")).includes("main"));
  });

  it("starts an agent from Herdr's menu of new tabs", async () => {
    const list = focusCopy("s2");
    click(byId(list.host, "ag-new"));
    list.host.settle();
    await list.host.idle();
    assert.deepEqual(list.commands.at(-1), {
      type: "openOverlay",
      spec: { mod: "new-menu", kind: "popup", width: 250, height: 512, props: {} },
    });
  });

  it("lists no terminal, which the tabs show already", () => {
    const { host } = start({ role: "agents", focus: true }, (world) => {
      twoSpaces("s1")(world);
      world.fleet = { ...world.fleet, panes: [{ pane: "p7", tab: "tab-b", terminal: "t7" }] };
    });
    assert.ok(!texts(root(host)).some((said) => said === "Terminals" || said === "Write the docs"));
  });

  it("has no new button in the list of every space", () => {
    const { host } = start({ role: "agents" }, twoSpaces());
    assert.ok(!nodes(root(host)).map(idOf).includes("ag-new"));
  });

  it("lists another project's agents when the project changes", async () => {
    const list = focusCopy("s2");
    list.world.project = ["s1"];
    await redraw(list);
    assert.deepEqual(listIds(list.host), ["sec-4", "ag-a"]);
    assert.deepEqual(list.commands.at(-1), { type: "setAgentOrder", addresses: ["a"] });
  });

  it("draws nothing and asks for nothing in the copy that is not in use", async () => {
    for (const list of [focusCopy(), start({ role: "agents" }, twoSpaces("s2"))]) {
      await list.host.idle();
      assert.equal(typeof list.host.drawn, "string");
      assert.deepEqual(list.commands, []);
      assert.equal(list.followers.length, 0);
    }
  });

  it("reads the pins again when it comes back into use, so a pin the other copy made is kept", async () => {
    const list = start({ role: "agents" }, twoSpaces());
    list.world.project = ["s2"];
    await redraw(list);
    assert.equal(typeof list.host.drawn, "string");
    assert.equal(list.stops(), 1);
    list.world.stored = { pins: ["y"], changed: {} };
    list.world.project = undefined;
    const before = list.commands.length;
    await redraw(list);
    assert.deepEqual(listIds(list.host).slice(0, 2), ["pinned", "ag-y"]);
    assert.deepEqual(
      list.commands.slice(before).find((command) => command.type === "setAgentOrder"),
      { type: "setAgentOrder", addresses: ["y", "a", "x"] },
    );
  });
});

describe("the cards' clock", () => {
  it("draws again when a card's time reads another, and not at the seconds between", () => {
    const { host, world } = start();
    const drawsAt = (now: number): number => {
      const before = host.renders;
      world.now = now;
      host.advance(1000);
      return host.renders - before;
    };
    assert.equal(drawsAt(10_000 + 5_000), 1, "5s");
    assert.equal(drawsAt(10_000 + 6_000), 1, "6s");
    assert.equal(drawsAt(10_000 + 60_000), 1, "1m");
    assert.equal(drawsAt(10_000 + 61_000), 0, "still 1m");
    assert.equal(drawsAt(10_000 + 119_000), 0, "still 1m");
    assert.equal(drawsAt(10_000 + 120_000), 1, "2m");
  });

  it("does not draw again while the window is hidden or the rail is showing", () => {
    const { host, world } = start();
    world.cardsDrawn = false;
    const before = host.renders;
    world.now = 10_000 + 60_000;
    host.advance(3000);
    assert.equal(host.renders, before);
  });

  it("stops with the view", () => {
    const { host } = start();
    host.close();
    assert.equal(host.activeTimers, 0);
  });
});

describe("what a person does on the list", () => {
  it("a click on a card focuses its agent's pane", async () => {
    const { host, commands } = start();
    click(byId(host, "ag-b"));
    host.settle();
    await host.idle();
    assert.deepEqual(
      commands.filter((c) => c.type === "focusPane"),
      [{ type: "focusPane", pane: "pane-b" }],
    );
  });

  it("a click on a rail row focuses its agent's pane", async () => {
    const { host, commands } = start({}, (world) => {
      world.layout = { ...layout, collapsed: true };
    });
    click(byId(host, "ag-c"));
    host.settle();
    await host.idle();
    assert.deepEqual(
      commands.filter((c) => c.type === "focusPane"),
      [{ type: "focusPane", pane: "pane-c" }],
    );
  });

  it("a click on a group's header folds the group and a second one opens it", () => {
    const { host } = start();
    click(byId(host, "sec-4"));
    host.settle();
    assert.deepEqual(listIds(host), ["sec-4", "sec-2", "ag-b", "sec-1", "ag-c"]);
    click(byId(host, "sec-4"));
    host.settle();
    assert.deepEqual(listIds(host), ["sec-4", "ag-a", "sec-2", "ag-b", "sec-1", "ag-c"]);
  });

  it("the pointer over a card builds its live row with the actions, and leaving it builds the row as before", () => {
    const { host } = start();
    const resting = shape(byId(host, "ag-a"));
    handler(byId(host, "ag-a"), "on_hover")(true, {});
    host.settle();
    const over = shape(byId(host, "ag-a"));
    assert.notDeepEqual(over, resting);
    handler(byId(host, "ag-a"), "on_hover")(false, {});
    host.settle();
    assert.deepEqual(shape(byId(host, "ag-a")), resting);
  });

  it("the pointer over a card draws its Chat, Terminal and Pin actions, each lit by the hover colour and sending its own request", async () => {
    const { host, commands } = start({}, (world) => {
      world.layout = { ...layout, chat: true };
    });
    const actionIds = ["chat-a", "terminal-a", "pin-a"];
    const actionIn = (id: string) => findNode(root(host), (node) => idOf(node) === id);
    assert.deepEqual(
      actionIds.map((id) => actionIn(id)),
      [undefined, undefined, undefined],
      "a card at rest draws no action",
    );
    handler(byId(host, "ag-a"), "on_hover")(true, {});
    host.settle();
    const [chat, terminal, pin] = actionIds.map((id) => actionIn(id));
    assert.ok(chat && terminal && pin, "the card under the pointer draws all three actions");
    const tooltipOf = (node: ElementNode) => node.calls.find((c) => c.name === "tooltip")?.args[0];
    assert.deepEqual([chat, terminal, pin].map(tooltipOf), ["Chat", "Terminal", "Pin to the top"]);
    for (const action of [chat, terminal, pin]) {
      const lit = action.calls.find((c) => c.name === "hover")?.args[0] as ElementNode;
      assert.deepEqual(
        lit.calls.find((c) => c.name === "bg")?.args,
        [look.theme.hover],
        "hovering the action lights it",
      );
    }
    click(chat);
    host.settle();
    await host.idle();
    assert.deepEqual(
      commands.filter((c) => c.type === "focusPane" || c.type === "toggleChat"),
      [{ type: "focusPane", pane: "pane-a" }, { type: "toggleChat" }],
    );
  });

  it("the pointer over a card without the chat toggle in the layout draws Terminal and Pin, and a click on Pin pins the agent", async () => {
    const { host, commands } = start();
    handler(byId(host, "ag-b"), "on_hover")(true, {});
    host.settle();
    const actionIn = (id: string) => findNode(root(host), (node) => idOf(node) === id);
    assert.equal(actionIn("chat-b"), undefined);
    assert.ok(actionIn("terminal-b"));
    click(actionIn("pin-b") as ElementNode);
    host.settle();
    await host.idle();
    assert.deepEqual(
      commands.filter((c) => c.type === "savePins"),
      [{ type: "savePins", pins: ["b"] }],
    );
  });

  it("lists the agents of the workspace the store file names once its store arrives, and stops following the file with the view", () => {
    const farTabs = [{ id: "far/tab-9", index: 1, name: "Far work" }];
    const { host, followers, stops } = start({}, (world) => {
      world.fleet = fleet(
        [agent("t1", "working", { tab: "tab-a" }), agent("far/t9", "idle", { space: "far/f1", tab: "far/tab-9" })],
        {
          active: "w1",
          spaces: [
            { id: "s1", name: "One", tabs },
            { id: "far/f1", name: "Far", machine: "far", tabs: farTabs },
          ],
        },
      );
    });
    assert.equal(followers.length, 1);
    assert.deepEqual(listIds(host), ["sec-2", "ag-t1"], "before the file is read, the store is empty");
    followers[0]?.({
      version: 1,
      workspaces: [{ id: "w1", name: "Far", icon: "server", color: "ansi1", machine: "far" }],
      assign: {},
    });
    host.settle();
    assert.deepEqual(listIds(host), ["sec-1", "ag-far/t9"]);
    host.close();
    assert.equal(stops(), 1);
  });

  it("draws the shared copy of the store on its first frame, and takes the file's store over it", () => {
    const farTabs = [{ id: "far/tab-9", index: 1, name: "Far work" }];
    const copy: Store = {
      version: 1,
      workspaces: [{ id: "w1", name: "Far", icon: "server", color: "ansi1", machine: "far" }],
      assign: {},
    };
    const { host, followers } = start({}, (world) => {
      world.storeCache = copy;
      world.fleet = fleet(
        [agent("t1", "working", { tab: "tab-a" }), agent("far/t9", "idle", { space: "far/f1", tab: "far/tab-9" })],
        {
          active: "w1",
          spaces: [
            { id: "s1", name: "One", tabs },
            { id: "far/f1", name: "Far", machine: "far", tabs: farTabs },
          ],
        },
      );
    });
    assert.deepEqual(listIds(host), ["sec-1", "ag-far/t9"]);
    followers[0]?.({ version: 1, workspaces: [], assign: {} });
    host.settle();
    assert.deepEqual(listIds(host), ["sec-2", "ag-t1"]);
  });

  it("the sort button opens the menu as a popup", async () => {
    const { host, commands } = start();
    click(byId(host, "ag-sort"));
    host.settle();
    await host.idle();
    assert.deepEqual(
      commands.filter((c) => c.type === "openOverlay"),
      [
        {
          type: "openOverlay",
          spec: {
            mod: "workspaces",
            kind: "popup",
            width: 200,
            height: 220,
            props: { role: "agents", sortMenu: true },
          },
        },
      ],
    );
  });

  it("the foot's control collapses the sidebar", async () => {
    const { host, commands } = start();
    click(byId(host, "collapse"));
    host.settle();
    await host.idle();
    assert.deepEqual(
      commands.filter((c) => c.type === "toggleSidebar"),
      [{ type: "toggleSidebar" }],
    );
  });
});

describe("the menu of the sort and the card style", () => {
  const menu = { sortMenu: true, overlay: "o7" };

  it("lists the sorts and the card style's row to Settings, and draws no agent", () => {
    const { host } = start(menu);
    const ids = nodes(root(host))
      .map(idOf)
      .filter((id) => id !== undefined);
    assert.deepEqual(ids, ["sort-priority", "sort-grouped", "style-settings"]);
    assert.ok(texts(byId(host, "style-settings")).includes("Task and live line · Settings"));
  });

  it("names the card style the layout chose", () => {
    const { host } = start(menu, (world) => {
      world.layout = { ...layout, cardStyle: "activity" };
    });
    assert.ok(texts(byId(host, "style-settings")).includes("Activity cards · Settings"));
  });

  it("a choice of sort is shared and closes the popup", async () => {
    const { host, commands } = start(menu);
    click(byId(host, "sort-grouped"));
    host.settle();
    await host.idle();
    assert.deepEqual(commands, [
      { type: "setShared", key: "agents.sort", value: "grouped" },
      { type: "closeOverlay", id: "o7" },
    ]);
  });

  it("the style's row opens Settings at Look after closing the popup", async () => {
    const { host, commands } = start(menu);
    click(byId(host, "style-settings"));
    host.settle();
    await host.idle();
    assert.deepEqual(commands, [
      { type: "closeOverlay", id: "o7" },
      { type: "openSettings", section: "look" },
    ]);
  });

  it("neither reads the stored pins nor ticks", () => {
    const { host } = start(menu);
    host.advance(5000);
    assert.equal(host.renders, 1);
  });
});
