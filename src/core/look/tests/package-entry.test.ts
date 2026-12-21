import { describe, it } from "node:test";
import assert from "node:assert/strict";
import * as byPackageName from "@herdr-ade/look";
import * as byOwnAlias from "#look/index.ts";

describe("the look package entry", () => {
  it("resolves by the package name through the workspace link", () => {
    assert.equal(byPackageName.TYPE_SCALE.base, 13);
  });

  it("resolves a module of its own through the # alias", () => {
    assert.equal(byOwnAlias.TYPE_SCALE.base, 13);
  });

  it("reaches the same module by name and by alias", () => {
    assert.equal(byPackageName, byOwnAlias);
  });
});
