import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { CONFIRMED_KEY, deleteProps, forceDeleteProps, nextSeq, parseConfirmProps, pendingRequest, publishProps, removeWorktreeProps, forceRemoveWorktreeProps } from "../../src/list/confirm.ts";

const target = { root: "/r", on: null, name: "dev" };

describe("confirm request seq", () => {
  it("starts at 1 when nothing is stored yet", () => {
    assert.equal(nextSeq(undefined), 1);
  });

  it("grows the stored seq by one", () => {
    assert.equal(nextSeq({ seq: 4 }), 5);
  });

  it("starts over for a seq that is not a number", () => {
    assert.equal(nextSeq({ seq: "4" }), 1);
    assert.equal(nextSeq({ seq: Number.NaN }), 1);
  });
});

describe("confirm request check", () => {
  const stored = (seq: unknown) => ({ seq, action: deleteProps(target).action });

  it("takes a request above the handled seq", () => {
    assert.deepEqual(pendingRequest(stored(3), 2), { seq: 3, action: deleteProps(target).action });
  });

  it("ignores a request at or below the handled seq", () => {
    assert.equal(pendingRequest(stored(2), 2), undefined);
    assert.equal(pendingRequest(stored(1), 2), undefined);
  });

  it("ignores malformed values", () => {
    assert.equal(pendingRequest(undefined, 0), undefined);
    assert.equal(pendingRequest("x", 0), undefined);
    assert.equal(pendingRequest(stored("3"), 0), undefined);
    assert.equal(pendingRequest({ seq: 3 }, 0), undefined);
    assert.equal(pendingRequest({ seq: 3, action: { kind: "branch-delete", root: "/r", on: null, name: "dev" } }, 0), undefined);
    assert.equal(pendingRequest({ seq: 3, action: { kind: "other" } }, 0), undefined);
  });

  it("keeps the shared key name the Changes view and the dialog agree on", () => {
    assert.equal(CONFIRMED_KEY, "editor-changes.confirmed");
  });
});

describe("confirm dialog props", () => {
  it("asks before a plain branch delete and names the merge rule", () => {
    assert.deepEqual(deleteProps(target), {
      role: "confirm",
      title: "Delete branch dev?",
      body: "The branch is deleted if it is merged into its upstream or HEAD.",
      confirm: "Delete",
      tone: "danger",
      action: { kind: "branch-delete", root: "/r", on: null, name: "dev", force: false },
    });
  });

  it("names the commits a force delete loses and where they are missing", () => {
    const props = forceDeleteProps(target, 3, "main");
    assert.equal(props.title, "Force delete dev?");
    assert.equal(props.body, "3 commits on dev are not in main and will be lost.");
    assert.equal(props.confirm, "Force delete");
    assert.equal(props.action.force, true);
  });

  it("says one commit and falls back to HEAD when detached", () => {
    assert.equal(forceDeleteProps(target, 1, undefined).body, "1 commit on dev is not in HEAD and will be lost.");
  });

  it("keeps spaces and unicode in the name as is", () => {
    const props = deleteProps({ root: "/r", on: "m1", name: "feat/ação x" });
    assert.equal(props.title, "Delete branch feat/ação x?");
    assert.equal(props.action.name, "feat/ação x");
  });

  it("reads props back only when they are a complete confirm dialog", () => {
    const props = deleteProps(target);
    assert.deepEqual(parseConfirmProps(props), props);
    assert.equal(parseConfirmProps({ ...props, title: 3 }), undefined);
    assert.equal(parseConfirmProps({ ...props, action: {} }), undefined);
    assert.equal(parseConfirmProps(undefined), undefined);
  });
});

describe("publish dialog props", () => {
  const publish = { root: "/r", on: "m1", branch: "feat/x", remote: "origin" };

  it("asks to publish the branch, names where it goes and is not destructive", () => {
    assert.deepEqual(publishProps(publish), {
      role: "confirm",
      title: "Publish feat/x?",
      body: "Push feat/x to origin/feat/x and track it.",
      confirm: "Publish",
      tone: "solid",
      action: { kind: "publish", root: "/r", on: "m1", branch: "feat/x", remote: "origin" },
    });
  });

  it("keeps the delete dialogs destructive", () => {
    assert.equal(deleteProps(target).tone, "danger");
    assert.equal(forceDeleteProps(target, 2, "main").tone, "danger");
  });

  it("accepts a publish request as it does a delete", () => {
    const action = publishProps(publish).action;
    assert.deepEqual(pendingRequest({ seq: 2, action }, 1), { seq: 2, action });
    assert.equal(pendingRequest({ seq: 2, action: { ...action, remote: 4 } }, 1), undefined);
    assert.equal(pendingRequest({ seq: 2, action: { ...action, branch: undefined } }, 1), undefined);
  });

  it("reads a publish dialog back and refuses an unknown tone", () => {
    const props = publishProps(publish);
    assert.deepEqual(parseConfirmProps(props), props);
    assert.equal(parseConfirmProps({ ...props, tone: "loud" }), undefined);
  });
});

describe("worktree remove dialog props", () => {
  const worktree = { root: "/r", on: "m1", path: "/p/feat-x", branch: "feat/x" };

  it("worktree remove asks, names the path and the branch kept, and is destructive", () => {
    assert.deepEqual(removeWorktreeProps({ ...worktree, path: "/p/feat-x" }), {
      role: "confirm",
      title: "Remove worktree feat-x?",
      body: "The folder /p/feat-x is deleted; its branch feat/x stays.",
      confirm: "Remove",
      tone: "danger",
      action: { kind: "worktree-remove", root: "/r", on: "m1", path: "/p/feat-x", force: false },
    });
  });

  it("worktree remove leaves the branch out of the body when detached", () => {
    assert.equal(removeWorktreeProps({ root: "/r", on: null, path: "/p/d" }).body, "The folder /p/d is deleted.");
  });

  it("worktree remove force names the changed files and the path", () => {
    const props = forceRemoveWorktreeProps(worktree, 3);
    assert.equal(props.title, "Force remove feat-x?");
    assert.equal(props.body, "3 changed files in /p/feat-x will be lost.");
    assert.equal(props.confirm, "Force remove");
    assert.equal(props.tone, "danger");
    assert.deepEqual(props.action, { kind: "worktree-remove", root: "/r", on: "m1", path: "/p/feat-x", force: true });
    assert.equal(forceRemoveWorktreeProps(worktree, 1).body, "1 changed file in /p/feat-x will be lost.");
  });

  it("worktree remove requests and dialogs are accepted, and a malformed one is not", () => {
    for (const props of [removeWorktreeProps(worktree), forceRemoveWorktreeProps(worktree, 2)]) {
      assert.deepEqual(pendingRequest({ seq: 2, action: props.action }, 1), { seq: 2, action: props.action });
      assert.deepEqual(parseConfirmProps(props), props);
    }
    const action = removeWorktreeProps(worktree).action;
    assert.equal(pendingRequest({ seq: 2, action: { ...action, path: 4 } }, 1), undefined);
    assert.equal(pendingRequest({ seq: 2, action: { ...action, force: "yes" } }, 1), undefined);
  });
});
