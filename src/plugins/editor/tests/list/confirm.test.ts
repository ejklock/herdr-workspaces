import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  CONFIRMED_KEY,
  deleteProps,
  forceDeleteProps,
  nextSeq,
  parseConfirmProps,
  pendingRequest,
  publishProps,
  resetHardProps,
  removeWorktreeProps,
  forceRemoveWorktreeProps,
  stashDropProps,
  stashRestoreProps,
  commitAllProps,
} from "../../src/list/confirm.ts";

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
    assert.equal(
      pendingRequest({ seq: 3, action: { kind: "branch-delete", root: "/r", on: null, name: "dev" } }, 0),
      undefined,
    );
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

describe("stash drop dialog props", () => {
  const stash = {
    root: "/r",
    on: "m1",
    ref: "stash@{1}",
    sha: "0123456789abcdef0123456789abcdef01234567",
    message: "On main: wip",
  };

  it("stash drop asks, names the message and the changed files, and is destructive", () => {
    assert.deepEqual(stashDropProps(stash, 3), {
      role: "confirm",
      title: "Drop stash?",
      body: "On main: wip (3 changed files) is deleted and cannot be restored.",
      confirm: "Drop",
      tone: "danger",
      action: { kind: "stash-drop", root: "/r", on: "m1", ref: "stash@{1}", sha: stash.sha },
    });
    assert.equal(stashDropProps(stash, 1).body, "On main: wip (1 changed file) is deleted and cannot be restored.");
  });

  it("stash drop leaves the count out of the body when unknown", () => {
    assert.equal(stashDropProps(stash, undefined).body, "On main: wip is deleted and cannot be restored.");
  });

  it("stash drop requests and dialogs are accepted, and one missing the sha is not", () => {
    const props = stashDropProps(stash, 2);
    assert.deepEqual(pendingRequest({ seq: 2, action: props.action }, 1), { seq: 2, action: props.action });
    assert.deepEqual(parseConfirmProps(props), props);
    const { sha: _sha, ...noSha } = props.action;
    assert.equal(pendingRequest({ seq: 2, action: noSha }, 1), undefined);
    assert.equal(pendingRequest({ seq: 2, action: { ...props.action, ref: 3 } }, 1), undefined);
  });
});

describe("stash restore dialog props", () => {
  const stash = {
    root: "/r",
    on: null,
    ref: "stash@{1}",
    sha: "0123456789abcdef0123456789abcdef01234567",
    message: "On main: wip",
  };

  it("stash restore asks to apply without the staged state, in the solid style", () => {
    assert.deepEqual(stashRestoreProps(stash, true), {
      role: "confirm",
      title: "Apply without restoring the staged state?",
      body: "On main: wip: its staged and unstaged changes are applied as unstaged changes.",
      confirm: "Apply",
      tone: "solid",
      action: { kind: "stash-restore", root: "/r", on: null, ref: "stash@{1}", sha: stash.sha, pop: true },
    });
    assert.equal(stashRestoreProps(stash, false).action.pop, false);
  });

  it("stash restore requests and dialogs are accepted, and one missing the sha is not", () => {
    const props = stashRestoreProps(stash, false);
    assert.deepEqual(pendingRequest({ seq: 2, action: props.action }, 1), { seq: 2, action: props.action });
    assert.deepEqual(parseConfirmProps(props), props);
    const { sha: _sha, ...noSha } = props.action;
    assert.equal(pendingRequest({ seq: 2, action: noSha }, 1), undefined);
    assert.equal(pendingRequest({ seq: 2, action: { ...props.action, pop: "yes" } }, 1), undefined);
  });
});

describe("confirm module surface", () => {
  it("no longer offers the separate reset menu props, which the generic menu props replaced", async () => {
    const module = await import("../../src/list/confirm.ts");
    assert.equal("resetMenuProps" in module, false);
    assert.equal("parseResetMenuProps" in module, false);
  });
});

describe("reset dialog props", () => {
  const at = { root: "/r", on: null, sha: "abc1234def5678abc1234def5678abc1234def56", head: "f".repeat(40) };

  const loss = { commits: 2, saved: 3, detached: false };

  it("hard reset names the commits that leave and the files saved in the stash first", () => {
    assert.deepEqual(resetHardProps(at, loss), {
      role: "confirm",
      title: "Hard reset to abc1234?",
      body: '2 commits not reachable from abc1234 leave this branch. Your 3 changed and untracked files are saved in the stash "before reset to abc1234" first.',
      confirm: "Reset",
      tone: "danger",
      action: { kind: "reset-hard", root: "/r", on: null, sha: at.sha, head: at.head },
    });
    assert.match(
      resetHardProps(at, { ...loss, commits: 1, saved: 1 }).body,
      /^1 commit not reachable from abc1234 leaves this branch\. Your 1 changed and untracked file is saved in the stash/,
    );
  });

  it("hard reset adds no stash sentence when nothing is saved", () => {
    assert.equal(
      resetHardProps(at, { ...loss, saved: 0 }).body,
      "2 commits not reachable from abc1234 leave this branch.",
    );
  });

  it("hard reset says no commit leaves when the target is HEAD itself", () => {
    assert.match(resetHardProps(at, { ...loss, commits: 0 }).body, /^No commit leaves this branch\. Your 3 changed/);
    assert.equal(resetHardProps(at, { commits: 0, saved: 0, detached: false }).body, "No commit leaves this branch.");
  });

  it("hard reset says HEAD instead of this branch when detached", () => {
    assert.match(
      resetHardProps(at, { ...loss, detached: true }).body,
      /^2 commits not reachable from abc1234 leave HEAD\./,
    );
    assert.match(resetHardProps(at, { ...loss, commits: 0, detached: true }).body, /^No commit leaves HEAD\./);
  });

  it("hard reset requests and dialogs are accepted, and one missing the head or with a non-string sha is not", () => {
    const props = resetHardProps(at, loss);
    assert.deepEqual(pendingRequest({ seq: 2, action: props.action }, 1), { seq: 2, action: props.action });
    assert.deepEqual(parseConfirmProps(props), props);
    const { head: _head, ...noHead } = props.action;
    assert.equal(pendingRequest({ seq: 2, action: noHead }, 1), undefined);
    assert.equal(pendingRequest({ seq: 2, action: { ...props.action, sha: 7 } }, 1), undefined);
  });

  it("a reset choice request is accepted for soft, mixed and hard and refuses another mode", () => {
    for (const mode of ["soft", "mixed", "hard"]) {
      const action = { kind: "reset", root: "/r", on: null, sha: at.sha, mode };
      assert.deepEqual(pendingRequest({ seq: 2, action }, 1), { seq: 2, action });
    }
    assert.equal(
      pendingRequest({ seq: 2, action: { kind: "reset", root: "/r", on: null, sha: at.sha, mode: "keep" } }, 1),
      undefined,
    );
    assert.equal(
      pendingRequest({ seq: 2, action: { kind: "reset", root: "/r", on: null, mode: "soft" } }, 1),
      undefined,
    );
  });
});

describe("commit all dialog", () => {
  const props = commitAllProps({ root: "/r", on: null, message: "fix: x" });

  it("asks to stage all and commit, with Always as an extra button that remembers the choice", () => {
    assert.equal(props.title, "Stage all and commit?");
    assert.equal(props.confirm, "Stage all and commit");
    assert.equal(props.tone, "solid");
    assert.match(props.body, /no staged changes/i);
    assert.deepEqual(props.action, { kind: "commit-all", root: "/r", on: null, message: "fix: x", remember: false });
    assert.deepEqual(props.extra, {
      label: "Always",
      action: { kind: "commit-all", root: "/r", on: null, message: "fix: x", remember: true },
    });
  });

  it("round-trips through the props check with its extra button", () => {
    assert.deepEqual(parseConfirmProps(props), props);
  });

  it("reads a commit-all request with remember true and false", () => {
    for (const remember of [true, false]) {
      const action = { kind: "commit-all", root: "/r", on: null, message: "m", remember };
      assert.deepEqual(pendingRequest({ seq: 2, action }, 1), { seq: 2, action });
    }
  });

  it("refuses a commit-all request without a string message or a boolean remember", () => {
    const action = { kind: "commit-all", root: "/r", on: null, message: "m", remember: false };
    assert.equal(pendingRequest({ seq: 2, action: { ...action, message: 3 } }, 1), undefined);
    assert.equal(pendingRequest({ seq: 2, action: { ...action, remember: "yes" } }, 1), undefined);
    const { message: _message, ...noMessage } = action;
    assert.equal(pendingRequest({ seq: 2, action: noMessage }, 1), undefined);
  });

  it("drops an extra without a label or a valid action and keeps the dialog", () => {
    const { extra: _extra, ...plain } = props;
    assert.deepEqual(parseConfirmProps({ ...props, extra: { action: props.action } }), plain);
    assert.deepEqual(
      parseConfirmProps({
        ...props,
        extra: { label: "Always", action: { kind: "commit-all", root: "/r", on: null, message: "m" } },
      }),
      plain,
    );
    assert.deepEqual(parseConfirmProps({ ...props, extra: "Always" }), plain);
  });

  it("gives the other dialogs no extra button", () => {
    assert.equal(parseConfirmProps(deleteProps(target))?.extra, undefined);
  });
});
