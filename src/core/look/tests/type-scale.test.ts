import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { TYPE_SCALE } from "@herdr-ade/look";

describe("the type scale of the sidebar and its dialogs, in pixels", () => {
  it("names every size the sidebar draws with", () => {
    assert.deepEqual(TYPE_SCALE, {
      badgeOnCard: 8,
      programMonogram: 9,
      badgeOnSpace: 9.5,
      caption: 10,
      pill: 10.5,
      small: 11,
      body: 11.5,
      statusBar: 11.8,
      row: 12,
      control: 12.5,
      menu: 12.8,
      base: 13,
      title: 13.5,
      dialogTitle: 15,
    });
  });

  it("grows from the smallest name to the largest", () => {
    const sizes = Object.values(TYPE_SCALE);
    sizes.forEach((size, at) => assert.ok(at === 0 || size > (sizes[at - 1] ?? Infinity), String(size)));
  });
});
