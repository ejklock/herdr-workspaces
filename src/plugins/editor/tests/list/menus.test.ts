import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  PICKED_KEY,
  branchMenu,
  commitMenu,
  findBranch,
  menuHeight,
  menuProps,
  parseMenuProps,
  pendingPick,
  stashMenu,
  worktreeMenu,
} from "../../src/list/menus.ts";

const branch = { name: "dev", short: "dev", current: false, gone: false };
const worktree = { path: "/w/a", main: false, locked: false, prunable: false, current: false };

describe("menu items", () => {
  it("a local branch that is not current offers Switch, Merge into current branch, Rename, Copy name and a dangerous Delete", () => {
    assert.deepEqual(branchMenu(branch), [
      { id: "switch", label: "Switch" },
      { id: "merge", label: "Merge into current branch" },
      { id: "rename", label: "Rename…" },
      { id: "copy-name", label: "Copy name" },
      { id: "delete", label: "Delete…", tone: "danger" },
    ]);
  });

  it("the current local branch offers Rename and Copy name only", () => {
    assert.deepEqual(branchMenu({ ...branch, current: true }), [
      { id: "rename", label: "Rename…" },
      { id: "copy-name", label: "Copy name" },
    ]);
  });

  it("a remote branch offers Switch, Merge into current branch and Copy name, never Rename or Delete", () => {
    assert.deepEqual(branchMenu({ current: false, remote: "origin" }), [
      { id: "switch", label: "Switch" },
      { id: "merge", label: "Merge into current branch" },
      { id: "copy-name", label: "Copy name" },
    ]);
  });

  it("a detached HEAD reads the merge item as Merge into HEAD, with the same id and the rest unchanged", () => {
    assert.deepEqual(branchMenu(branch, false), [
      { id: "switch", label: "Switch" },
      { id: "merge", label: "Merge into HEAD" },
      { id: "rename", label: "Rename…" },
      { id: "copy-name", label: "Copy name" },
      { id: "delete", label: "Delete…", tone: "danger" },
    ]);
    assert.deepEqual(branchMenu({ current: false, remote: "origin" }, false), [
      { id: "switch", label: "Switch" },
      { id: "merge", label: "Merge into HEAD" },
      { id: "copy-name", label: "Copy name" },
    ]);
  });

  it("a stash offers Apply, Pop and a dangerous Drop", () => {
    assert.deepEqual(stashMenu(), [
      { id: "apply", label: "Apply" },
      { id: "pop", label: "Pop" },
      { id: "drop", label: "Drop…", tone: "danger" },
    ]);
  });

  it("a linked removable worktree offers Open, Copy path and a dangerous Remove", () => {
    assert.deepEqual(worktreeMenu(worktree), [
      { id: "open", label: "Open" },
      { id: "copy-path", label: "Copy path" },
      { id: "remove", label: "Remove…", tone: "danger" },
    ]);
  });

  it("the main, the current and a locked worktree offer no Remove", () => {
    for (const w of [
      { ...worktree, main: true },
      { ...worktree, current: true },
      { ...worktree, locked: true },
    ]) {
      assert.deepEqual(worktreeMenu(w), [
        { id: "open", label: "Open" },
        { id: "copy-path", label: "Copy path" },
      ]);
    }
  });

  it("a commit menu offers Show changes, Copy SHA, Check out, Create branch here, Cherry-pick, Revert and the three resets named with the short SHA, the hard one dangerous", () => {
    assert.deepEqual(commitMenu("abc1234def5678abc1234def5678abc1234def56"), [
      { id: "show-changes", label: "Show changes" },
      { id: "copy-sha", label: "Copy SHA" },
      { id: "checkout", label: "Check out" },
      { id: "branch-here", label: "Create branch here…" },
      { id: "cherry-pick", label: "Cherry-pick" },
      { id: "revert", label: "Revert" },
      { id: "reset-soft", label: "Soft reset to abc1234" },
      { id: "reset-mixed", label: "Mixed reset to abc1234" },
      { id: "reset-hard", label: "Hard reset to abc1234…", tone: "danger" },
    ]);
  });
});

describe("menu branch lookup", () => {
  const local = { name: "origin/dev", short: "origin/dev", current: false, gone: false };
  const remote = { name: "origin/dev", short: "dev", remote: "origin", current: false, gone: false };

  it("finds the branch matching both the name and the remote", () => {
    assert.equal(findBranch([remote, local], { name: "origin/dev" }), local);
    assert.equal(findBranch([local, remote], { name: "origin/dev", remote: "origin" }), remote);
  });

  it("finds none for an absent name or another remote", () => {
    assert.equal(findBranch([local, remote], { name: "main" }), undefined);
    assert.equal(findBranch([remote], { name: "origin/dev", remote: "upstream" }), undefined);
  });
});

describe("menu height", () => {
  it("is the rows, the 2 px gap between them and the padding", () => {
    assert.equal(menuHeight(1), 48);
    assert.equal(menuHeight(3), 116);
    assert.equal(menuHeight(4), 150);
  });
});

describe("menu props", () => {
  const at = { root: "/r", on: null };
  const targets = [
    { kind: "branch", name: "dev" },
    { kind: "branch", name: "origin/dev", remote: "origin" },
    { kind: "stash", sha: "a".repeat(40) },
    { kind: "worktree", path: "/w/a" },
    { kind: "commit", sha: "b".repeat(40) },
  ] as const;

  it("round-trips what menuProps builds for each kind of target", () => {
    const itemsOf = {
      branch: branchMenu(branch),
      stash: stashMenu(),
      worktree: worktreeMenu(worktree),
      commit: commitMenu("b".repeat(40)),
    };
    for (const target of targets) {
      const items = itemsOf[target.kind];
      const props = menuProps({ ...at, on: "m1", target, items });
      assert.deepEqual(props, { role: "menu", root: "/r", on: "m1", target, items });
      assert.deepEqual(parseMenuProps(props), props);
    }
  });

  it("accepts an on of null", () => {
    const props = menuProps({ ...at, target: targets[0], items: [] });
    assert.deepEqual(parseMenuProps(props), props);
  });

  it("refuses props that are not a complete menu", () => {
    const good = menuProps({ ...at, target: targets[0], items: branchMenu(branch) });
    const bad: unknown[] = [
      undefined,
      { ...good, role: "confirm" },
      { ...good, on: 3 },
      { ...good, root: 3 },
      { ...good, target: { kind: "tag", name: "v1" } },
      { ...good, target: { kind: "branch" } },
      { ...good, target: { kind: "branch", name: "dev", remote: 3 } },
      { ...good, target: { kind: "stash" } },
      { ...good, target: { kind: "worktree" } },
      { ...good, target: { kind: "commit" } },
      { ...good, items: "switch" },
      { ...good, items: [{ label: "Switch" }] },
      { ...good, items: [{ id: 3, label: "Switch" }] },
      { ...good, items: [{ id: "switch" }] },
    ];
    for (const value of bad) assert.equal(parseMenuProps(value), undefined);
  });

  it("refuses an item id that is not one of the ids of the target's row kind", () => {
    const item = (id: string) => ({ label: "x", id });
    const withItems = (target: unknown, ...ids: string[]) => ({
      ...menuProps({ ...at, target: targets[0], items: [] }),
      target,
      items: ids.map(item),
    });
    for (const id of ["nope", "", "pop"]) assert.equal(parseMenuProps(withItems(targets[0], id)), undefined);
    assert.equal(parseMenuProps(withItems(targets[0], "copy-name", "nope")), undefined);
    assert.deepEqual(parseMenuProps(withItems(targets[0], "switch"))?.items, [item("switch")]);
    assert.deepEqual(parseMenuProps(withItems(targets[2], "pop"))?.items, [item("pop")]);
  });

  it("accepts the checkout, branch-here, cherry-pick and revert ids on a commit target and refuses them on a branch target", () => {
    const item = (id: string) => ({ label: "x", id });
    const withItems = (target: unknown, ...ids: string[]) => ({
      ...menuProps({ ...at, target: targets[0], items: [] }),
      target,
      items: ids.map(item),
    });
    const commit = { kind: "commit", sha: "b".repeat(40) };
    assert.deepEqual(parseMenuProps(withItems(commit, "checkout", "branch-here", "cherry-pick", "revert"))?.items, [
      item("checkout"),
      item("branch-here"),
      item("cherry-pick"),
      item("revert"),
    ]);
    for (const id of ["checkout", "branch-here", "cherry-pick", "revert"])
      assert.equal(parseMenuProps(withItems(targets[0], id)), undefined);
  });

  it("accepts the merge and rename ids on a branch target and refuses them on a commit target", () => {
    const item = (id: string) => ({ label: "x", id });
    const withItems = (target: unknown, ...ids: string[]) => ({
      ...menuProps({ ...at, target: targets[0], items: [] }),
      target,
      items: ids.map(item),
    });
    assert.deepEqual(parseMenuProps(withItems(targets[0], "merge", "rename"))?.items, [item("merge"), item("rename")]);
    for (const id of ["merge", "rename"]) assert.equal(parseMenuProps(withItems(targets[4], id)), undefined);
  });

  it("round-trips a file target in each section with its stage or unstage item and a section target with its all item", () => {
    const cases = [
      { target: { kind: "file", section: "changes", path: "a/b" }, items: [{ id: "stage", label: "Stage changes" }] },
      {
        target: { kind: "file", section: "staged", path: "a/b" },
        items: [{ id: "unstage", label: "Unstage changes" }],
      },
      { target: { kind: "file", section: "merge", path: "a/b" }, items: [] },
      { target: { kind: "section", section: "changes" }, items: [{ id: "stage-all", label: "Stage all changes" }] },
      { target: { kind: "section", section: "staged" }, items: [{ id: "unstage-all", label: "Unstage all changes" }] },
    ] as const;
    for (const { target, items } of cases) {
      const props = menuProps({ ...at, target, items: [...items] });
      assert.deepEqual(parseMenuProps(props), props);
    }
  });

  it("refuses a file target without a path or in an unknown section, and a section target in an unknown section", () => {
    const good = menuProps({ ...at, target: { kind: "file", section: "changes", path: "a" }, items: [] });
    for (const target of [
      { kind: "file", section: "changes" },
      { kind: "file", section: "changes", path: 3 },
      { kind: "file", section: "other", path: "a" },
      { kind: "file", path: "a" },
      { kind: "section" },
      { kind: "section", section: "other" },
    ]) {
      assert.equal(parseMenuProps({ ...good, target }), undefined);
    }
  });

  it("refuses a section item id on a file target and a file item id on a section target", () => {
    const withItems = (target: unknown, id: string) => ({
      ...menuProps({ ...at, target: targets[0], items: [] }),
      target,
      items: [{ id, label: "x" }],
    });
    const file = { kind: "file", section: "changes", path: "a" },
      section = { kind: "section", section: "changes" };
    for (const id of ["stage-all", "unstage-all", "switch"])
      assert.equal(parseMenuProps(withItems(file, id)), undefined);
    for (const id of ["stage", "unstage", "switch"]) assert.equal(parseMenuProps(withItems(section, id)), undefined);
    assert.equal(parseMenuProps(withItems(file, "unstage"))?.items.length, 1);
    assert.equal(parseMenuProps(withItems(section, "unstage-all"))?.items.length, 1);
  });

  it("takes a pick on a file or section target and refuses one on a malformed target", () => {
    const file = { kind: "file", section: "staged", path: "a" },
      section = { kind: "section", section: "changes" };
    assert.deepEqual(
      pendingPick({ seq: 1, pick: { root: "/r", on: null, target: file, item: "unstage" } }, 0)?.pick.target,
      file,
    );
    assert.deepEqual(
      pendingPick({ seq: 1, pick: { root: "/r", on: null, target: section, item: "stage-all" } }, 0)?.pick.target,
      section,
    );
    assert.equal(
      pendingPick({ seq: 1, pick: { root: "/r", on: null, target: file, item: "stage-all" } }, 0),
      undefined,
    );
    assert.equal(pendingPick({ seq: 1, pick: { root: "/r", on: null, target: section, item: "stage" } }, 0), undefined);
    assert.equal(
      pendingPick(
        { seq: 1, pick: { root: "/r", on: null, target: { kind: "file", section: "x", path: "a" }, item: "stage" } },
        0,
      ),
      undefined,
    );
    assert.equal(
      pendingPick(
        { seq: 1, pick: { root: "/r", on: null, target: { kind: "section", section: "x" }, item: "stage-all" } },
        0,
      ),
      undefined,
    );
  });

  const headers = [
    { target: { kind: "header", id: "branches" }, item: "new-branch" },
    { target: { kind: "header", id: "stashes" }, item: "stash" },
    { target: { kind: "header", id: "worktrees" }, item: "new-worktree" },
  ] as const;

  it("round-trips a header target of branches, stashes and worktrees with its one item id", () => {
    for (const { target, item } of headers) {
      const props = menuProps({ ...at, target, items: [{ id: item, label: "x" }] });
      assert.deepEqual(parseMenuProps(props), props);
    }
  });

  it("refuses an unknown header id, a header without an id and another header's item id", () => {
    const withItems = (target: unknown, id: string) => ({
      ...menuProps({ ...at, target: targets[0], items: [] }),
      target,
      items: [{ id, label: "x" }],
    });
    assert.equal(parseMenuProps(withItems({ kind: "header", id: "graph" }, "new-branch")), undefined);
    assert.equal(parseMenuProps(withItems({ kind: "header" }, "new-branch")), undefined);
    assert.equal(parseMenuProps(withItems({ kind: "header", id: 3 }, "new-branch")), undefined);
    for (const { target, item } of headers) {
      for (const other of headers)
        if (other.item !== item) assert.equal(parseMenuProps(withItems(target, other.item)), undefined);
    }
  });

  it("refuses a header item id on any other target and another target's item id on a header", () => {
    const withItems = (target: unknown, id: string) => ({
      ...menuProps({ ...at, target: targets[0], items: [] }),
      target,
      items: [{ id, label: "x" }],
    });
    for (const { item } of headers)
      for (const target of [
        targets[0],
        targets[2],
        targets[3],
        targets[4],
        { kind: "section", section: "changes" },
        { kind: "file", section: "changes", path: "a" },
      ]) {
        assert.equal(parseMenuProps(withItems(target, item)), undefined);
      }
    for (const id of ["switch", "pop", "open", "stage-all", "stage"])
      assert.equal(parseMenuProps(withItems(headers[0].target, id)), undefined);
  });

  it("takes a pick on a header target with its own item and refuses another header's item, an unknown header and another target kind", () => {
    const stored = (target: unknown, item: string) => ({ seq: 1, pick: { root: "/r", on: null, target, item } });
    for (const { target, item } of headers) {
      assert.deepEqual(pendingPick(stored(target, item), 0)?.pick.target, target);
      for (const other of headers)
        if (other.item !== item) assert.equal(pendingPick(stored(target, other.item), 0), undefined);
    }
    assert.equal(pendingPick(stored({ kind: "header", id: "graph" }, "new-branch"), 0), undefined);
    assert.equal(pendingPick(stored(targets[0], "new-branch"), 0), undefined);
    assert.equal(pendingPick(stored(headers[0].target, "switch"), 0), undefined);
  });

  it("takes a pick only when its seq is above the handled one", () => {
    const pick = { root: "/r", on: null, target: targets[0], item: "switch" };
    assert.deepEqual(pendingPick({ seq: 3, pick }, 2), { seq: 3, pick });
    assert.equal(pendingPick({ seq: 2, pick }, 2), undefined);
    assert.equal(pendingPick({ seq: 1, pick }, 2), undefined);
  });

  it("ignores a stored pick that is malformed", () => {
    const pick = { root: "/r", on: null, target: targets[0], item: "switch" };
    for (const stored of [
      undefined,
      "x",
      { seq: 3 },
      { seq: "3", pick },
      { seq: 3, pick: { ...pick, item: 4 } },
      { seq: 3, pick: { ...pick, target: { kind: "branch" } } },
      { seq: 3, pick: { ...pick, on: 1 } },
    ]) {
      assert.equal(pendingPick(stored, 0), undefined);
    }
  });

  it("ignores a stored pick whose seq is not a finite number", () => {
    const pick = { root: "/r", on: null, target: targets[0], item: "switch" };
    assert.equal(pendingPick({ seq: Number.POSITIVE_INFINITY, pick }, 0), undefined);
    assert.equal(pendingPick({ seq: Number.NaN, pick }, 0), undefined);
  });

  it("keeps the shared key name the Changes view and the menu agree on", () => {
    assert.equal(PICKED_KEY, "editor-changes.picked");
  });
});
