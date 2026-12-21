import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_SEARCH_OPTIONS,
  fixNewline,
  fixRegexNewline,
  getRgArgs,
  performBraceExpansionForRipgrep,
  unicodeEscapesToPCRE2,
} from "../../src/search/rg-args.ts";
import type { SearchOptions, SearchQuery } from "../../src/search/rg-args.ts";

// Options with nothing excluded and ignore files off, so a case sees only the arguments it is about.
const PLAIN: SearchOptions = {
  includes: [],
  excludes: [],
  useIgnoreFiles: { local: false, parent: false },
  followSymlinks: false,
};

/** The arguments for a query under the plain options, with the given overrides. */
const argsFor = (query: SearchQuery, options: Partial<SearchOptions> = {}): string[] =>
  getRgArgs(query, { ...PLAIN, ...options });

/** The value that follows `--regexp`. */
const regexpOf = (args: string[]): string | undefined => args[args.indexOf("--regexp") + 1];

describe("ripgrep arguments", () => {
  it("passes a literal with --fixed-strings and the pattern after --", () => {
    assert.deepEqual(argsFor({ pattern: "test" }), [
      "--hidden",
      "--no-require-git",
      "--ignore-case",
      "--no-ignore",
      "--crlf",
      "--fixed-strings",
      "--no-config",
      "--no-ignore-global",
      "--json",
      "--",
      "test",
      ".",
    ]);
  });

  it("turns the case flag on and off", () => {
    assert.ok(argsFor({ pattern: "a", isCaseSensitive: true }).includes("--case-sensitive"));
    assert.ok(!argsFor({ pattern: "a", isCaseSensitive: true }).includes("--ignore-case"));
    assert.ok(argsFor({ pattern: "a", isCaseSensitive: false }).includes("--ignore-case"));
    assert.ok(!argsFor({ pattern: "a", isCaseSensitive: false }).includes("--case-sensitive"));
  });

  it("passes a regular expression to --regexp with the auto engine and no --fixed-strings", () => {
    assert.deepEqual(argsFor({ pattern: "a.c", isRegExp: true }), [
      "--hidden",
      "--no-require-git",
      "--ignore-case",
      "--no-ignore",
      "--crlf",
      "--engine",
      "auto",
      "--regexp",
      "a.c",
      "--no-config",
      "--no-ignore-global",
      "--json",
      "--",
      ".",
    ]);
  });

  it("rewrites a unicode escape to the PCRE2 form and a top-level \\n to \\r?\\n in a regular expression", () => {
    assert.equal(regexpOf(argsFor({ pattern: "caf\\u00e9\\nx", isRegExp: true })), "caf\\x{00e9}\\r?\\nx");
  });

  it("puts a \\b only on a word-character edge for whole word", () => {
    const wholeWord = (pattern: string): string | undefined => regexpOf(argsFor({ pattern, isWordMatch: true }));
    assert.equal(wholeWord("foo"), "\\bfoo\\b");
    assert.equal(wholeWord("-foo-"), "-foo-");
    assert.equal(wholeWord("foo."), "\\bfoo\\.");
    assert.ok(!argsFor({ pattern: "foo", isWordMatch: true }).includes("--fixed-strings"));
  });

  it("escapes a literal whole-word pattern and leaves a regular expression as written", () => {
    assert.equal(regexpOf(argsFor({ pattern: "a+b", isWordMatch: true })), "\\ba\\+b\\b");
    assert.equal(regexpOf(argsFor({ pattern: "a+b", isWordMatch: true, isRegExp: true })), "\\ba+b\\b");
    assert.equal(regexpOf(argsFor({ pattern: "a/b", isWordMatch: true })), "\\ba/b\\b");
  });

  it("passes a pattern of exactly -- as an escaped regular expression", () => {
    const args = argsFor({ pattern: "--" });
    assert.equal(regexpOf(args), "\\-\\-");
    assert.deepEqual(args.slice(-2), ["--", "."]);
    assert.ok(!args.includes("--fixed-strings"));
  });

  it("escapes a multiline literal, runs it as a regular expression and adds --multiline", () => {
    const args = argsFor({ pattern: "a.b\nc", isMultiline: true });
    assert.equal(regexpOf(args), "a\\.b\\r?\\nc");
    assert.ok(args.includes("--multiline"));
    assert.ok(args.includes("--engine"));
    assert.ok(!args.includes("--fixed-strings"));
  });

  it("anchors include globs, spreading a path into its parents", () => {
    const include = (...includes: string[]): string[] => argsFor({ pattern: "test" }, { includes }).slice(3, -9);
    assert.deepEqual(include("src/**"), ["-g", "!*", "-g", "/src", "-g", "/src/**"]);
    assert.deepEqual(include("a/*", "b/*"), ["-g", "!*", "-g", "/a", "-g", "/a/*", "-g", "/b", "-g", "/b/*"]);
    assert.deepEqual(include("**/a/*", "b/*"), ["-g", "!*", "-g", "/b", "-g", "/b/*", "-g", "**/a/*"]);
    assert.deepEqual(include("**/x"), ["-g", "**/x"]);
    assert.deepEqual(include("foo/*bar/something/**"), [
      "-g",
      "!*",
      "-g",
      "/foo",
      "-g",
      "/foo/*bar",
      "-g",
      "/foo/*bar/something",
      "-g",
      "/foo/*bar/something/**",
    ]);
  });

  it("expands a brace include into one anchored glob per alternative", () => {
    const args = argsFor({ pattern: "test" }, { includes: ["{a,b}/c"] });
    assert.deepEqual(args.slice(3, 13), ["-g", "!*", "-g", "/a", "-g", "/a/c", "-g", "/b", "-g", "/b/c"]);
  });

  it("negates and anchors exclude globs", () => {
    const args = argsFor({ pattern: "test" }, { excludes: ["dist", "**/node_modules", "/lib"] });
    assert.deepEqual(args.slice(3, 9), ["-g", "!/dist", "-g", "!**/node_modules", "-g", "!/lib"]);
  });

  it("excludes dependency, version-control and OS files by default", () => {
    const args = getRgArgs({ pattern: "test" }, DEFAULT_SEARCH_OPTIONS);
    const globs = args.flatMap((arg, i) => (args[i - 1] === "-g" ? [arg] : []));
    assert.deepEqual(globs, [
      "!**/node_modules",
      "!**/bower_components",
      "!**/*.code-search",
      "!**/.git",
      "!**/.svn",
      "!**/.hg",
      "!**/.jj",
      "!**/.DS_Store",
      "!**/Thumbs.db",
    ]);
  });

  it("uses ignore files and follows symlinks by default, without the parent ones", () => {
    const args = getRgArgs({ pattern: "test" }, DEFAULT_SEARCH_OPTIONS);
    assert.ok(args.includes("--no-ignore-parent"));
    assert.ok(args.includes("--follow"));
    assert.ok(!args.includes("--no-ignore"));
    assert.ok(args.includes("--no-ignore-global"));
  });

  it("uses parent ignore files when asked, and drops every ignore file with --no-ignore", () => {
    const parent = argsFor({ pattern: "test" }, { useIgnoreFiles: { local: true, parent: true } });
    assert.ok(!parent.includes("--no-ignore") && !parent.includes("--no-ignore-parent"));
    const none = argsFor({ pattern: "test" }, { useIgnoreFiles: { local: false, parent: true } });
    assert.ok(none.includes("--no-ignore"));
  });

  it("always has the fixed flags and ends with -- and the folder", () => {
    for (const query of [{ pattern: "a" }, { pattern: "a", isRegExp: true }, { pattern: "a", isWordMatch: true }]) {
      const args = getRgArgs(query, DEFAULT_SEARCH_OPTIONS);
      for (const flag of ["--hidden", "--no-require-git", "--crlf", "--no-config", "--no-ignore-global", "--json"])
        assert.ok(args.includes(flag), flag);
      assert.equal(args.at(-1), ".");
      assert.ok(args.lastIndexOf("--") >= args.length - 3);
    }
  });

  it("passes a hostile pattern as one argument after --", () => {
    for (const pattern of ["-foo", "--version", "a'b\"c", "$(id)", "line1\nline2", "`x`; rm -rf /"]) {
      assert.deepEqual(argsFor({ pattern }).slice(-3), ["--", pattern, "."], pattern);
      assert.ok(argsFor({ pattern }).includes("--fixed-strings"));
    }
  });

  it("does not change the query it is given", () => {
    const query: SearchQuery = { pattern: "--" };
    argsFor(query);
    assert.deepEqual(query, { pattern: "--" });
  });
});

describe("unicodeEscapesToPCRE2", () => {
  it("rewrites four-digit escapes and braced escapes, leaving the rest", () => {
    assert.equal(unicodeEscapesToPCRE2("\\u1234"), "\\x{1234}");
    assert.equal(unicodeEscapesToPCRE2("\\u1234\\u0001"), "\\x{1234}\\x{0001}");
    assert.equal(unicodeEscapesToPCRE2("foo\\u1234bar"), "foo\\x{1234}bar");
    assert.equal(unicodeEscapesToPCRE2("\\\\\\u1234"), "\\\\\\x{1234}");
    assert.equal(unicodeEscapesToPCRE2("foo\\\\\\u1234"), "foo\\\\\\x{1234}");
    assert.equal(unicodeEscapesToPCRE2("\\u{1234}"), "\\x{1234}");
    assert.equal(unicodeEscapesToPCRE2("\\u{1234}\\u{0001}"), "\\x{1234}\\x{0001}");
    assert.equal(unicodeEscapesToPCRE2("foo\\u{1234}bar"), "foo\\x{1234}bar");
    assert.equal(unicodeEscapesToPCRE2("[\\u00A0-\\u00FF]"), "[\\x{00A0}-\\x{00FF}]");
    assert.equal(unicodeEscapesToPCRE2("foo\\u{123456}7bar"), "foo\\u{123456}7bar");
    assert.equal(unicodeEscapesToPCRE2("\\u123"), "\\u123");
    assert.equal(unicodeEscapesToPCRE2("foo"), "foo");
    assert.equal(unicodeEscapesToPCRE2(""), "");
  });
});

describe("fixRegexNewline", () => {
  it("rewrites a top-level \\n as \\r?\\n and groups it before a quantifier", () => {
    assert.equal(fixRegexNewline("foo"), "foo");
    assert.equal(fixRegexNewline("fo\\no"), "fo\\r?\\no");
    assert.equal(fixRegexNewline("f\\no\\no"), "f\\r?\\no\\r?\\no");
    assert.equal(fixRegexNewline("fo\\n+o"), "fo(?:\\r?\\n)+o");
    assert.equal(fixRegexNewline("fo\\n{2}o"), "fo(?:\\r?\\n){2}o");
  });

  it("leaves a \\n inside a character class, a lookbehind or after an escaped backslash alone", () => {
    assert.equal(fixRegexNewline("f[a-z\\n1]"), "f[a-z\\n1]");
    assert.equal(fixRegexNewline("f[^\\n]o"), "f[^\\n]o");
    assert.equal(fixRegexNewline("(?<=\\n)\\w"), "(?<=\\n)\\w");
    assert.equal(fixRegexNewline("(?<!x\\n)a"), "(?<!x\\n)a");
    assert.equal(fixRegexNewline("a\\\\nb"), "a\\\\nb");
    assert.equal(fixRegexNewline("(a\\n)(?<=b)\\n"), "(a\\r?\\n)(?<=b)\\r?\\n");
  });

  it("matches a CRLF or LF break once rewritten", () => {
    const matches = (pattern: string, text: string): boolean => new RegExp(fixRegexNewline(pattern)).test(text);
    assert.ok(matches("foo\\nabc", "foo\r\nabc"));
    assert.ok(matches("foo\\nabc", "foo\nabc"));
    assert.ok(matches("foo\\n+abc", "foo\r\n\r\n\r\nabc"));
    assert.ok(matches("foo\\n\\n", "foo\r\n\r\n"));
  });
});

describe("fixNewline", () => {
  it("rewrites a literal line break to \\r?\\n", () => {
    assert.equal(fixNewline("foo\nbar"), "foo\\r?\\nbar");
    const matches = (pattern: string, text: string): boolean => new RegExp(fixNewline(pattern)).test(text);
    assert.ok(matches("foo\n", "foo\r\n"));
    assert.ok(matches("foo\n", "foo\n"));
    assert.ok(!matches("foo\nbarc", "foobar"));
  });
});

describe("brace expansion for ripgrep", () => {
  it("expands one level of braces and honours escapes", () => {
    const cases: [string, string[]][] = [
      ["eep/{a,b}/test", ["eep/a/test", "eep/b/test"]],
      ["eep/{a,b}/{c,d,e}", ["eep/a/c", "eep/a/d", "eep/a/e", "eep/b/c", "eep/b/d", "eep/b/e"]],
      ["eep/{a,b}/\\{c,d,e}", ["eep/a/{c,d,e}", "eep/b/{c,d,e}"]],
      ["eep/{a,b\\}/test", ["eep/{a,b}/test"]],
      ["eep/{a,b\\\\}/test", ["eep/a/test", "eep/b\\\\/test"]],
      ["eep/{a,b\\\\\\}/test", ["eep/{a,b\\\\}/test"]],
      ["e\\{ep/{a,b}/test", ["e{ep/a/test", "e{ep/b/test"]],
      ["eep/{a,\\b}/test", ["eep/a/test", "eep/\\b/test"]],
      ["{a/*.*,b/*.*}", ["a/*.*", "b/*.*"]],
      ["{{}", ["{{}"]],
      ["aa{{}", ["aa{{}"]],
      ["{b{}", ["{b{}"]],
      ["{{}c", ["{{}c"]],
      ["{{}}", ["{{}}"]],
      ["\\{{}}", ["{}"]],
      ["{}foo", ["foo"]],
      ["bar{ }foo", ["bar foo"]],
      ["{}", [""]],
    ];
    for (const [glob, expected] of cases) assert.deepEqual(performBraceExpansionForRipgrep(glob), expected, glob);
  });
});
