import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { charParams, keyParams, mapPoint, modifierMask, mouseParams } from "../../src/kernel/input.ts";
import type { NamedKey, View } from "../../src/kernel/input.ts";

/** A frame drawn at 900x600 in the pane for a page 1800x1200 CSS pixels big. */
const view: View = { drawnWidth: 900, drawnHeight: 600, deviceWidth: 1800, deviceHeight: 1200 };

describe("pane coordinates to page coordinates", () => {
  it("scales a point by the page's size against the size the frame is drawn at", () => {
    assert.deepEqual(mapPoint(450, 300, view), { x: 900, y: 600 });
    assert.deepEqual(mapPoint(100.5, 10, view), { x: 201, y: 20 });
    assert.deepEqual(mapPoint(10, 10, { drawnWidth: 1000, drawnHeight: 500, deviceWidth: 500, deviceHeight: 500 }), {
      x: 5,
      y: 10,
    });
  });

  it("keeps the drawn edges on the page's edges and clamps a point just outside them", () => {
    assert.deepEqual(mapPoint(0, 0, view), { x: 0, y: 0 });
    assert.deepEqual(mapPoint(900, 600, view), { x: 1800, y: 1200 });
    assert.deepEqual(mapPoint(-1, -1, view), { x: 0, y: 0 });
    assert.deepEqual(mapPoint(901, 601, view), { x: 1800, y: 1200 });
    assert.deepEqual(mapPoint(450, 5000, view), { x: 900, y: 1200 });
  });

  it("maps to the page's origin when nothing is drawn yet", () => {
    assert.deepEqual(mapPoint(10, 10, { drawnWidth: 0, drawnHeight: 0, deviceWidth: 1800, deviceHeight: 1200 }), {
      x: 0,
      y: 0,
    });
  });
});

describe("mouse input", () => {
  it("gives a press and a release with the button and the click count at the mapped point", () => {
    const at = { x: 450, y: 300 };
    assert.deepEqual(mouseParams({ kind: "press", ...at, button: "left", clickCount: 2 }, view), {
      type: "mousePressed",
      x: 900,
      y: 600,
      button: "left",
      clickCount: 2,
      modifiers: 0,
    });
    assert.deepEqual(mouseParams({ kind: "release", ...at, button: "right", clickCount: 1 }, view), {
      type: "mouseReleased",
      x: 900,
      y: 600,
      button: "right",
      clickCount: 1,
      modifiers: 0,
    });
  });

  it("gives a move with no button", () => {
    assert.deepEqual(mouseParams({ kind: "move", x: 90, y: 60 }, view), {
      type: "mouseMoved",
      x: 180,
      y: 120,
      button: "none",
      modifiers: 0,
    });
  });

  it("gives a wheel with its deltas", () => {
    assert.deepEqual(mouseParams({ kind: "wheel", x: 450, y: 300, deltaX: 0, deltaY: 120 }, view), {
      type: "mouseWheel",
      x: 900,
      y: 600,
      deltaX: 0,
      deltaY: 120,
      modifiers: 0,
    });
  });

  it("puts the modifiers into the event as CDP's bit mask", () => {
    assert.deepEqual(
      mouseParams(
        { kind: "press", x: 0, y: 0, button: "left", clickCount: 1, modifiers: { shift: true, ctrl: true } },
        view,
      ),
      { type: "mousePressed", x: 0, y: 0, button: "left", clickCount: 1, modifiers: 10 },
    );
  });
});

describe("modifiers", () => {
  it("map to alt 1, ctrl 2, meta 4 and shift 8, added together", () => {
    assert.equal(modifierMask({}), 0);
    assert.equal(modifierMask({ alt: true }), 1);
    assert.equal(modifierMask({ ctrl: true }), 2);
    assert.equal(modifierMask({ meta: true }), 4);
    assert.equal(modifierMask({ shift: true }), 8);
    assert.equal(modifierMask({ alt: true, ctrl: true, meta: true, shift: true }), 15);
    assert.equal(modifierMask({ alt: false, shift: true }), 8);
  });
});

describe("key input", () => {
  it("gives a named key its key, code and virtual key code, as a raw key down and a key up", () => {
    const codes: [NamedKey, number][] = [
      ["Backspace", 8],
      ["Tab", 9],
      ["Escape", 27],
      ["PageUp", 33],
      ["PageDown", 34],
      ["End", 35],
      ["Home", 36],
      ["ArrowLeft", 37],
      ["ArrowUp", 38],
      ["ArrowRight", 39],
      ["ArrowDown", 40],
      ["Delete", 46],
    ];
    for (const [key, windowsVirtualKeyCode] of codes) {
      assert.deepEqual(
        keyParams({ kind: "down", key }),
        { type: "rawKeyDown", key, code: key, windowsVirtualKeyCode, modifiers: 0 },
        key,
      );
      assert.deepEqual(
        keyParams({ kind: "up", key }),
        { type: "keyUp", key, code: key, windowsVirtualKeyCode, modifiers: 0 },
        key,
      );
    }
  });

  it("gives Enter a carriage return as its text, so a form submits and a line breaks", () => {
    assert.deepEqual(keyParams({ kind: "down", key: "Enter" }), {
      type: "keyDown",
      key: "Enter",
      code: "Enter",
      windowsVirtualKeyCode: 13,
      text: "\r",
      modifiers: 0,
    });
    assert.deepEqual(keyParams({ kind: "up", key: "Enter" }), {
      type: "keyUp",
      key: "Enter",
      code: "Enter",
      windowsVirtualKeyCode: 13,
      modifiers: 0,
    });
  });

  it("puts the modifiers of a named key into its event", () => {
    assert.deepEqual(keyParams({ kind: "down", key: "ArrowLeft", modifiers: { shift: true } }), {
      type: "rawKeyDown",
      key: "ArrowLeft",
      code: "ArrowLeft",
      windowsVirtualKeyCode: 37,
      modifiers: 8,
    });
  });

  it("gives printable text, accents and emoji included, as a char event with that text", () => {
    assert.deepEqual(charParams("ã"), { type: "char", text: "ã", modifiers: 0 });
    assert.deepEqual(charParams("😀", { alt: true }), { type: "char", text: "😀", modifiers: 1 });
  });
});
