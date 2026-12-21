import { describe, it } from "node:test";
import assert from "node:assert/strict";
import * as byPackageName from "@herdr-ade/view-program";
import * as byOwnAlias from "#view-program/index.ts";
import * as testing from "@herdr-ade/view-program/testing";

describe("the view program package entry", () => {
  it("resolves by the package name through the workspace link, and by its own # alias", () => {
    assert.equal(byPackageName, byOwnAlias);
  });

  it("gives a mod `mount`, the per-copy mount and the helper that builds a reading", () => {
    assert.equal(typeof byPackageName.mount, "function");
    assert.equal(typeof byPackageName.mountEachCopy, "function");
    assert.equal(typeof byPackageName.reading, "function");
    assert.ok(byPackageName.RENOTIFY_MS > 0);
  });

  it("builds a reading that tells equal values apart from changed ones", () => {
    let value = { items: [1, 2] };
    const sub = byPackageName.reading(
      "items",
      () => value,
      (next): string => `items:${next.items.length}`,
    );
    const first = sub.sample();
    value = { items: [1, 2] };
    const same = sub.sample();
    value = { items: [1, 2, 3] };
    const changed = sub.sample();
    assert.equal(first.digest, same.digest);
    assert.notEqual(first.digest, changed.digest);
    assert.equal(changed.toMsg(), "items:3");
  });

  it("keeps the testing helpers out of the package entry", () => {
    assert.equal("mountOnScriptedHost" in byPackageName, false);
    assert.equal(typeof testing.mountOnScriptedHost, "function");
    assert.equal(typeof testing.driveUpdate, "function");
    assert.equal(typeof testing.elementTree, "function");
    assert.equal(typeof testing.scrollHandles, "function");
  });
});
