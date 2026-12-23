// The composer's field handle on the bench's recording field: which of the field's events reach whoever listens, and which
// field made again is given the keyboard. The kit cannot remove a handler, so a field that was replaced can still be told it
// gained or lost the keyboard; the handle must pass on only the events of the field in use.
import { afterEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import type { FieldEvents } from "#ui/composer/field.ts";
import { fields, holderOf, keyboard, resetBench } from "../conversation/bench-mounted.ts";
// The bench's field keeps no caret of its own: this wraps it with one, as the kit's field has.
import "./completion-menu-driver.ts";

// The handle loads the kit's field once the bench registered its stand-in, which a static import would not wait for.
const { makeComposerField } = await import("#ui/composer/view/handles.ts");

afterEach(resetBench);

/** A listener that keeps the focus events it was told, in order. */
function listener(): { events: FieldEvents; heard: string[] } {
  const heard: string[] = [];
  return {
    heard,
    events: {
      changed: () => undefined,
      submitted: () => undefined,
      focused: (focused) => void heard.push(`focused ${focused}`),
      pastedOther: () => undefined,
    },
  };
}

/** What the kit's field tells its handlers when Herdr gives or takes the keyboard. */
function tell(field: (typeof fields)[number], event: "focus" | "blur"): void {
  const handler = field.handlers.get(event);
  assert.ok(handler !== undefined, `the field listens to no ${event}`);
  handler({}, undefined);
}

/** The field the handle made last, which is the one in use. */
function newest(): (typeof fields)[number] {
  const field = fields.at(-1);
  assert.ok(field !== undefined, "the handle made no field");
  return field;
}

describe("the field handle's caret", () => {
  it("is placed with the text left as it is, and a selection dropped", () => {
    const handle = makeComposerField("Ask", 4);
    handle.set("hello world", 11);
    handle.placeCaret(3);
    assert.equal(handle.value(), "hello world");
    assert.equal(handle.caret(), 3);
  });
});

describe("the field handle's focus events", () => {
  it("passes on the focus and the blur of the field in use", () => {
    const handle = makeComposerField("Ask", 4);
    const { events, heard } = listener();
    handle.listen(events);
    const inUse = fields.at(-1);
    assert.ok(inUse !== undefined, "the handle made no field");
    tell(inUse, "focus");
    tell(inUse, "blur");
    assert.deepEqual(heard, ["focused true", "focused false"]);
  });

  it("passes on nothing of a field that was replaced, whenever it hears of the keyboard", () => {
    const handle = makeComposerField("Ask", 4);
    const { events, heard } = listener();
    handle.listen(events);
    const replaced = fields.at(-1);
    assert.ok(replaced !== undefined, "the handle made no field");
    handle.remake("Message");
    tell(replaced, "focus");
    tell(replaced, "blur");
    assert.deepEqual(heard, []);
  });

  it("passes on the events of the field that took the place of the one replaced, and only of that one", () => {
    const handle = makeComposerField("Ask", 4);
    const { events, heard } = listener();
    handle.listen(events);
    const replaced = fields.at(-1);
    assert.ok(replaced !== undefined, "the handle made no field");
    handle.remake("Message");
    const inUse = fields.at(-1);
    assert.notEqual(inUse, replaced);
    assert.ok(inUse !== undefined, "the handle made no field again");
    tell(replaced, "focus");
    tell(inUse, "focus");
    tell(replaced, "blur");
    tell(inUse, "blur");
    assert.deepEqual(heard, ["focused true", "focused false"]);
  });

  it("tells nothing of the replaced field's blur when the keyboard passes to the field made in its place", () => {
    const handle = makeComposerField("Ask", 4);
    const { events, heard } = listener();
    handle.listen(events);
    handle.focus();
    assert.deepEqual(heard, ["focused true"]);
    handle.remake("Message");
    assert.deepEqual(heard, ["focused true", "focused true"], "the replaced field's blur reached the program");
  });
});

/** The field in use was given the keyboard once, and has it. */
function wasGivenTheKeyboard(): void {
  assert.equal(newest().focuses, 1);
  assert.equal(keyboard.holder, holderOf(newest()));
}

describe("the keyboard of a field made again", () => {
  it("is given to the new field when the one in use said it has it", () => {
    const handle = makeComposerField("Ask", 4);
    tell(newest(), "focus");
    handle.remake("Message");
    wasGivenTheKeyboard();
  });

  it("is not given when the field in use said it had it and then lost it", () => {
    const handle = makeComposerField("Ask", 4);
    tell(newest(), "focus");
    tell(newest(), "blur");
    handle.remake("Message");
    assert.equal(newest().focuses, 0);
  });

  it("is not given when the field in use never said it has it", () => {
    const handle = makeComposerField("Ask", 4);
    handle.remake("Message");
    assert.equal(newest().focuses, 0);
  });

  it("is not given while the field was given it and has not said so yet", () => {
    const handle = makeComposerField("Ask", 4);
    keyboard.focusIsLate = true;
    handle.focus();
    handle.remake("Message");
    assert.equal(newest().focuses, 0);
  });

  it("is given to the last of two fields made before the first of them said it has it", () => {
    const handle = makeComposerField("Ask", 4);
    handle.focus();
    keyboard.focusIsLate = true;
    handle.remake("Message");
    handle.remake("Reply");
    assert.equal(newest().placeholder, "Reply");
    wasGivenTheKeyboard();
  });

  it("is still passed on after the replaced field says late that it lost it", () => {
    const handle = makeComposerField("Ask", 4);
    const replaced = newest();
    tell(replaced, "focus");
    keyboard.focusIsLate = true;
    handle.remake("Message");
    tell(replaced, "blur");
    handle.remake("Reply");
    wasGivenTheKeyboard();
  });

  it("is still not given after the replaced field says late that it gained it", () => {
    const handle = makeComposerField("Ask", 4);
    const replaced = newest();
    handle.remake("Message");
    tell(replaced, "focus");
    handle.remake("Reply");
    assert.equal(newest().focuses, 0);
  });
});

describe("a field made again that said nothing of the keyboard it was given", () => {
  /** A handle whose field was made again with the keyboard, and has not said so. */
  function remadeUnheard(): ReturnType<typeof makeComposerField> {
    resetBench();
    const handle = makeComposerField("Ask", 4);
    handle.focus();
    keyboard.focusIsLate = true;
    handle.remake("Message");
    return handle;
  }

  it("is given it again, once", () => {
    const handle = remadeUnheard();
    const settle = handle.unanswered();
    settle?.(true);
    assert.equal(newest().focuses, 2);
    assert.equal(handle.unanswered(), undefined);
    settle?.(true);
    assert.equal(newest().focuses, 2);
  });

  it("is not given it again once the focus left the chat, nor is the next field made", () => {
    const handle = remadeUnheard();
    handle.unanswered()?.(false);
    assert.equal(newest().focuses, 1);
    assert.equal(handle.unanswered(), undefined);
    handle.remake("Reply");
    assert.equal(newest().focuses, 0);
  });

  it("is not given it again after it said it has it or lost it", () => {
    for (const event of ["focus", "blur"] as const) {
      const handle = remadeUnheard();
      const settle = handle.unanswered();
      tell(newest(), event);
      assert.equal(handle.unanswered(), undefined);
      settle?.(true);
      assert.equal(newest().focuses, 1);
    }
  });

  it("leaves the field that took its place to its own settling", () => {
    const handle = remadeUnheard();
    const settle = handle.unanswered();
    handle.remake("Reply");
    settle?.(true);
    assert.equal(newest().focuses, 1);
    handle.unanswered()?.(true);
    assert.equal(newest().focuses, 2);
  });

  it("waits for no word when the field was made again without the keyboard", () => {
    const handle = makeComposerField("Ask", 4);
    handle.remake("Message");
    assert.equal(handle.unanswered(), undefined);
  });
});
