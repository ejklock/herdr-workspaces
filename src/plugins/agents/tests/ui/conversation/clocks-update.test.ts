// What the root program's update makes of a tick that finds the places of the words that move with the clock drawn without
// their small views, and of those views made.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { initialModel, type Msg } from "#ui/conversation/model.ts";
import { update } from "#ui/conversation/update.ts";
import { restingAgent } from "./resting-field.ts";

/** A tick of the scroll's watch that changes nothing else. */
const look = (clocksDue: boolean): Msg => ({
  type: "look",
  scroll: restingAgent.scroll.look(),
  pane: restingAgent.pane(),
  clocksDue,
});

describe("a tick over the words that move with the clock", () => {
  it("asks for the small views to be settled when the last draw's places are not those that have one", () => {
    const [model, commands] = update(initialModel, look(true));
    assert.equal(model, initialModel);
    assert.deepEqual(commands, [{ type: "clocks.settle" }]);
  });

  it("asks for nothing when they are", () => {
    const [model, commands] = update(initialModel, look(false));
    assert.equal(model, initialModel);
    assert.deepEqual(commands, []);
  });

  it("draws the chat again for each time some were made", () => {
    const [once, commands] = update(initialModel, { type: "clocksMade" });
    assert.notEqual(once, initialModel);
    assert.deepEqual(commands, []);
    const [twice] = update(once, { type: "clocksMade" });
    assert.notDeepEqual(twice, once);
    assert.deepEqual({ ...twice, clocksMade: initialModel.clocksMade }, initialModel);
  });
});
