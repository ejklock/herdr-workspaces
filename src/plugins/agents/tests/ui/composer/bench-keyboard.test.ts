// The bench's keyboard as the tests of the chat rely on it: a host that sends its focus events a frame behind delivers one
// only to an element that still holds the keyboard when the event arrives, as the host does.
import { afterEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { endDraw, keyboard, resetKeyboard, takeKeyboard, type KeyboardHolder } from "../conversation/bench-events.ts";

afterEach(resetKeyboard);

/** An element that can hold the keyboard and counts what it was told about it. */
function element(): { holder: KeyboardHolder; told: string[] } {
  const told: string[] = [];
  return {
    told,
    holder: { gained: () => void told.push("gained"), lost: () => void told.push("lost") },
  };
}

/** Ends as many draws as a late focus event needs to arrive. */
function drawsPass(): void {
  endDraw();
  endDraw();
  endDraw();
}

describe("a focus event a late host sends a frame behind", () => {
  it("reaches the element that took the keyboard, after the draw that follows the one it was given in", () => {
    keyboard.focusIsLate = true;
    const field = element();
    takeKeyboard(field.holder);
    assert.deepEqual(field.told, []);
    endDraw();
    assert.deepEqual(field.told, []);
    endDraw();
    assert.deepEqual(field.told, ["gained"]);
  });

  it("is dropped when the keyboard moves again before it arrives", () => {
    keyboard.focusIsLate = true;
    const first = element();
    const second = element();
    takeKeyboard(first.holder);
    takeKeyboard(second.holder);
    drawsPass();
    assert.deepEqual(first.told, ["lost"]);
    assert.deepEqual(second.told, ["gained"]);
  });

  it("reaches an element that took the keyboard back, once", () => {
    keyboard.focusIsLate = true;
    const first = element();
    const second = element();
    takeKeyboard(first.holder);
    takeKeyboard(second.holder);
    takeKeyboard(first.holder);
    drawsPass();
    assert.deepEqual(first.told, ["lost", "gained"]);
    assert.deepEqual(second.told, ["lost"]);
  });

  it("reaches each element at once when the host is on time, and the one that lost the keyboard is told so", () => {
    const first = element();
    const second = element();
    takeKeyboard(first.holder);
    takeKeyboard(second.holder);
    assert.deepEqual(first.told, ["gained", "lost"]);
    assert.deepEqual(second.told, ["gained"]);
  });
});
