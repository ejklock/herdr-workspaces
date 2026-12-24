import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { readClaudeCodePrompt } from "#claude-code/prompt.ts";
import type { PromptReading } from "@herdr-ade/agent-port";

// Claude Code's prompt read off its screen. Every screen under fixtures/ is the text `hc read` printed for a Claude Code
// 2.1.351 in the Docker harness of `test/agents` (fake model server, Xvfb window): the empty prompt right after launch
// and after a turn, drafts typed in the window and with `hc keys`, the permission dialog, the folder-trust dialog and
// the theme picker. The tests after the captured cases change a captured screen in one place (the arrow replaced by
// `>`, the mark older Claude Code builds draw; spaces after the arrow; a line break after the draft) and say so.
// The gap after the arrow on a real screen is a no-break space.

const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), "fixtures");
const screen = (name: string): string => readFileSync(join(FIXTURES, name), "utf8");

/** A reading without its `box`, which only the tests that look at it compare; the rest compare what the reading says. */
type Boxless =
  | { kind: "empty" }
  | { kind: "draft"; text: string; appendable: boolean; mayBeSuggestion: boolean }
  | { kind: "sub-agent"; name: string }
  | { kind: "unknown" };
const withoutBox = (reading: PromptReading): Boxless => {
  if (reading.kind === "unknown") return reading;
  const { box: _box, ...rest } = reading;
  return rest;
};
const readAs = (text: string): Boxless => withoutBox(readClaudeCodePrompt(text));
const read = (name: string): Boxless => readAs(screen(name));
/** The exact value of the box a reading carries; undefined when the reading cannot tell. */
const boxOf = (text: string): string | undefined => {
  const reading = readClaudeCodePrompt(text);
  return reading.kind === "unknown" ? undefined : reading.box;
};

const EMPTY: Boxless = { kind: "empty" };
const UNKNOWN: Boxless = { kind: "unknown" };
/**
 * A draft; `appendable` is false for a mode that reads the start of the line, where more text changes what is submitted,
 * and `mayBeSuggestion` is false for a box whose text is not confined to its first row.
 */
const draft = (text: string, appendable = true, mayBeSuggestion = true): Boxless => ({
  kind: "draft",
  text,
  appendable,
  mayBeSuggestion,
});

describe("Claude Code's prompt read off a captured screen", () => {
  const cases: { title: string; file: string; reading: Boxless }[] = [
    { title: "an empty prompt under the welcome banner is empty", file: "welcome.txt", reading: EMPTY },
    { title: "an empty prompt after launch is empty", file: "empty.txt", reading: EMPTY },
    {
      title: "an empty prompt under a finished turn whose message line starts with the arrow is empty",
      file: "history-empty.txt",
      reading: EMPTY,
    },
    { title: "an empty prompt while the agent works is empty", file: "working-empty.txt", reading: EMPTY },
    { title: "one typed word is a draft of that word", file: "draft-one-line.txt", reading: draft("hello") },
    {
      title: "a two-line draft holds both lines",
      file: "draft-two-lines.txt",
      reading: draft("hello\nsecond line", true, false),
    },
    {
      title: "a three-line draft holds all three lines",
      file: "draft-three-lines.txt",
      reading: draft("hello\nsecond line\nthird", true, false),
    },
    {
      title: "a draft longer than the line holds the wrapped lines",
      file: "draft-wrapped.txt",
      reading: draft(
        "x the quick brown fox jumps over the lazy dog the quick brown fox jumps over the lazy dog the quick brown fox jumps over the lazy dog\nthe quick brown fox jumps over the lazy dog",
        true,
        false,
      ),
    },
    {
      title: "a draft under a finished turn reads only the box, not the arrow line of the earlier message",
      file: "history-draft.txt",
      reading: draft("hi"),
    },
    { title: "a draft typed while the agent works is a draft", file: "working-draft.txt", reading: draft("wip") },
    {
      title: "a draft with the command menu open above the box reads only the box",
      file: "draft-slash-menu.txt",
      reading: draft("/he", false, true),
    },
    { title: "a shell-mode draft keeps its bang", file: "draft-shell-command.txt", reading: draft("! ls", false) },
    {
      title: "shell mode with nothing typed after the bang is a draft of the bang",
      file: "shell-mode-empty.txt",
      reading: draft("!", false),
    },
    { title: "a permission dialog is unknown", file: "permission-dialog.txt", reading: UNKNOWN },
    { title: "the folder-trust dialog is unknown", file: "trust-dialog.txt", reading: UNKNOWN },
    { title: "the theme picker, which replaces the box, is unknown", file: "theme-overlay.txt", reading: UNKNOWN },
  ];
  for (const { title, file, reading } of cases) {
    it(title, () => {
      assert.deepEqual(read(file), reading);
    });
  }

  it("reads an arrow drawn as > the same way", () => {
    assert.deepEqual(readAs(screen("empty.txt").replace("❯", ">")), EMPTY);
    assert.deepEqual(readAs(screen("draft-two-lines.txt").replace("❯", ">")), draft("hello\nsecond line", true, false));
  });

  it("marks a draft that starts with a slash as one that more text would change, however many lines it has", () => {
    assert.deepEqual(
      readAs(screen("draft-two-lines.txt").replace("hello", "/hello")),
      draft("/hello\nsecond line", false, false),
    );
  });

  it("marks a draft with a slash after its first character, or a bang that is not the mark, as one more text can follow", () => {
    assert.deepEqual(readAs(screen("draft-one-line.txt").replace("hello", "a/b")), draft("a/b"));
    assert.deepEqual(
      readAs(screen("draft-two-lines.txt").replace("second line", "! ls")),
      draft("hello\n! ls", true, false),
    );
  });

  describe("whether the box could be a suggestion the agent drew", () => {
    it("could be one when the text is on the first row alone, whatever follows it as blank rows", () => {
      assert.deepEqual(readAs(screen("draft-one-line.txt")), draft("hello", true, true));
      assert.deepEqual(readAs(screen("draft-trailing-empty-line.txt")), draft("hello", true, true));
    });

    it("is never one when the text spans two rows or more", () => {
      assert.deepEqual(readAs(screen("draft-two-lines.txt")), draft("hello\nsecond line", true, false));
      assert.deepEqual(readAs(screen("draft-three-lines.txt")), draft("hello\nsecond line\nthird", true, false));
    });

    it("is never one when the first row is empty and a later row holds text", () => {
      const reading = readAs(screen("draft-two-lines.txt").replace(/❯\shello/, "❯\u00a0"));
      assert.deepEqual(reading, draft("\nsecond line", true, false));
    });

    it("leaves a box whose first row is empty and later rows are blank as empty", () => {
      assert.deepEqual(readAs(screen("empty.txt").replace(/(❯\s*\n)/, "$1\n\n")), EMPTY);
    });

    it("follows the same rows rule for a draft that more text would change", () => {
      assert.deepEqual(readAs(screen("draft-slash-menu.txt")), draft("/he", false, true));
      assert.deepEqual(readAs(screen("draft-shell-command.txt")), draft("! ls", false, true));
      assert.deepEqual(
        readAs(screen("draft-two-lines.txt").replace(/❯\shello/, "!")),
        draft("!\nsecond line", false, false),
      );
    });
  });

  describe("the hint Claude Code draws in an empty prompt while messages wait in its queue", () => {
    // `queue-hint.txt` and `queue-hint-cut.txt` are the screens `hc read` gave of a Claude Code 2.1.357 with a queued
    // message, 40 and 28 columns wide. The longer hint is the other wording in that build, put in a captured empty prompt.
    const hinted = (text: string): string => screen("working-empty.txt").replace(/❯\s*\n/, `❯\u00a0${text}\n`);

    it("is an empty prompt, whose box still tells it from one with no hint", () => {
      for (const hint of [
        "Press up to edit queued messages",
        "Press up to edit queued messages, Enter to send them now",
      ]) {
        assert.deepEqual(readAs(hinted(hint)), EMPTY);
        assert.notEqual(boxOf(hinted(hint)), boxOf(screen("working-empty.txt")));
      }
    });

    it("is an empty prompt on the captured screens, whole and cut by a narrow terminal", () => {
      assert.match(screen("queue-hint.txt"), /❯\sPress up to edit queued messages\n/);
      assert.deepEqual(readAs(screen("queue-hint.txt")), EMPTY);
      assert.match(screen("queue-hint-cut.txt"), /❯\sPress up to edit queued m…\n/);
      assert.deepEqual(readAs(screen("queue-hint-cut.txt")), EMPTY);
      assert.deepEqual(readAs(hinted("Press up to edit queued messages, Enter to…")), EMPTY);
    });

    it("is a draft once a person's text is around it or part of it is gone", () => {
      for (const text of [
        "Press up to edit queued messages please",
        "why does it say Press up to edit queued messages",
        "Press up to edit",
        "Press up to edit your notes…",
        "…",
      ]) {
        assert.deepEqual(readAs(hinted(text)), draft(text));
      }
    });

    it("is a draft in shell mode, where Claude Code draws no hint", () => {
      const shell = hinted("Press up to edit queued messages").replace("❯\u00a0Press", "!\u00a0Press");
      assert.deepEqual(readAs(shell), draft("! Press up to edit queued messages", false));
    });
  });

  describe("the text Claude Code draws in an empty prompt that its words do not tell from a draft", () => {
    it("is a draft that may be a suggestion, on the captured screens", () => {
      assert.deepEqual(read("hint-suggestion.txt"), draft("run the tests"));
      assert.deepEqual(read("hint-example.txt"), draft('Try "write a test for beta.ts"'));
    });
  });

  describe("the prompt of a terminal open on a sub-agent", () => {
    const opened = (text: string): string => screen("working-empty.txt").replace(/❯\s*\n/, `❯\u00a0${text}\n`);

    it("names the sub-agent, on the captured screen and with a name that holds spaces or is cut", () => {
      assert.deepEqual(read("open-on-sub-agent.txt"), { kind: "sub-agent", name: "general-purpose" });
      assert.deepEqual(readAs(opened("Message @code reviewer…")), { kind: "sub-agent", name: "code reviewer" });
      assert.deepEqual(readAs(opened("Message @general-p…")), { kind: "sub-agent", name: "general-p" });
    });

    it("is a draft once a person's text is there instead", () => {
      for (const text of ["Message @general-purpose", "Message @…", "Message bob…", "please Message @general-purpose…"])
        assert.deepEqual(readAs(opened(text)), draft(text));
      assert.deepEqual(readAs(opened("Message @bob…\n  and more")), draft("Message @bob…\nand more", true, false));
    });
  });

  it("treats a prompt line of spaces as empty", () => {
    assert.deepEqual(readAs(screen("empty.txt").replace(/❯\s*\n/, "❯    \n")), EMPTY);
  });

  it("leaves out the line breaks after the last typed character", () => {
    assert.deepEqual(readAs(screen("draft-one-line.txt").replace(/(❯\shello)\n/, "$1\n\n")), draft("hello"));
  });

  it("cannot tell on an empty screen, on text with no box and on a box missing its lower edge", () => {
    assert.deepEqual(readAs(""), UNKNOWN);
    assert.deepEqual(readAs("just some output\nnothing more\n"), UNKNOWN);
    const lines = screen("draft-one-line.txt").split("\n");
    const lower =
      lines.map((line, index) => (line.startsWith("─") ? index : -1)).filter((index) => index >= 0)[1] ?? -1;
    assert.deepEqual(readAs(lines.filter((_line, index) => index !== lower).join("\n")), UNKNOWN);
  });

  describe("the exact value of the box", () => {
    it("is the same for two screens that draw the same box, whatever is drawn around it", () => {
      const first = screen("draft-one-line.txt");
      assert.notEqual(boxOf(first), undefined);
      assert.equal(boxOf(first), boxOf(first));
      assert.equal(boxOf(first.replace("auto mode on", "plan mode on")), boxOf(first));
      assert.equal(boxOf(`earlier output\n${first}`), boxOf(first));
    });

    it("tells a draft from the same draft with an empty row after it, though their texts are alike", () => {
      const plain = readClaudeCodePrompt(screen("draft-one-line.txt"));
      const trailing = readClaudeCodePrompt(screen("draft-trailing-empty-line.txt"));
      assert.deepEqual(withoutBox(trailing), withoutBox(plain));
      assert.notEqual(boxOf(screen("draft-trailing-empty-line.txt")), boxOf(screen("draft-one-line.txt")));
    });

    it("tells the draft with an empty row after it from the box left once that row was deleted", () => {
      assert.deepEqual(read("draft-trailing-empty-line-cut.txt"), draft("hello"));
      assert.notEqual(
        boxOf(screen("draft-trailing-empty-line-cut.txt")),
        boxOf(screen("draft-trailing-empty-line.txt")),
      );
    });

    it("tells a draft from an empty box, and an empty box from the same box with a row more", () => {
      assert.notEqual(boxOf(screen("empty.txt")), boxOf(screen("draft-one-line.txt")));
      assert.notEqual(boxOf(screen("empty.txt")), boxOf(screen("empty.txt").replace(/(❯\s*\n)/, "$1\n")));
    });

    it("tells two drafts of the same text apart by their rows, and the box as drawn keeps the spaces", () => {
      assert.notEqual(
        boxOf(screen("draft-one-line.txt").replace("hello", "hello ")),
        boxOf(screen("draft-one-line.txt")),
      );
    });

    it("is not there when the reading cannot tell", () => {
      assert.equal(boxOf(screen("permission-dialog.txt")), undefined);
      assert.equal(boxOf(""), undefined);
    });
  });

  it("cannot tell when the first line of the box does not start with a prompt mark", () => {
    assert.deepEqual(readAs(screen("draft-one-line.txt").replace(/❯\shello/, "hello")), UNKNOWN);
  });
});
