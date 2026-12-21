import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { lowerPanelSize } from "../../src/list/split.ts";

describe("lower panel size", () => {
  it("falls back to 260 when nothing usable is stored", () => {
    for (const stored of [undefined, "300", Number.NaN, Number.POSITIVE_INFINITY, -5])
      assert.equal(lowerPanelSize(stored, 600), 260);
  });

  it("keeps at least 100 px", () => {
    assert.equal(lowerPanelSize(99, 600), 100);
    assert.equal(lowerPanelSize(100, 600), 100);
    assert.equal(lowerPanelSize(101, 600), 101);
  });

  it("leaves 160 px for the upper panel", () => {
    assert.equal(lowerPanelSize(500, 600), 440);
  });

  it("does not bound by the height while it is unknown", () => {
    assert.equal(lowerPanelSize(500, 0), 500);
    assert.equal(lowerPanelSize(500, undefined), 500);
  });

  it("keeps the minimum when the view is too short", () => {
    assert.equal(lowerPanelSize(300, 200), 100);
  });
});
