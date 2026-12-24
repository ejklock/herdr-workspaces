// The pane part's `update`: what a look at the focus and a "focus" command make of the pane a copy holds, of the proof
// that the focused pane is its own, and of what is then asked: a claim in the shared value, or the keyboard.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  initialOwnPane,
  type OwnPaneAsk,
  type OwnPaneCommand,
  type OwnPaneModel,
  type PaneLook,
} from "#ui/own-pane/model.ts";
import { updateOwnPane } from "#ui/own-pane/update.ts";

const NOW = 1_800_000_000_000;

/** A look at two chat panes with the first one focused since the look before, and no claim and no click. */
const look = (given: Partial<PaneLook> = {}): PaneLook => ({
  token: "me",
  focused: "p1",
  before: "p1",
  likelyAt: undefined,
  chatPanes: ["p1", "p2"],
  claims: {},
  named: undefined,
  namedForOthers: [],
  terminalInNoPane: undefined,
  onScreen: true,
  now: NOW,
  ...given,
});

const looked = (model: OwnPaneModel, given: Partial<PaneLook> = {}) =>
  updateOwnPane(model, { type: "look", look: look(given) });

const commanded = (model: OwnPaneModel, at = NOW) => updateOwnPane(model, { type: "focusCommanded", at });

const claim = (own: string | undefined, closed: readonly string[] = [], takes = false): OwnPaneCommand => ({
  type: "pane.claim",
  token: "me",
  own,
  closed,
  takes,
});

const ASK: OwnPaneAsk = { type: "pane.needsKeyboard" };

/** A copy that holds p1, with no proof left. */
const holding: OwnPaneModel = { own: "p1", proof: undefined, arrived: undefined };

/** The answer to a claim of p1 that was written or found written, which leaves the copy holding it or not. */
const answered = (model: OwnPaneModel, held: boolean, pane = "p1") =>
  updateOwnPane(model, { type: "claimed", ok: true, pane, held });

/** What gives each proof at `NOW`, and the look that follows. */
const PROVED = {
  none: (claims: PaneLook["claims"]) => looked(initialOwnPane, { claims }),
  likely: (claims: PaneLook["claims"]) => looked(initialOwnPane, { claims, likelyAt: NOW }),
  sure: (claims: PaneLook["claims"]) => looked(commanded(initialOwnPane)[0], { claims }),
};

describe("the focused chat pane at a look", () => {
  const cases = [
    { proof: "none", claimed: false, own: undefined },
    { proof: "none", claimed: true, own: undefined },
    { proof: "likely", claimed: false, own: "p1" },
    { proof: "likely", claimed: true, own: undefined },
    { proof: "sure", claimed: false, own: "p1" },
    { proof: "sure", claimed: true, own: "p1" },
  ] as const;

  for (const { proof, claimed, own } of cases) {
    const holder = claimed ? "claimed by another copy" : "unclaimed";
    it(`${own === undefined ? "is not taken" : "is taken"} on proof "${proof}" while ${holder}`, () => {
      const [model, commands] = PROVED[proof](claimed ? { p1: "other" } : {});
      assert.equal(model.own, own);
      assert.deepEqual(commands, own === undefined ? [] : [claim("p1", [], proof === "sure")]);
    });
  }
});

describe("a proof", () => {
  it("that a click gives does not weaken a focus command's that is still live", () => {
    const [sure] = commanded(initialOwnPane);
    const [model] = looked(sure, { focused: "elsewhere", likelyAt: NOW + 1499, now: NOW + 1499 });
    const [taken] = looked(model, { claims: { p1: "other" }, now: NOW + 1499 });
    assert.equal(taken.own, "p1");
  });

  it("that a click gives replaces a focus command's that expired", () => {
    const [sure] = commanded(initialOwnPane);
    const [model] = looked(sure, { focused: "elsewhere", likelyAt: NOW + 1500, now: NOW + 1500 });
    assert.equal(looked(model, { claims: { p1: "other" }, now: NOW + 1600 })[0].own, undefined);
    assert.equal(looked(model, { now: NOW + 2999 })[0].own, "p1");
  });

  it("still claims the pane focused 1499 ms after the focus command", () => {
    const [sure] = commanded(initialOwnPane);
    assert.equal(looked(sure, { now: NOW + 1499 })[0].own, "p1");
  });

  it("claims nothing 1500 ms after the focus command", () => {
    const [sure] = commanded(initialOwnPane);
    const [model, commands] = looked(sure, { now: NOW + 1500 });
    assert.equal(model.own, undefined);
    assert.deepEqual(commands, []);
  });

  it("is counted from the click, not from the look that takes it", () => {
    const [model] = looked(initialOwnPane, { likelyAt: NOW - 1500 });
    assert.equal(model.own, undefined);
  });

  it("that took the focused pane claims nothing where the focus moves soon after", () => {
    const [owned] = looked(commanded(initialOwnPane)[0]);
    for (const claims of [{}, { p1: "me" }]) {
      const [model] = looked(owned, { focused: "p2", claims, now: NOW + 100 });
      assert.equal(model.own, "p1");
    }
  });

  it("from a focus command keeps its pane while the claims read still name the copy it was taken from", () => {
    const [taken] = looked(commanded(initialOwnPane)[0], { claims: { p1: "other" } });
    const [model, commands] = looked(taken, { claims: { p1: "other" }, now: NOW + 100 });
    assert.equal(model.own, "p1");
    assert.strictEqual(model, taken);
    assert.deepEqual(commands, [claim("p1", [], true)]);
  });

  it("from a focus command is written even when the claims read name the copy already", () => {
    const [sure] = commanded(holding);
    assert.deepEqual(looked(sure, { claims: { p1: "me" } })[1], [claim("p1", [], true)]);
  });

  it("from a focus command is done with once its claim is answered as held", () => {
    const [taken] = looked(commanded(initialOwnPane)[0], { claims: { p1: "other" } });
    const [written] = answered(taken, true);
    const [model] = looked(written, { claims: { p1: "other" }, now: NOW + 200 });
    assert.equal(model.own, undefined);
    assert.deepEqual(looked(written, { claims: { p1: "me" }, now: NOW + 200 })[1], []);
  });

  it("from a focus command that no look has taken yet outlives the answer to an earlier claim", () => {
    const [clicked] = looked(initialOwnPane, { likelyAt: NOW });
    const [sure] = commanded(clicked);
    const [written] = answered(sure, false);
    assert.equal(looked(written, { claims: { p1: "other" }, now: NOW + 100 })[0].own, "p1");
  });

  it("that a focus command gives asks the keyboard at once", () => {
    const [model, commands] = commanded(holding);
    assert.deepEqual(commands, [ASK]);
    assert.equal(model.own, "p1");
  });
});

describe("the pane held", () => {
  it("is dropped, with its claim, once it is no longer listed", () => {
    const [model, commands] = looked(holding, { chatPanes: ["p2"], claims: { p1: "me" }, focused: "elsewhere" });
    assert.equal(model.own, undefined);
    assert.deepEqual(commands, [claim(undefined, ["p1"])]);
  });

  it("has the keyboard asked once when the focus arrives there", () => {
    const [model, commands] = looked(holding, { before: "p2", claims: { p1: "me" } });
    assert.deepEqual(commands, [ASK]);
    assert.deepEqual(looked(model, { claims: { p1: "me" } })[1], []);
  });

  it("keeps the same model and asks nothing at a look that changes nothing, also while the focus moves elsewhere", () => {
    for (const focused of ["p1", "p2", "elsewhere", undefined]) {
      const [model, commands] = looked(holding, { focused, before: focused, claims: { p1: "me" } });
      assert.strictEqual(model, holding);
      assert.deepEqual(commands, []);
    }
    const [model] = looked(holding, { focused: "p2", before: "p1", claims: { p1: "me" } });
    assert.strictEqual(model, holding);
  });

  it("keeps the same model when a click in it proves what it holds already", () => {
    const [model, commands] = looked(holding, { likelyAt: NOW, claims: { p1: "me" } });
    assert.strictEqual(model, holding);
    assert.deepEqual(commands, []);
  });

  it("keeps the same model at a look after a proof expired", () => {
    const [sure] = commanded(initialOwnPane);
    const [model] = looked(sure, { focused: "elsewhere", now: NOW + 2000 });
    assert.strictEqual(model, sure);
  });
});

describe("the claim", () => {
  it("is asked while the claims read do not say what the copy holds, and not once they do", () => {
    assert.deepEqual(looked(holding, { claims: {} })[1], [claim("p1")]);
    assert.deepEqual(looked(holding, { claims: { p1: "me" } })[1], []);
    assert.deepEqual(looked(holding, { claims: { p1: "me", p2: "other" } })[1], []);
  });

  it("is asked to drop a closed pane's claim of another copy", () => {
    const [model, commands] = looked(holding, { chatPanes: ["p1"], claims: { p1: "me", p2: "other" } });
    assert.strictEqual(model, holding);
    assert.deepEqual(commands, [claim("p1", ["p2"])]);
  });

  it("changes nothing when its answer says what the copy knows, or that it failed", () => {
    for (const msg of [
      { type: "claimed", ok: false },
      { type: "claimed", ok: true, pane: "p1", held: true },
      { type: "claimed", ok: true, pane: undefined, held: false },
    ] as const) {
      const [model, commands] = updateOwnPane(holding, msg);
      assert.strictEqual(model, holding);
      assert.deepEqual(commands, []);
    }
  });
});

/** A copy laid out with p1 focused, as the focus arrives, and no claim written yet. */
const arriving = () => looked(initialOwnPane, { likelyAt: NOW, before: undefined });

describe("the keyboard when the focus arrives at a pane the claims do not give the copy yet", () => {
  it("is not asked at that look", () => {
    const [model, commands] = arriving();
    assert.equal(model.own, "p1");
    assert.deepEqual(commands, [claim("p1")]);
  });

  it("is asked once, when the claim is answered as held, also after a look before the answer", () => {
    const [waiting] = looked(arriving()[0], { claims: {}, now: NOW + 100 });
    const [model, commands] = answered(waiting, true);
    assert.deepEqual(commands, [ASK]);
    assert.deepEqual(answered(model, true)[1], []);
    assert.deepEqual(looked(model, { claims: { p1: "me" }, now: NOW + 200 })[1], []);
  });

  it("is asked at a look that reads the pane as the copy's before the answer", () => {
    const [model, commands] = looked(arriving()[0], { claims: { p1: "me" }, now: NOW + 100 });
    assert.deepEqual(commands, [ASK]);
    assert.deepEqual(answered(model, true)[1], []);
  });

  it("is not asked, and the pane is let go, when the claim is answered as not held", () => {
    const [model, commands] = answered(arriving()[0], false);
    assert.equal(model.own, undefined);
    assert.deepEqual(commands, []);
    assert.deepEqual(looked(model, { claims: { p1: "other" }, now: NOW + 100 })[1], []);
  });

  it("is not asked when the focus left the pane before the answer", () => {
    const [left] = looked(arriving()[0], { focused: "p2", claims: {}, now: NOW + 100 });
    assert.deepEqual(answered(left, true)[1], []);
  });

  it("stays with a claim that failed, and is asked when a later one is held", () => {
    const [failed] = updateOwnPane(arriving()[0], { type: "claimed", ok: false });
    assert.deepEqual(answered(looked(failed, { now: NOW + 100 })[0], true)[1], [ASK]);
  });

  it("holds again a pane that was let go while its claim, which was held, waited to be written", () => {
    const [taken] = looked(commanded(initialOwnPane)[0], { claims: { p1: "other" } });
    const [left] = looked(taken, { focused: "p2", claims: { p1: "other" }, now: NOW + 100 });
    assert.equal(left.own, undefined);
    assert.equal(answered(left, true)[0].own, "p1");
  });
});

/** A look once the focus has moved from p1 to p2, which no copy claims, while another copy holds p1. */
const onSecond = (model: OwnPaneModel, at = NOW + 100) =>
  looked(model, { focused: "p2", before: "p1", claims: { p1: "other" }, now: at });

/** A copy that took p1 on a click or first draw, with the claim not yet answered. */
const clicked = () => looked(initialOwnPane, { likelyAt: NOW })[0];

/** The same copy after a look that found the focus on p2 and no claim written yet. */
const movedOn = () => looked(clicked(), { focused: "p2", claims: {}, now: NOW + 50 })[0];

describe("a proof whose claim was not held, or was still awaited as the focus moved", () => {
  it("claims the pane focused next, once the claim of the first was refused", () => {
    const [model, commands] = onSecond(answered(clicked(), false)[0]);
    assert.equal(model.own, "p2");
    assert.deepEqual(commands, [claim("p2")]);
  });

  it("claims the pane focused next when the focus moved before the refusal", () => {
    const [model, commands] = onSecond(answered(movedOn(), false)[0]);
    assert.equal(model.own, "p2");
    assert.deepEqual(commands, [claim("p2")]);
  });

  it("claims the pane focused next when a look read the other copy's claim before the refusal", () => {
    const [left] = onSecond(clicked(), NOW + 50);
    assert.equal(onSecond(answered(left, false)[0])[0].own, "p2");
  });

  it("claims nothing 1500 ms after the click, refused before or after the focus moved", () => {
    for (const before of [clicked(), movedOn()]) {
      const [model, commands] = onSecond(answered(before, false)[0], NOW + 1500);
      assert.equal(model.own, undefined);
      assert.deepEqual(commands, []);
    }
  });

  it("is spent by a claim answered as held, also after the focus moved", () => {
    const [held] = answered(movedOn(), true);
    const [lost] = onSecond(held);
    assert.equal(lost.own, undefined);
    assert.equal(onSecond(lost, NOW + 200)[0].own, undefined);
  });

  it("that a focus command gave is not unbound by the refusal of a claim asked before it", () => {
    const [sure] = commanded(clicked());
    const [taking] = looked(sure, { claims: { p1: "other" }, now: NOW + 50 });
    const [written] = answered(answered(taking, false)[0], true);
    const [model] = looked(written, { focused: "p2", claims: { p1: "me", p2: "other" }, now: NOW + 100 });
    assert.equal(model.own, "p1");
  });

  it("leaves a pane that closed while its claim waited until the next look, which drops it and its claim", () => {
    const closed = { chatPanes: ["p2"], focused: "elsewhere" };
    const [gone] = looked(clicked(), { ...closed, claims: {}, now: NOW + 50 });
    const [restored] = answered(gone, true);
    assert.equal(restored.own, "p1");
    const [model, commands] = looked(restored, { ...closed, claims: { p1: "me" }, now: NOW + 100 });
    assert.equal(model.own, undefined);
    assert.deepEqual(commands, [claim(undefined, ["p1"])]);
  });
});
