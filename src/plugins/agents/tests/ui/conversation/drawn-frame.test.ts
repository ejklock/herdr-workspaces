// What the frame keeps of the keyboard of what stood in place of the pane and a draw left out: what it said before that draw,
// since the kit answers "no" for it from that draw on. Each case is the draws in order, with what the view said before each
// and whether the draw attached it.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { DrawnFrame } from "#ui/conversation/drawn-frame.ts";
import { initialModel } from "#ui/conversation/model.ts";

type Draw = { readonly saidBefore: boolean; readonly attached: boolean };

const viewDrawn: Draw = { saidBefore: true, attached: true };
const viewLeftOut: Draw = { saidBefore: true, attached: false };
const later: Draw = { saidBefore: false, attached: false };

const CASES: readonly { readonly name: string; readonly draws: readonly Draw[]; readonly held: boolean }[] = [
  { name: "no view was drawn", draws: [later, later], held: false },
  { name: "the view had it at the draw that left it out", draws: [viewDrawn, viewLeftOut], held: true },
  { name: "more draws came after the one that left it out", draws: [viewDrawn, viewLeftOut, later, later], held: true },
  { name: "the view lost it before it was left out", draws: [viewDrawn, later], held: false },
  { name: "a press gave it to a view no draw attached", draws: [later, viewLeftOut], held: true },
  {
    name: "the view came back without it and was left out again",
    draws: [viewDrawn, viewLeftOut, { saidBefore: false, attached: true }, later],
    held: false,
  },
];

describe("whether the sub-agent's view had the keyboard when a draw left it out", () => {
  for (const { name, draws, held } of CASES) {
    it(`is ${String(held)} when ${name}`, () => {
      const frame = new DrawnFrame();
      for (const { saidBefore, attached } of draws) {
        frame.begin(initialModel, () => undefined, saidBefore);
        if (attached) frame.attach("pane");
      }
      assert.equal(frame.takePaneHeld(), held);
      assert.equal(frame.takePaneHeld(), false, "it is answered once");
    });
  }
});

describe("the draws of the frame", () => {
  it("are counted, one that shows the same model too, which a glance between two looks goes by", () => {
    const frame = new DrawnFrame();
    assert.equal(frame.draws, 0);
    frame.begin(initialModel, () => undefined, false);
    frame.begin(initialModel, () => undefined, false);
    assert.equal(frame.draws, 2);
  });
});
