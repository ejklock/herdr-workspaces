// The adapter of the keyboard's command, over a focus that is a fake and the watch the chat view holds: an ask is given
// once, a press that moved the keyboard since it was sent overtakes it, and a focus that throws leaves it to be given.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { keyboardAdapters } from "#adapters/keyboard.ts";
import { KeyboardWatch } from "#chat-view/scroll.ts";

/** The adapter over a focus that counts and can be broken, with the lines written to the log. */
function mounted() {
  const lines: string[] = [];
  const focus: { given: number; broken: string | undefined } = { given: 0, broken: undefined };
  const watch = new KeyboardWatch();
  const adapters = keyboardAdapters({
    focusHolder: () => {
      if (focus.broken !== undefined) throw new Error(focus.broken);
      focus.given += 1;
    },
    watch,
    report: (line) => void lines.push(line),
  });
  const give = (seq: number) => adapters["keyboard.give"]({ type: "keyboard.give", seq });
  return { give, watch, focus, lines };
}

const applied = (seq: number) => ({ type: "keyboard", msg: { type: "applied", seq } });

describe("the ask for the keyboard that a draw sent", () => {
  it("is given, and answered as applied", () => {
    const { give, watch, focus } = mounted();
    assert.equal(watch.due(2, true), 2);
    assert.deepEqual(give(2), applied(2));
    assert.equal(focus.given, 1);
  });

  it("is given once when a second draw sends it again before it is over", () => {
    const { give, watch, focus } = mounted();
    watch.due(2, true);
    watch.due(2, true);
    give(2);
    assert.deepEqual(give(2), applied(2));
    assert.equal(focus.given, 1);
    assert.equal(watch.due(2, true), undefined);
  });

  it("does nothing once a press moved the keyboard, and is answered as over", () => {
    const { give, watch, focus } = mounted();
    watch.due(2, true);
    watch.pressed();
    assert.deepEqual(give(2), applied(2));
    assert.equal(focus.given, 0);
  });

  it("is not overtaken by a press made before it was sent", () => {
    const { give, watch, focus } = mounted();
    watch.due(2, true);
    watch.pressed();
    assert.equal(watch.due(3, true), 3);
    give(3);
    assert.equal(focus.given, 1);
  });

  it("does nothing once a draw finds no ask waiting, and a later ask is still given", () => {
    for (const attached of [true, false]) {
      const { give, watch, focus } = mounted();
      watch.due(2, true);
      assert.equal(watch.due(undefined, attached), undefined);
      assert.deepEqual(give(2), applied(2));
      assert.equal(focus.given, 0);

      assert.equal(watch.due(3, true), 3);
      give(3);
      assert.equal(focus.given, 1);
    }
  });

  it("stays to be given when the focus cannot move, and nothing is thrown or answered", () => {
    const { give, watch, focus, lines } = mounted();
    watch.due(2, true);
    focus.broken = "released";
    assert.equal(give(2), undefined);
    assert.deepEqual(lines, ['The command "keyboard.give" failed: Error: released']);

    assert.equal(watch.due(2, true), 2, "the next draw does not send it again");
    focus.broken = undefined;
    assert.deepEqual(give(2), applied(2));
    assert.equal(focus.given, 1);
  });

  it("writes a reason once until it changes", () => {
    const { give, focus, lines } = mounted();
    focus.broken = "released";
    give(2);
    give(2);
    focus.broken = "gone";
    give(2);
    assert.deepEqual(lines, [
      'The command "keyboard.give" failed: Error: released',
      'The command "keyboard.give" failed: Error: gone',
    ]);
  });
});
