import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { isImage, previewName, splitFrontmatter, splitMermaid } from "../../src/editor/preview.ts";

describe("isImage", () => {
  const cases: [string, boolean][] = [
    ["/r/a.png", true],
    ["/r/Photo.JPEG", true],
    ["/r/logo.svg", true],
    ["/r/x.webp", true],
    ["/r/x.png.txt", false],
    ["/r/.png", false],
    ["/r/png", false],
    ["", false],
    ["/r/a.md", false],
  ];
  for (const [path, expected] of cases)
    it(`${JSON.stringify(path)} is ${expected ? "" : "not "}an image`, () => assert.equal(isImage(path), expected));
});

describe("previewName", () => {
  const shape = /^editor-preview\/[0-9a-z]+\.[a-z]+$/;

  it("gives the same path the same name", () => assert.equal(previewName("/r/a.png"), previewName("/r/a.png")));

  it("gives different paths different names", () => assert.notEqual(previewName("/r/a.png"), previewName("/s/a.png")));

  it("gives one path on different machines different names, and keeps a local path's name", () => {
    const names = [previewName("/r/a.png"), previewName("/r/a.png", "box"), previewName("/r/a.png", "vps")];
    assert.equal(new Set(names).size, 3);
    assert.equal(previewName("/r/a.png", null), previewName("/r/a.png"));
    assert.equal(previewName("/r/a.png", "box"), previewName("/r/a.png", "box"));
    assert.ok(names.every((name) => name.endsWith(".png")));
  });

  it("lowercases the source extension", () => assert.ok(previewName("/r/A.PNG").endsWith(".png")));

  it("names the copy img when the extension holds anything but letters and digits", () => {
    assert.ok(previewName("/r/x.a b").endsWith(".img"));
    assert.ok(previewName("/r/x.p\0g").endsWith(".img"));
  });

  for (const path of [
    "/r/x.a b",
    "/r/../../etc/x.png",
    "/r/my pic.png",
    "/r/line\nbreak.gif",
    "/r/fotó-ção.jpg",
    `/${"a".repeat(4000)}.png`,
  ])
    it(`keeps the name inside the preview folder for ${JSON.stringify(path.slice(0, 30))}`, () =>
      assert.match(previewName(path), shape));
});

describe("frontmatter split", () => {
  const split = (text: string) => splitFrontmatter(text);

  it("splits a leading frontmatter block from the body", () =>
    assert.deepEqual(split("---\ntype: View\ntitle: Crates\n---\n# Crates\n"), {
      frontmatter: ["type: View", "title: Crates"],
      body: "# Crates\n",
    }));

  it("drops the carriage returns of CRLF line ends from the lines", () =>
    assert.deepEqual(split("---\r\ntype: View\r\n---\r\n# A\r\n"), { frontmatter: ["type: View"], body: "# A\r\n" }));

  it("accepts a leading byte order mark before the opening fence", () =>
    assert.deepEqual(split("\uFEFF---\na: 1\n---\nx"), { frontmatter: ["a: 1"], body: "x" }));

  it("accepts trailing spaces on the fences", () =>
    assert.deepEqual(split("---  \na: 1\n---\t\nx"), { frontmatter: ["a: 1"], body: "x" }));

  it("reads an empty block as no lines", () => assert.deepEqual(split("---\n---\nx"), { frontmatter: [], body: "x" }));

  for (const text of ["# T\n---\na\n---\n", "\n---\na: 1\n---\nx", "", "plain"])
    it(`finds no frontmatter when line 1 is not a fence: ${JSON.stringify(text)}`, () =>
      assert.deepEqual(split(text), { frontmatter: undefined, body: text }));

  it("finds no frontmatter when the opening fence is never closed", () =>
    assert.deepEqual(split("---\na: 1\nb: 2\n"), { frontmatter: undefined, body: "---\na: 1\nb: 2\n" }));

  it("keeps a later rule in the body", () =>
    assert.deepEqual(split("---\na: 1\n---\ntext\n\n---\n\nmore\n"), {
      frontmatter: ["a: 1"],
      body: "text\n\n---\n\nmore\n",
    }));

  for (const open of ["----", "--- x"])
    it(`does not take ${JSON.stringify(open)} on line 1 as a fence`, () => {
      const text = `${open}\na: 1\n---\nx`;
      assert.deepEqual(split(text), { frontmatter: undefined, body: text });
    });

  it("does not close the block with three dots", () => {
    const text = "---\na: 1\n...\nx";
    assert.deepEqual(split(text), { frontmatter: undefined, body: text });
  });

  it("keeps everything after the closing fence's newline exactly", () =>
    assert.deepEqual(split("---\na: 1\n---\n\n  indented\n\n"), { frontmatter: ["a: 1"], body: "\n  indented\n\n" }));

  it("gives an empty body when the text ends at the closing fence", () =>
    assert.deepEqual(split("---\na: 1\n---"), { frontmatter: ["a: 1"], body: "" }));
});

describe("mermaid segments", () => {
  const text = (t: string) => ({ kind: "text", text: t });
  const diagram = (source: string) => ({ kind: "mermaid", source });

  it("keeps a body without a fence as one text segment", () =>
    assert.deepEqual(splitMermaid("a\nb\n"), [text("a\nb\n")]));

  it("returns nothing for an empty body", () => assert.deepEqual(splitMermaid(""), []));

  it("splits text, a diagram and text", () =>
    assert.deepEqual(splitMermaid("a\n```mermaid\ngraph TD\nA-->B\n```\nb\n"), [
      text("a\n"),
      diagram("graph TD\nA-->B\n"),
      text("b\n"),
    ]));

  it("splits two diagrams with text between into three segments in order", () =>
    assert.deepEqual(splitMermaid("```mermaid\nA\n```\nmid\n```mermaid\nB\n```\n"), [
      diagram("A\n"),
      text("mid\n"),
      diagram("B\n"),
    ]));

  it("splits two diagrams with text around them into five segments in order", () =>
    assert.deepEqual(splitMermaid("x\n```mermaid\nA\n```\nmid\n```mermaid\nB\n```\ny\n"), [
      text("x\n"),
      diagram("A\n"),
      text("mid\n"),
      diagram("B\n"),
      text("y\n"),
    ]));

  it("counts a fence with trailing spaces or another letter case", () => {
    assert.deepEqual(splitMermaid("```mermaid  \nA\n```\n"), [diagram("A\n")]);
    assert.deepEqual(splitMermaid("```Mermaid\nA\n```\n"), [diagram("A\n")]);
  });

  it("counts a tilde fence closed by a tilde fence", () => {
    assert.deepEqual(splitMermaid("~~~mermaid\nA\n~~~\nz\n"), [diagram("A\n"), text("z\n")]);
    assert.deepEqual(splitMermaid("~~~mermaid\nA\n```\n~~~\n"), [diagram("A\n```\n")]);
  });

  it("closes a four-backtick fence only with four or more", () =>
    assert.deepEqual(splitMermaid("````mermaid\nA\n```\nB\n`````\n"), [diagram("A\n```\nB\n")]));

  it("leaves an unclosed diagram fence as text", () =>
    assert.deepEqual(splitMermaid("a\n```mermaid\nA\nb\n"), [text("a\n```mermaid\nA\nb\n")]));

  it("leaves another language's block as text", () =>
    assert.deepEqual(splitMermaid("```js\nx\n```\n"), [text("```js\nx\n```\n")]));

  it("leaves a diagram fence inside an outer code block as text", () => {
    const body = "````markdown\n```mermaid\nA\n```\n````\nafter\n";
    assert.deepEqual(splitMermaid(body), [text(body)]);
  });

  it("splits CRLF lines and drops the carriage return from the diagram", () =>
    assert.deepEqual(splitMermaid("a\r\n```mermaid\r\nA\r\nB\r\n```\r\nb\r\n"), [
      text("a\r\n"),
      diagram("A\nB\n"),
      text("b\r\n"),
    ]));

  it("keeps a diagram without lines", () => assert.deepEqual(splitMermaid("```mermaid\n```\n"), [diagram("")]));
});
