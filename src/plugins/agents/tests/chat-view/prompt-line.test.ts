import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { promptLine, type PromptRun } from "../../src/chat-view/prompt-line.ts";

// The line in the input card's bottom row, in the look of a shell prompt: which parts show for what is known, and the
// theme color each is drawn in. Each part is a word of runs; the runs of a word touch, the words are spaced apart.

const ARROW = { text: "➜", color: "ansi10" };
const flat = (line: PromptRun[][]): PromptRun[] => line.flat();

describe("what the prompt line shows", () => {
  it("shows the arrow, the folder, the branch in its brackets and the email, each in its theme color, when all are known", () => {
    const line = promptLine({ folder: "/home/me/work/herdr", branch: "main", email: "me@example.com" });
    assert.deepEqual(line, [
      [ARROW],
      [{ text: "herdr", color: "ansi6" }],
      [
        { text: "git:(", color: "ansi12" },
        { text: "main", color: "ansi1" },
        { text: ")", color: "ansi12" },
      ],
      [{ text: "me@example.com", color: "muted" }],
    ]);
  });

  it("shows the root folder as a slash", () => {
    assert.deepEqual(flat(promptLine({ folder: "/", branch: null, email: undefined })), [
      ARROW,
      { text: "/", color: "ansi6" },
    ]);
  });

  it("shows the last segment of a folder that ends in a slash", () => {
    const line = promptLine({ folder: "/home/me/work/herdr/", branch: null, email: undefined });
    assert.deepEqual(flat(line)[1], { text: "herdr", color: "ansi6" });
  });

  it("shows a folder that has no slash as it is", () => {
    assert.deepEqual(flat(promptLine({ folder: "herdr", branch: null, email: undefined }))[1], {
      text: "herdr",
      color: "ansi6",
    });
  });

  it("leaves the folder out and keeps the rest when no folder is known", () => {
    const texts = flat(promptLine({ folder: undefined, branch: "main", email: "me@example.com" })).map(
      (run) => run.text,
    );
    assert.deepEqual(texts, ["➜", "git:(", "main", ")", "me@example.com"]);
  });

  it("leaves the folder out when it is empty", () => {
    const texts = flat(promptLine({ folder: "", branch: "main", email: undefined })).map((run) => run.text);
    assert.deepEqual(texts, ["➜", "git:(", "main", ")"]);
  });

  it("leaves the git part out and keeps the rest when the folder is in no branch", () => {
    const texts = flat(promptLine({ folder: "/home/me/work/herdr", branch: null, email: "me@example.com" })).map(
      (run) => run.text,
    );
    assert.deepEqual(texts, ["➜", "herdr", "me@example.com"]);
  });

  it("leaves the email out and keeps the rest when none is known", () => {
    const texts = flat(promptLine({ folder: "/home/me/work/herdr", branch: "main", email: undefined })).map(
      (run) => run.text,
    );
    assert.deepEqual(texts, ["➜", "herdr", "git:(", "main", ")"]);
  });

  it("leaves the email out when it is empty", () => {
    const texts = flat(promptLine({ folder: "/work", branch: null, email: "" })).map((run) => run.text);
    assert.deepEqual(texts, ["➜", "work"]);
  });

  it("shows only the arrow when nothing is known", () => {
    assert.deepEqual(promptLine({ folder: undefined, branch: null, email: undefined }), [[ARROW]]);
  });

  it("shows a branch with a slash whole", () => {
    const line = promptLine({ folder: "/work", branch: "docs/ek-x", email: undefined });
    assert.deepEqual(
      flat(line).filter((run) => run.color === "ansi1"),
      [{ text: "docs/ek-x", color: "ansi1" }],
    );
  });
});
