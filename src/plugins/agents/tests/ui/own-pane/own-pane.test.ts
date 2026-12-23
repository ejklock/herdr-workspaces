import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { claimsOf, claimsWith, focusArrived, focusIsAway, ownPaneAfter } from "#ui/own-pane/update.ts";

// Which pane a copy of the chat view is: Herdr does not tell a mod copy its pane, so the copy learns it from the focus
// (a "focus" command, a click in it, its first draw) and claims it in a value every copy reads, so two copies never
// hold one pane. Once it holds its pane, the focus arriving there gives its field the keyboard, whatever moved it.

const base = {
  own: undefined,
  token: "me",
  claims: {},
  chatPanes: ["p1", "p2"],
  named: undefined,
  namedForOthers: [],
  focusedPane: "p1",
  proof: "none",
} as const;

describe("the pane a copy holds", () => {
  it("is the focused chat pane when a focus command proves it, even one another copy claimed", () => {
    assert.equal(ownPaneAfter({ ...base, claims: { p1: "other" }, proof: "sure" }), "p1");
  });

  it("is the focused chat pane on a likely proof when no other copy claims it", () => {
    assert.equal(ownPaneAfter({ ...base, proof: "likely" }), "p1");
  });

  it("is not taken on a likely proof from a copy that claims it", () => {
    assert.equal(ownPaneAfter({ ...base, claims: { p1: "other" }, proof: "likely" }), undefined);
  });

  it("is taken from a claim made in another load of the mod, not from one made in the same load", () => {
    const token = "l2.me";
    for (const [holder, own] of [
      ["l1.other", "p1"],
      ["other", "p1"],
      ["l2.other", undefined],
    ] as const) {
      const claims = { p1: holder };
      assert.equal(ownPaneAfter({ ...base, token, claims, proof: "likely" }), own, holder);
      assert.equal(ownPaneAfter({ ...base, token, claims, named: "p1" }), own, holder);
    }
  });

  it("does not move on a likely proof once one is held", () => {
    assert.equal(ownPaneAfter({ ...base, own: "p2", claims: { p2: "me" }, proof: "likely" }), "p2");
  });

  it("is kept without a proof while its pane is listed", () => {
    assert.equal(ownPaneAfter({ ...base, own: "p2", claims: { p2: "me" } }), "p2");
  });

  it("is dropped when its pane closed", () => {
    assert.equal(ownPaneAfter({ ...base, own: "p3", claims: { p3: "me" } }), undefined);
  });

  it("is dropped when another copy proved it holds that pane", () => {
    assert.equal(ownPaneAfter({ ...base, own: "p2", claims: { p2: "other" } }), undefined);
  });

  it("is never a pane that is not a chat pane, such as a terminal's", () => {
    assert.equal(ownPaneAfter({ ...base, focusedPane: "t9", proof: "sure" }), undefined);
    assert.equal(ownPaneAfter({ ...base, focusedPane: null, proof: "sure" }), undefined);
  });
});

describe("the claims every copy reads", () => {
  it("hold this copy's pane and drop its earlier one and closed panes'", () => {
    assert.deepEqual(claimsWith({ p1: "me", p2: "other", p9: "gone" }, "me", "p3", ["p1", "p2", "p3"]), {
      p2: "other",
      p3: "me",
    });
  });

  it("drop this copy's claim when it holds no pane", () => {
    assert.deepEqual(claimsWith({ p1: "me" }, "me", undefined, ["p1"]), {});
  });

  it("read as none from anything but a map of pane ids to tokens", () => {
    assert.deepEqual(claimsOf(undefined), {});
    assert.deepEqual(claimsOf({ p1: "me", p2: 3 }), { p1: "me" });
  });
});

describe("the focus arriving at the copy's pane", () => {
  it("counts when it moves there from another pane", () => {
    assert.equal(focusArrived("p1", "p2", "p1"), true);
  });

  it("does not while it stays there", () => {
    assert.equal(focusArrived("p1", "p1", "p1"), false);
  });

  it("does not for a copy that holds no pane", () => {
    assert.equal(focusArrived(undefined, "p2", "p1"), false);
  });
});

describe("the focus being away from a pane", () => {
  for (const { where, focus, away } of [
    { where: "on another pane", focus: { pane: "p2", terminal: null }, away: true },
    { where: "on another terminal pane", focus: { pane: "p2", terminal: "t2" }, away: true },
    { where: "on the pane itself", focus: { pane: "p1", terminal: null }, away: false },
    { where: "on the pane itself, a terminal one", focus: { pane: "p1", terminal: "t1" }, away: false },
    { where: "on a terminal in no pane", focus: { pane: null, terminal: "t9" }, away: true },
    { where: "on neither a pane nor a terminal", focus: { pane: null, terminal: null }, away: false },
    { where: "nowhere the app names", focus: null, away: false },
    { where: "on a terminal in no pane, as a look reads it", focus: { pane: undefined, terminal: "t9" }, away: true },
    { where: "nowhere, as a look reads it", focus: { pane: undefined, terminal: undefined }, away: false },
  ]) {
    it(`is ${away} with the focus ${where}`, () => {
      assert.equal(focusIsAway("p1", focus), away);
    });
  }
});
