// The root program's table for the rows of the conversation: which are open, by the person's presses over each row's own
// default, and the width the column was measured at, which counts to the half pixel at the zoom of the app.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { initialModel, type Model, type Msg } from "#ui/conversation/model.ts";
import { update } from "#ui/conversation/update.ts";

const FOLD = { id: "w1", defaultOpen: false };
const GROUP = { id: "g1", defaultOpen: true };

/** The model after the messages in order, none of which may ask for anything of the host. */
const after = (model: Model, ...msgs: readonly Msg[]): Model =>
  msgs.reduce((held, msg) => {
    const [next, commands] = update(held, msg);
    assert.deepEqual(commands, []);
    return next;
  }, model);

const toggled = (row: typeof FOLD): Msg => ({ type: "rows", msg: { type: "toggled", row } });
const measured = (width: number): Msg => ({ type: "rows", msg: { type: "columnMeasured", width } });
const atZoom = (zoom: number): Model => ({ ...initialModel, app: { ...initialModel.app, zoom } });

describe("a press on a row that opens", () => {
  it("opens a closed row and closes an open one, and a second press takes it back", () => {
    for (const row of [FOLD, GROUP]) {
      const once = after(initialModel, toggled(row));
      assert.equal(once.disclosure.isOpen(row), !row.defaultOpen, `${row.id} after one press`);
      assert.equal(after(once, toggled(row)).disclosure.isOpen(row), row.defaultOpen, `${row.id} after two`);
    }
  });

  it("leaves the other rows and the model before it as they were", () => {
    const opened = after(initialModel, toggled(FOLD));
    const both = after(opened, toggled(GROUP));

    assert.equal(both.disclosure.isOpen(FOLD), true);
    assert.equal(opened.disclosure.isOpen(GROUP), true);
    assert.equal(initialModel.disclosure.isOpen(FOLD), false);
  });

  it("is a new model each time, which is what asks for the draw", () => {
    const once = after(initialModel, toggled(FOLD));
    assert.notStrictEqual(once, initialModel);
    assert.notStrictEqual(after(once, toggled(FOLD)), once);
  });
});

describe("the width of the column", () => {
  it("is its largest until it is measured", () => {
    assert.equal(initialModel.column, 960);
  });

  const CASES: readonly { zoom: number; width: number; column: number }[] = [
    { zoom: 1, width: 500, column: 500 },
    { zoom: 1, width: 500.24, column: 500 },
    { zoom: 1, width: 500.25, column: 500.5 },
    { zoom: 1.25, width: 625, column: 500 },
    { zoom: 1.25, width: 625.2, column: 500 },
    { zoom: 1.25, width: 625.4, column: 500.5 },
    { zoom: 0.5, width: 250, column: 500 },
  ];
  for (const { zoom, width, column } of CASES)
    it(`is ${column} for ${width} px measured at zoom ${zoom}`, () => {
      assert.equal(after(atZoom(zoom), measured(width)).column, column);
    });

  it("keeps the model when it counts the same, so that no draw is asked for", () => {
    const held = after(initialModel, measured(500));
    assert.strictEqual(after(held, measured(500)), held);
    assert.strictEqual(after(held, measured(500.2)), held);
    assert.strictEqual(after(initialModel, measured(960)), initialModel);
    assert.notStrictEqual(after(held, measured(500.25)), held);
  });
});
