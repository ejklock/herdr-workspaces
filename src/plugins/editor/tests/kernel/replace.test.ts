import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  ReplacePattern,
  applyReplacements,
  buildReplaceStringWithCasePreserved,
  createRegExp,
  resolveReplacement,
  type Replacement,
  type SearchQuery,
} from "../../src/kernel/replace.ts";

// The replace-pattern and preserve-case cases are ported from VS Code (MIT, Microsoft Corporation):
// src/vs/workbench/services/search/test/common/replace.test.ts and
// src/vs/editor/contrib/find/test/browser/replacePattern.test.ts at fce321f440ed16a9ba65a67c36f4102cdeb5902e.

const regex = (pattern: string): SearchQuery => ({ pattern, isRegExp: true });
const literal = (pattern: string): SearchQuery => ({ pattern, isRegExp: false });

describe("replace pattern", () => {
  it("parses the replace string of a regular expression search", () => {
    const testParse = (input: string, expected: string, expectedHasParameters: boolean) => {
      let actual = new ReplacePattern(input, regex("somepattern"));
      assert.equal(actual.pattern, expected);
      assert.equal(actual.hasParameters, expectedHasParameters);

      actual = new ReplacePattern("hello" + input + "hi", regex("sonepattern"));
      assert.equal(actual.pattern, "hello" + expected + "hi");
      assert.equal(actual.hasParameters, expectedHasParameters);
    };

    testParse("hello", "hello", false);
    testParse("\\thello", "\thello", false);
    testParse("\\nhello", "\nhello", false);
    testParse("\\\\thello", "\\thello", false);
    testParse("\\\\\\thello", "\\\thello", false);
    testParse("\\\\\\\\thello", "\\\\thello", false);
    testParse("hello\\", "hello\\", false);
    testParse("hello\\x", "hello\\x", false);
    testParse("hello\\0", "hello\\0", false);

    testParse("hello$1", "hello$1", true);
    testParse("hello$2", "hello$2", true);
    testParse("hello$12", "hello$12", true);
    testParse("hello$99", "hello$99", true);
    testParse("hello$99a", "hello$99a", true);
    testParse("hello$100", "hello$100", false);
    testParse("hello$100a", "hello$100a", false);
    testParse("hello$10a0", "hello$10a0", true);
    testParse("hello$$", "hello$$", false);
    testParse("hello$$0", "hello$$0", false);

    testParse("hello$0", "hello$&", true);
    testParse("hello$02", "hello$&2", true);

    testParse("hello$`", "hello$`", true);
    testParse("hello$'", "hello$'", true);
  });

  it("returns a literal replace string as is, with its backslashes and dollars", () => {
    const pattern = new ReplacePattern("a\\nb$1\\u$&", literal("bla"));
    assert.equal(pattern.hasParameters, false);
    assert.equal(pattern.getReplaceString("bla"), "a\\nb$1\\u$&");
  });

  it("keeps a typed $& literal in regular expression mode", () => {
    const pattern = new ReplacePattern("$&", regex("bla"));
    assert.equal(pattern.hasParameters, false);
    assert.equal(pattern.getReplaceString("bla"), "$&");
  });

  it("takes a given regular expression, made non-global, and parses only when asked", () => {
    assert.deepEqual(new ReplacePattern("hello", false, /abc/).regExp, /abc/);
    assert.deepEqual(new ReplacePattern("hello", false, /abc/g).regExp, /abc/);
    assert.equal(new ReplacePattern("hello$0", false, /abc/g).hasParameters, false);
    assert.equal(new ReplacePattern("hello$0", true, /abc/g).hasParameters, true);
  });

  it("builds the regular expression from match case and whole word", () => {
    assert.equal(new ReplacePattern("x", { pattern: "a.c" }).regExp.source, "a\\.c");
    assert.equal(new ReplacePattern("x", { pattern: "abc" }).regExp.flags, "iu");
    assert.equal(new ReplacePattern("x", { pattern: "abc", isCaseSensitive: true }).regExp.flags, "u");
    assert.equal(new ReplacePattern("x", { pattern: "abc", isWordMatch: true }).regExp.source, "\\babc\\b");
    assert.equal(new ReplacePattern("x", { pattern: "abc", isMultiline: true }).regExp.flags, "imu");
    assert.equal(createRegExp("a.c", true, { matchCase: true, global: true }).flags, "g");
    assert.equal(createRegExp("(a", false, {}).source, "\\(a");
    assert.throws(() => createRegExp("", true), /Cannot create regex from empty string/);
  });

  it("matches only on a word boundary with whole word, and honours match case", () => {
    const word = new ReplacePattern("X", { pattern: "cat", isWordMatch: true });
    assert.equal(word.getReplaceString("concat"), null);
    assert.equal(word.getReplaceString("a cat"), "X");
    const sensitive = new ReplacePattern("X", { pattern: "cat", isCaseSensitive: true });
    assert.equal(sensitive.getReplaceString("CAT"), null);
    assert.equal(new ReplacePattern("X", { pattern: "cat" }).getReplaceString("CAT"), "X");
  });

  it("returns the replace string when the text is a complete match", () => {
    let pattern = new ReplacePattern("hello", regex("bla"));
    assert.equal(pattern.getReplaceString("bla"), "hello");

    pattern = new ReplacePattern("hello", literal("bla"));
    assert.equal(pattern.getReplaceString("bla"), "hello");

    pattern = new ReplacePattern("hello", regex("(bla)"));
    assert.equal(pattern.getReplaceString("bla"), "hello");

    pattern = new ReplacePattern("hello$0", regex("(bla)"));
    assert.equal(pattern.getReplaceString("bla"), "hellobla");

    const requirePattern = "let\\s+(\\w+)\\s*=\\s*require\\s*\\(\\s*['\"]([\\w.\\-/]+)\\s*['\"]\\s*\\)\\s*";
    pattern = new ReplacePattern("import * as $1 from '$2';", regex(requirePattern));
    assert.equal(pattern.getReplaceString("let fs = require('fs')"), "import * as fs from 'fs';");
    assert.equal(pattern.getReplaceString("let something = require('fs')"), "import * as something from 'fs';");
    assert.equal(pattern.getReplaceString("let require('fs')"), null);

    pattern = new ReplacePattern("import * as $1 from '$1';", regex(requirePattern));
    assert.equal(pattern.getReplaceString("let something = require('fs')"), "import * as something from 'something';");

    pattern = new ReplacePattern("import * as $2 from '$1';", regex(requirePattern));
    assert.equal(pattern.getReplaceString("let something = require('fs')"), "import * as fs from 'something';");

    pattern = new ReplacePattern("import * as $0 from '$0';", regex(requirePattern));
    assert.equal(
      pattern.getReplaceString("let something = require('fs');"),
      "import * as let something = require('fs') from 'let something = require('fs')';",
    );

    pattern = new ReplacePattern("import * as $1 from '$2';", literal(requirePattern));
    assert.equal(pattern.getReplaceString("let fs = require('fs');"), null);

    pattern = new ReplacePattern("cat$1", regex("for(.*)"));
    assert.equal(pattern.getReplaceString("for ()"), "cat ()");
  });

  it("applies the case operations \\u \\l \\U \\L and chains them", () => {
    const pattern = new ReplacePattern("a\\u$1l\\u\\l\\U$2M$3n", regex("a(l)l(good)m(e)n"));
    assert.equal(pattern.getReplaceString("allgoodmen"), "aLlGoODMen");
  });

  it("applies one case operation to a group", () => {
    assert.equal(
      new ReplacePattern("\\u$1 \\U$2", regex("(hello) (world)")).getReplaceString("hello world"),
      "Hello WORLD",
    );
    assert.equal(
      new ReplacePattern("\\L$1 \\l$2", regex("(HELLO) (WORLD)")).getReplaceString("HELLO WORLD"),
      "hello wORLD",
    );
    assert.equal(new ReplacePattern("\\u\\L$1", regex("(HELLO)")).getReplaceString("HELLO"), "Hello");
  });

  it("does not take a backslash word for a case operation", () => {
    let pattern = new ReplacePattern("\\left $1", regex("(pattern)"));
    assert.equal(pattern.getReplaceString("pattern"), "\\left pattern");

    pattern = new ReplacePattern("\\hi \\left $1", regex("(pattern)"));
    assert.equal(pattern.getReplaceString("pattern"), "\\hi \\left pattern");

    pattern = new ReplacePattern("\\left \\L$1", regex("PATT(ERN)"));
    assert.equal(pattern.getReplaceString("PATTERN"), "\\left ern");
  });

  it("applies only as many case operations as the group has characters", () => {
    assert.equal(new ReplacePattern("\\u\\u$1", regex("(x)")).getReplaceString("x"), "X");
    assert.equal(new ReplacePattern("\\u\\l\\u$1", regex("(ab)")).getReplaceString("ab"), "Ab");
  });

  it("applies a case operation next to a newline", () => {
    const pattern = new ReplacePattern("$1\n\\U$2", regex("(multi)(line)"));
    assert.equal(pattern.getReplaceString("multiline"), "multi\nLINE");
  });

  it("substitutes $` and $' with the text around the match", () => {
    assert.equal(new ReplacePattern("[$`|$']", regex("b")).getReplaceString("abc"), "[a|c]");
  });

  it("returns none when the text has no match", () => {
    assert.equal(new ReplacePattern("hello", regex("bla")).getReplaceString("foo"), null);
    assert.equal(new ReplacePattern("hello", literal("bla")).getReplaceString("foo"), null);
  });

  it("returns the replace string when the match is a sub-string of the text", () => {
    const rep = (replace: string, pattern: string, expected: string) => {
      assert.equal(new ReplacePattern(replace, regex(pattern)).getReplaceString("this is a bla text"), expected);
    };
    assert.equal(new ReplacePattern("hello", regex("bla")).getReplaceString("this is a bla text"), "hello");
    assert.equal(new ReplacePattern("hello", literal("bla")).getReplaceString("this is a bla text"), "hello");

    rep("that", "this(?=.*bla)", "that");
    rep("$1at", "(th)is(?=.*bla)", "that");
    rep("$1e", "(th)is(?=.*bla)", "the");
    rep("$1ere", "(th)is(?=.*bla)", "there");
    rep("$1", "(th)is(?=.*bla)", "th");
    rep("ma$1", "(th)is(?=.*bla)", "math");
    rep("ma$1s", "(th)is(?=.*bla)", "maths");
    rep("$0", "(th)is(?=.*bla)", "this");
    rep("$0$1", "(th)is(?=.*bla)", "thisth");
    rep("foo", "bla(?=\\stext$)", "foo");
    rep("f$1", "b(la)(?=\\stext$)", "fla");
    rep("f$0", "b(la)(?=\\stext$)", "fbla");
    rep("$0ah", "b(la)(?=\\stext$)", "blaah");
  });

  it("preserves the case of the match through a given regular expression", () => {
    let pattern = new ReplacePattern("newrege$1", true, /Testrege(\w*)/);
    assert.equal(pattern.getReplaceString("Testregex", true), "Newregex");

    pattern = new ReplacePattern("newrege$1", true, /TESTREGE(\w*)/);
    assert.equal(pattern.getReplaceString("TESTREGEX", true), "NEWREGEX");

    pattern = new ReplacePattern("new_rege$1", true, /Test_Rege(\w*)/);
    assert.equal(pattern.getReplaceString("Test_Regex", true), "New_Regex");

    pattern = new ReplacePattern("new-rege$1", true, /Test-Rege(\w*)/);
    assert.equal(pattern.getReplaceString("Test-Regex", true), "New-Regex");
  });

  it("gives an empty string for a group that did not take part", () => {
    assert.equal(new ReplacePattern("a{$1}", regex("a(z)?")).getReplaceString("abcd"), "a{}");
  });

  it("replaces a CRLF match through its LF form", () => {
    const pattern = new ReplacePattern("X", regex("a\\nb"));
    assert.equal(pattern.getReplaceString("a\r\nb"), null);
    assert.equal(resolveReplacement(pattern, false, "a\r\nb"), "X");
    const groups = new ReplacePattern("$2-$1", regex("(a)\\n(b)"));
    assert.equal(resolveReplacement(groups, false, "a\r\nb"), "b-a");
  });

  it("replaces a lookahead match through the surrounding text", () => {
    const pattern = new ReplacePattern("$1e", regex("(th)is(?=.*bla)"));
    assert.equal(resolveReplacement(pattern, false, "this", "this is a bla text"), "the");
  });

  it("replaces a lookahead match through the surrounding text with CRLF as LF", () => {
    const pattern = new ReplacePattern("[$1]", regex("(a)(?=\\nb)"));
    assert.equal(resolveReplacement(pattern, false, "a", "a\r\nb"), "[a]");
  });

  it("falls back to the raw replace string when nothing matches", () => {
    const pattern = new ReplacePattern("new\\nline", regex("zzz"));
    assert.equal(resolveReplacement(pattern, false, "abc", "abc def"), "new\nline");
  });

  it("applies preserve case when resolving", () => {
    const pattern = new ReplacePattern("def", regex("abc"));
    assert.equal(resolveReplacement(pattern, true, "ABC"), "DEF");
    assert.equal(resolveReplacement(pattern, false, "ABC"), "def");
  });
});

describe("preserve case", () => {
  const cases: [string[], string, string][] = [
    [["abc"], "Def", "def"],
    [["Abc"], "Def", "Def"],
    [["ABC"], "Def", "DEF"],
    [["abc", "Abc"], "Def", "def"],
    [["Abc", "abc"], "Def", "Def"],
    [["ABC", "abc"], "Def", "DEF"],
    [["aBc", "abc"], "Def", "def"],
    [["AbC"], "Def", "Def"],
    [["aBC"], "Def", "def"],
    [["aBc"], "DeF", "deF"],
    [["Foo-Bar"], "newfoo-newbar", "Newfoo-Newbar"],
    [["Foo-Bar-Abc"], "newfoo-newbar-newabc", "Newfoo-Newbar-Newabc"],
    [["Foo-Bar-abc"], "newfoo-newbar", "Newfoo-newbar"],
    [["foo-Bar"], "newfoo-newbar", "newfoo-Newbar"],
    [["foo-BAR"], "newfoo-newbar", "newfoo-NEWBAR"],
    [["foO-BAR"], "NewFoo-NewBar", "newFoo-NEWBAR"],
    [["Foo_Bar"], "newfoo_newbar", "Newfoo_Newbar"],
    [["Foo_Bar_Abc"], "newfoo_newbar_newabc", "Newfoo_Newbar_Newabc"],
    [["Foo_Bar_abc"], "newfoo_newbar", "Newfoo_newbar"],
    [["Foo_Bar-abc"], "newfoo_newbar-abc", "Newfoo_newbar-abc"],
    [["foo_Bar"], "newfoo_newbar", "newfoo_Newbar"],
    [["Foo_BAR"], "newfoo_newbar", "Newfoo_NEWBAR"],
    [["foo_BAR"], "newfoo_newbar", "newfoo_NEWBAR"],
  ];

  it("builds the replace string with the case of the match", () => {
    for (const [target, replaceString, expected] of cases) {
      assert.equal(
        buildReplaceStringWithCasePreserved(target, replaceString),
        expected,
        `${target[0]} -> ${replaceString}`,
      );
    }
  });

  it("builds the replace string with the case of the match through a replace pattern", () => {
    for (const [target, replaceString, expected] of cases) {
      assert.equal(
        new ReplacePattern(replaceString, regex("x")).buildReplaceString(target, true),
        expected,
        `${target[0]} -> ${replaceString}`,
      );
    }
  });

  it("leaves the replace string alone with no match or an empty one", () => {
    assert.equal(buildReplaceStringWithCasePreserved(null, "Def"), "Def");
    assert.equal(buildReplaceStringWithCasePreserved([""], "Def"), "Def");
    assert.equal(buildReplaceStringWithCasePreserved([], "ab"), "ab");
  });
});

const edit = (
  startLine: number,
  startColumn: number,
  endLine: number,
  endColumn: number,
  expected: string,
  replacement: string,
): Replacement => ({
  range: { startLine, startColumn, endLine, endColumn },
  expected,
  replacement,
});

describe("apply replacements", () => {
  it("returns the text unchanged with no matches", () => {
    assert.deepEqual(applyReplacements("a\nb", []), { ok: true, text: "a\nb" });
  });

  it("replaces several matches on one line, whatever their order", () => {
    const first = edit(0, 0, 0, 3, "foo", "X");
    const second = edit(0, 4, 0, 7, "foo", "X");
    const third = edit(0, 8, 0, 11, "foo", "X");
    assert.deepEqual(applyReplacements("foo foo foo", [second, third, first]), { ok: true, text: "X X X" });
    assert.deepEqual(applyReplacements("foo foo foo", [third, second, first]), { ok: true, text: "X X X" });
  });

  it("replaces matches on several lines", () => {
    const edits = [edit(2, 1, 2, 4, "foo", "baz"), edit(0, 0, 0, 3, "foo", "bar")];
    assert.deepEqual(applyReplacements("foo\nmid\nxfoo\n", edits), { ok: true, text: "bar\nmid\nxbaz\n" });
  });

  it("replaces with a longer and a shorter text than the match", () => {
    const edits = [edit(0, 0, 0, 1, "a", "longer"), edit(0, 2, 0, 5, "bcd", "")];
    assert.deepEqual(applyReplacements("a bcd e", edits), { ok: true, text: "longer  e" });
  });

  it("replaces a multiline match", () => {
    assert.deepEqual(applyReplacements("one\ntwo\nthree", [edit(0, 2, 2, 2, "e\ntwo\nth", "-")]), {
      ok: true,
      text: "on-ree",
    });
  });

  it("keeps the CRLF of the lines it does not touch", () => {
    const text = "foo\r\nbar\r\nfoo\r\n";
    const result = applyReplacements(text, [edit(0, 0, 0, 3, "foo", "x"), edit(2, 0, 2, 3, "foo", "y")]);
    assert.deepEqual(result, { ok: true, text: "x\r\nbar\r\ny\r\n" });
  });

  it("matches a multiline range on CRLF lines and keeps the line ends around it", () => {
    const result = applyReplacements("a1\r\nb2\r\nc3\r\n", [edit(0, 1, 1, 1, "1\nb", "-")]);
    assert.deepEqual(result, { ok: true, text: "a-2\r\nc3\r\n" });
  });

  it("writes a line break of the replacement as the CRLF of a CRLF line", () => {
    const result = applyReplacements("foo\r\nbar\r\n", [edit(0, 0, 0, 3, "foo", "a\nb")]);
    assert.deepEqual(result, { ok: true, text: "a\r\nb\r\nbar\r\n" });
  });

  it("writes a line break of the replacement as CRLF on the last line of a CRLF file with no final newline", () => {
    const result = applyReplacements("foo\r\nbar", [edit(1, 0, 1, 3, "bar", "a\nb")]);
    assert.deepEqual(result, { ok: true, text: "foo\r\na\r\nb" });
  });

  it("keeps a line break of the replacement as LF in a one-line text with no terminator", () => {
    assert.deepEqual(applyReplacements("bar", [edit(0, 0, 0, 3, "bar", "a\nb")]), { ok: true, text: "a\nb" });
  });

  it("gives each terminated line of a mixed file its own line ending", () => {
    const text = "a\r\nb\nc";
    const result = applyReplacements(text, [edit(0, 0, 0, 1, "a", "x\ny"), edit(1, 0, 1, 1, "b", "p\nq")]);
    assert.deepEqual(result, { ok: true, text: "x\r\ny\r\np\nq\nc" });
  });

  it("refuses a range that ends on the CR of a CRLF line", () => {
    const onCr = edit(0, 0, 0, 4, "foo\r", "X");
    assert.deepEqual(applyReplacements("foo\r\nbar\r\n", [onCr]), { ok: false, refused: onCr });
  });

  it("refuses a negative line or column", () => {
    const negativeLine = edit(-1, 0, 0, 1, "a", "X");
    assert.deepEqual(applyReplacements("abc", [negativeLine]), { ok: false, refused: negativeLine });
    // column -1 of line 1 would otherwise be the line feed ending line 0, and the text there matches
    const negativeColumn = edit(1, -1, 1, 1, "\nc", "X");
    assert.deepEqual(applyReplacements("ab\ncd", [negativeColumn]), { ok: false, refused: negativeColumn });
  });

  it("refuses a match whose range no longer holds the expected text", () => {
    const stale = edit(0, 4, 0, 7, "foo", "X");
    assert.deepEqual(applyReplacements("foo bar baz", [edit(0, 0, 0, 3, "foo", "X"), stale]), {
      ok: false,
      refused: stale,
    });
  });

  it("refuses a range that lies past the end of its line or of the text", () => {
    const pastLine = edit(0, 2, 0, 9, "c", "X");
    assert.deepEqual(applyReplacements("abc\ndef", [pastLine]), { ok: false, refused: pastLine });
    const pastText = edit(5, 0, 5, 1, "a", "X");
    assert.deepEqual(applyReplacements("abc", [pastText]), { ok: false, refused: pastText });
  });

  it("refuses matches that overlap", () => {
    const second = edit(0, 2, 0, 5, "cde", "Y");
    assert.deepEqual(applyReplacements("abcdef", [edit(0, 0, 0, 3, "abc", "X"), second]), {
      ok: false,
      refused: second,
    });
  });

  it("counts columns in UTF-16 units", () => {
    assert.deepEqual(applyReplacements("😀 foo", [edit(0, 3, 0, 6, "foo", "bar")]), { ok: true, text: "😀 bar" });
  });
});
