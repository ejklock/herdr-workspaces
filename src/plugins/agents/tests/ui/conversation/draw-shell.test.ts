// What a shell block draws of its command, on the recording stand-ins for the kit: every character as it ran, in as few
// runs as its colors need, and a run per word on a line that wraps.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { elementTree, type ElementNode } from "@herdr-ade/view-program/testing";
import { Palette, SHELL_TEXT } from "@herdr-ade/look";
import { Disclosure } from "#chat-view/rows.ts";

// Loaded once the stand-ins for the kit are registered, which a static import would come before.
const { commandBlock } = await import("#ui/conversation/view/draw-shell.ts");

const COLORS = {
  foreground: "#e6e6e6",
  background: "#101010",
  ansi10: "#22cc55",
  ansi12: "#7799ff",
  ansi14: "#33cccc",
};

type Run = { text: string; color: string };

const argOf = (node: ElementNode, name: string): unknown => node.calls.find((call) => call.name === name)?.args[0];

/** The runs of a wrapping line: a text in the line's own color, or one in a color of its own. */
const runsOf = (line: ElementNode): Run[] =>
  line.children.map((child) =>
    typeof child === "string"
      ? { text: child, color: String(argOf(line, "text_color")) }
      : { text: child.children.join(""), color: String(argOf(child, "text_color")) },
  );

/** The command's lines as drawn, each as its runs. */
function linesOf(command: string, column: number): Run[][] {
  const env = {
    palette: new Palette(COLORS),
    mono: "Menlo",
    column,
    disclosure: new Disclosure(),
    toggle: () => undefined,
  };
  const lines: ElementNode[] = [];
  const walk = (node: ElementNode | string): void => {
    if (typeof node === "string") return;
    if (node.calls.some((call) => call.name === "flex_wrap")) lines.push(node);
    else node.children.forEach(walk);
  };
  walk(elementTree(commandBlock(env, "block", command, undefined, 0)));
  for (const line of lines) assert.equal(argOf(line, "font_family"), "Menlo");
  return lines.map(runsOf);
}

describe("a command in its black block", () => {
  it("is drawn in one run per color when it fits, blanks with the run before them", () => {
    assert.deepEqual(
      linesOf("git log one two --oneline -5 | cat", 900).map((line) => line.map(({ text }) => text)),
      [["$ ", "git ", "log one two ", "--oneline -5 ", "| ", "cat"]],
    );
  });

  it("keeps each run's color, words in the block's text color", () => {
    const [line = []] = linesOf("git log --oneline", 900);
    assert.deepEqual(
      line.slice(1).map(({ color }) => color),
      ["#22cc55", SHELL_TEXT, "#33cccc"],
    );
  });

  it("keeps a run per word on a line too wide for the block, since it wraps between runs", () => {
    const [line = []] = linesOf("echo one two three four five six seven eight nine ten eleven", 200);
    assert.deepEqual(
      line.map(({ text }) => text.trim()),
      ["$", ..."echo one two three four five six seven eight nine ten eleven".split(" ")],
    );
  });

  it("keeps a run per word on a line of wide characters, whose length says less than it takes", () => {
    const [line = []] = linesOf("echo 日本語 日本語", 900);
    assert.deepEqual(
      line.map(({ text }) => text.trim()),
      ["$", "echo", "日本語", "日本語"],
    );
  });

  it("draws every character of the command", () => {
    const command = "cat <<'EOF' > out.txt\n  a  \"b\"\n\nEOF\nls   -la  # end";
    const drawn = linesOf(command, 900).map((line) => line.map(({ text }) => text).join(""));
    assert.deepEqual(
      drawn,
      command.split("\n").map((line, at) => (at === 0 ? `$ ${line}` : `  ${line}`)),
    );
  });
});
