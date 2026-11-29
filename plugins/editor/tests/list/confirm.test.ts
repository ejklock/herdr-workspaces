import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { CONFIRMED_KEY, deleteProps, forceDeleteProps, nextSeq, parseConfirmProps, pendingRequest } from "../../src/list/confirm.ts";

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
