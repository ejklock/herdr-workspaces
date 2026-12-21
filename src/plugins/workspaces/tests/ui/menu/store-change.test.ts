// Test design: the changes a menu item makes to the store, applied to the store the file holds.
//
// | Case              | Scenario                                         | Asserts                                              |
// | assign            | a workspace; none (Default); one the store lost  | the space's entry is set, removed, or left alone     |
// | group             | a listed space; none; another workspace's group  | the member entry; the store's refusal                |
// | group of a space  | a space no listing shows                         | refused with the store's reason                      |
// | delete a group    | a group with a member                            | the group and its member entry are gone              |
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { core, groupedStore, grp, space } from "../../kernel/fixtures.ts";

// The menu's index loads its view, which imports the kit; the testing entry answers that import with its stand-in.
await import("@herdr-ade/view-program/testing");
const { applyStoreChange } = await import("#ui/menu/index.ts");

describe("assigning a space to a workspace", () => {
  it("sets the space's entry to the workspace", () => {
    const changed = applyStoreChange(core, { kind: "assign", space: "abby-stg/9", workspace: "argon" });
    assert.deepEqual("store" in changed && changed.store.assign["abby-stg/9"], "argon");
  });

  it("takes the entry out for Default, and keeps every other entry", () => {
    const changed = applyStoreChange(core, { kind: "assign", space: "abby-stg/1", workspace: undefined });
    assert.ok("store" in changed);
    assert.equal(Object.hasOwn(changed.store.assign, "abby-stg/1"), false);
    assert.equal(changed.store.assign["abby-stg/2"], "base");
  });

  it("changes nothing for a workspace the store no longer holds", () => {
    const changed = applyStoreChange(core, { kind: "assign", space: "abby-stg/1", workspace: "gone" });
    assert.deepEqual(changed, { store: core });
  });
});

describe("putting a space in a group", () => {
  const store = groupedStore([grp("g1", "Alpha", "base"), grp("g2", "Beta", "argon")]);
  const spaces = [space("abby-stg/1", "abby-stg"), space("local1")];

  it("puts a listed space in a group of the active workspace", () => {
    const changed = applyStoreChange(store, {
      kind: "group",
      space: "abby-stg/1",
      group: "g1",
      active: "base",
      spaces,
    });
    assert.ok("store" in changed);
    assert.deepEqual(changed.store.grouped, { "abby-stg/1": "g1" });
  });

  it("takes the space out of its group when none is given", () => {
    const grouped = groupedStore([grp("g1", "Alpha", "base")], { "abby-stg/1": "g1" });
    const changed = applyStoreChange(grouped, {
      kind: "group",
      space: "abby-stg/1",
      group: undefined,
      active: "base",
      spaces,
    });
    assert.ok("store" in changed);
    assert.deepEqual(changed.store.grouped ?? {}, {});
  });

  it("refuses a group that belongs to another workspace, with the store's reason", () => {
    const changed = applyStoreChange(store, {
      kind: "group",
      space: "abby-stg/1",
      group: "g2",
      active: "base",
      spaces,
    });
    assert.deepEqual(changed, { error: "That group belongs to another workspace." });
  });

  it("refuses a space the active workspace does not list", () => {
    const changed = applyStoreChange(store, {
      kind: "group",
      space: "abby-stg/3",
      group: "g1",
      active: "base",
      spaces,
    });
    assert.deepEqual(changed, { error: "That space is not listed in this workspace." });
  });

  it("refuses a group the store no longer holds", () => {
    const changed = applyStoreChange(store, {
      kind: "group",
      space: "abby-stg/1",
      group: "gone",
      active: "base",
      spaces,
    });
    assert.deepEqual(changed, { error: "This group no longer exists." });
  });
});

describe("deleting a group", () => {
  it("removes the group and the entries of its members", () => {
    const store = groupedStore([grp("g1", "Alpha", "base"), grp("g2", "Beta", "base")], { a: "g1", b: "g2" });
    const changed = applyStoreChange(store, { kind: "deleteGroup", group: "g1" });
    assert.ok("store" in changed);
    assert.deepEqual(changed.store.groups, [grp("g2", "Beta", "base")]);
    assert.deepEqual(changed.store.grouped, { b: "g2" });
  });
});
