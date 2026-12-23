import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { ImageReference } from "@herdr-ade/agent-port";
import { imageKey, type ImageSource, type ImageState } from "#chat-view/images.ts";
import { initialImages, type ImagesModel, type ImagesMsg, type ImagesStep } from "#ui/images/model.ts";
import { updateImages } from "#ui/images/update.ts";

const sourceOf = (): ImageSource => ({
  target: { terminal: "t1", machine: null, local: true },
  transcript: "/work/projects/-work/bench.jsonl",
});

const pictureAt = (start: number): ImageReference => ({
  kind: "image",
  line: start,
  start,
  end: start + 4,
  mediaType: "image/png",
  bytes: 3,
});

const FIRST = pictureAt(100);
const SECOND = pictureAt(200);
const READY: ImageState = { kind: "ready", path: "cache/chat-images/a.png", size: undefined };
const FAILED: ImageState = { kind: "failed", reason: "boom" };

/** The model with itself, its map and its sets refusing every change, so an update that changes one throws. */
function frozen(model: ImagesModel): ImagesModel {
  const refuse = (): never => {
    throw new Error("the update changed the model it was given");
  };
  for (const held of [model.states, model.open, model.appearing, model.appeared]) {
    for (const method of ["add", "set", "delete", "clear"])
      Object.defineProperty(held, method, { value: refuse, configurable: true });
  }
  return Object.freeze(model);
}

const step = (model: ImagesModel, msg: ImagesMsg): ImagesStep => updateImages(frozen(model), msg);

const after = (model: ImagesModel, ...msgs: ImagesMsg[]): ImagesModel =>
  msgs.reduce((held, msg) => step(held, msg)[0], model);

const SOURCE = sourceOf();
const shown = (): ImagesModel => after(initialImages, { type: "shown", source: SOURCE });

/** A model that holds something of every kind: a ready picture that was opened and faded in, and one waiting to fade. */
const busy = (): ImagesModel =>
  after(
    shown(),
    { type: "requested", reference: FIRST },
    { type: "settled", generation: 1, key: imageKey(FIRST), state: READY },
    { type: "toggled", reference: FIRST },
    { type: "drawn", reference: FIRST },
    { type: "faded", generation: 1 },
    { type: "drawn", reference: SECOND },
  );

/** A step that asks nothing and gives back the very model it was given, so nothing is drawn for it. */
function assertUnmoved(model: ImagesModel, msg: ImagesMsg): void {
  const [next, commands] = step(model, msg);
  assert.equal(next, model);
  assert.deepEqual(commands, []);
}

describe("the source whose pictures are shown", () => {
  it("is taken with the first generation and asks once to clean the cache", () => {
    const [model, commands] = step(initialImages, { type: "shown", source: SOURCE });
    assert.equal(model.source, SOURCE);
    assert.equal(model.generation, 1);
    assert.deepEqual(commands, [{ type: "images.cleanCache" }]);
  });

  it("changes nothing when the same object is shown again", () => {
    assertUnmoved(busy(), { type: "shown", source: SOURCE });
  });

  it("starts again for another object with equal fields, and asks for no second cleaning", () => {
    const another = sourceOf();
    const before = busy();
    assert.equal(before.fading, true);

    const [model, commands] = step(before, { type: "shown", source: another });

    assert.equal(model.source, another);
    assert.equal(model.generation, 2);
    assert.deepEqual([...model.states], []);
    assert.deepEqual([...model.open], []);
    assert.deepEqual([...model.appearing], []);
    assert.deepEqual([...model.appeared], []);
    assert.equal(model.fading, false);
    assert.deepEqual(commands, []);
  });
});

describe("a picture asked for", () => {
  it("is loading and asks for one fetch", () => {
    const [model, commands] = step(shown(), { type: "requested", reference: FIRST });
    assert.deepEqual(model.states.get(imageKey(FIRST)), { kind: "loading" });
    assert.deepEqual(commands, [{ type: "images.fetch", generation: 1, reference: FIRST }]);
  });

  it("is not fetched again, whatever it came to", () => {
    const requested = after(shown(), { type: "requested", reference: FIRST });
    assertUnmoved(requested, { type: "requested", reference: FIRST });
    const failed = after(requested, { type: "settled", generation: 1, key: imageKey(FIRST), state: FAILED });
    assertUnmoved(failed, { type: "requested", reference: FIRST });
  });
});

describe("a picture that settled", () => {
  const requested = (): ImagesModel => after(shown(), { type: "requested", reference: FIRST });

  it("takes its state when it is of the current generation", () => {
    const [model, commands] = step(requested(), {
      type: "settled",
      generation: 1,
      key: imageKey(FIRST),
      state: READY,
    });
    assert.deepEqual(model.states.get(imageKey(FIRST)), READY);
    assert.deepEqual(commands, []);
  });

  it("changes nothing when it is of an older generation", () => {
    const next = after(requested(), { type: "shown", source: sourceOf() }, { type: "requested", reference: FIRST });
    assertUnmoved(next, { type: "settled", generation: 1, key: imageKey(FIRST), state: READY });
  });

  const sized: ImageState = { kind: "ready", path: "cache/chat-images/a.png", size: { width: 4, height: 2 } };
  const settledAs = (state: ImageState): ImagesMsg => ({
    type: "settled",
    generation: 1,
    key: imageKey(FIRST),
    state,
  });

  it("changes nothing when it says what the model already holds, in another object", () => {
    assertUnmoved(requested(), settledAs({ kind: "loading" }));
    assertUnmoved(after(requested(), settledAs(READY)), settledAs({ ...READY }));
    assertUnmoved(after(requested(), settledAs(sized)), settledAs({ ...sized, size: { width: 4, height: 2 } }));
    assertUnmoved(after(requested(), settledAs(FAILED)), settledAs({ ...FAILED }));
  });

  it("takes a state that differs from the held one only by its reason, its path or its size", () => {
    const differing: [ImageState, ImageState][] = [
      [FAILED, { kind: "failed", reason: "another" }],
      [READY, { kind: "ready", path: "cache/chat-images/b.png", size: undefined }],
      [sized, { ...sized, size: { width: 4, height: 3 } }],
      [sized, { ...sized, size: { width: 5, height: 2 } }],
      [sized, READY],
      [READY, sized],
    ];
    for (const [held, told] of differing) {
      const [model] = step(after(requested(), settledAs(held)), settledAs(told));
      assert.deepEqual(model.states.get(imageKey(FIRST)), told);
    }
  });
});

describe("the pictures a frame shows", () => {
  const framed = (source: ImageSource, ...references: ImageReference[]): ImagesMsg => ({
    type: "framed",
    source,
    references,
  });

  it("are each asked for once, in the order shown, one listed twice included", () => {
    const [model, commands] = step(shown(), framed(SOURCE, FIRST, SECOND, FIRST));
    assert.deepEqual([...model.states.keys()], [imageKey(FIRST), imageKey(SECOND)]);
    assert.deepEqual(commands, [
      { type: "images.fetch", generation: 1, reference: FIRST },
      { type: "images.fetch", generation: 1, reference: SECOND },
    ]);
    assert.deepEqual([...model.appearing], []);
    assertUnmoved(model, framed(SOURCE, FIRST, SECOND));
  });

  it("are marked drawn once ready, which asks for one fade", () => {
    const fetched = after(
      shown(),
      framed(SOURCE, FIRST, SECOND),
      { type: "settled", generation: 1, key: imageKey(FIRST), state: READY },
      { type: "settled", generation: 1, key: imageKey(SECOND), state: FAILED },
    );
    const [model, commands] = step(fetched, framed(SOURCE, FIRST, SECOND));
    assert.deepEqual([...model.appearing], [imageKey(FIRST)]);
    assert.deepEqual(commands, [{ type: "images.fade", generation: 1 }]);
    assertUnmoved(model, framed(SOURCE, FIRST, SECOND));
  });

  it("of another source start over, and ask for their pictures after the cleaning of the first source", () => {
    const [first, cleaning] = step(initialImages, framed(SOURCE, FIRST));
    assert.equal(first.generation, 1);
    assert.deepEqual(cleaning, [
      { type: "images.cleanCache" },
      { type: "images.fetch", generation: 1, reference: FIRST },
    ]);

    const another = sourceOf();
    const before = busy();
    const [model, commands] = step(before, framed(another, FIRST));
    assert.equal(model.source, another);
    assert.equal(model.generation, 2);
    assert.deepEqual([...model.states], [[imageKey(FIRST), { kind: "loading" }]]);
    assert.deepEqual([...model.open], []);
    assert.deepEqual([...model.appeared], []);
    assert.equal(model.fading, false);
    assert.deepEqual(commands, [{ type: "images.fetch", generation: 2, reference: FIRST }]);
  });

  it("of a source with no picture still take that source", () => {
    const [model, commands] = step(shown(), framed(sourceOf()));
    assert.equal(model.generation, 2);
    assert.deepEqual(commands, []);
  });
});

describe("a picture tried again", () => {
  const settled = (state: ImageState): ImagesModel =>
    after(
      shown(),
      { type: "requested", reference: FIRST },
      { type: "settled", generation: 1, key: imageKey(FIRST), state },
    );

  it("is loading again and asks for one retry when it had failed", () => {
    const [model, commands] = step(settled(FAILED), { type: "retry", reference: FIRST });
    assert.deepEqual(model.states.get(imageKey(FIRST)), { kind: "loading" });
    assert.deepEqual(commands, [{ type: "images.retry", generation: 1, reference: FIRST }]);
  });

  it("changes nothing while it is loading or ready", () => {
    assertUnmoved(after(shown(), { type: "requested", reference: FIRST }), { type: "retry", reference: FIRST });
    assertUnmoved(settled(READY), { type: "retry", reference: FIRST });
  });
});

describe("a picture pressed", () => {
  it("is opened, and closed again by a second press", () => {
    const [open, commands] = step(shown(), { type: "toggled", reference: FIRST });
    assert.deepEqual([...open.open], [imageKey(FIRST)]);
    assert.deepEqual(commands, []);
    const [closed] = step(open, { type: "toggled", reference: FIRST });
    assert.deepEqual([...closed.open], []);
  });
});

describe("the fade of a picture drawn for the first time", () => {
  it("is waited for, and asked for once, when none is pending", () => {
    const [model, commands] = step(shown(), { type: "drawn", reference: FIRST });
    assert.deepEqual([...model.appearing], [imageKey(FIRST)]);
    assert.equal(model.fading, true);
    assert.deepEqual(commands, [{ type: "images.fade", generation: 1 }]);
  });

  it("serves a second picture drawn before it fires, with no second ask", () => {
    const one = after(shown(), { type: "drawn", reference: FIRST });
    const [model, commands] = step(one, { type: "drawn", reference: SECOND });
    assert.deepEqual([...model.appearing], [imageKey(FIRST), imageKey(SECOND)]);
    assert.deepEqual(commands, []);
    assertUnmoved(model, { type: "drawn", reference: FIRST });
  });

  it("moves every picture waiting to the faded ones when it fires", () => {
    const two = after(shown(), { type: "drawn", reference: FIRST }, { type: "drawn", reference: SECOND });
    const [model, commands] = step(two, { type: "faded", generation: 1 });
    assert.deepEqual([...model.appeared], [imageKey(FIRST), imageKey(SECOND)]);
    assert.deepEqual([...model.appearing], []);
    assert.equal(model.fading, false);
    assert.deepEqual(commands, []);
  });

  it("changes nothing when it fires with none waiting, or when a faded picture is drawn again", () => {
    assertUnmoved(shown(), { type: "faded", generation: 1 });
    const faded = after(shown(), { type: "drawn", reference: FIRST }, { type: "faded", generation: 1 });
    assertUnmoved(faded, { type: "drawn", reference: FIRST });
  });

  it("of another source is asked for again, and the wait of the source left changes nothing", () => {
    const left = after(shown(), { type: "drawn", reference: FIRST }, { type: "shown", source: sourceOf() });
    const [model, commands] = step(left, { type: "drawn", reference: SECOND });
    assert.deepEqual(commands, [{ type: "images.fade", generation: 2 }]);
    assertUnmoved(model, { type: "faded", generation: 1 });
    const [done] = step(model, { type: "faded", generation: 2 });
    assert.deepEqual([...done.appeared], [imageKey(SECOND)]);
    assert.equal(done.fading, false);
  });
});
