import { describe, it } from "node:test";
import assert from "node:assert/strict";

const TRANSCRIPT = "/home/u/.claude/projects/-work/0aaaaaaa-0000-4000-8000-000000000001.jsonl";

describe("the agent port package entry", () => {
  it("resolves by the package name through the workspace link", async () => {
    const byPackageName = await import("@herdr-ade/agent-port").catch(() => undefined);
    assert.equal(byPackageName?.projectsRootOf(TRANSCRIPT), "/home/u/.claude/projects");
  });

  it("reaches the same module by name and by the # alias", async () => {
    const byPackageName = await import("@herdr-ade/agent-port").catch(() => undefined);
    const byOwnAlias = await import("#port/index.ts").catch(() => undefined);
    assert.notEqual(byPackageName, undefined);
    assert.equal(byPackageName, byOwnAlias);
  });

  it("exposes no file of the package by its path", async () => {
    const filePath: string = "@herdr-ade/agent-port/transcript-path.ts";
    const byPath = await import(filePath).then(
      () => "resolved",
      (error: NodeJS.ErrnoException) => error.code,
    );
    assert.equal(byPath, "ERR_PACKAGE_PATH_NOT_EXPORTED");
  });
});
