import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  ENTER,
  ENTER_DELAY_MS,
  ENTER_RISE,
  FOLD,
  HIGHLIGHT,
  SPINNER_PERIOD_MS,
  STATUS_PULSE,
  SWEEP_WIDTH,
  WORKING_DOT_BRIGHTENS,
  WORKING_DOT_DIMS,
  sweepLoop,
} from "@herdr-ade/look";

describe("the motion policies of the chat and the tab bar", () => {
  const table = [
    ["ENTER", ENTER, { duration: 150, easing: "ease-out" }],
    ["FOLD", FOLD, { duration: 200, easing: "ease-out" }],
    ["HIGHLIGHT", HIGHLIGHT, { duration: 120, easing: "ease-out" }],
    ["STATUS_PULSE", STATUS_PULSE, { from: 0.35, to: 1, period: 1200, easing: "ease-in-out" }],
  ] as const;
  for (const [name, actual, policy] of table) {
    it(`${name} has the timing the plugins use`, () => {
      assert.deepEqual(actual, policy);
    });
  }

  it("turns the spinner once per 900 milliseconds", () => {
    assert.equal(SPINNER_PERIOD_MS, 900);
  });

  it("starts the entrance 6 pixels below its place, after 8 milliseconds", () => {
    assert.equal(ENTER_RISE, 6);
    assert.equal(ENTER_DELAY_MS, 8);
  });
});

describe("the motion of the sidebar's working agent", () => {
  it("brightens the outer dots while the middle one dims, over the same 1.2 s as the chat's status dot", () => {
    assert.deepEqual(WORKING_DOT_BRIGHTENS, { from: 0.25, to: 1, period: 1200, easing: "ease-in-out" });
    assert.deepEqual(WORKING_DOT_DIMS, { from: 1, to: 0.25, period: 1200, easing: "ease-in-out" });
  });

  it("keeps the chat's pulse and the sidebar's dots apart: they swing over different ranges", () => {
    assert.equal(STATUS_PULSE.from, 0.35);
    assert.equal(WORKING_DOT_BRIGHTENS.from, 0.25);
  });

  it("sweeps a 56 px segment along the card's track, 1.6 s there and back, and follows a resize", () => {
    assert.equal(SWEEP_WIDTH, 56);
    assert.deepEqual(sweepLoop(268), { from: 0, to: 174, period: 1600, easing: "ease-in-out" });
    assert.equal(sweepLoop(400).to, 306);
  });

  it("sweeps over the default sidebar width before a width is known", () => {
    assert.equal(sweepLoop(undefined).to, 174);
  });

  it("never sweeps a negative distance on a sidebar narrower than its segment", () => {
    assert.equal(sweepLoop(50).to, 0);
    assert.equal(sweepLoop(94).to, 0);
    assert.equal(sweepLoop(95).to, 1);
  });
});
