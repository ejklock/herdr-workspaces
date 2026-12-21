import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mapKey, mapModifiers, mapMouse } from "../../src/pane/input-map.ts";
import type { View } from "../../src/kernel/input.ts";

const view: View = { drawnWidth: 500, drawnHeight: 400, deviceWidth: 1000, deviceHeight: 800 };

describe("gpui modifiers to kernel modifiers", () => {
  it("maps shift, control, alt and platform into kernel modifier flags", () => {
    assert.deepEqual(mapModifiers(), { shift: false, ctrl: false, alt: false, meta: false });
    assert.deepEqual(mapModifiers({ shift: true, control: true, alt: false, platform: true }), {
      shift: true,
      ctrl: true,
      alt: false,
      meta: true,
    });
  });
});

describe("gpui mouse and wheel events to CDP params", () => {
  it("maps left, middle and right press/release with scaled local_position and modifier mask", () => {
    assert.deepEqual(
      mapMouse(
        {
          kind: "press",
          event: {
            button: "left",
            click_count: 1,
            local_position: { x: 250, y: 100 },
            modifiers: { shift: true, control: true, alt: true, platform: true },
          },
        },
        view,
      ),
      { type: "mousePressed", x: 500, y: 200, button: "left", clickCount: 1, modifiers: 15 },
    );
    assert.deepEqual(
      mapMouse(
        { kind: "release", event: { button: "middle", click_count: 2, local_position: { x: 50, y: 25 } } },
        view,
      ),
      { type: "mouseReleased", x: 100, y: 50, button: "middle", clickCount: 2, modifiers: 0 },
    );
    assert.deepEqual(
      mapMouse({ kind: "press", event: { button: "right", click_count: 1, local_position: { x: 0, y: 0 } } }, view),
      { type: "mousePressed", x: 0, y: 0, button: "right", clickCount: 1, modifiers: 0 },
    );
  });

  it("ignores back and forward side buttons and events without local_position", () => {
    for (const button of ["back", "forward"] as const) {
      assert.equal(
        mapMouse({ kind: "press", event: { button, click_count: 1, local_position: { x: 10, y: 10 } } }, view),
        undefined,
        button,
      );
      assert.equal(
        mapMouse({ kind: "release", event: { button, click_count: 1, local_position: { x: 10, y: 10 } } }, view),
        undefined,
        button,
      );
    }
    assert.equal(mapMouse({ kind: "press", event: { button: "left", click_count: 1 } }, view), undefined);
  });

  it("maps mouse move at scaled local_position with modifiers", () => {
    assert.deepEqual(
      mapMouse({ kind: "move", event: { local_position: { x: 125, y: 200 }, modifiers: { alt: true } } }, view),
      { type: "mouseMoved", x: 250, y: 400, button: "none", modifiers: 1 },
    );
  });

  it("negates pixel delta for CDP and normalizes -0 to 0", () => {
    const result = mapMouse(
      {
        kind: "wheel",
        event: {
          delta: { x: 0, y: -120 },
          delta_lines: { x: 0, y: -3 },
          local_position: { x: 250, y: 200 },
          modifiers: { platform: true },
        },
      },
      view,
    );
    assert.deepEqual(result, { type: "mouseWheel", x: 500, y: 400, deltaX: 0, deltaY: 120, modifiers: 4 });
    assert.equal(Object.is((result as { deltaX: number }).deltaX, 0), true);
  });

  it("falls back to delta_lines * 40 negated only when pixel delta is (0, 0)", () => {
    assert.deepEqual(
      mapMouse(
        {
          kind: "wheel",
          event: { delta: { x: 0, y: 0 }, delta_lines: { x: 1, y: -3 }, local_position: { x: 50, y: 50 } },
        },
        view,
      ),
      { type: "mouseWheel", x: 100, y: 100, deltaX: -40, deltaY: 120, modifiers: 0 },
    );
    assert.equal(
      mapMouse({ kind: "wheel", event: { delta: { x: 0, y: 0 }, local_position: { x: 50, y: 50 } } }, view),
      undefined,
    );
    assert.equal(mapMouse({ kind: "wheel", event: { delta: { x: 0, y: -60 } } }, view), undefined);
  });
});

describe("gpui key events to CDP params", () => {
  it("maps named keys case-insensitively on down and up, including held repeats", () => {
    const cases: [string, string, number][] = [
      ["enter", "Enter", 13],
      ["BACKSPACE", "Backspace", 8],
      ["Tab", "Tab", 9],
      ["escape", "Escape", 27],
      ["Delete", "Delete", 46],
      ["up", "ArrowUp", 38],
      ["DOWN", "ArrowDown", 40],
      ["left", "ArrowLeft", 37],
      ["Right", "ArrowRight", 39],
      ["home", "Home", 36],
      ["end", "End", 35],
      ["pageUp", "PageUp", 33],
      ["PageDown", "PageDown", 34],
    ];
    for (const [gpuiKey, domKey, windowsVirtualKeyCode] of cases) {
      const expectedDown =
        domKey === "Enter"
          ? { type: "keyDown", key: domKey, code: domKey, windowsVirtualKeyCode, text: "\r", modifiers: 0 }
          : { type: "rawKeyDown", key: domKey, code: domKey, windowsVirtualKeyCode, modifiers: 0 };
      assert.deepEqual(mapKey({ kind: "down", event: { key: gpuiKey } }), expectedDown, `${gpuiKey} down`);
      assert.deepEqual(
        mapKey({ kind: "down", event: { key: gpuiKey, is_held: true } }),
        expectedDown,
        `${gpuiKey} held`,
      );
      assert.deepEqual(
        mapKey({ kind: "up", event: { key: gpuiKey, modifiers: { control: true } } }),
        { type: "keyUp", key: domKey, code: domKey, windowsVirtualKeyCode, modifiers: 2 },
        `${gpuiKey} up`,
      );
    }
  });

  it("maps printable key_char including accents, emoji and held repeats on down, ignoring key_up", () => {
    assert.deepEqual(mapKey({ kind: "down", event: { key: "a", key_char: "ã" } }), {
      type: "char",
      text: "ã",
      modifiers: 0,
    });
    assert.deepEqual(
      mapKey({ kind: "down", event: { key: "a", key_char: "😀", is_held: true, modifiers: { alt: true } } }),
      {
        type: "char",
        text: "😀",
        modifiers: 1,
      },
    );
    assert.equal(mapKey({ kind: "up", event: { key: "a", key_char: "a" } }), undefined);
  });

  it("ignores empty and unmapped keys safely", () => {
    assert.equal(mapKey({ kind: "down", event: { key: "" } }), undefined);
    assert.equal(mapKey({ kind: "down", event: { key: "a", key_char: "" } }), undefined);
    assert.equal(mapKey({ kind: "down", event: { key: "shift", is_held: true } }), undefined);
    assert.equal(mapKey({ kind: "down", event: { key: "f12" } }), undefined);
    assert.equal(mapKey({ kind: "up", event: { key: "f12" } }), undefined);
  });
});
