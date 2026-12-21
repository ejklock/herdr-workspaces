import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  svgSize,
  viewerKey,
  viewerStep,
  wheelZoom,
  initialViewer,
  type ViewerSizes,
  type ViewerState,
} from "../../src/editor/viewer.ts";

const near = (actual: number, expected: number): void =>
  assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} is not ${expected}`);

describe("svg size", () => {
  it("reads the viewBox size", () => {
    assert.deepEqual(svgSize('<svg viewBox="0 0 800 400" xmlns="http://www.w3.org/2000/svg"></svg>'), {
      width: 800,
      height: 400,
    });
  });

  it("reads the size of a viewBox that starts below zero", () => {
    assert.deepEqual(svgSize('<svg viewBox="-8 -8 816 416"></svg>'), { width: 816, height: 416 });
  });

  it("reads width and height when there is no viewBox", () => {
    assert.deepEqual(svgSize('<svg width="300" height="150"></svg>'), { width: 300, height: 150 });
  });

  it("reads width and height given in px", () => {
    assert.deepEqual(svgSize('<svg width="300px" height="150.5px"></svg>'), { width: 300, height: 150.5 });
  });

  it("prefers the viewBox when the width is a percentage", () => {
    assert.deepEqual(svgSize('<svg width="100%" viewBox="0 0 640 320"></svg>'), { width: 640, height: 320 });
  });

  it("ignores a max-width style and uses the viewBox", () => {
    assert.deepEqual(svgSize('<svg style="max-width: 812px;" viewBox="0 0 640 320"></svg>'), {
      width: 640,
      height: 320,
    });
  });

  it("parses a viewBox with commas and extra spaces", () => {
    assert.deepEqual(svgSize('<svg viewBox=" 0,0 ,  200 ,100 "></svg>'), { width: 200, height: 100 });
  });

  it("is undefined for a missing size", () => {
    assert.equal(svgSize("<svg></svg>"), undefined);
  });

  it("is undefined for a zero size", () => {
    assert.equal(svgSize('<svg viewBox="0 0 0 400"></svg>'), undefined);
    assert.equal(svgSize('<svg width="0" height="10"></svg>'), undefined);
  });

  it("is undefined for a viewBox that is not four numbers", () => {
    assert.equal(svgSize('<svg viewBox="0 0 abc 400"></svg>'), undefined);
    assert.equal(svgSize('<svg viewBox="0 0 400"></svg>'), undefined);
  });

  it("skips the xml declaration and comments before the root", () => {
    assert.deepEqual(
      svgSize('<?xml version="1.0"?>\n<!-- <svg viewBox="0 0 1 1"> -->\n<svg viewBox="0 0 50 25"></svg>'),
      { width: 50, height: 25 },
    );
  });

  it("is undefined for text that is not an svg", () => {
    assert.equal(svgSize("<html><body>hello</body></html>"), undefined);
    assert.equal(svgSize(""), undefined);
  });

  it("does not take a stroke-width attribute for the width", () => {
    assert.equal(svgSize('<svg stroke-width="5" height="10"></svg>'), undefined);
  });
});

const sizes = (natural: { width: number; height: number }, viewport = { width: 400, height: 300 }): ViewerSizes => ({
  natural,
  viewport,
});
const NATURAL = sizes({ width: 800, height: 400 });
const at = (state: Partial<ViewerState>): ViewerState => ({ ...initialViewer(), ...state });

describe("viewer step", () => {
  it("starts at full size at the corner", () => {
    assert.deepEqual(initialViewer(), { zoom: 1, x: 0, y: 0, drag: undefined });
  });

  it("zooms in by a quarter each step", () => {
    const once = viewerStep(at({}), { kind: "in" }, sizes({ width: 400, height: 300 }));
    near(once.zoom, 1.25);
    near(viewerStep(once, { kind: "in" }, sizes({ width: 400, height: 300 })).zoom, 1.5625);
  });

  it("zooms out by a quarter each step", () => {
    near(viewerStep(at({}), { kind: "out" }, NATURAL).zoom, 0.8);
  });

  it("stops zooming in at 400%", () => {
    assert.equal(viewerStep(at({ zoom: 4 }), { kind: "in" }, NATURAL).zoom, 4);
    assert.equal(viewerStep(at({ zoom: 3.5 }), { kind: "in" }, NATURAL).zoom, 4);
  });

  it("stops zooming out at 25%", () => {
    assert.equal(viewerStep(at({ zoom: 0.25 }), { kind: "out" }, NATURAL).zoom, 0.25);
    assert.equal(viewerStep(at({ zoom: 0.3 }), { kind: "out" }, NATURAL).zoom, 0.25);
  });

  it("fits a wide diagram to the viewport width and moves it to the corner", () => {
    const fitted = viewerStep(at({ zoom: 2, x: -50, y: -30 }), { kind: "fit" }, NATURAL);
    assert.deepEqual({ zoom: fitted.zoom, x: fitted.x, y: fitted.y }, { zoom: 0.5, x: 0, y: 0 });
  });

  it("never enlarges a small diagram when fitting", () => {
    const fitted = viewerStep(at({ zoom: 3 }), { kind: "fit" }, sizes({ width: 200, height: 100 }));
    assert.equal(fitted.zoom, 1);
  });

  it("pans by the given distance", () => {
    const panned = viewerStep(at({ x: 0, y: 0 }), { kind: "pan", dx: 10, dy: -20 }, NATURAL);
    assert.deepEqual({ x: panned.x, y: panned.y }, { x: 10, y: -20 });
  });

  it("keeps at least 40 px of the image inside the viewport on every side", () => {
    const far = (dx: number, dy: number) => viewerStep(at({}), { kind: "pan", dx, dy }, NATURAL);
    assert.deepEqual({ x: far(-5000, 0).x, y: far(0, -5000).y }, { x: -(800 - 40), y: -(400 - 40) });
    assert.deepEqual({ x: far(5000, 0).x, y: far(0, 5000).y }, { x: 400 - 40, y: 300 - 40 });
  });

  it("keeps the point under the viewport center under it while zooming", () => {
    const state = at({ zoom: 1, x: -100, y: -50 });
    const before = { x: (200 - state.x) / state.zoom, y: (150 - state.y) / state.zoom };
    const zoomed = viewerStep(state, { kind: "in" }, NATURAL);
    near((200 - zoomed.x) / zoomed.zoom, before.x);
    near((150 - zoomed.y) / zoomed.zoom, before.y);
  });

  it("drags the image with the pointer and stops when released", () => {
    const down = viewerStep(at({}), { kind: "dragStart", at: { x: 100, y: 100 } }, NATURAL);
    const moved = viewerStep(down, { kind: "dragMove", at: { x: 130, y: 90 } }, NATURAL);
    assert.deepEqual({ x: moved.x, y: moved.y }, { x: 30, y: -10 });
    const again = viewerStep(moved, { kind: "dragMove", at: { x: 140, y: 90 } }, NATURAL);
    assert.deepEqual({ x: again.x, y: again.y }, { x: 40, y: -10 });
    const released = viewerStep(again, { kind: "dragEnd" }, NATURAL);
    const after = viewerStep(released, { kind: "dragMove", at: { x: 300, y: 300 } }, NATURAL);
    assert.deepEqual({ x: after.x, y: after.y }, { x: 40, y: -10 });
  });

  it("ignores a pointer move when no drag started", () => {
    const moved = viewerStep(at({}), { kind: "dragMove", at: { x: 50, y: 50 } }, NATURAL);
    assert.deepEqual({ x: moved.x, y: moved.y }, { x: 0, y: 0 });
  });
});

describe("viewer step with the box", () => {
  it("fits both axes when asked, never above full size", () => {
    const both = (natural: { width: number; height: number }) =>
      viewerStep(at({}), { kind: "fit", both: true }, sizes(natural, { width: 600, height: 400 }));
    assert.equal(both({ width: 800, height: 1600 }).zoom, 0.25);
    assert.equal(both({ width: 400, height: 100 }).zoom, 1);
    assert.equal(both({ width: 1200, height: 100 }).zoom, 0.5);
  });

  it("keeps the width-only fit without the option", () => {
    assert.equal(
      viewerStep(at({}), { kind: "fit" }, sizes({ width: 800, height: 1600 }, { width: 400, height: 100 })).zoom,
      0.5,
    );
  });

  it("keeps y at 0 when the picture fits the box vertically after a zoom out", () => {
    const natural = { width: 360, height: 418 };
    const out = viewerStep(at({ zoom: 1 }), { kind: "out" }, sizes(natural, { width: 700, height: 418 * 0.8 }));
    near(out.zoom, 0.8);
    assert.equal(out.y, 0);
  });

  it("keeps y at 0 when the picture fits the box vertically after a zoom in", () => {
    const natural = { width: 360, height: 200 };
    const zoomedIn = viewerStep(at({ zoom: 1 }), { kind: "in" }, sizes(natural, { width: 700, height: 250 }));
    assert.equal(zoomedIn.y, 0);
  });
});

describe("wheel zoom", () => {
  it("steps once when small deltas add up to 50", () => {
    let wheel = { steps: 0, remainder: 0 };
    const steps: number[] = [];
    for (let i = 0; i < 5; i++) {
      wheel = wheelZoom(wheel.remainder, 10);
      steps.push(wheel.steps);
    }
    assert.deepEqual(steps, [0, 0, 0, 0, 1]);
    assert.equal(wheel.remainder, 0);
  });

  it("keeps the remainder of a step", () => {
    const first = wheelZoom(0, 30);
    assert.deepEqual(first, { steps: 0, remainder: 30 });
    assert.deepEqual(wheelZoom(first.remainder, 30), { steps: 1, remainder: 10 });
  });

  it("steps out on a negative delta", () => {
    assert.deepEqual(wheelZoom(0, -50), { steps: -1, remainder: 0 });
  });

  it("steps twice for one large delta", () => {
    assert.deepEqual(wheelZoom(0, 120), { steps: 2, remainder: 20 });
  });

  it("does not step when the direction alternates", () => {
    const up = wheelZoom(0, 30);
    const down = wheelZoom(up.remainder, -30);
    assert.equal(up.steps, 0);
    assert.deepEqual(down, { steps: 0, remainder: 0 });
  });

  it("keeps the running sum across a change of sign", () => {
    const up = wheelZoom(0, 40);
    assert.deepEqual(wheelZoom(up.remainder, -10), { steps: 0, remainder: 30 });
  });
});

describe("viewer key", () => {
  it("zooms in on + and =", () => {
    assert.deepEqual(viewerKey("+"), { kind: "in" });
    assert.deepEqual(viewerKey("="), { kind: "in" });
  });

  it("zooms out on -", () => {
    assert.deepEqual(viewerKey("-"), { kind: "out" });
  });

  it("fits on 0", () => {
    assert.deepEqual(viewerKey("0"), { kind: "fit" });
  });

  it("pans 40 px toward the arrow, moving the view that way", () => {
    assert.deepEqual(viewerKey("left"), { kind: "pan", dx: 40, dy: 0 });
    assert.deepEqual(viewerKey("right"), { kind: "pan", dx: -40, dy: 0 });
    assert.deepEqual(viewerKey("up"), { kind: "pan", dx: 0, dy: 40 });
    assert.deepEqual(viewerKey("down"), { kind: "pan", dx: 0, dy: -40 });
  });

  it("opens full screen on f and copies on c", () => {
    assert.deepEqual(viewerKey("f"), { kind: "fullScreen" });
    assert.deepEqual(viewerKey("c"), { kind: "copy" });
  });

  it("leaves a chord with a modifier and unknown keys alone", () => {
    assert.equal(viewerKey("shift-f"), undefined);
    assert.equal(viewerKey("cmd-c"), undefined);
    assert.equal(viewerKey("x"), undefined);
  });
});
