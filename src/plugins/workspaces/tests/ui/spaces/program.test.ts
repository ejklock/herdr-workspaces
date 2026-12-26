import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mountOnScriptedHost, type ElementNode } from "@herdr-ade/view-program/testing";
import type { Adapters } from "@herdr-ade/view-program";
import type { Store } from "#kernel/store.ts";
import type { Reads } from "#ui/spaces/program.ts";
import type {
  Command,
  FoldKey,
  GitAnswer,
  HcMachine,
  MachineLayout,
  Msg,
  PaneFacts,
  SpaceFacts,
  TerminalFacts,
} from "#ui/spaces/model.ts";
import { FOCUS_KEY, THEME, layout, pane, space, store } from "./support.ts";

// The testing entry registered the recording kit, so the view is loaded after it.
const { spacesProgram } = await import("#ui/spaces/program.ts");

/** What the fake host holds: the values the program reads, and what the host does with the program's source. */
type HostState = {
  now: number;
  /** How many looks at the host were stamped with the time. */
  looks: number;
  narrow: boolean;
  spaces: SpaceFacts[];
  panes: PaneFacts[];
  terminals: TerminalFacts[];
  /** What the chat toggle shared: the [chat pane, terminal] pairs. */
  chatPanes: unknown;
  layouts: MachineLayout[];
  active: string | undefined;
  focusFlag: unknown;
  folderRequest: unknown;
  inFront: boolean;
  seen: boolean;
  colors: Record<string, string>;
  folds: Record<FoldKey, string[]>;
  /** The shared copy of the store, which seeds the list until the file is read. */
  storeCache: Store;
  /** What the file source sends when it starts; it sends nothing when `storeRead` is false. */
  store: Store;
  storeRead: boolean;
  /** The functions the file source was started with, to send it a store; and how many times it was stopped. */
  followers: ((store: Store) => void)[];
  stops: number;
};

function hostState(over: Partial<HostState> = {}): HostState {
  return {
    now: 0,
    looks: 0,
    narrow: false,
    spaces: [],
    panes: [],
    terminals: [],
    chatPanes: undefined,
    layouts: [layout(null, "ready")],
    active: undefined,
    focusFlag: null,
    folderRequest: null,
    inFront: false,
    seen: true,
    colors: {},
    folds: { "machines.folded": [], "groups.folded": [] },
    storeCache: { version: 1, workspaces: [], assign: {} },
    store: { version: 1, workspaces: [], assign: {} },
    storeRead: true,
    followers: [],
    stops: 0,
    ...over,
  };
}

function readsOf(state: HostState): Reads {
  return {
    now: () => {
      state.looks += 1;
      return state.now;
    },
    theme: () => THEME,
    narrow: () => state.narrow,
    spaces: () => state.spaces,
    panes: () => state.panes,
    terminals: () => state.terminals,
    chatPanes: () => state.chatPanes,
    layouts: () => state.layouts,
    active: () => state.active,
    home: () => ({ shared: undefined, app: "/home/app" }),
    sharedColors: () => state.colors,
    focusFlag: () => state.focusFlag,
    folderRequest: () => state.folderRequest,
    inFront: () => state.inFront,
    seen: () => state.seen,
    folds: (key) => state.folds[key],
    storeCache: () => state.storeCache,
    followStore: (onStore) => {
      state.followers.push(onStore);
      if (state.storeRead) onStore(state.store);
      return () => {
        state.stops += 1;
      };
    },
  };
}

type Answers = {
  machines?: HcMachine[] | null;
  /** What git says for a place; without it a look at git never ends. */
  git?: (cmd: Extract<Command, { type: "checkGit" }>) => GitAnswer;
};

/** A command whose adapter never answers, as a look at git that is still running. */
const never = () => new Promise<void>(() => {});

/** Mounts the spaces list on the scripted host; every command the program asks for is recorded, and the adapters answer as scripted. */
function start(over: Partial<HostState> = {}, answers: Partial<Answers> = {}) {
  const state = hostState(over);
  const commands: Command[] = [];
  const adapters: Adapters<Command, Msg> = {
    run: (cmd) => void commands.push(cmd),
    setShared: (cmd) => void commands.push(cmd),
    openOverlay: (cmd) => void commands.push(cmd),
    openWorkspaceDialog: (cmd) => void commands.push(cmd),
    focusSpace: (cmd) => void commands.push(cmd),
    listMachines: (cmd) => {
      commands.push(cmd);
      return { type: "machinesListed", machines: answers.machines ?? null };
    },
    settleStore: (cmd) => {
      commands.push(cmd);
      return { type: "storeSettled", store: cmd.store };
    },
    pickFolder: (cmd) => {
      commands.push(cmd);
      return { type: "folderPicked", folder: "/work/picked", create: cmd.create };
    },
    setGroup: (cmd) => void commands.push(cmd),
    placeTerminal: (cmd) => void commands.push(cmd),
    checkGit: (cmd) => {
      commands.push(cmd);
      if (answers.git === undefined) return never();
      return { type: "gitChecked", key: cmd.key, startedAt: state.now, answer: answers.git(cmd) };
    },
    watchRepo: (cmd) => {
      commands.push(cmd);
      return never();
    },
    saveFolds: (cmd) => void commands.push(cmd),
  };
  const host = mountOnScriptedHost(spacesProgram(readsOf(state)), {
    adapters,
    commandFailed: (cmd) => ({ type: "commandFailed", command: cmd.type }),
  });
  host.settle();
  return { host, state, commands, looks: () => state.looks };
}

const root = (host: { drawn: ElementNode | string | null }): ElementNode => {
  assert.ok(host.drawn !== null && typeof host.drawn !== "string", "the list drew an element");
  return host.drawn;
};

function find(node: ElementNode | string, test: (node: ElementNode) => boolean): ElementNode | undefined {
  if (typeof node === "string") return undefined;
  if (test(node)) return node;
  for (const child of node.children) {
    const found = find(child, test);
    if (found !== undefined) return found;
  }
  return undefined;
}

const hasCall = (node: ElementNode, name: string, ...args: unknown[]): boolean =>
  node.calls.some((c) => c.name === name && args.every((a, i) => c.args[i] === a));

const byId = (host: { drawn: ElementNode | string | null }, id: string): ElementNode | undefined =>
  find(root(host), (n) => hasCall(n, "id", id));

/** Every element id drawn, in order. */
function idsDrawn(node: ElementNode | string, found: string[] = []): string[] {
  if (typeof node === "string") return found;
  const id = node.calls.find((c) => c.name === "id")?.args[0];
  if (typeof id === "string") found.push(id);
  for (const child of node.children) idsDrawn(child, found);
  return found;
}

function textOf(node: ElementNode | string): string {
  if (typeof node === "string") return node;
  return node.children.map(textOf).join("|");
}

type Handler = (event: unknown, cx: { stop_propagation(): void }) => void;

/** Runs the handler an element registered for an event, as the host would on that pointer event. */
function fire(node: ElementNode | undefined, name: string, button?: string): void {
  assert.ok(node, `the element for ${name} was drawn`);
  const call = node.calls.find((c) => c.name === name && (button === undefined || c.args[0] === button));
  assert.ok(call, `the element has a ${name} handler`);
  const handler = call.args.at(-1) as Handler;
  handler({}, { stop_propagation() {} });
}

const only = (commands: Command[], type: Command["type"]) => commands.filter((c) => c.type === type);

describe("the spaces list drawn from what the host holds", () => {
  it("draws the title bar with the new-space button, then a two-line card for each space", () => {
    const { host } = start({
      spaces: [space("s1", { name: "Alpha", active: true, status: "blocked" }), space("s2", { name: "Beta" })],
    });
    const tree = root(host);
    assert.equal(tree.tag, "v_flex");
    assert.ok(hasCall(tree, "bg", THEME.chrome));
    assert.deepEqual(
      idsDrawn(tree).filter((id) => id.startsWith("space-")),
      ["space-new", "space-s1", "space-machine-s1", "space-s2", "space-machine-s2"],
    );
    assert.match(textOf(tree), /Spaces/);
    const first = byId(host, "space-s1");
    assert.ok(first);
    assert.ok(hasCall(first, "h", 48));
    assert.ok(hasCall(first, "bg", THEME.selected), "the shown space has the selected background");
    assert.match(textOf(first), /Alpha/);
    assert.match(textOf(first), /●/, "a space that needs you says so");
    assert.match(textOf(first), /\|s1$/, "the second line names the space's folder");
    const second = byId(host, "space-s2");
    assert.ok(second);
    assert.equal(
      second.calls.some((c) => c.name === "bg"),
      false,
      "a space not shown has no background of its own",
    );
    assert.doesNotMatch(textOf(second), /●/);
  });

  it("draws the space's folder and the branch and commits git reported for it", async () => {
    const { host, state } = start(
      { spaces: [space("s1", { name: "Alpha" })] },
      {
        git: () => ({
          kind: "read",
          status: "# branch.head main\n# branch.ab +2 -1\n",
          top: "/work/s1",
          common: "/work/s1/.git",
        }),
      },
    );
    state.now = 1000;
    host.advance(250);
    await host.idle();
    const foot = byId(host, "space-s1");
    assert.ok(foot);
    assert.match(textOf(foot), /s1 · main/);
    assert.match(textOf(foot), /↑2/);
    assert.match(textOf(foot), /↓1/);
  });

  it("draws the badge in the color given to the space and writes the colors for the spaces that had none", () => {
    const { host, commands } = start({ spaces: [space("s1", { name: "Alpha Beta" })] });
    const badge = find(root(host), (n) => n.children.includes("AB"));
    assert.ok(badge, "the badge shows the first letters of the name");
    assert.ok(hasCall(badge, "bg", "#22a99a"), "the first color given is the strong teal hue");
    assert.deepEqual(only(commands, "setShared"), [{ type: "setShared", key: "space.colors", value: { s1: "ansi6" } }]);
  });

  it("draws a worktree's card lower and under its checkout, with a branch icon in place of its badge", async () => {
    const answers = {
      "/work/main": { top: "/work/main", common: "/work/main/.git" },
      "/work/wt": { top: "/work/wt", common: "/work/main/.git" },
    };
    const { host, state } = start(
      {
        spaces: [
          space("wt", { name: "Fix", folder: "/work/wt" }),
          space("main", { name: "Main", folder: "/work/main" }),
        ],
      },
      {
        git: (cmd) => ({ kind: "read", status: "# branch.head main\n", ...answers[cmd.cwd as keyof typeof answers] }),
      },
    );
    state.now = 1000;
    host.advance(250);
    await host.idle();
    host.advance(250);
    await host.idle();
    assert.deepEqual(
      idsDrawn(root(host)).filter((id) => /^space-(main|wt)$/.test(id)),
      ["space-main", "space-wt"],
    );
    const worktree = byId(host, "space-wt");
    assert.ok(worktree);
    assert.ok(hasCall(worktree, "h", 46), "a worktree's card is a little lower");
    assert.equal(
      find(worktree, (n) => n.children.includes("F")),
      undefined,
      "a worktree has no badge",
    );
    assert.ok(
      find(worktree, (n) => hasCall(n, "pl", 22)),
      "a worktree is indented under its checkout",
    );
    assert.ok(
      find(root(host), (n) => n.children.includes("M")),
      "the main checkout keeps its badge",
    );
  });

  it("draws the narrow rail as numbered rows with no title and no group header", () => {
    const { host } = start({ narrow: true, spaces: [space("s1", { active: true }), space("s2", { status: "done" })] });
    const tree = root(host);
    assert.doesNotMatch(textOf(tree), /Spaces/);
    const first = byId(host, "space-s1");
    assert.ok(first);
    assert.ok(hasCall(first, "h", 26));
    assert.ok(hasCall(first, "bg", THEME.raised));
    assert.match(textOf(first), /1/);
    assert.match(textOf(byId(host, "space-s2") as ElementNode), /2\|·|2\|●/);
    assert.equal(byId(host, "space-machine-s1"), undefined, "no second line in the rail");
  });

  it("draws Loading… while a machine's layout is being read and nothing is listed", () => {
    const { host } = start({ layouts: [layout(null, "loading")] });
    const loading = byId(host, "machine-loading-local");
    assert.ok(loading);
    assert.match(textOf(loading), /Loading…/);
  });

  it("draws the empty list of an active workspace once its core is read", () => {
    const { host } = start({ active: "acme", store });
    const empty = byId(host, "workspace-empty");
    assert.ok(empty);
    assert.match(textOf(empty), /No spaces in Acme/);
  });

  it("draws the new store when the store file changes, with the row that asks an unset workspace for its core", () => {
    const { host, state } = start({ active: "solo" });
    assert.equal(byId(host, "workspace-choose-core"), undefined);
    state.followers[0]?.(store);
    host.settle();
    const row = byId(host, "workspace-choose-core");
    assert.ok(row);
    assert.match(textOf(row), /Choose this workspace's core in Edit/);
  });

  it("draws the shared copy of the store until the file is read, and the file's store after it", () => {
    const { host, state } = start({ active: "solo", storeRead: false, storeCache: store });
    assert.ok(byId(host, "workspace-choose-core"), "the shared copy has the workspace, so its row is drawn");
    state.followers[0]?.({ version: 1, workspaces: [], assign: {} });
    host.settle();
    assert.equal(byId(host, "workspace-choose-core"), undefined);
    state.storeCache = store;
    host.invalidate();
    host.settle();
    assert.equal(
      byId(host, "workspace-choose-core"),
      undefined,
      "a later change of the shared copy does not replace it",
    );
  });

  it("follows the store file with one source, which stops when the view closes", () => {
    const { host, state } = start();
    assert.equal(state.followers.length, 1);
    assert.equal(state.stops, 0);
    host.close();
    assert.equal(state.stops, 1);
  });

  it("draws a change of the host's values on the next draw: a renamed space and the theme's spaces", () => {
    const { host, state } = start({ spaces: [space("s1", { name: "Alpha" })] });
    state.spaces = [space("s1", { name: "Renamed" })];
    host.invalidate();
    host.settle();
    assert.match(textOf(byId(host, "space-s1") as ElementNode), /Renamed/);
  });
});

/** What the element's `hover` style declares, as [name, ...args] pairs; none when it declares no hover style. */
function hoverOf(node: ElementNode | undefined): unknown[][] | undefined {
  const declared = node?.calls.find((c) => c.name === "hover")?.args[0];
  return typeof declared === "object" && declared !== null
    ? (declared as ElementNode).calls.map((c) => [c.name, ...c.args])
    : undefined;
}

describe("what the pointer over the list lights", () => {
  it("lights a card with the hover background, except the shown space's, which has the selected background instead", () => {
    const { host } = start({ spaces: [space("s1", { active: true }), space("s2")] });
    assert.deepEqual(hoverOf(byId(host, "space-s2")), [["bg", THEME.hover]]);
    assert.equal(hoverOf(byId(host, "space-s1")), undefined, "the shown space is not lit again");
    assert.ok(hasCall(byId(host, "space-s1")!, "bg", THEME.selected));
  });

  it("lights each row of the narrow rail, and gives the shown one the raised background", () => {
    const { host } = start({ narrow: true, spaces: [space("s1", { active: true }), space("s2")] });
    assert.deepEqual(hoverOf(byId(host, "space-s1")), [["bg", THEME.hover]]);
    assert.deepEqual(hoverOf(byId(host, "space-s2")), [["bg", THEME.hover]]);
    assert.ok(hasCall(byId(host, "space-s1")!, "bg", THEME.raised));
    assert.equal(
      byId(host, "space-s2")!.calls.some((c) => c.name === "bg"),
      false,
    );
  });

  it("lights the title bar's new-space button, with the foreground text", () => {
    const { host } = start({ spaces: [space("s1")] });
    assert.deepEqual(hoverOf(byId(host, "space-new")), [
      ["bg", THEME.hover],
      ["text_color", THEME.foreground],
    ]);
  });
});

describe("the groups", () => {
  const acme = [space("a1", { machine: "acme-core" }), space("a2", { machine: "acme-core" })];
  const grouped: Store = { ...store, grouped: { a1: "g1" } };
  const startAcme = (extra: Partial<HostState> = {}) =>
    start({
      active: "acme",
      spaces: acme,
      store: grouped,
      layouts: [layout(null, "ready"), layout("acme-core", "ready")],
      ...extra,
    });

  it("draws the rows in no group first and then each group under its header with its count", () => {
    const { host } = startAcme();
    assert.deepEqual(
      idsDrawn(root(host)).filter((id) => /^(group|space)-[ag]/.test(id) && !id.startsWith("space-machine")),
      ["space-a2", "group-g1", "space-a1", "group-g2"],
    );
    const header = byId(host, "group-g1");
    assert.ok(header);
    assert.deepEqual(
      header.children.map(textOf).filter((t) => t !== ""),
      ["Frontend", "1"],
    );
    assert.ok(hasCall(header, "h", 26));
  });

  it("folds a group when its header is clicked, hiding its rows but not the header, and saves the folds", () => {
    const { host, commands } = startAcme();
    fire(byId(host, "group-g1"), "on_mouse_up", "left");
    host.settle();
    assert.equal(byId(host, "space-a1"), undefined);
    assert.ok(byId(host, "group-g1"));
    assert.deepEqual(only(commands, "saveFolds"), [{ type: "saveFolds", key: "groups.folded", ids: ["g1"] }]);
    fire(byId(host, "group-g1"), "on_mouse_up", "left");
    host.settle();
    assert.ok(byId(host, "space-a1"));
  });

  it("starts folded the groups an earlier run saved as folded", () => {
    const { host } = startAcme({ folds: { "machines.folded": [], "groups.folded": ["g1"] } });
    assert.equal(byId(host, "space-a1"), undefined);
    assert.ok(byId(host, "group-g1"));
  });

  it("keeps the rows of a folded group in the narrow rail but draws no header", () => {
    const { host } = startAcme({ narrow: true, folds: { "machines.folded": [], "groups.folded": ["g1"] } });
    assert.equal(byId(host, "group-g1"), undefined);
    assert.ok(byId(host, "space-a2"));
    assert.equal(byId(host, "space-a1"), undefined);
  });

  it("moves a dragged space into the group when released on the group's header", () => {
    const { host, commands } = startAcme();
    fire(byId(host, "space-a2"), "on_mouse_down", "left");
    fire(byId(host, "group-g2"), "on_mouse_up", "left");
    host.settle();
    assert.deepEqual(
      only(commands, "setGroup").map((c) => (c.type === "setGroup" ? [c.spaceId, c.groupId] : null)),
      [["a2", "g2"]],
    );
  });

  it("opens the group's menu on a right click of its header", () => {
    const { host, commands } = startAcme();
    fire(byId(host, "group-g1"), "on_mouse_down", "right");
    host.settle();
    assert.deepEqual(
      only(commands, "openOverlay").map((c) => (c.type === "openOverlay" ? c.spec.props : null)),
      [{ role: "menu", tab: "group", target: { id: "g1" } }],
    );
  });
});

describe("the machines", () => {
  const far = [space("f1", { machine: "abby-stg" })];
  const startFar = (
    extra: Partial<HostState> = {},
    machines: HcMachine[] = [{ name: "abby-stg", state: "connected" }],
  ) =>
    start(
      {
        spaces: far,
        active: "acme",
        store: { ...store, assign: { f1: "acme" } },
        layouts: [layout(null, "ready"), layout("acme-core", "ready"), layout("abby-stg", "ready")],
        ...extra,
      },
      { machines },
    );

  it("draws a header for another machine that holds a space, with its state, a + and its fold chevron", async () => {
    const { host } = startFar();
    await host.idle();
    const header = byId(host, "machine-abby-stg");
    assert.ok(header);
    assert.ok(hasCall(header, "h", 26));
    assert.match(textOf(header), /abby-stg/);
    assert.ok(byId(host, "machine-add-abby-stg"), "a connected machine offers a +");
  });

  it("draws the state of a machine that is not connected, with no +", async () => {
    const { host } = startFar({}, [{ name: "abby-stg", state: "not_ready" }]);
    await host.idle();
    assert.match(textOf(byId(host, "machine-abby-stg") as ElementNode), /not ready/);
    assert.equal(byId(host, "machine-add-abby-stg"), undefined);
  });

  it("makes a space on the machine when its + is clicked, without folding the header", async () => {
    const { host, commands } = startFar();
    await host.idle();
    fire(byId(host, "machine-add-abby-stg"), "on_click");
    host.settle();
    assert.deepEqual(only(commands, "run"), [{ type: "run", name: "space.new", args: { machine: "abby-stg" } }]);
  });

  it("folds the machine's rows when its header is clicked and saves the folds", async () => {
    const { host, commands } = startFar();
    await host.idle();
    assert.ok(byId(host, "space-f1"));
    fire(byId(host, "machine-abby-stg"), "on_click");
    host.settle();
    assert.equal(byId(host, "space-f1"), undefined);
    assert.deepEqual(only(commands, "saveFolds"), [{ type: "saveFolds", key: "machines.folded", ids: ["/abby-stg"] }]);
  });
});

describe("acting on the list", () => {
  it("selects a space when the pointer is pressed and released on its card", () => {
    const { host, commands } = start({ spaces: [space("s1"), space("s2")] });
    fire(byId(host, "space-s2"), "on_mouse_down", "left");
    fire(byId(host, "space-s2"), "on_mouse_up", "left");
    host.settle();
    assert.deepEqual(only(commands, "run"), [{ type: "run", name: "space.select", args: { id: "s2" } }]);
  });

  it("moves a space to where it is dropped", () => {
    const { host, commands } = start({ spaces: [space("s1"), space("s2")] });
    fire(byId(host, "space-s1"), "on_mouse_down", "left");
    fire(byId(host, "space-s2"), "on_mouse_up", "left");
    host.settle();
    assert.deepEqual(only(commands, "run"), [{ type: "run", name: "space.move", args: { id: "s1", index: 2 } }]);
  });

  it("opens a space's menu on a right click of its card", () => {
    const { host, commands } = start({ spaces: [space("s1")] });
    fire(byId(host, "space-s1"), "on_mouse_down", "right");
    host.settle();
    assert.deepEqual(
      only(commands, "openOverlay").map((c) => (c.type === "openOverlay" ? c.spec.props : null)),
      [{ role: "menu", tab: "space", target: { id: "s1", groupSpace: "s1" } }],
    );
  });

  it("offers the focus on the card under the pointer, in the place of its mark, and does not select or drag with it", () => {
    const { host, commands } = start({ spaces: [space("s1", { status: "blocked" }), space("s2")] });
    assert.equal(byId(host, "space-focus-s1"), undefined);
    const hover = byId(host, "space-s1")?.calls.find((c) => c.name === "on_hover")?.args[0];
    (hover as (on: boolean) => void)(true);
    host.settle();
    assert.equal(byId(host, "space-focus-s2"), undefined);
    assert.doesNotMatch(textOf(byId(host, "space-s1")!), /●/);
    const button = byId(host, "space-focus-s1");
    let stops = 0;
    for (const name of ["on_mouse_down", "on_mouse_up"]) {
      const handler = button?.calls.find((c) => c.name === name)?.args.at(-1) as Handler;
      handler({}, { stop_propagation: () => void (stops += 1) });
    }
    assert.equal(stops, 2, "neither the press nor the release reaches the card");
    fire(button, "on_click");
    host.settle();
    assert.deepEqual(only(commands, "focusSpace"), [{ type: "focusSpace", space: "s1" }]);
    assert.deepEqual(only(commands, "run"), []);
    assert.equal(byId(host, "space-focus-s1"), undefined);
  });

  it("offers the focus on the shown space in the title, with the pointer anywhere", () => {
    const { host, commands } = start({ spaces: [space("s1"), space("s2", { active: true })] });
    fire(byId(host, "shown-space-focus"), "on_click");
    host.settle();
    assert.deepEqual(only(commands, "focusSpace"), [{ type: "focusSpace", space: "s2" }]);
  });

  it("offers no focus in the title when the list does not hold the shown space, nor in the narrow rail", () => {
    const elsewhere = start({ spaces: [space("s1"), space("s2", { active: true, machine: "far" })] });
    assert.equal(byId(elsewhere.host, "shown-space-focus"), undefined);
    const rail = start({ narrow: true, spaces: [space("s1", { active: true })] });
    assert.equal(byId(rail.host, "shown-space-focus"), undefined);
  });

  it("selects a space from the narrow rail with one click", () => {
    const { host, commands } = start({ narrow: true, spaces: [space("s1")] });
    fire(byId(host, "space-s1"), "on_click");
    host.settle();
    assert.deepEqual(only(commands, "run"), [{ type: "run", name: "space.select", args: { id: "s1" } }]);
  });

  it("opens the + menu from the title bar", () => {
    const { host, commands } = start({ active: "acme", store, spaces: [] });
    fire(byId(host, "space-new"), "on_click");
    host.settle();
    assert.deepEqual(
      only(commands, "openOverlay").map((c) => (c.type === "openOverlay" ? [c.spec.height, c.spec.props] : null)),
      [[72, { role: "menu", tab: "spaces-new" }]],
    );
  });

  it("a release anywhere in the list ends a drag that was not dropped on a row", () => {
    const { host, commands } = start({ spaces: [space("s1"), space("s2")] });
    fire(byId(host, "space-s1"), "on_mouse_down", "left");
    const list = find(root(host), (n) => hasCall(n, "overflow_y_scrollbar"));
    fire(list, "on_mouse_up", "left");
    fire(byId(host, "space-s2"), "on_mouse_up", "left");
    host.settle();
    assert.deepEqual(only(commands, "run"), [{ type: "run", name: "space.select", args: { id: "s2" } }]);
  });

  it("opens Edit from the row that asks an active workspace without a core to choose one", () => {
    const { host, commands } = start({ active: "solo", store });
    fire(byId(host, "workspace-choose-core"), "on_click");
    host.settle();
    assert.deepEqual(only(commands, "openWorkspaceDialog"), [
      { type: "openWorkspaceDialog", workspace: store.workspaces[1] },
    ]);
  });
});

describe("the terminals no space holds", () => {
  const terminals: TerminalFacts[] = [
    { address: "t1", state: "live", labels: {}, name: "node", cwd: "/work/api" },
    { address: "abby/t2", state: "live", labels: {}, program: { name: "vim" }, cwd: "/srv/app/" },
  ];

  it("draws a header with their count and a row for each, with the machine of a remote one", () => {
    const { host } = start({ spaces: [space("s1", { active: true })], terminals });
    const header = byId(host, "unplaced-header");
    assert.ok(header);
    assert.deepEqual(
      header.children.map(textOf).filter((t) => t !== ""),
      ["Unplaced", "2"],
    );
    const row = byId(host, "unplaced-t1");
    assert.ok(row);
    assert.match(textOf(row), /node\|api/);
    assert.match(textOf(byId(host, "unplaced-abby/t2") as ElementNode), /vim\|app\|abby/);
  });

  it("offers adding to the shown space only for a terminal on that space's machine", () => {
    const { host } = start({ spaces: [space("s1", { active: true })], terminals });
    assert.ok(byId(host, "unplaced-add-t1"));
    assert.equal(byId(host, "unplaced-add-abby/t2"), undefined);
  });

  it("labels a terminal with the shown space's id when it is added", () => {
    const { host, commands } = start({ spaces: [space("s1", { active: true })], terminals });
    fire(byId(host, "unplaced-add-t1"), "on_click");
    host.settle();
    assert.deepEqual(only(commands, "placeTerminal"), [
      { type: "placeTerminal", args: ["label", "t1", "herdr.space=s1"], spaceId: "s1" },
    ]);
  });

  it("names the space of the terminal's folder on its add button and adds it there, whichever space is shown", () => {
    const { host, commands } = start({
      spaces: [space("s1", { active: true }), space("s2", { name: "notes" })],
      panes: [pane("s2", { cwd: "/work/api" })],
      terminals,
    });
    const add = byId(host, "unplaced-add-t1");
    assert.deepEqual(add?.calls.find(({ name }) => name === "tooltip")?.args, ["Add to notes"]);
    fire(add, "on_click");
    host.settle();
    assert.deepEqual(only(commands, "placeTerminal"), [
      { type: "placeTerminal", args: ["label", "t1", "herdr.space=s2"], spaceId: "s2" },
    ]);
  });

  it("adds a terminal to its project's space when that space shows only a chat", () => {
    const { host } = start({
      spaces: [space("s1", { active: true }), space("s2", { name: "api" })],
      panes: [pane("s2", { pane: "c1", terminal: null, mod: "chat-view", cwd: undefined })],
      terminals: [...terminals, { address: "t9", state: "live", labels: {}, cwd: "/work/api" }],
      chatPanes: [["c1", "t9"]],
    });
    const add = byId(host, "unplaced-add-t1");
    assert.deepEqual(add?.calls.find(({ name }) => name === "tooltip")?.args, ["Add to api"]);
  });

  it("closes a terminal through Herdr", () => {
    const { host, commands } = start({ spaces: [space("s1", { active: true })], terminals });
    fire(byId(host, "unplaced-close-t1"), "on_click");
    host.settle();
    assert.deepEqual(only(commands, "run"), [{ type: "run", name: "terminal.kill", args: { terminal: "t1" } }]);
  });

  it("draws no row for a terminal parked behind a chat pane, and draws it again once the chat pane is gone", () => {
    const chat = pane("s1", { pane: "p9", terminal: null, mod: "chat-view" });
    const { host, state } = start({
      spaces: [space("s1", { active: true })],
      panes: [chat],
      terminals,
      chatPanes: [["p9", "t1"]],
    });
    assert.equal(byId(host, "unplaced-t1"), undefined);
    assert.ok(byId(host, "unplaced-abby/t2"), "a terminal no chat pane stands in for stays listed");
    state.panes = [];
    host.invalidate();
    host.settle();
    assert.ok(byId(host, "unplaced-t1"));
  });

  it("hides the row of a terminal when its pane turns into a chat while the list runs, and draws it again when the chat toggle shares no pair", () => {
    const { host, state } = start({ spaces: [space("s1", { active: true })], terminals });
    assert.ok(byId(host, "unplaced-t1"), "a terminal no chat pane stands in for is listed");

    state.chatPanes = [["p9", "t1"]];
    state.panes = [pane("s1", { pane: "p9", terminal: null, mod: "chat-view" })];
    host.invalidate();
    host.settle();
    assert.equal(byId(host, "unplaced-t1"), undefined);
    assert.ok(byId(host, "unplaced-abby/t2"), "a terminal no chat pane stands in for stays listed");

    state.chatPanes = undefined;
    host.invalidate();
    host.settle();
    assert.ok(byId(host, "unplaced-t1"));
  });

  it("is not drawn in the narrow rail", () => {
    const { host } = start({ narrow: true, spaces: [space("s1")], terminals });
    assert.equal(byId(host, "unplaced-header"), undefined);
  });
});

describe("what the list does on its own", () => {
  it("asks for the machine list at the start, and asks for the machines again every 15 seconds", async () => {
    const { host, commands } = start();
    await host.idle();
    assert.equal(only(commands, "listMachines").length, 1);
    host.advance(15000);
    await host.idle();
    assert.equal(only(commands, "listMachines").length, 2);
  });

  it("asks for no machine list while it is not on screen, and for one as soon as it is drawn again", async () => {
    const { host, state, commands } = start();
    await host.idle();
    state.seen = false;
    host.advance(60_000);
    await host.idle();
    assert.equal(only(commands, "listMachines").length, 1);
    state.seen = true;
    host.invalidate();
    host.settle();
    await host.idle();
    assert.equal(only(commands, "listMachines").length, 2);
  });

  it("looks at the host by its clock every five seconds at rest, and four times a second while a space waits", () => {
    const { host, state, looks } = start({ spaces: [space("s1")] });
    host.settle();
    const atRest = looks();
    host.advance(20_000);
    assert.equal(looks() - atRest, 4);
    state.spaces = [space("s1"), space("s2")];
    host.invalidate();
    host.settle();
    const waiting = looks();
    host.advance(1000);
    assert.equal(looks() - waiting, 4);
  });

  it("looks at once at a place whose look is due when the window is in front again", async () => {
    const { host, state, commands } = start(
      { spaces: [space("s1")] },
      { git: () => ({ kind: "read", status: "# branch.head main\n", top: "/work/s1", common: "/work/s1/.git" }) },
    );
    await host.idle();
    const before = only(commands, "checkGit").length;
    state.now = 70_000;
    state.inFront = true;
    host.invalidate();
    host.settle();
    await host.idle();
    assert.equal(only(commands, "checkGit").length, before + 1);
  });

  it("makes a space in the folder the picker answers, when the folder request arrives", async () => {
    const { host, state, commands } = start({ active: undefined, store });
    state.folderRequest = { seq: 1 };
    host.invalidate();
    host.settle();
    await host.idle();
    assert.deepEqual(only(commands, "pickFolder"), [{ type: "pickFolder", create: {} }]);
    assert.deepEqual(only(commands, "run"), [{ type: "run", name: "space.new", args: { folder: "/work/picked" } }]);
  });

  it("selects the first listed space when a window opened for a workspace sets the focus flag, and clears the flag", async () => {
    const { host, state, commands } = start({ spaces: [space("s1"), space("s2")], store });
    state.focusFlag = true;
    host.invalidate();
    host.settle();
    host.advance(250);
    await host.idle();
    assert.deepEqual(
      commands.filter((c) => (c.type === "setShared" && c.key === FOCUS_KEY) || c.type === "run"),
      [
        { type: "setShared", key: FOCUS_KEY, value: null },
        { type: "run", name: "space.select", args: { id: "s1" } },
      ],
    );
  });

  it("holds a new space back until git answers or 1.5 seconds pass, then draws it", () => {
    const { host, state } = start({ spaces: [space("s1")] });
    state.spaces = [space("s1"), space("s2")];
    state.now = 1000;
    host.invalidate();
    host.settle();
    host.advance(250);
    assert.equal(byId(host, "space-s2"), undefined, "a new space is not drawn at once");
    state.now = 2600;
    host.advance(250);
    assert.ok(byId(host, "space-s2"));
  });

  it("asks git about the place of each space, one at a time", async () => {
    const { host, state, commands } = start({ spaces: [space("s1"), space("s2")] });
    state.now = 1000;
    host.advance(250);
    await host.idle();
    assert.deepEqual(
      only(commands, "checkGit").map((c) => (c.type === "checkGit" ? c.cwd : null)),
      ["/work/s1"],
    );
  });

  it("follows the pane's folder when asking git for a space's place", async () => {
    const { host, state, commands } = start({ spaces: [space("s1")], panes: [pane("s1", { cwd: "/work/s1/sub" })] });
    state.now = 1000;
    host.advance(250);
    await host.idle();
    assert.deepEqual(
      only(commands, "checkGit").map((c) => (c.type === "checkGit" ? c.cwd : null)),
      ["/work/s1/sub"],
    );
  });

  it("releases its timers when the view closes", () => {
    const { host } = start({ store });
    host.close();
    assert.equal(host.activeTimers, 0);
  });
});
