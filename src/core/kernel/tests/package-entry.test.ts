import { describe, it } from "node:test";
import assert from "node:assert/strict";
import * as byPackageName from "@herdr-ade/kernel";
import * as byOwnAlias from "#kernel/index.ts";

describe("the kernel package entry", () => {
  it("resolves by the package name through the workspace link", () => {
    assert.deepEqual(Object.keys(byPackageName), []);
  });

  it("resolves a module of its own through the # alias", () => {
    assert.deepEqual(Object.keys(byOwnAlias), []);
  });

  it("reaches the same module by name and by alias", () => {
    assert.equal(byPackageName, byOwnAlias);
  });
});
