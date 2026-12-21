import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  addBlock,
  addText,
  addValue,
  diffLines,
  elidedOf,
  imageReferenceOf,
  linesOf,
  partOf,
  reviveInput,
  textItem,
  type Content,
} from "../../src/adapters/content-parts.ts";
import { isFields, isName, isWhole, nameOf, nameOrNull, timeOf } from "../../src/adapters/record-fields.ts";
import type { ElidedPart, ImageReference, TextPart } from "../../src/port/conversation.ts";

// How the parts every adapter shares are read from a transcript line: the checks on an unknown value, the references
// the follower's helper leaves in place of what it cut out, and the text joined around them.

const ELIDED = { elided: { line: 3, start: 10, end: 90, bytes: 80 } };
const ELIDED_PART: ElidedPart = { kind: "elided", line: 3, start: 10, end: 90, bytes: 80 };

describe("checking a value of an unknown shape", () => {
  it("takes a record and refuses null, a list and a scalar", () => {
    assert.deepEqual([{}, null, [], "x", 1].map(isFields), [true, false, false, false, false]);
  });

  it("takes a non-negative safe integer as a whole number", () => {
    assert.deepEqual([0, 7, -1, 1.5, Number.MAX_SAFE_INTEGER + 1, "3"].map(isWhole), [
      true,
      true,
      false,
      false,
      false,
      false,
    ]);
  });

  it("takes a string with a character as a name, as a value, as undefined and as null", () => {
    assert.deepEqual(["a", "", 1].map(isName), [true, false, false]);
    assert.deepEqual(["a", "", 1].map(nameOf), ["a", undefined, undefined]);
    assert.deepEqual(["a", "", 1].map(nameOrNull), ["a", null, null]);
  });

  it("reads a date text as milliseconds and anything else as null", () => {
    assert.equal(timeOf("2026-01-02T03:04:05.000Z"), Date.UTC(2026, 0, 2, 3, 4, 5));
    assert.deepEqual(["not a date", 5, undefined].map(timeOf), [null, null, null]);
  });
});

describe("reading what the helper left out", () => {
  it("reads a reference to a left-out string as a part and refuses an empty range", () => {
    assert.deepEqual(elidedOf(ELIDED), ELIDED_PART);
    assert.equal(elidedOf({ elided: { line: 3, start: 10, end: 10, bytes: 0 } }), undefined);
    assert.equal(elidedOf("text"), undefined);
  });

  it("reads a reference to an image with its media type and refuses one without", () => {
    const reference = { image: { line: 1, start: 5, end: 25, bytes: 20, media_type: "image/png" } };
    assert.deepEqual(imageReferenceOf(reference), {
      kind: "image",
      line: 1,
      start: 5,
      end: 25,
      mediaType: "image/png",
      bytes: 20,
    });
    assert.equal(imageReferenceOf({ image: { line: 1, start: 5, end: 25, bytes: 20 } }), undefined);
  });

  it("revives each left-out string of an input, however deep, and leaves the rest as it is", () => {
    const input = { command: ELIDED, nested: [{ text: ELIDED }, 4], plain: "x" };
    assert.deepEqual(reviveInput(input), { command: ELIDED_PART, nested: [{ text: ELIDED_PART }, 4], plain: "x" });
  });

  it("passes an input nested past the limit on as it is", () => {
    let input: unknown = ELIDED;
    for (let level = 0; level < 40; level += 1) input = { inner: input };
    let walked: unknown = reviveInput(input);
    for (let level = 0; level < 33; level += 1) walked = (walked as { inner: unknown }).inner;
    assert.deepEqual(walked, { inner: { inner: { inner: { inner: { inner: { inner: { inner: ELIDED } } } } } } });
  });
});

describe("joining the text of a body", () => {
  it("joins text to the run before it and adds nothing for an empty text", () => {
    const body: TextPart[] = [];
    addText(body, "a");
    addText(body, "");
    addText(body, "b");
    assert.deepEqual(body, [{ kind: "text", text: "ab" }]);
  });

  it("keeps a left-out part on its own between two texts", () => {
    const body: TextPart[] = [];
    addText(body, "a");
    addValue(body, ELIDED);
    addValue(body, "b");
    addValue(body, 7);
    assert.deepEqual(body, [{ kind: "text", text: "a" }, ELIDED_PART, { kind: "text", text: "b" }]);
  });

  it("starts a block's text on a new line when text came before and collects the image the harness reads", () => {
    const image: ImageReference = { kind: "image", line: 1, start: 0, end: 4, mediaType: "image/png", bytes: 4 };
    const content: Content = { body: [], images: [] };
    const imageOf = (block: unknown): ImageReference | undefined =>
      isFields(block) && block.type === "picture" ? image : undefined;
    addBlock(content, { type: "text", text: "first" }, imageOf);
    addBlock(content, { type: "picture" }, imageOf);
    addBlock(content, { type: "text", text: "second" }, imageOf);
    addBlock(content, { type: "other", text: "ignored" }, imageOf);
    assert.deepEqual(content, { body: [{ kind: "text", text: "first\nsecond" }], images: [image] });
  });

  it("makes an agent's text item of a block with text and none of a block without", () => {
    assert.deepEqual(textItem("a:0", { text: "hello" }), [
      { kind: "agent-text", id: "a:0", body: [{ kind: "text", text: "hello" }] },
    ]);
    assert.deepEqual(textItem("a:1", { text: "" }), []);
  });
});

describe("splitting a text into lines", () => {
  it("drops the line break that ends the last line and gives none for an empty text", () => {
    assert.deepEqual(linesOf("a\r\nb\n"), ["a", "b"]);
    assert.deepEqual(linesOf(""), []);
  });

  it("reads a string or a left-out part as a part and nothing else", () => {
    assert.deepEqual(partOf("x"), { kind: "text", text: "x" });
    assert.deepEqual(partOf(ELIDED_PART), ELIDED_PART);
    assert.equal(partOf(3), undefined);
  });

  it("gives a left-out part as one diff line and a text as one per line", () => {
    assert.deepEqual(diffLines("add", { kind: "text", text: "a\nb" }), [
      { op: "add", text: { kind: "text", text: "a" } },
      { op: "add", text: { kind: "text", text: "b" } },
    ]);
    assert.deepEqual(diffLines("remove", ELIDED_PART), [{ op: "remove", text: ELIDED_PART }]);
  });
});
