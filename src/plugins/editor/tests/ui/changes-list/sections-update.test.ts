// Test design: the sections of the Changes list as the program's `update`, run as tables of messages through `driveUpdate`: what a click
// and a right-click on a row of the sections column ask, and what an item picked on a branch, stash or worktree row or on a header asks.
//
// | Case            | Scenario                                                                        | Asserts                                                           |
// | the rows        | a reading with branches, a stash, worktrees, commits; a folded section            | the keys in draw order; a folded section's rows are not listed    |
// | a click         | a branch, the current branch, a header of each owner, a worktree, a commit, Load more, busy | the focus first; the switch while idle; the fold by its owner; the worktree opened; the rest handed to the list |
// | a right-click   | a branch, a header, a Load more row, while busy                                  | the menu for the repository; none for the rest                    |
// | a picked item   | switch, merge, copy, rename, apply, pop, open, copy path, the header items         | the command each asks; the list's for the rename and the headers that open an input row |
// | the divider     | the shared value read, a drag                                                    | the model holds the value; the drag asks to keep the height       |
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { driveUpdate } from "../diff-pane/loop.ts";
import type { Branch } from "#list/branches.ts";
import type { Stash } from "#list/stashes.ts";
import type { Worktree } from "#list/worktrees.ts";
import { EMPTY_SNAPSHOT, init, type ChangesCommand, type ChangesMsg, type Snapshot } from "#ui/changes-list/model.ts";
import { sectionRowsOf } from "#ui/changes-list/rows.ts";
import { update } from "#ui/changes-list/update.ts";

const [START] = init(undefined);
const after = (model: typeof START, ...msgs: ChangesMsg[]) => driveUpdate(update, model, msgs);

const main: Branch = { name: "main", short: "main", current: true, gone: false };
const topic: Branch = { name: "topic", short: "topic", current: false, gone: false };
const stash: Stash = { ref: "stash@{0}", sha: "def5678", message: "wip", age: "1 hour ago" };
const linked: Worktree = {
  path: "/w-topic",
  branch: "topic",
  main: false,
  locked: false,
  prunable: false,
  current: false,
};

const snapshot = (extra: Partial<Snapshot> = {}): Snapshot => ({
  ...EMPTY_SNAPSHOT,
  context: "ctx",
  root: "/w",
  on: null,
  idle: true,
  branches: [main, topic],
  stashes: [stash],
  worktrees: [linked],
  branchCommits: { outgoing: [], incoming: [], history: [], more: true },
  ...extra,
});

const listing = (extra: Partial<Snapshot> = {}) =>
  after(START, { type: "snapshotRead", snapshot: snapshot(extra) }).model;
const FOCUS: ChangesCommand = { type: "focusFrame" };
const pickedItem = (target: object, item: string): ChangesMsg => ({
  type: "pickedRead",
  value: { seq: 2, pick: { root: "/w", on: null, target, item } },
});
/** A model that read the list and the shared value of the picks as it was at the start. */
const ready = () => after(listing(), { type: "pickedRead", value: { seq: 1, pick: {} } }).model;

/** The keys of the rows in order, a Load more row by its kind. */
const keysOf = (model: typeof START) => sectionRowsOf(model).map((row) => (row.kind === "more" ? "more" : row.key));

describe("the rows of the sections", () => {
  it("lists the headers and rows in draw order from the reading", () => {
    assert.deepEqual(keysOf(listing()), [
      "header:branches",
      "branch:local:main",
      "branch:local:topic",
      "header:commits",
      "more",
      "header:stashes",
      "stash:def5678",
      "header:worktrees",
      "worktree:/w-topic",
      "header:graph",
    ]);
  });

  it("lists no row under a section the shared value folds", () => {
    const model = after(listing(), { type: "foldedRead", value: { stashes: true, branches: true } }).model;
    assert.deepEqual(keysOf(model), [
      "header:branches",
      "header:commits",
      "more",
      "header:stashes",
      "header:worktrees",
      "worktree:/w-topic",
      "header:graph",
    ]);
  });
});

describe("a click on a row of the sections", () => {
  const click = (key: string): ChangesMsg => ({ type: "sectionClicked", key });

  it("takes the focus, then switches to the branch, once the list is idle", () => {
    const run = after(listing(), click("branch:local:topic"));
    assert.deepEqual(run.commands, [FOCUS, { type: "switchBranch", branch: topic, branches: [main, topic] }]);
    assert.equal(run.model.working, true);
  });

  it("only takes the focus while a command or a read runs", () => {
    assert.deepEqual(after(listing({ busy: true, idle: false }), click("branch:local:topic")).commands, [FOCUS]);
  });

  it("folds the Branches, Stashes and Worktrees headers itself, and hands the Commits and Graph folds to the list", () => {
    assert.deepEqual(after(listing(), click("header:stashes")).commands, [
      FOCUS,
      { type: "toggleFold", id: "stashes" },
    ]);
    assert.deepEqual(after(listing(), click("header:commits")).commands, [
      FOCUS,
      { type: "runSectionClick", click: { kind: "toggle", id: "commits" } },
    ]);
    assert.deepEqual(after(listing(), click("header:graph")).commands, [
      FOCUS,
      { type: "runSectionClick", click: { kind: "toggle", id: "graph" } },
    ]);
  });

  it("opens the worktree's folder for the machine shown", () => {
    assert.deepEqual(after(listing({ on: "remote-1" }), click("worktree:/w-topic")).commands, [
      FOCUS,
      { type: "openWorktree", path: "/w-topic", on: "remote-1" },
    ]);
  });

  it("hands Load more to the list, and asks nothing for a stash row or a key that is no row", () => {
    const more = sectionRowsOf(listing()).find((row) => row.kind === "more")?.key ?? "";
    assert.deepEqual(after(listing(), click(more)).commands, [
      FOCUS,
      { type: "runSectionClick", click: { kind: "load-more", list: "commits" } },
    ]);
    assert.deepEqual(after(listing(), click("stash:def5678")).commands, []);
    assert.deepEqual(after(listing(), click("nothing")).commands, []);
  });
});

describe("a right-click on a row of the sections", () => {
  const menu = (key: string, extra: Partial<Snapshot> = {}) =>
    after(listing(extra), { type: "sectionMenuAsked", key }).commands;

  it("opens the menu of a branch for the repository", () => {
    const [open] = menu("branch:local:topic");
    assert.equal(open?.type, "openMenu");
    assert.deepEqual(open?.type === "openMenu" ? open.target : undefined, { kind: "branch", name: "topic" });
  });

  it("opens the one item of the Worktrees header", () => {
    const [open] = menu("header:worktrees");
    assert.deepEqual(open?.type === "openMenu" ? open.items.map((item) => item.id) : [], ["new-worktree"]);
  });

  it("opens none for the Graph header, while busy, or for a key that is no row", () => {
    assert.deepEqual(menu("header:graph"), []);
    assert.deepEqual(menu("branch:local:topic", { busy: true, idle: false }), []);
    assert.deepEqual(menu("nothing"), []);
  });
});

describe("an item picked on a row of the sections", () => {
  const commandsFor = (target: object, item: string) => after(ready(), pickedItem(target, item)).commands;
  const onBranch = { kind: "branch", name: "topic" };

  it("switches to a branch and merges it, each taking the list", () => {
    assert.deepEqual(commandsFor(onBranch, "switch"), [
      { type: "switchBranch", branch: topic, branches: [main, topic] },
    ]);
    assert.deepEqual(commandsFor(onBranch, "merge"), [{ type: "mergeBranch", name: "topic" }]);
  });

  it("copies the name of a branch and the path of a worktree without taking the list", () => {
    const copy = after(ready(), pickedItem(onBranch, "copy-name"));
    assert.deepEqual(copy.commands, [{ type: "copyText", text: "topic" }]);
    assert.equal(copy.model.working, false);
    assert.deepEqual(commandsFor({ kind: "worktree", path: "/w-topic" }, "copy-path"), [
      { type: "copyText", text: "/w-topic" },
    ]);
  });

  it("applies and pops a stash by what the list read", () => {
    const onStash = { kind: "stash", sha: "def5678" };
    assert.deepEqual(commandsFor(onStash, "apply"), [{ type: "restoreStash", kind: "apply", stash }]);
    assert.deepEqual(commandsFor(onStash, "pop"), [{ type: "restoreStash", kind: "pop", stash }]);
  });

  it("opens a worktree, and Herdr's dialog for a new one", () => {
    assert.deepEqual(commandsFor({ kind: "worktree", path: "/w-topic" }, "open"), [
      { type: "openWorktree", path: "/w-topic", on: null },
    ]);
    assert.deepEqual(commandsFor({ kind: "header", id: "worktrees" }, "new-worktree"), [{ type: "addWorktree" }]);
  });

  it("hands a rename and the headers that open an input row to the list", () => {
    const run = (target: object, item: string) => {
      const pick = { root: "/w", on: null, target, item };
      return [{ type: "runLegacy", run: { kind: "pick", pick } }];
    };
    assert.deepEqual(commandsFor(onBranch, "rename"), run(onBranch, "rename"));
    assert.deepEqual(
      commandsFor({ kind: "header", id: "branches" }, "new-branch"),
      run({ kind: "header", id: "branches" }, "new-branch"),
    );
    assert.deepEqual(
      commandsFor({ kind: "header", id: "stashes" }, "stash"),
      run({ kind: "header", id: "stashes" }, "stash"),
    );
  });
});

describe("the divider", () => {
  it("holds the shared value it read, and asks to keep the height a drag ends at", () => {
    const read = after(START, { type: "splitRead", value: 300 });
    assert.equal(read.model.split, 300);
    assert.deepEqual(after(read.model, { type: "splitResized", lower: 240 }).commands, [
      { type: "keepSplit", lower: 240 },
    ]);
  });
});
