import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { tmpdir } from "node:os";
import { dirname } from "node:path";
import { helperTargetDir } from "./helper-target-dir.ts";

describe("the folder the helper is built into", () => {
  it("differs between two checkouts at different paths", () => {
    assert.notEqual(
      helperTargetDir("/work/one/plugins/agents/helper"),
      helperTargetDir("/work/two/plugins/agents/helper"),
    );
  });

  it("is the same on every run of one checkout", () => {
    assert.equal(
      helperTargetDir("/work/one/plugins/agents/helper"),
      helperTargetDir("/work/one/plugins/agents/helper"),
    );
  });

  it("lies directly under the temporary folder", () => {
    assert.equal(dirname(helperTargetDir("/work/one/plugins/agents/helper")), tmpdir());
  });
});
