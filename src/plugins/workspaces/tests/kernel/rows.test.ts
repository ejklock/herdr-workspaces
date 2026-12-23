import { test } from "node:test";
import assert from "node:assert/strict";
import {
  addTarget,
  arrangeRows,
  firstListedSpace,
  foldedAway,
  machineFoldKey,
  placeLabelArgs,
  sidebarMachines,
  sidebarSections,
  spaceListState,
  unplaceLabelArgs,
  unplacedTerminals,
  visibleAgents,
  withChatAgents,
} from "#kernel/rows.ts";
import { moveToGroup, visibleSpaces } from "#kernel/store.ts";
import {
  base,
  core,
  cores,
  entry,
  everySpace,
  gitOf,
  groupedStore,
  grp,
  hostSpace,
  listed,
  shown,
  space,
  storeOf,
  term,
} from "./fixtures.ts";

const agent = (address, spaceId) => ({ address, space: spaceId });

const everyAgent = [
  agent("1", "local1"),
  agent("2", "base-digital/1"),
  agent("3", "planet-argon/1"),
  agent("4", "abby-stg/1"),
  agent("5", "abby-stg/5"),
  agent("6", "orphan"),
  agent("7", "abby-stg/4"),
];

const addressesOf = (list) => list.map((a) => a.address);

test("visible agents: a workspace keeps the agents of the spaces it lists, in order", () => {
  assert.deepEqual(addressesOf(visibleAgents(core, "base", everyAgent, everySpace)), ["2", "4"]);
});

test("visible agents: Default keeps only agents of local spaces", () => {
  assert.deepEqual(addressesOf(visibleAgents(core, undefined, everyAgent, everySpace)), ["1"]);
});

test("visible agents: a workspace with no machine keeps the agents of its assigned other-machine spaces", () => {
  assert.deepEqual(addressesOf(visibleAgents(core, "loose", everyAgent, everySpace)), ["7"]);
});

// An agent whose pane turned into its chat: the terminal is parked behind the chat pane, so agents() leaves it out.
const chatSpaces = [
  {
    id: "s1",
    name: "acme-app",
    tabs: [
      { id: "tab1", index: 1, name: "1" },
      { id: "tab2", index: 2, name: "Coupons" },
    ],
  },
  { id: "s2", name: "acme-docs", tabs: [{ id: "tab3", index: 1, name: "1" }] },
];

const chatPane = {
  pane: "p9",
  terminal: null,
  mod: "chat-view",
  tab: "tab2",
  title: "chat-view",
  name: null,
  focused: true,
};

const parkedTerminal = {
  address: "t5",
  status: "working",
  state: "live",
  title: "Coupon field",
  program: { name: "Claude Code" },
  report: { app: "claude-code" },
};

const listedAgent = (address, space, tab, tabIndex) => ({
  address,
  pane: `p-${address}`,
  space,
  space_name: space,
  tab,
  tab_index: tabIndex,
  status: "idle",
});

test("chat agents: an agent parked behind its chat pane is listed with its status, its space and the chat pane", () => {
  const [parked] = withChatAgents([], [parkedTerminal], [chatPane], chatSpaces, [["p9", "t5"]]);
  assert.deepEqual(parked, {
    address: "t5",
    pane: "p9",
    space: "s1",
    space_name: "acme-app",
    tab: "tab2",
    tab_index: 2,
    tab_name: "Coupons",
    status: "working",
    since: null,
    app: "claude-code",
    program: { name: "Claude Code" },
    title: "Coupon field",
    pane_name: null,
    seq: 0,
    pinned: false,
    focused: true,
    chat: true,
  });
});

test("chat agents: an agent Herdr already lists is not listed twice", () => {
  const listed = [listedAgent("t5", "s1", "tab2", 2)];
  assert.deepEqual(addressesOf(withChatAgents(listed, [parkedTerminal], [chatPane], chatSpaces, [["p9", "t5"]])), [
    "t5",
  ]);
});

test("chat agents: a parked agent takes its place among its space's agents, by tab", () => {
  const listed = [listedAgent("a", "s1", "tab1", 1), listedAgent("b", "s2", "tab3", 1)];
  assert.deepEqual(addressesOf(withChatAgents(listed, [parkedTerminal], [chatPane], chatSpaces, [["p9", "t5"]])), [
    "a",
    "t5",
    "b",
  ]);
});

test("chat agents: nothing is added for a chat pane that is gone or is not a chat pane", () => {
  assert.deepEqual(withChatAgents([], [parkedTerminal], [], chatSpaces, [["p9", "t5"]]), []);
  assert.deepEqual(
    withChatAgents([], [parkedTerminal], [{ ...chatPane, mod: "editor-diff" }], chatSpaces, [["p9", "t5"]]),
    [],
  );
});

test("chat agents: nothing is added for a terminal that reports no agent status, has ended or is not listed", () => {
  const add = (terminal) =>
    withChatAgents([], terminal === undefined ? [] : [terminal], [chatPane], chatSpaces, [["p9", "t5"]]);
  assert.deepEqual(add({ ...parkedTerminal, status: "unknown" }), []);
  assert.deepEqual(add({ ...parkedTerminal, status: null }), []);
  assert.deepEqual(add({ ...parkedTerminal, state: "exited" }), []);
  assert.deepEqual(add(undefined), []);
});

test("chat agents: what the chat toggle shared is read only when it is a list of pane and terminal pairs", () => {
  const listed = [listedAgent("a", "s1", "tab1", 1)];
  for (const shared of [undefined, null, "p9", { p9: "t5" }, [["p9"]], [["p9", 5]], [null]]) {
    assert.deepEqual(addressesOf(withChatAgents(listed, [parkedTerminal], [chatPane], chatSpaces, shared)), ["a"]);
  }
});

test("visible agents: an agent whose space is not in the given spaces is dropped", () => {
  assert.deepEqual(visibleAgents(core, "base", [agent("6", "orphan")], everySpace), []);
  assert.deepEqual(visibleAgents(core, undefined, [agent("6", "orphan")], everySpace), []);
  assert.deepEqual(visibleAgents(core, "base", everyAgent, []), []);
});

test("sidebar machine headers: a workspace shows another machine that holds a visible space of it", () => {
  const visible = visibleSpaces(core, "base", everySpace);
  assert.deepEqual(sidebarMachines(core, visible), ["abby-stg"]);
});

test("sidebar machine headers: a workspace with no other-machine space shows none", () => {
  const visible = visibleSpaces(storeOf([base]), "base", everySpace);
  assert.deepEqual(sidebarMachines(storeOf([base]), visible), []);
});

test("sidebar machine headers: Default shows none", () => {
  assert.deepEqual(sidebarMachines(core, visibleSpaces(core, undefined, everySpace)), []);
});

test("sidebar machine headers: a machine named by an inactive workspace is absent", () => {
  assert.deepEqual(sidebarMachines(core, [space("planet-argon/1", "planet-argon"), space("abby-stg/1", "abby-stg")]), [
    "abby-stg",
  ]);
});

test("sidebar machine headers: the local core and the active workspace's core are never headers", () => {
  const spacesHere = [space("local1"), space("base-digital/1", "base-digital")];
  assert.deepEqual(sidebarMachines(core, spacesHere), []);
});

test("sidebar machine headers: a disconnected machine holding a visible space still has its header", () => {
  const unreachable = [{ ...space("abby-stg/1", "abby-stg"), state: "disconnected" }];
  assert.deepEqual(sidebarMachines(core, unreachable), ["abby-stg"]);
});

test("sidebar machine headers: each machine appears once, sorted", () => {
  const several = [space("z/1", "z-box"), space("a/1", "a-box"), space("a/2", "a-box")];
  assert.deepEqual(sidebarMachines(core, several), ["a-box", "z-box"]);
});

test("space list state: a loading core with no rows is loading, a loaded core with no rows is empty, rows are neither", () => {
  assert.equal(spaceListState(true, 0), "loading");
  assert.equal(spaceListState(false, 0), "empty");
  assert.equal(spaceListState(true, 2), "rows");
  assert.equal(spaceListState(false, 2), "rows");
});

const rowsOf = (ids) => ids.map((id) => ({ w: space(id), tree: null }));

const sectionIds = (sections) => sections.map((s) => [s.group?.id, s.rows.map((r) => r.w.id)]);

test("sidebar sections: no groups gives one section holding every row in order", () => {
  assert.deepEqual(sectionIds(sidebarSections(storeOf([]), undefined, rowsOf(["a", "b", "c"]))), [
    [undefined, ["a", "b", "c"]],
  ]);
});

test("sidebar sections: rows in no group come first, then each group in order with its rows in Herdr's order", () => {
  const store = groupedStore([grp("g2", "Two"), grp("g1", "One")], { a: "g1", b: "g2", c: "g1", e: "g2" });
  assert.deepEqual(sectionIds(sidebarSections(store, undefined, rowsOf(["a", "b", "c", "d", "e"]))), [
    [undefined, ["d"]],
    ["g2", ["b", "e"]],
    ["g1", ["a", "c"]],
  ]);
});

test("sidebar sections: an empty group still has its section", () => {
  const store = groupedStore([grp("g1", "One")]);
  assert.deepEqual(sectionIds(sidebarSections(store, undefined, rowsOf(["a"]))), [
    [undefined, ["a"]],
    ["g1", []],
  ]);
});

test("sidebar sections: a group of one workspace never appears in another or in Default", () => {
  const store = groupedStore([grp("g1", "Alpha", "base")], { a: "g1" });
  for (const active of ["argon", undefined, "deleted"])
    assert.deepEqual(sectionIds(sidebarSections(store, active, rowsOf(["a"]))), [[undefined, ["a"]]]);
  assert.deepEqual(sectionIds(sidebarSections(store, "base", rowsOf(["a"]))), [
    [undefined, []],
    ["g1", ["a"]],
  ]);
});

test("sidebar sections: a worktree row stays in the section of the main checkout above it", () => {
  const store = groupedStore([grp("g1", "One")], { main: "g1" });
  const rows = [
    { w: space("a"), tree: null },
    { w: space("main"), tree: null },
    { w: space("wt"), tree: "├─" },
    { w: space("wt2"), tree: "└─" },
    { w: space("b"), tree: null },
  ];
  assert.deepEqual(sectionIds(sidebarSections(store, undefined, rows)), [
    [undefined, ["a", "b"]],
    ["g1", ["main", "wt", "wt2"]],
  ]);
  const own = groupedStore([grp("g1", "One")], { wt2: "g1" });
  assert.deepEqual(sectionIds(sidebarSections(own, undefined, rows)), [
    [undefined, ["a", "main", "wt", "wt2", "b"]],
    ["g1", []],
  ]);
});

test("sidebar sections: another machine's rows sit in a section like any other row", () => {
  const store = groupedStore([grp("g1", "One", "base")], { "abby-stg/1": "g1", "base-digital/1": "g1" });
  const rows = visibleSpaces(store, "base", everySpace).map((s) => ({ w: s, tree: null }));
  assert.deepEqual(sectionIds(sidebarSections(store, "base", rows)), [
    [undefined, ["base-digital/2", "abby-stg/2"]],
    ["g1", ["base-digital/1", "abby-stg/1"]],
  ]);
});

test("worktree rows: nested under the main checkout, they act on its entry", () => {
  const rows = arrangeRows(listed);
  assert.deepEqual(
    rows.map((r) => [r.w.id, r.tree, r.groupSpace]),
    [
      ["a", null, "a"],
      ["main", null, "main"],
      ["wt", "├─", "main"],
      ["wt2", "└─", "main"],
      ["b", null, "b"],
    ],
  );
});

test("worktree rows: a worktree whose main checkout is not listed is its own row and acts on its own entry", () => {
  const rows = arrangeRows([entry("wt", gitOf("r", true)), entry("c", null)]);
  assert.deepEqual(
    rows.map((r) => [r.w.id, r.tree, r.groupSpace]),
    [
      ["wt", null, "wt"],
      ["c", null, "c"],
    ],
  );
});

test("worktree rows: moving the worktree to a group moves the main checkout and the worktree shows there", () => {
  const live = [space("a"), space("main"), space("wt"), space("wt2"), space("b")];
  const store = groupedStore([grp("g1", "Alpha"), grp("g2", "Beta")], { main: "g1" });
  const moved = moveToGroup(store, undefined, live, "main", "g2").store;
  assert.equal(moved.grouped.main, "g2");
  assert.equal("wt" in moved.grouped, false);
  const sections = sidebarSections(moved, undefined, arrangeRows(listed));
  assert.deepEqual(sectionIds(sections), [
    [undefined, ["a", "b"]],
    ["g1", []],
    ["g2", ["main", "wt", "wt2"]],
  ]);
});

test("worktree rows: No group on the worktree clears the main checkout's entry", () => {
  const live = [space("main"), space("wt")];
  const store = groupedStore([grp("g1", "Alpha", "base")], { main: "g1" });
  const cleared = moveToGroup(store, "base", live, "main", undefined).store;
  assert.equal("grouped" in cleared, false);
});

test("machine fold key: the same machine under two sections folds apart", () => {
  assert.notEqual(machineFoldKey("g1", "abby-stg"), machineFoldKey("g2", "abby-stg"));
  assert.notEqual(machineFoldKey(undefined, "abby-stg"), machineFoldKey("g1", "abby-stg"));
  assert.equal(machineFoldKey("g1", "abby-stg"), machineFoldKey("g1", "abby-stg"));
});

test("folded away: a space is hidden only by its own section's fold of its machine", () => {
  const store = groupedStore([grp("g1", "Alpha", "base"), grp("g2", "Beta", "base")], {
    "abby-stg/1": "g1",
    "abby-stg/2": "g2",
  });
  const folded = new Set([machineFoldKey("g1", "abby-stg")]);
  assert.equal(foldedAway(store, "base", folded, space("abby-stg/1", "abby-stg")), true);
  assert.equal(foldedAway(store, "base", folded, space("abby-stg/2", "abby-stg")), false);
  assert.equal(foldedAway(store, "base", folded, space("abby-stg/3", "abby-stg")), false);
});

const listedRow = (id, extra = {}) => ({ w: { id, name: id }, i: 0, g: null, ...extra });

const wsStore = (groups, grouped) => ({
  version: 1,
  workspaces: [{ id: "base", name: "Base", icon: "folder", color: "ansi6" }],
  assign: {},
  groups,
  grouped,
});

test("first listed space: a space in no group comes before every group", () => {
  const store = wsStore([{ id: "g1", name: "G", workspace: "base" }], { b: "g1" });
  assert.equal(firstListedSpace(store, "base", arrangeRows([listedRow("b"), listedRow("a")])), "a");
});

test("first listed space: with spaces only in groups it is the first group's first space", () => {
  const store = wsStore(
    [
      { id: "g1", name: "One", workspace: "base" },
      { id: "g2", name: "Two", workspace: "base" },
    ],
    { c: "g2", b: "g1", a: "g1" },
  );
  assert.equal(firstListedSpace(store, "base", arrangeRows([listedRow("c"), listedRow("b"), listedRow("a")])), "b");
});

test("first listed space: an empty workspace gives none", () => {
  assert.equal(firstListedSpace(wsStore([], {}), "base", []), undefined);
  assert.equal(firstListedSpace(wsStore([{ id: "g1", name: "One", workspace: "base" }], {}), "base", []), undefined);
});

test("first listed space: a worktree is never chosen ahead of its main checkout", () => {
  const repo = JSON.stringify([null, "/r/.git"]);
  const rows = arrangeRows([
    listedRow("wt", { g: { repo, linked: true } }),
    listedRow("main", { g: { repo, linked: false } }),
  ]);
  assert.equal(firstListedSpace(wsStore([], {}), "base", rows), "main");
});

test("first listed space: a local space comes before the spaces under another machine's header", () => {
  const rows = arrangeRows([{ w: { id: "far", name: "far", machine: "m1" }, i: 0, g: null }, listedRow("near")]);
  assert.equal(firstListedSpace(wsStore([], {}), "base", rows), "near");
});

const ready = (...names) => names.map((name) => ({ name, layout: "ready" }));

const unplacedAddresses = (store, activeId, terminals, spaces, machines, shared = undefined, panes = []) =>
  unplacedTerminals(store, activeId, terminals, spaces, machines, shared, panes).map((t) => t.address);

test("unplaced terminals: a live terminal with no space label is listed in Default", () => {
  assert.deepEqual(unplacedAddresses(cores, undefined, [term("t4m", {})], [hostSpace("sp1")], ready(null)), ["t4m"]);
});

test("unplaced terminals: a terminal labelled with a listed space on its machine is not listed", () => {
  assert.deepEqual(
    unplacedAddresses(cores, undefined, [term("t4m", { "herdr.space": "sp1" })], [hostSpace("sp1")], ready(null)),
    [],
  );
  assert.deepEqual(
    unplacedAddresses(
      cores,
      undefined,
      [term("base-digital/t7", { "herdr.space": "sp1" })],
      [hostSpace("base-digital/sp1", "base-digital")],
      ready("base-digital"),
    ),
    [],
  );
});

test("unplaced terminals: a finished terminal is not listed", () => {
  assert.deepEqual(unplacedAddresses(cores, undefined, [term("t4m", {}, { state: "exited" })], [], ready(null)), []);
});

test("unplaced terminals: Default lists every core, a workspace only its own", () => {
  const all = [term("base-digital/t7", {}), term("planet-argon/t2", {}), term("t4m", {})];
  assert.deepEqual(unplacedAddresses(cores, undefined, all, [], ready(null, "base-digital", "planet-argon")), [
    "base-digital/t7",
    "planet-argon/t2",
    "t4m",
  ]);
  assert.deepEqual(unplacedAddresses(cores, "base", all, [], []), ["base-digital/t7"]);
  assert.deepEqual(unplacedAddresses(cores, "argon", all, [], []), ["planet-argon/t2"]);
});

test("unplaced terminals: a workspace with no core lists none", () => {
  assert.deepEqual(
    unplacedAddresses(cores, "free", [term("t4m", {}), term("base-digital/t7", {})], [], ready(null, "base-digital")),
    [],
  );
});

test("unplaced terminals: a label naming a space of another machine leaves the terminal listed", () => {
  const other = [hostSpace("base-digital/sp9", "base-digital")];
  assert.deepEqual(unplacedAddresses(cores, undefined, [term("t4m", { "herdr.space": "sp9" })], other, ready(null)), [
    "t4m",
  ]);
});

test("unplaced terminals: while a machine layout loads none of its labelled terminals is listed, whatever ids other machines hold", () => {
  const spaces = [hostSpace("sp1"), hostSpace("sp2")];
  const terminals = [
    term("base-digital/t1", { "herdr.space": "sp1" }),
    term("base-digital/t2", { "herdr.space": "sp2" }),
    term("base-digital/t3", { "herdr.space": "sp7" }),
  ];
  const loading = [
    { name: null, layout: "ready" },
    { name: "base-digital", layout: "loading" },
  ];
  assert.deepEqual(unplacedAddresses(cores, undefined, terminals, spaces, loading), []);
  assert.deepEqual(unplacedAddresses(cores, undefined, terminals, spaces, ready(null, "base-digital")), [
    "base-digital/t1",
    "base-digital/t2",
    "base-digital/t3",
  ]);
});

test("unplaced terminals: a local label equal to a space id of another machine counts only once the local layout is ready", () => {
  const spaces = [hostSpace("base-digital/sp1", "base-digital")];
  const terminals = [term("t4m", { "herdr.space": "sp1" })];
  assert.deepEqual(unplacedAddresses(cores, undefined, terminals, spaces, [{ name: null, layout: "loading" }]), []);
  assert.deepEqual(unplacedAddresses(cores, undefined, terminals, spaces, ready(null)), ["t4m"]);
});

test("unplaced terminals: a stale label counts only once its machine layout is ready", () => {
  const stale = [term("base-digital/t7", { "herdr.space": "gone" })];
  assert.deepEqual(unplacedAddresses(cores, undefined, stale, [], ready("base-digital")), ["base-digital/t7"]);
  assert.deepEqual(unplacedAddresses(cores, undefined, stale, [], [{ name: "base-digital", layout: "loading" }]), []);
  assert.deepEqual(unplacedAddresses(cores, undefined, stale, [], []), []);
});

test("unplaced terminals: labels absent or not an object count as no label", () => {
  const odd = [term("t4m", undefined), term("t5m", "x"), term("t6m", null)];
  assert.deepEqual(unplacedAddresses(cores, undefined, odd, [], []), ["t4m", "t5m", "t6m"]);
});

const parkedPane = { pane: "p9", mod: "chat-view" };

test("unplaced terminals: a terminal parked behind a listed chat pane is not listed", () => {
  assert.deepEqual(
    unplacedAddresses(cores, undefined, [term("t4m", {})], [], ready(null), [["p9", "t4m"]], [parkedPane]),
    [],
  );
});

test("unplaced terminals: a terminal behind a chat pane waits for its machine's panes before it is listed", () => {
  const listed = (machines) =>
    unplacedAddresses(cores, undefined, [term("dev/t5", {})], [], machines, [["dev/p9", "dev/t5"]], []);
  assert.deepEqual(listed([{ name: "dev", layout: "loading" }]), []);
  assert.deepEqual(listed([{ name: "dev", layout: "unavailable" }]), []);
  assert.deepEqual(listed(ready(null)), []);
  assert.deepEqual(listed(ready("dev")), ["dev/t5"]);
});

test("unplaced terminals: a terminal whose chat pane is gone is listed again", () => {
  assert.deepEqual(unplacedAddresses(cores, undefined, [term("t4m", {})], [], ready(null), [["p9", "t4m"]], []), [
    "t4m",
  ]);
});

test("unplaced terminals: a pair whose pane is listed but is not a chat pane leaves the terminal listed", () => {
  const panes = [{ pane: "p9", mod: "editor" }, { pane: "p9" }];
  assert.deepEqual(unplacedAddresses(cores, undefined, [term("t4m", {})], [], ready(null), [["p9", "t4m"]], panes), [
    "t4m",
  ]);
});

test("unplaced terminals: another machine's terminal behind a listed chat pane is not listed in its workspace", () => {
  const all = [term("dev/t5", {}), term("dev/t6", {})];
  const store = { ...cores, workspaces: [{ id: "dev", name: "Dev", machine: "dev" }] };
  assert.deepEqual(unplacedAddresses(store, "dev", all, [], ready("dev"), [["p9", "dev/t5"]], [parkedPane]), [
    "dev/t6",
  ]);
  assert.deepEqual(unplacedAddresses(cores, undefined, all, [], ready("dev"), [["p9", "dev/t5"]], [parkedPane]), [
    "dev/t6",
  ]);
});

test("unplaced terminals: a shared value that is no list of pairs changes nothing", () => {
  const rows = [term("t4m", {})];
  for (const shared of [undefined, null, "p9", { p9: "t4m" }, [["p9"]], [["p9", "t4m", "x"]], [[9, "t4m"]], [null]])
    assert.deepEqual(unplacedAddresses(cores, undefined, rows, [], ready(null), shared, [parkedPane]), ["t4m"]);
});

test("unplaced terminals: only the terminal a pair names is left out, the others stay listed", () => {
  assert.deepEqual(
    unplacedAddresses(
      cores,
      undefined,
      [term("t4m", {}), term("t5m", {})],
      [],
      ready(null),
      [["p9", "t5m"]],
      [parkedPane],
    ),
    ["t4m"],
  );
});

test("place label: the hc arguments label the terminal with the space's own-machine id", () => {
  assert.deepEqual(placeLabelArgs({ address: "t4m" }, hostSpace("sp1")), ["label", "t4m", "herdr.space=sp1"]);
  assert.deepEqual(placeLabelArgs({ address: "base-digital/t7" }, hostSpace("base-digital/sp1", "base-digital")), [
    "label",
    "base-digital/t7",
    "herdr.space=sp1",
  ]);
});

test("place label: a space on another machine gives no arguments", () => {
  assert.equal(placeLabelArgs({ address: "t4m" }, hostSpace("base-digital/sp1", "base-digital")), undefined);
  assert.equal(placeLabelArgs({ address: "base-digital/t7" }, hostSpace("sp1")), undefined);
});

test("add target: a local terminal and a local shown space give that space", () => {
  assert.equal(addTarget(term("t4m", {}), [hostSpace("a"), shown("b")]).id, "b");
});

test("add target: a terminal and a shown space on the same other machine give that space", () => {
  assert.equal(addTarget(term("m1/t7", {}), [shown("m1/sp1", "m1")]).id, "m1/sp1");
});

test("add target: a local terminal with the shown space on another machine gives none", () => {
  assert.equal(addTarget(term("t4m", {}), [shown("m1/sp1", "m1")]), undefined);
});

test("add target: a remote terminal with a local shown space gives none", () => {
  assert.equal(addTarget(term("m1/t7", {}), [shown("sp1")]), undefined);
});

test("add target: no shown space gives none", () => {
  assert.equal(addTarget(term("t4m", {}), [hostSpace("a")]), undefined);
  assert.equal(addTarget(term("t4m", {}), []), undefined);
});

test("add target: of several spaces only the shown one counts", () => {
  assert.equal(addTarget(term("t4m", {}), [hostSpace("a"), hostSpace("b"), shown("c"), hostSpace("d")]).id, "c");
});

const inFolder = (address, cwd) => ({ ...term(address, {}), cwd });
/** A space with one tab per folder, and the panes of those tabs. */
const holding = (space, ...folders) => ({
  space: { ...space, tabs: folders.map((_, at) => ({ id: `${space.id}-tab${at}` })) },
  panes: folders.map((cwd, at) => ({ pane: `${space.id}-pane${at}`, tab: `${space.id}-tab${at}`, cwd })),
});
const targetAmong = (terminal, ...held) =>
  addTarget(
    terminal,
    held.map(({ space }) => space),
    held.flatMap(({ panes }) => panes),
  )?.id;

test("add target: the space that works in the terminal's folder comes before the shown one", () => {
  const terminal = inFolder("t4m", "/work/notes");
  assert.equal(targetAmong(terminal, holding(shown("a"), "/work/site"), holding(hostSpace("b"), "/work/notes/")), "b");
  assert.equal(targetAmong(terminal, holding(shown("a"), "/work/site"), holding(hostSpace("b"), "/work/notes2")), "a");
});

test("add target: of several spaces in the folder, the one with most panes there, then the shown one, then the first", () => {
  const terminal = inFolder("t4m", "/work/notes");
  const one = "/work/notes";
  assert.equal(targetAmong(terminal, holding(shown("a"), one), holding(hostSpace("b"), one, one)), "b");
  assert.equal(targetAmong(terminal, holding(hostSpace("a"), one), holding(shown("b"), one)), "b");
  assert.equal(targetAmong(terminal, holding(hostSpace("a"), one), holding(hostSpace("b"), one)), "a");
});

test("add target: a space in the same folder on another machine does not count, and one of its own counts with no space shown there", () => {
  const folder = "/work/notes";
  assert.equal(targetAmong(inFolder("t4m", folder), holding(hostSpace("m1/sp1", "m1"), folder)), undefined);
  assert.equal(
    targetAmong(inFolder("m1/t7", folder), holding(shown("a"), folder), holding(hostSpace("m1/sp1", "m1"), folder)),
    "m1/sp1",
  );
});

test("add target: panes and terminals with no folder give the shown space", () => {
  assert.equal(targetAmong(inFolder("t4m", null), holding(hostSpace("a"), null), holding(shown("b"))), "b");
  assert.equal(targetAmong(inFolder("t4m", ""), holding(hostSpace("a"), ""), holding(shown("b"))), "b");
});

test("remove from space: the hc arguments clear the space label", () => {
  assert.deepEqual(unplaceLabelArgs({ address: "t4m" }), ["label", "t4m", "herdr.space="]);
  assert.deepEqual(unplaceLabelArgs({ address: "m1/t7" }), ["label", "m1/t7", "herdr.space="]);
});
