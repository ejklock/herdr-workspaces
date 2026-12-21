// Test design: the Branches, Commits, Stashes, Worktrees and Graph sections of the Changes list, as the mod ships it, mounted on the
// loop's scripted host over a fake Herdr and a fake git repository that lists branches, worktrees and stashes: the rows drawn, what a
// click and a right-click on a row do, what each picked menu item and each confirmed dialog runs, and what a refusal of git shows.
// The scripted host refuses a notify made while the view draws, so a run that ends in one fails.
//
// | Case                 | Level                  | Scenario                                                      | Asserts                                                                 |
// | the rows             | mounted, scripted host | three branches, a stash, two worktrees; a folded section       | the headers and rows in order with their text; a folded section's rows go |
// | a click              | mounted                | a branch, the current branch, a header, a worktree             | git switch runs once; none for the current branch; the fold is stored; a space opens or is shown |
// | a right-click        | mounted                | a branch, a stash, a worktree, the Worktrees header, a commit row | a popup of that row's items for the repository                          |
// | a picked branch item | mounted                | switch, merge, delete, rename, for the current branch; a branch no longer listed | the git command; the dialog that asks; none for the rest              |
// | a picked stash item  | mounted                | apply, pop, drop, a pop git refuses over the staged state      | the git command; the dialog that asks; the dialog that retries         |
// | a picked worktree item | mounted              | open, remove, for the main checkout; the Worktrees header      | the space opened; the dialog that asks; none for the main checkout; Herdr's dialog |
// | a confirmed delete   | mounted                | a branch delete git accepts, refuses as unmerged, and a force delete | one git command; the dialog that asks before forcing; the force git command |
// | a confirmed remove   | mounted                | a worktree remove git accepts, refuses for changes, and a force remove | one git command; the dialog that asks before forcing; the force git command |
// | a confirmed drop     | mounted                | a stash drop for the stash the list read, and for one that moved | one git command; a note that the stashes changed, and no command      |
// | a confirmed pop      | mounted                | a pop without the staged state                                  | one git command                                                         |
import { beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import type { ScriptedHost } from "../diff-pane/loop.ts";
import { FOLDED_KEY } from "#list/branches.ts";
import { CONFIRMED_KEY } from "#list/confirm.ts";
import { PICKED_KEY } from "#list/menus.ts";
import {
  FakeRepo,
  ROOT,
  SPACE,
  allTexts,
  clickSection,
  fake,
  focusTerminalIn,
  mountChanges,
  rightClickSection,
  sectionRows,
  work,
} from "./rig.ts";

let repo: FakeRepo;
let seq = 0;

const SHA = "d".repeat(40);
const LINKED = "/w-topic";

beforeEach(() => {
  fake.resetWorld();
  focusTerminalIn(ROOT);
  seq = 0;
  repo = new FakeRepo();
  repo.install();
  repo.branches = [{ name: "main", current: true }, { name: "topic" }, { name: "feat/x" }];
  repo.stashes = [{ sha: SHA, message: "wip" }];
  repo.worktrees = [
    { path: ROOT, branch: "main" },
    { path: LINKED, branch: "topic" },
  ];
});

const keysOf = (host: ScriptedHost): string[] => sectionRows(host).map((row) => row.key);
const rowOf = (host: ScriptedHost, key: string) => sectionRows(host).find((row) => row.key === key);

type Props = Record<string, unknown>;

/** A popup or a dialog Herdr was asked to open. */
type Spec = { mod: string; kind: string; props: Props };

/** The popups and dialogs Herdr was asked to open, in order. */
const opened = (): Spec[] => fake.overlays.map((overlay) => overlay.spec as Spec);

/** The props of the last overlay opened. */
const lastProps = (): Props => opened().at(-1)?.props ?? {};

/** Stores an item picked from a row's menu, as the menu does, and lets the list work. */
async function pick(host: ScriptedHost, target: object, item: string, root = ROOT): Promise<void> {
  seq += 1;
  fake.world.shared[PICKED_KEY] = { seq, pick: { root, on: null, target, item } };
  host.invalidate();
  await work(host);
}

/** Stores an action confirmed in a dialog, as the dialog does, and lets the list work. */
async function confirm(host: ScriptedHost, action: object): Promise<void> {
  seq += 1;
  fake.world.shared[CONFIRMED_KEY] = { seq, action: { root: ROOT, on: null, ...action } };
  host.invalidate();
  await work(host);
}

const onBranch = (name: string) => ({ kind: "branch", name });
const onStash = { kind: "stash", sha: SHA };
const onWorktree = (path: string) => ({ kind: "worktree", path });

describe("the rows of the sections", () => {
  it("lists the headers and rows in order, a folder of branches folded as it starts", async () => {
    const host = await mountChanges();
    assert.deepEqual(keysOf(host), [
      "header:branches",
      "branch:local:main",
      "branch:local:topic",
      "header:branches/feat",
      "header:commits",
      "header:stashes",
      `stash:${SHA}`,
      "header:worktrees",
      `worktree:${ROOT}`,
      `worktree:${LINKED}`,
      "header:graph",
    ]);
  });

  it("draws a branch, a stash and a worktree with what each is", async () => {
    const host = await mountChanges();
    assert.deepEqual(rowOf(host, "branch:local:main")?.text, ["●", "main"]);
    assert.deepEqual(rowOf(host, "branch:local:topic")?.text, ["topic"]);
    assert.deepEqual(rowOf(host, `stash:${SHA}`)?.text, ["wip", "1 hour ago"]);
    assert.deepEqual(rowOf(host, `worktree:${LINKED}`)?.text, ["w-topic", "topic"]);
    assert.deepEqual(rowOf(host, `worktree:${ROOT}`)?.text, ["w", "main", "●", "main"]);
  });

  it("lists no row under a section the shared value folds", async () => {
    fake.world.shared[FOLDED_KEY] = { stashes: true, worktrees: true };
    const host = await mountChanges();
    assert.deepEqual(
      keysOf(host).filter((key) => key.startsWith("stash:") || key.startsWith("worktree:")),
      [],
    );
  });
});

describe("a click on a row of the sections", () => {
  it("switches to the branch, once", async () => {
    const host = await mountChanges();
    await clickSection(host, "branch:local:topic");
    assert.deepEqual(repo.writes, [["switch", "--", "topic"]]);
  });

  it("switches to nothing for the branch that is checked out", async () => {
    const host = await mountChanges();
    await clickSection(host, "branch:local:main");
    assert.deepEqual(repo.writes, []);
  });

  it("shows the reason in the note when a tracked file has changes", async () => {
    repo.entries = [{ xy: " M", path: "a.ts" }];
    const host = await mountChanges();
    await clickSection(host, "branch:local:topic");
    assert.deepEqual(repo.writes, []);
    assert.ok(allTexts(host).some((text) => text.startsWith("Commit or stash your changes before switching: a.ts")));
  });

  it("folds a header and keeps the choice in the shared value", async () => {
    const host = await mountChanges();
    await clickSection(host, "header:stashes");
    assert.deepEqual(fake.world.shared[FOLDED_KEY], { stashes: true });
    assert.ok(!keysOf(host).includes(`stash:${SHA}`));
  });

  it("opens a space in the worktree's folder, or shows the one that has it", async () => {
    const host = await mountChanges();
    await clickSection(host, `worktree:${LINKED}`);
    assert.deepEqual(fake.runs, [{ name: "space.new", args: { folder: LINKED } }]);
    fake.world.spaces = [
      ...fake.world.spaces,
      { id: "space-2", folder: LINKED, machine: null, active: false, tabs: [{ id: "tab-2" }] },
    ];
    await clickSection(host, `worktree:${LINKED}`);
    assert.deepEqual(fake.runs.at(-1), { name: "space.select", args: { id: "space-2" } });
  });
});

describe("a right-click on a row of the sections", () => {
  const items = async (key: string, target: object): Promise<string[] | undefined> => {
    const host = await mountChanges();
    await rightClickSection(host, key);
    const spec = opened().at(-1);
    if (spec === undefined) return undefined;
    assert.equal(spec.mod, "editor-changes");
    assert.equal(spec.kind, "popup");
    const { role, root, on, target: opensOn } = spec.props;
    assert.deepEqual([role, root, on, opensOn], ["menu", ROOT, null, target]);
    return (spec.props["items"] as { id: string }[]).map((item) => item.id);
  };

  it("opens the menu of a branch that is not checked out, of the one that is, and of a stash and a worktree", async () => {
    assert.deepEqual(await items("branch:local:topic", onBranch("topic")), [
      "switch",
      "merge",
      "rename",
      "copy-name",
      "delete",
    ]);
    fake.overlays.length = 0;
    assert.deepEqual(await items("branch:local:main", onBranch("main")), ["rename", "copy-name"]);
    fake.overlays.length = 0;
    assert.deepEqual(await items(`stash:${SHA}`, onStash), ["apply", "pop", "drop"]);
    fake.overlays.length = 0;
    assert.deepEqual(await items(`worktree:${LINKED}`, onWorktree(LINKED)), ["open", "copy-path", "remove"]);
    fake.overlays.length = 0;
    assert.deepEqual(await items(`worktree:${ROOT}`, onWorktree(ROOT)), ["open", "copy-path"]);
  });

  it("opens the one item of the Branches, Stashes and Worktrees headers, and none for another header", async () => {
    assert.deepEqual(await items("header:branches", { kind: "header", id: "branches" }), ["new-branch"]);
    fake.overlays.length = 0;
    assert.deepEqual(await items("header:stashes", { kind: "header", id: "stashes" }), ["stash"]);
    fake.overlays.length = 0;
    assert.deepEqual(await items("header:worktrees", { kind: "header", id: "worktrees" }), ["new-worktree"]);
    fake.overlays.length = 0;
    assert.equal(await items("header:graph", { kind: "header", id: "graph" }), undefined);
  });
});

describe("an item picked on a branch row", () => {
  it("switches to the branch, and merges it into the current one", async () => {
    const host = await mountChanges();
    await pick(host, onBranch("topic"), "switch");
    await pick(host, onBranch("topic"), "merge");
    assert.deepEqual(repo.writes, [
      ["switch", "--", "topic"],
      ["merge", "--no-edit", "topic"],
    ]);
  });

  it("asks before deleting a branch that is not checked out, and runs nothing yet", async () => {
    const host = await mountChanges();
    await pick(host, onBranch("topic"), "delete");
    assert.deepEqual(repo.writes, []);
    assert.equal(opened().length, 1);
    assert.equal(opened()[0]?.kind, "dialog");
    assert.equal(lastProps()["title"], "Delete branch topic?");
    assert.deepEqual(lastProps()["action"], {
      kind: "branch-delete",
      root: ROOT,
      on: null,
      name: "topic",
      force: false,
    });
  });

  it("asks nothing for the branch that is checked out, or for one that is no longer listed", async () => {
    const host = await mountChanges();
    await pick(host, onBranch("main"), "delete");
    await pick(host, onBranch("gone"), "delete");
    await pick(host, onBranch("gone"), "switch");
    assert.deepEqual(opened(), []);
    assert.deepEqual(repo.writes, []);
  });
});

describe("an item picked on a stash row", () => {
  it("applies the stash by its commit, and pops it by its position, each with the staged state", async () => {
    const host = await mountChanges();
    await pick(host, onStash, "apply");
    await pick(host, onStash, "pop");
    assert.deepEqual(repo.writes, [
      ["stash", "apply", "--index", SHA],
      ["stash", "pop", "--index", "stash@{0}"],
    ]);
  });

  it("asks before dropping a stash, naming its files, and runs nothing yet", async () => {
    const host = await mountChanges();
    await pick(host, onStash, "drop");
    assert.deepEqual(repo.writes, []);
    assert.equal(lastProps()["title"], "Drop stash?");
    assert.equal(lastProps()["body"], "wip (2 changed files) is deleted and cannot be restored.");
    assert.deepEqual(lastProps()["action"], { kind: "stash-drop", root: ROOT, on: null, ref: "stash@{0}", sha: SHA });
  });

  it("asks before applying without the staged state when git refuses to restore it", async () => {
    repo.refuse(["stash", "pop"], "error: conflicts in index. Try without --index.");
    const host = await mountChanges();
    await pick(host, onStash, "pop");
    assert.equal(lastProps()["title"], "Apply without restoring the staged state?");
    assert.deepEqual(lastProps()["action"], {
      kind: "stash-restore",
      root: ROOT,
      on: null,
      ref: "stash@{0}",
      sha: SHA,
      pop: true,
    });
  });

  it("shows git's refusal in the note when it is any other", async () => {
    repo.refuse(["stash", "apply"], "error: could not restore");
    const host = await mountChanges();
    await pick(host, onStash, "apply");
    assert.deepEqual(opened(), []);
    assert.ok(allTexts(host).some((text) => text.startsWith("Cannot apply the stash: ")));
  });
});

describe("an item picked on a worktree row or the Worktrees header", () => {
  it("opens a space in the worktree", async () => {
    const host = await mountChanges();
    await pick(host, onWorktree(LINKED), "open");
    assert.deepEqual(fake.runs, [{ name: "space.new", args: { folder: LINKED } }]);
  });

  it("asks before removing a linked worktree, naming where its branch stays", async () => {
    const host = await mountChanges();
    await pick(host, onWorktree(LINKED), "remove");
    assert.deepEqual(repo.writes, []);
    assert.equal(lastProps()["title"], "Remove worktree w-topic?");
    assert.equal(lastProps()["body"], `The folder ${LINKED} is deleted; its branch topic stays.`);
  });

  it("asks nothing for the main checkout", async () => {
    const host = await mountChanges();
    await pick(host, onWorktree(ROOT), "remove");
    assert.deepEqual(opened(), []);
  });

  it("opens Herdr's dialog that creates a worktree for the focused space", async () => {
    const host = await mountChanges();
    await pick(host, { kind: "header", id: "worktrees" }, "new-worktree");
    assert.deepEqual(opened(), [
      { mod: "worktree", kind: "dialog", width: 440, height: 260, props: { space: SPACE, action: "new" } },
    ]);
  });
});

describe("a branch delete confirmed", () => {
  const remove = (force: boolean) => ({ kind: "branch-delete", name: "topic", force });

  it("runs git branch -d once", async () => {
    const host = await mountChanges();
    await confirm(host, remove(false));
    assert.deepEqual(repo.writes, [["branch", "-d", "--", "topic"]]);
    assert.deepEqual(opened(), []);
  });

  it("asks before forcing when git says the branch is not fully merged", async () => {
    repo.refuse(["branch", "-d"], "error: the branch 'topic' is not fully merged");
    const host = await mountChanges();
    await confirm(host, remove(false));
    assert.equal(lastProps()["title"], "Force delete topic?");
    assert.deepEqual(lastProps()["action"], {
      kind: "branch-delete",
      root: ROOT,
      on: null,
      name: "topic",
      force: true,
    });
  });

  it("runs git branch -D for a force delete", async () => {
    const host = await mountChanges();
    await confirm(host, remove(true));
    assert.deepEqual(repo.writes, [["branch", "-D", "--", "topic"]]);
  });

  it("shows git's refusal in the note when it is any other", async () => {
    repo.refuse(["branch", "-d"], "error: branch not found");
    const host = await mountChanges();
    await confirm(host, remove(false));
    assert.ok(allTexts(host).some((text) => text.startsWith("Cannot delete the branch: ")));
  });
});

describe("a worktree remove confirmed", () => {
  const remove = (force: boolean) => ({ kind: "worktree-remove", path: LINKED, force });

  it("runs git worktree remove once", async () => {
    const host = await mountChanges();
    await confirm(host, remove(false));
    assert.deepEqual(repo.writes, [["worktree", "remove", "--", LINKED]]);
  });

  it("asks before forcing when the worktree has changes", async () => {
    repo.refuse(["worktree", "remove"], "fatal: contains modified or untracked files, use --force to delete it");
    const host = await mountChanges();
    await confirm(host, remove(false));
    assert.equal(lastProps()["title"], "Force remove w-topic?");
    assert.deepEqual(lastProps()["action"], {
      kind: "worktree-remove",
      root: ROOT,
      on: null,
      path: LINKED,
      force: true,
    });
  });

  it("runs git worktree remove --force for a force remove", async () => {
    const host = await mountChanges();
    await confirm(host, remove(true));
    assert.deepEqual(repo.writes, [["worktree", "remove", "--force", "--", LINKED]]);
  });
});

describe("a stash drop confirmed", () => {
  const drop = (sha: string) => ({ kind: "stash-drop", ref: "stash@{0}", sha });

  it("drops the stash once while its position still names the commit the list read", async () => {
    const host = await mountChanges();
    await confirm(host, drop(SHA));
    assert.deepEqual(repo.writes, [["stash", "drop", "stash@{0}"]]);
  });

  it("drops nothing and says so when the position names another commit", async () => {
    const host = await mountChanges();
    await confirm(host, drop("e".repeat(40)));
    assert.deepEqual(repo.writes, []);
    assert.ok(allTexts(host).includes("The stashes changed; refresh and try again"));
  });
});

describe("a stash restore confirmed", () => {
  it("pops the stash without the staged state", async () => {
    const host = await mountChanges();
    await confirm(host, { kind: "stash-restore", ref: "stash@{0}", sha: SHA, pop: true });
    assert.deepEqual(repo.writes, [["stash", "pop", "stash@{0}"]]);
  });

  it("applies the stash by its commit without the staged state", async () => {
    const host = await mountChanges();
    await confirm(host, { kind: "stash-restore", ref: "stash@{0}", sha: SHA, pop: false });
    assert.deepEqual(repo.writes, [["stash", "apply", SHA]]);
  });
});
