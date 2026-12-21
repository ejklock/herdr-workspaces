import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { applyPick, rankCommands, rankFiles, triggerAt, type Trigger } from "../../src/chat-view/completions.ts";
import type { AgentCommand } from "@herdr-ade/agent-port/conversation.ts";

// The rules of the composer's completion: what a draft is completing at its caret, which items match it and in what
// order, and what text a pick puts back. Everything here is pure.

/** The trigger found in a draft written with `|` where the caret is; the marker is removed from the draft. */
const triggerIn = (marked: string): Trigger | undefined => {
  const caret = marked.indexOf("|");
  return triggerAt(marked.slice(0, caret) + marked.slice(caret + 1), caret);
};

const named = (...names: string[]): AgentCommand[] => names.map((name) => ({ name }));
const namesOf = (commands: readonly AgentCommand[]): string[] => commands.map((command) => command.name);

describe("what the draft is completing at the caret", () => {
  it("completes a command after a slash at the start of the draft", () => {
    assert.deepEqual(triggerIn("/com|"), { kind: "command", query: "com", start: 0, end: 4 });
  });

  it("completes a command after a slash that follows only blanks", () => {
    assert.deepEqual(triggerIn("  /com|"), { kind: "command", query: "com", start: 2, end: 6 });
    assert.deepEqual(triggerIn("\n\t/com|"), { kind: "command", query: "com", start: 2, end: 6 });
  });

  it("offers every command for a slash alone", () => {
    assert.deepEqual(triggerIn("/|"), { kind: "command", query: "", start: 0, end: 1 });
  });

  it("takes the query only up to the caret when the caret is inside the word", () => {
    assert.deepEqual(triggerIn("/co|mpact"), { kind: "command", query: "co", start: 0, end: 3 });
  });

  it("completes nothing for a slash that is not the first character of the draft", () => {
    assert.equal(triggerIn("hi /com|"), undefined);
    assert.equal(triggerIn("first line\n/com|"), undefined);
    assert.equal(triggerIn("path/to/fi|le"), undefined);
  });

  it("completes nothing once the caret is past the command's word", () => {
    assert.equal(triggerIn("/compact arg|"), undefined);
    assert.equal(triggerIn("/compact |"), undefined);
  });

  it("completes a file after an at sign at the start of the draft", () => {
    assert.deepEqual(triggerIn("@src/m|"), { kind: "file", query: "src/m", start: 0, end: 6 });
  });

  it("completes a file after an at sign that follows whitespace", () => {
    assert.deepEqual(triggerIn("see @src/m|"), { kind: "file", query: "src/m", start: 4, end: 10 });
    assert.deepEqual(triggerIn("line one\n@fi|"), { kind: "file", query: "fi", start: 9, end: 12 });
    assert.deepEqual(triggerIn("/review @sr|"), { kind: "file", query: "sr", start: 8, end: 11 });
  });

  it("offers every file for an at sign alone", () => {
    assert.deepEqual(triggerIn("@|"), { kind: "file", query: "", start: 0, end: 1 });
  });

  it("completes nothing for an at sign inside a word", () => {
    assert.equal(triggerIn("a@b|"), undefined);
    assert.equal(triggerIn("me@example.com|"), undefined);
  });

  it("completes nothing once the caret is past the file's word", () => {
    assert.equal(triggerIn("@src/main.ts |"), undefined);
  });

  it("completes nothing when the caret is before the trigger", () => {
    assert.equal(triggerIn("|/com"), undefined);
    assert.equal(triggerIn("|@src"), undefined);
    assert.equal(triggerIn("see |@src"), undefined);
    assert.equal(triggerIn("see| @src"), undefined);
  });

  it("completes nothing for a draft with neither trigger", () => {
    assert.equal(triggerIn("hello|"), undefined);
    assert.equal(triggerIn("|"), undefined);
  });

  it("counts offsets in UTF-16 units, as the text box does", () => {
    const draft = "😀 @src";
    assert.deepEqual(triggerAt(draft, draft.length), { kind: "file", query: "src", start: 3, end: 7 });
    const accented = "é😀@x";
    assert.equal(triggerAt(accented, accented.length), undefined);
    const afterEmoji = "😀 /c";
    assert.equal(triggerAt(afterEmoji, afterEmoji.length), undefined);
  });
});

describe("ranking commands", () => {
  it("puts a name prefix, then a word start, then a substring, then a subsequence", () => {
    const ranked = rankCommands(named("cmp-x", "recommend", "qa:compose", "compact", "unrelated"), "com");
    assert.deepEqual(namesOf(ranked), ["compact", "qa:compose", "recommend"]);
    assert.deepEqual(namesOf(rankCommands(named("xcmpact", "compact"), "cmp")), ["xcmpact", "compact"]);
  });

  it("starts a word after a colon, a dash or an underscore", () => {
    const ranked = rankCommands(named("prune", "qa_run", "qa-run", "qa:run"), "run");
    assert.deepEqual(namesOf(ranked), ["qa-run", "qa:run", "qa_run", "prune"]);
  });

  it("ignores case in the name and in the query", () => {
    assert.deepEqual(namesOf(rankCommands(named("Compact", "recOMMEND"), "COM")), ["Compact", "recOMMEND"]);
  });

  it("breaks a tie by the shorter name, then by the name", () => {
    assert.deepEqual(namesOf(rankCommands(named("cat", "cab", "ca", "cad"), "c")), ["ca", "cab", "cad", "cat"]);
  });

  it("leaves out a command the query does not match, even in order of letters", () => {
    assert.deepEqual(namesOf(rankCommands(named("compact", "clear"), "zzz")), []);
    assert.deepEqual(namesOf(rankCommands(named("compact"), "tcap")), []);
  });

  it("returns the commands with their descriptions and hints", () => {
    const command: AgentCommand = { name: "clear", description: "Start a new session", argumentHint: "[name]" };
    assert.deepEqual(rankCommands([command], "cl"), [command]);
  });

  it("lists every command, shortest name first, for an empty query", () => {
    assert.deepEqual(namesOf(rankCommands(named("compact", "ab", "clear"), "")), ["ab", "clear", "compact"]);
  });

  it("returns at most 50 commands", () => {
    const eighty = Array.from({ length: 80 }, (_, index) => `cmd-${String(index).padStart(2, "0")}`);
    const ranked = rankCommands(named(...eighty), "cmd");
    assert.equal(ranked.length, 50);
    assert.equal(ranked[0]?.name, "cmd-00");
    assert.equal(ranked[49]?.name, "cmd-49");
  });
});

describe("ranking files", () => {
  it("puts a basename prefix, then a basename substring, then a path substring, then a subsequence", () => {
    const ranked = rankFiles(["docs/m-a-i-n.md", "src/domain.ts", "README.md", "src/main.ts"], "main");
    assert.deepEqual(ranked, ["src/main.ts", "src/domain.ts", "docs/m-a-i-n.md"]);
  });

  it("matches a folder's name as a path substring", () => {
    assert.deepEqual(rankFiles(["util/index.ts", "src/util.ts", "other/file.ts"], "util"), [
      "src/util.ts",
      "util/index.ts",
    ]);
    assert.deepEqual(rankFiles(["src/main.ts", "lib/other.ts"], "src/m"), ["src/main.ts"]);
  });

  it("ignores case in the path and in the query", () => {
    assert.deepEqual(rankFiles(["src/Main.TS", "docs/readme.md"], "MAIN"), ["src/Main.TS"]);
  });

  it("breaks a tie by the shorter path, then by the path", () => {
    assert.deepEqual(rankFiles(["a/b/main.ts", "z/main.ts", "main.ts", "a/main.ts"], "main"), [
      "main.ts",
      "a/main.ts",
      "z/main.ts",
      "a/b/main.ts",
    ]);
  });

  it("leaves out a file the query does not match", () => {
    assert.deepEqual(rankFiles(["src/main.ts", "README.md"], "zzz"), []);
  });

  it("lists every file, shortest path first, for an empty query", () => {
    assert.deepEqual(rankFiles(["src/main.ts", "a.md", "b.md"], ""), ["a.md", "b.md", "src/main.ts"]);
  });

  it("leaves out a file whose path holds a quote or a line break, which no mention can name whole", () => {
    const paths = ['say "hi".ts', "odd\nname.ts", "odd\rname.ts", "main.ts", "a b/main.ts"];
    assert.deepEqual(rankFiles(paths, ""), ["main.ts", "a b/main.ts"]);
    assert.deepEqual(rankFiles(paths, "name"), []);
    assert.deepEqual(rankFiles(paths, "hi"), []);
  });

  it("returns at most 50 files", () => {
    const eighty = Array.from({ length: 80 }, (_, index) => `src/m${String(index).padStart(2, "0")}.ts`);
    const ranked = rankFiles(eighty, "m");
    assert.equal(ranked.length, 50);
    assert.equal(ranked[0], "src/m00.ts");
  });
});

describe("what a pick puts back", () => {
  it("replaces the trigger word up to the caret with the command and a space, keeping the rest, and puts the caret after the space", () => {
    const trigger = triggerIn("/com|x");
    assert.ok(trigger !== undefined);
    assert.deepEqual(applyPick("/comx", trigger, "compact"), { text: "/compact x", caret: 9 });
  });

  it("adds no space when the text after the caret already starts with one, and puts the caret after it", () => {
    const trigger = triggerIn("/com| rest");
    assert.ok(trigger !== undefined);
    assert.deepEqual(applyPick("/com rest", trigger, "compact"), { text: "/compact rest", caret: 9 });
    const fileTrigger = triggerIn("see @sr| now");
    assert.ok(fileTrigger !== undefined);
    assert.deepEqual(applyPick("see @sr now", fileTrigger, "src/a.ts"), { text: "see @src/a.ts now", caret: 14 });
  });

  it("adds no space and leaves the caret right after the word when a line break follows it", () => {
    for (const lineBreak of ["\n", "\r\n"]) {
      const trigger = triggerIn("/com|x");
      assert.ok(trigger !== undefined);
      assert.deepEqual(applyPick(`/com${lineBreak}x`, trigger, "compact"), { text: `/compact${lineBreak}x`, caret: 8 });
    }
  });

  it("adds a space at the end of the draft", () => {
    const trigger = triggerIn("/com|");
    assert.ok(trigger !== undefined);
    assert.deepEqual(applyPick("/com", trigger, "compact"), { text: "/compact ", caret: 9 });
  });

  it("adds no space when the text after the caret starts with a tab", () => {
    const trigger = triggerIn("/com|\tx");
    assert.ok(trigger !== undefined);
    assert.deepEqual(applyPick("/com\tx", trigger, "compact"), { text: "/compact\tx", caret: 9 });
  });

  it("puts a command in place of a slash alone", () => {
    const trigger = triggerIn("  /|");
    assert.ok(trigger !== undefined);
    assert.deepEqual(applyPick("  /", trigger, "clear"), { text: "  /clear ", caret: 9 });
  });

  it("replaces the file's word with the path and a space, keeping the text before it", () => {
    const trigger = triggerIn("see @src/m|");
    assert.ok(trigger !== undefined);
    assert.deepEqual(applyPick("see @src/m", trigger, "src/main.ts"), { text: "see @src/main.ts ", caret: 17 });
  });

  it("quotes a path that holds a space", () => {
    const trigger = triggerIn("@a|");
    assert.ok(trigger !== undefined);
    assert.deepEqual(applyPick("@a", trigger, "a b/c.ts"), { text: '@"a b/c.ts" ', caret: 12 });
  });

  it("counts the caret in UTF-16 units after an emoji", () => {
    const draft = "😀 @s";
    const trigger = triggerAt(draft, draft.length);
    assert.ok(trigger !== undefined);
    assert.deepEqual(applyPick(draft, trigger, "src/a.ts"), { text: "😀 @src/a.ts ", caret: 13 });
  });
});
