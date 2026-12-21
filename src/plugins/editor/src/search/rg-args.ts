/*
 *  Ported from microsoft/vscode, MIT License (license text: LICENSE-vscode.txt beside this file).
 *  Sources: src/vs/workbench/services/search/node/ripgrepTextSearchEngine.ts (getRgArgs,
 *           pushIncludeAndExcludeGlobs, spreadGlobComponents, performBraceExpansionForRipgrep,
 *           unicodeEscapesToPCRE2, fixNewline), src/vs/workbench/services/search/node/ripgrepSearchUtils.ts
 *           (anchorGlob), src/vs/base/common/glob.ts (splitGlobAware) and src/vs/base/common/strings.ts
 *           (escapeRegExpCharacters, the whole-word edge rule of createRegExp)
 *  Commit:  fce321f440ed16a9ba65a67c36f4102cdeb5902e
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *
 *  Differences from upstream: query and options are plain objects and a path is a string; the query is
 *  copied, not changed; the exclude-exception run, the encoding, thread, file-size and context options
 *  are not ported; fixRegexNewline is a small scanner, not a regular-expression parser, so it also rewrites a
 *  top-level \n in a pattern JavaScript cannot parse, where upstream returns that pattern unchanged.
 */

/** What the user typed and the switches next to it. */
export type SearchQuery = {
  pattern: string;
  isRegExp?: boolean;
  isCaseSensitive?: boolean;
  isWordMatch?: boolean;
  isMultiline?: boolean;
};

/** Where to search: the include and exclude globs, which ignore files count and whether symlinks are followed. */
export type SearchOptions = {
  includes: readonly string[];
  excludes: readonly string[];
  useIgnoreFiles: { local: boolean; parent: boolean };
  followSymlinks: boolean;
};

/** The globs VS Code excludes from a search by default. */
export const DEFAULT_EXCLUDES: readonly string[] = [
  "**/node_modules",
  "**/bower_components",
  "**/*.code-search",
  "**/.git",
  "**/.svn",
  "**/.hg",
  "**/.jj",
  "**/.DS_Store",
  "**/Thumbs.db",
];

/** VS Code's defaults: ignore files used (not the parent or global ones), symlinks followed, the default excludes. */
export const DEFAULT_SEARCH_OPTIONS: SearchOptions = {
  includes: [],
  excludes: DEFAULT_EXCLUDES,
  useIgnoreFiles: { local: true, parent: false },
  followSymlinks: true,
};

const escapeRegExpCharacters = (value: string): string => value.replace(/[\\{}*+?|^$.[\]()]/g, "\\$&");

/** A glob that ripgrep reads from the search folder: anchored with `/` unless it starts with `**` or `/`. */
const anchorGlob = (glob: string): string => (glob.startsWith("**") || glob.startsWith("/") ? glob : `/${glob}`);

type Groups = { braces: boolean; brackets: boolean };

/** What each group delimiter does to the group state. */
const GROUP_EDGES: Record<string, [keyof Groups, boolean]> = {
  "{": ["braces", true],
  "}": ["braces", false],
  "[": ["brackets", true],
  "]": ["brackets", false],
};

/** Splits a glob on `splitChar`, except inside braces and brackets. */
function splitGlobAware(pattern: string, splitChar: string): string[] {
  if (!pattern) return [];
  const segments: string[] = [];
  const open: Groups = { braces: false, brackets: false };
  let current = "";
  for (const char of pattern) {
    if (char === splitChar && !open.braces && !open.brackets) {
      segments.push(current);
      current = "";
      continue;
    }
    const edge = GROUP_EDGES[char];
    if (edge) open[edge[0]] = edge[1];
    current += char;
  }
  if (current) segments.push(current);
  return segments;
}

/**
 * Splits at the first brace group that ripgrep would expand. A `\` escapes a brace; two unescaped `{` before a `}`
 * are not split, because ripgrep rejects a nested group; escapes inside a sub-glob are kept for ripgrep to read.
 */
function splitAtBraces(pattern: string): BraceSplit {
  const state: BraceState = { inBraces: false, start: "", inside: "" };
  for (const unit of braceUnits(pattern)) {
    const split = takeUnit(state, unit, pattern.substring(unit.end));
    if (split) return split;
  }
  return { strInBraces: state.start + (state.inBraces ? "{" + state.inside : "") };
}

type BraceSplit = { fixedStart?: string; strInBraces: string; fixedEnd?: string };
type BraceState = { inBraces: boolean; start: string; inside: string };

/** Adds a piece to the text before or inside the braces, or answers the split when the piece is the brace that decides it. */
function takeUnit(state: BraceState, unit: BraceUnit, rest: string): BraceSplit | undefined {
  if (unit.brace === undefined) {
    if (state.inBraces) state.inside += unit.text;
    else state.start += unit.text;
    return undefined;
  }
  if (unit.brace === "}") {
    if (state.inBraces) return { fixedStart: state.start, strInBraces: state.inside, fixedEnd: rest };
    state.start += "}";
    return undefined;
  }
  if (state.inBraces) return { strInBraces: state.start + "{" + state.inside + "{" + rest };
  state.inBraces = true;
  return undefined;
}

/** A piece of a glob: literal `text`, or an unescaped brace; `end` is the index after it. */
type BraceUnit = { text: string; brace: "{" | "}" | undefined; end: number };

/**
 * The glob as pieces. `\\` stays two backslashes, an escaped brace becomes a plain one, any other escape is kept for
 * ripgrep to read, and a lone trailing backslash is dropped.
 */
function braceUnits(pattern: string): BraceUnit[] {
  const piece = /\\\\|\\([{}])|\\([^]|$)|([{}])|([^])/gy;
  return [...pattern.matchAll(piece)].map((match) => {
    const end = (match.index ?? 0) + match[0].length;
    if (match[3] !== undefined) return { text: match[3], brace: match[3] === "{" ? "{" : "}", end };
    if (match[1] !== undefined) return { text: match[1], brace: undefined, end };
    if (match[2] !== undefined) return { text: match[2] === "" ? "" : match[0], brace: undefined, end };
    return { text: match[0], brace: undefined, end };
  });
}

/** The globs a pattern with one level of braces stands for: `a/{b,c}` is `a/b` and `a/c`. */
export function performBraceExpansionForRipgrep(pattern: string): string[] {
  const { fixedStart, strInBraces, fixedEnd } = splitAtBraces(pattern);
  if (fixedStart === undefined || fixedEnd === undefined) return [strInBraces];
  const alternatives = splitGlobAware(strInBraces, ",");
  const ends = performBraceExpansionForRipgrep(fixedEnd);
  return (alternatives.length ? alternatives : [""]).flatMap((alternative) =>
    ends.map((end) => fixedStart + alternative + end),
  );
}

/** `foo/*bar/x` is `foo`, `foo/*bar` and `foo/*bar/x`, so ripgrep walks into each folder on the way. */
function spreadGlobComponents(glob: string): string[] {
  return performBraceExpansionForRipgrep(glob).flatMap((expanded) => {
    const components = splitGlobAware(expanded, "/");
    return components.map((_, i) => components.slice(0, i + 1).join("/"));
  });
}

function pushIncludeAndExcludeGlobs(args: string[], options: SearchOptions): void {
  const doubleStar = options.includes.filter((include) => include.startsWith("**"));
  const others = new Set(options.includes.filter((include) => !include.startsWith("**")));
  if (others.size) {
    args.push("-g", "!*");
    for (const other of others) for (const glob of spreadGlobComponents(other).map(anchorGlob)) args.push("-g", glob);
  }
  for (const glob of doubleStar) args.push("-g", glob);
  for (const exclude of options.excludes) args.push("-g", `!${anchorGlob(exclude)}`);
}

/** PCRE2 has no `\uXXXX`: rewrites a four-digit escape and a four-digit braced escape to `\x{1234}`; longer braced forms stay. */
export function unicodeEscapesToPCRE2(pattern: string): string {
  const plain = /((?:[^\\]|^)(?:\\\\)*)\\u([a-z0-9]{4})/gi;
  while (pattern.search(plain) >= 0) pattern = pattern.replace(plain, "$1\\x{$2}");
  const braced = /((?:[^\\]|^)(?:\\\\)*)\\u\{([a-z0-9]{4})\}/gi;
  while (pattern.search(braced) >= 0) pattern = pattern.replace(braced, "$1\\x{$2}");
  return pattern;
}

/**
 * Rewrites a top-level `\n` as `\r?\n` so a pattern matches a CRLF break, grouping it before a quantifier. A `\n`
 * inside a character class or a lookbehind stays. VS Code also rewrites inside classes with a regular-expression
 * parser; this scanner does not (a decision of this port, to avoid a parser dependency).
 */
export function fixRegexNewline(pattern: string): string {
  let output = "";
  const scan: Scan = { inClass: false, behind: 0, groups: [] };
  for (let i = 0; i < pattern.length; i++) {
    const char = pattern[i] ?? "";
    if (char !== "\\") {
      trackContext(scan, pattern, i);
      output += char;
      continue;
    }
    const next = pattern[i + 1] ?? "";
    output += next === "n" && !scan.inClass && scan.behind === 0 ? newlineEscape(pattern.slice(i + 2)) : char + next;
    i++;
  }
  return output;
}

/** Where a scan of a regular expression is: inside a character class, and inside which groups (a lookbehind or not). */
type Scan = { inClass: boolean; behind: number; groups: boolean[] };

/** Moves the scan over the unescaped character at `i`. */
function trackContext(scan: Scan, pattern: string, i: number): void {
  const char = pattern[i];
  if (scan.inClass) {
    scan.inClass = char !== "]";
    return;
  }
  if (char === "[") scan.inClass = true;
  if (char === "(") openGroup(scan, pattern.startsWith("(?<=", i) || pattern.startsWith("(?<!", i));
  if (char === ")") closeGroup(scan);
}

function openGroup(scan: Scan, isLookbehind: boolean): void {
  scan.groups.push(isLookbehind);
  if (isLookbehind) scan.behind++;
}

function closeGroup(scan: Scan): void {
  if (scan.groups.pop()) scan.behind--;
}

/** `\r?\n` for a `\n`, in a group when a quantifier follows it so the quantifier covers both characters. */
const newlineEscape = (rest: string): string => (/^(?:[+*?]|\{\d)/.test(rest) ? "(?:\\r?\\n)" : "\\r?\\n");

/** Rewrites each line break typed into the pattern as `\r?\n`. */
export function fixNewline(pattern: string): string {
  return pattern.replace(/\n/g, "\\r?\\n");
}

/** The pattern with `\b` on each edge that is a word character, as a regular expression source ripgrep accepts. */
function wholeWordSource(pattern: string, isRegExp: boolean): string {
  let source = isRegExp ? pattern : escapeRegExpCharacters(pattern);
  if (!/\B/.test(source.charAt(0))) source = "\\b" + source;
  if (!/\B/.test(source.charAt(source.length - 1))) source += "\\b";
  return new RegExp(source).source.replace(/\\\//g, "/"); // RegExp.source escapes slashes; ripgrep does not want that
}

/**
 * The arguments that run ripgrep for a query, as VS Code builds them: the folder is `.`, the output is JSON and a
 * literal goes after `--` so a pattern that starts with a dash stays a pattern.
 * A regular expression that JavaScript cannot parse throws a SyntaxError when whole word is on.
 */
export function getRgArgs(query: SearchQuery, options: SearchOptions): string[] {
  const args = ["--hidden", "--no-require-git", query.isCaseSensitive ? "--case-sensitive" : "--ignore-case"];
  pushIncludeAndExcludeGlobs(args, options);

  args.push(...ignoreArgs(options.useIgnoreFiles));
  if (options.followSymlinks) args.push("--follow");

  const { flags, literal } = patternArgs(query);
  args.push("--crlf", ...flags); // --crlf lets $ match before \r\n
  args.push("--no-config", "--no-ignore-global", "--json");
  if (query.isMultiline) args.push("--multiline");

  args.push("--");
  if (literal) args.push(literal);
  args.push(".");
  return args;
}

/** Which ignore files rg reads: the local ones, and the parent ones only when asked; the global ones never. */
function ignoreArgs(use: SearchOptions["useIgnoreFiles"]): string[] {
  if (!use.local) return ["--no-ignore"];
  return use.parent ? [] : ["--no-ignore-parent"];
}

/** The flags that carry the pattern, and the literal that goes after `--` instead of in a flag. */
function patternArgs(query: SearchQuery): { flags: string[]; literal: string | undefined } {
  const { pattern, isRegExp } = effectivePattern(query);
  const engine = isRegExp ? ["--engine", "auto"] : [];
  if (query.isWordMatch)
    return { flags: [...engine, "--regexp", wholeWordSource(pattern, isRegExp)], literal: undefined };
  if (isRegExp) return { flags: [...engine, "--regexp", fixNewline(fixRegexNewline(pattern))], literal: undefined };
  return { flags: ["--fixed-strings"], literal: pattern || undefined };
}

/** The pattern ripgrep gets and whether it is a regular expression: a lone `--` and a multiline literal are escaped into one. */
function effectivePattern(query: SearchQuery): { pattern: string; isRegExp: boolean } {
  // Ripgrep reads exactly `--` as the end of the flags
  if (query.pattern === "--") return { pattern: "\\-\\-", isRegExp: true };
  if (query.isMultiline && !query.isRegExp) return { pattern: escapeRegExpCharacters(query.pattern), isRegExp: true };
  return { pattern: query.isRegExp ? unicodeEscapesToPCRE2(query.pattern) : query.pattern, isRegExp: !!query.isRegExp };
}
