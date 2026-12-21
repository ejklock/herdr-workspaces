/*
 * The replace engine of the search panel and the replace preview: what a search query, a replace
 * string and a matched text turn into, as VS Code's Search view computes it, and the application of
 * a file's replacements to its text.
 *
 * Ported from microsoft/vscode at commit fce321f440ed16a9ba65a67c36f4102cdeb5902e:
 *   src/vs/workbench/services/search/common/replace.ts            (ReplacePattern)
 *   src/vs/base/common/search.ts                                  (buildReplaceStringWithCasePreserved)
 *   src/vs/base/common/strings.ts                                 (createRegExp, escapeRegExpCharacters)
 *   src/vs/workbench/contrib/search/browser/searchTreeModel/match.ts (Match.replaceString: resolveReplacement)
 *
 * Copyright (c) Microsoft Corporation. All rights reserved.
 * Licensed under the MIT License; the license text is in src/vendor/LICENSE-vscode.txt.
 *
 * Deviations from the VS Code source: CharCode is replaced by literal char codes; the search options
 * are the SearchQuery type below; resolveReplacement takes the match text and its surrounding text
 * instead of reading them from a search model; a few functions are split into helpers to stay under
 * the project's complexity limit, with the same results except two inputs where VS Code throws a
 * TypeError and this returns a value (more case operators than characters in a group, and an empty
 * list of matches for preserve case); applyReplacements has no VS Code counterpart.
 */

/** What a search was asked for, as VS Code's IPatternInfo names it. */
export type SearchQuery = {
  pattern: string;
  isRegExp?: boolean | undefined;
  isCaseSensitive?: boolean | undefined;
  isWordMatch?: boolean | undefined;
  isMultiline?: boolean | undefined;
};

export type RegExpOptions = {
  matchCase?: boolean | undefined;
  wholeWord?: boolean | undefined;
  multiline?: boolean | undefined;
  global?: boolean | undefined;
  unicode?: boolean | undefined;
};

const BACKSLASH = 92;
const DOLLAR = 36;
const BACKTICK = 96;
const SINGLE_QUOTE = 39;
const DIGIT_0 = 48;
const DIGIT_1 = 49;
const DIGIT_9 = 57;
const LOWER_N = 110;
const LOWER_T = 116;

export function escapeRegExpCharacters(value: string): string {
  return value.replace(/[\\{}*+?|^$.[\]()]/g, "\\$&");
}

export function createRegExp(searchString: string, isRegex: boolean, options: RegExpOptions = {}): RegExp {
  if (!searchString) throw new Error("Cannot create regex from empty string");
  if (!isRegex) searchString = escapeRegExpCharacters(searchString);
  if (options.wholeWord) {
    if (!/\B/.test(searchString.charAt(0))) searchString = "\\b" + searchString;
    if (!/\B/.test(searchString.charAt(searchString.length - 1))) searchString = searchString + "\\b";
  }
  let modifiers = "";
  if (options.global) modifiers += "g";
  if (!options.matchCase) modifiers += "i";
  if (options.multiline) modifiers += "m";
  if (options.unicode) modifiers += "u";
  return new RegExp(searchString, modifiers);
}

export function buildReplaceStringWithCasePreserved(matches: string[] | null, pattern: string): string {
  const matched = matches?.[0];
  if (!matched) return pattern; // VS Code throws on an empty list; a replacement should not crash the panel, so the pattern is kept
  const containsHyphens = validateSpecificSpecialCharacter(matched, pattern, "-");
  const containsUnderscores = validateSpecificSpecialCharacter(matched, pattern, "_");
  if (containsHyphens !== containsUnderscores)
    return buildReplaceStringForSpecificSpecialCharacter(matched, pattern, containsHyphens ? "-" : "_");
  return followCaseShape(matched, pattern);
}

function followCaseShape(matched: string, pattern: string): string {
  if (matched.toUpperCase() === matched) return pattern.toUpperCase();
  if (matched.toLowerCase() === matched) return pattern.toLowerCase();
  const first = matched.charAt(0);
  if (first.toLowerCase() !== first) return pattern.charAt(0).toUpperCase() + pattern.substr(1);
  if (first.toUpperCase() !== first) return pattern.charAt(0).toLowerCase() + pattern.substr(1);
  // we don't understand its pattern yet.
  return pattern;
}

function validateSpecificSpecialCharacter(matched: string, pattern: string, specialCharacter: string): boolean {
  const doesContainSpecialCharacter =
    matched.indexOf(specialCharacter) !== -1 && pattern.indexOf(specialCharacter) !== -1;
  return (
    doesContainSpecialCharacter && matched.split(specialCharacter).length === pattern.split(specialCharacter).length
  );
}

function buildReplaceStringForSpecificSpecialCharacter(
  matched: string,
  pattern: string,
  specialCharacter: string,
): string {
  const splitPatternAtSpecialCharacter = pattern.split(specialCharacter);
  const splitMatchAtSpecialCharacter = matched.split(specialCharacter);
  let replaceString = "";
  splitPatternAtSpecialCharacter.forEach((splitValue, index) => {
    replaceString +=
      buildReplaceStringWithCasePreserved([splitMatchAtSpecialCharacter[index] ?? ""], splitValue) + specialCharacter;
  });
  return replaceString.slice(0, -1);
}

const isDigit = (code: number): boolean => DIGIT_0 <= code && code <= DIGIT_9;

type Reference = { end: number; isParameter: boolean; replacement: string | null };

/** The escape whose char after the backslash is at `index`: \\ is \, \n is LF, \t is TAB, anything else stays. */
function backslashReference(replaceString: string, index: number): Reference {
  const code = replaceString.charCodeAt(index);
  const replacement = code === BACKSLASH ? "\\" : code === LOWER_N ? "\n" : code === LOWER_T ? "\t" : null;
  return { end: index, isParameter: false, replacement };
}

/**
 * The `$` reference whose first char is at `index`: where it ends, whether String.replace takes it as
 * a parameter ($1-$99, $`, $'; a third digit makes it none) and what it is rewritten to ($0 is $&).
 */
function dollarReference(replaceString: string, index: number): Reference {
  const code = replaceString.charCodeAt(index);
  if (code === DIGIT_0) return { end: index, isParameter: true, replacement: "$&" };
  if (code === BACKTICK || code === SINGLE_QUOTE) return { end: index, isParameter: true, replacement: null };
  if (code < DIGIT_1 || code > DIGIT_9) return { end: index, isParameter: false, replacement: null };
  let end = index;
  while (end - index < 2 && isDigit(replaceString.charCodeAt(end + 1))) end++;
  return { end, isParameter: end - index < 2, replacement: null };
}

/** Case operations (\u \U \l \L, chained) applied to the start of a group's text. */
function applyCaseOperations(caseOps: string, replacement: string): string {
  let result = "";
  let i = 0;
  for (; i < caseOps.length; i++) {
    const op = caseOps.charAt(i);
    if (op === "U") return result + replacement.slice(i).toUpperCase();
    if (op === "L") return result + replacement.slice(i).toLowerCase();
    // charAt gives "" past the end of the group where VS Code throws, so extra operators do nothing
    result += op === "u" ? replacement.charAt(i).toUpperCase() : replacement.charAt(i).toLowerCase();
  }
  // Append any remaining replacement string content not covered by case operations.
  return result + replacement.slice(i);
}

/** One piece of a replace string split at its $N: the piece as is, or with its case operations applied to the group. */
function caseOperated(piece: RegExpExecArray, firstMatch: RegExpExecArray): string {
  const [fullMatch = "", prefix = "", caseOps = "", money = "", suffix = ""] = piece;
  const replacement = caseOps ? firstMatch[parseInt(money.slice(1))] : undefined;
  if (!replacement) return fullMatch;
  return prefix + applyCaseOperations(caseOps.replace(/\\/g, ""), replacement) + suffix;
}

export class ReplacePattern {
  private _replacePattern: string;
  private _hasParameters = false;
  private _regExp: RegExp;
  private _caseOpsRegExp: RegExp;

  constructor(replaceString: string, searchQuery: SearchQuery);
  constructor(replaceString: string, parseParameters: boolean, regEx: RegExp);
  constructor(replaceString: string, arg2: SearchQuery | boolean, arg3?: RegExp) {
    this._replacePattern = replaceString;
    let parseParameters: boolean;
    if (typeof arg2 === "boolean") {
      parseParameters = arg2;
      this._regExp = arg3 as RegExp;
    } else {
      parseParameters = !!arg2.isRegExp;
      this._regExp = createRegExp(arg2.pattern, !!arg2.isRegExp, {
        matchCase: arg2.isCaseSensitive,
        wholeWord: arg2.isWordMatch,
        multiline: arg2.isMultiline,
        global: false,
        unicode: true,
      });
    }

    if (parseParameters) this.parseReplaceString(replaceString);

    if (this._regExp.global) {
      this._regExp = createRegExp(this._regExp.source, true, {
        matchCase: !this._regExp.ignoreCase,
        wholeWord: false,
        multiline: this._regExp.multiline,
        global: false,
      });
    }

    this._caseOpsRegExp = new RegExp(/([\s\S]*?)((?:\\[uUlL])+?|)(\$[0-9]+)([\s\S]*?)/g);
  }

  get hasParameters(): boolean {
    return this._hasParameters;
  }

  get pattern(): string {
    return this._replacePattern;
  }

  get regExp(): RegExp {
    return this._regExp;
  }

  /** The replace string for the first match in `text`, or null when the text has no match. */
  getReplaceString(text: string, preserveCase?: boolean): string | null {
    this._regExp.lastIndex = 0;
    const match = this._regExp.exec(text);
    if (!match) return null;
    if (this.hasParameters) {
      const replaceString = this.replaceWithCaseOperations(
        text,
        this._regExp,
        this.buildReplaceString(match, preserveCase),
      );
      if (match[0] === text) return replaceString;
      return replaceString.substr(match.index, match[0].length - (text.length - replaceString.length));
    }
    return this.buildReplaceString(match, preserveCase);
  }

  /**
   * Applies the case operations to the $N they precede, then lets String.replace do the other $N:
   * \u upper-cases one character, \U all the remaining ones, \l and \L lower-case likewise.
   */
  private replaceWithCaseOperations(text: string, regex: RegExp, replaceString: string): string {
    // Short-circuit the common path.
    if (!/\\[uUlL]/.test(replaceString)) return text.replace(regex, replaceString);
    const firstMatch = regex.exec(text);
    if (firstMatch === null) return text.replace(regex, replaceString);

    let patMatch: RegExpExecArray | null;
    let newReplaceString = "";
    let lastIndex = 0;
    let lastMatch = "";
    // For each annotated $N, perform text processing on the parameters and perform the substitution.
    while ((patMatch = this._caseOpsRegExp.exec(replaceString)) !== null) {
      lastIndex = patMatch.index;
      lastMatch = patMatch[0];
      newReplaceString += caseOperated(patMatch, firstMatch);
    }

    // Append any remaining trailing content after the final regex match.
    newReplaceString += replaceString.slice(lastIndex + lastMatch.length);

    return text.replace(regex, newReplaceString);
  }

  buildReplaceString(matches: string[] | null, preserveCase?: boolean): string {
    return preserveCase ? buildReplaceStringWithCasePreserved(matches, this._replacePattern) : this._replacePattern;
  }

  /**
   * \n => LF
   * \t => TAB
   * \\ => \
   * $0 => $& (the whole match in String.replace)
   * everything else stays untouched
   */
  private parseReplaceString(replaceString: string): void {
    let substrFrom = 0;
    let result = "";
    for (let i = 0; i < replaceString.length; i++) {
      const chCode = replaceString.charCodeAt(i);
      if (chCode !== BACKSLASH && chCode !== DOLLAR) continue;
      i++;
      if (i >= replaceString.length) break; // string ends with a \ or a $

      const reference = chCode === BACKSLASH ? backslashReference(replaceString, i) : dollarReference(replaceString, i);
      i = reference.end;
      this._hasParameters ||= reference.isParameter;
      if (reference.replacement) {
        result += replaceString.substring(substrFrom, i - 1) + reference.replacement;
        substrFrom = i + 1;
      }
    }

    if (substrFrom === 0) return; // no replacement occurred

    this._replacePattern = result + replaceString.substring(substrFrom);
  }
}

/**
 * What one match is replaced with, as VS Code's Match.replaceString finds it: through the match text,
 * that with CRLF as LF, the match inside its surrounding text (a lookahead pattern needs it), that
 * with CRLF as LF, and last the raw replace string (a multiline match the pattern does not take).
 */
export function resolveReplacement(
  pattern: ReplacePattern,
  preserveCase: boolean,
  matchText: string,
  contextText?: string,
): string {
  for (const text of [matchText, contextText]) {
    if (text === undefined) continue;
    const replaceString =
      pattern.getReplaceString(text, preserveCase) ?? pattern.getReplaceString(toLf(text), preserveCase);
    if (replaceString !== null) return replaceString;
  }
  return pattern.pattern;
}

/** A span of a text: 0-based lines, UTF-16 columns, the end column exclusive. */
export type Range = { startLine: number; startColumn: number; endLine: number; endColumn: number };

/** One match to replace: where it is, the text it matched, and what replaces it. */
export type Replacement = { range: Range; expected: string; replacement: string };

/** The new text, or the first replacement that does not fit the text (the file changed, or two overlap). */
export type ApplyResult = { ok: true; text: string } | { ok: false; refused: Replacement };

const toLf = (value: string): string => value.replace(/\r\n/g, "\n");

/**
 * Applies the replacements to `text`, in any order: each one goes from the end so earlier offsets
 * stay valid. A range that is not in the text, does not hold its expected text (compared with CRLF
 * as LF) or overlaps another refuses all of them, so nothing is written at the wrong place. Lines
 * keep their line ends; a line break in a replacement follows the line end of the line it starts on,
 * and the last line, which has none, follows the line before it (LF in a one-line text).
 */
export function applyReplacements(text: string, replacements: Replacement[]): ApplyResult {
  const lines = indexLines(text);
  const located: Located[] = [];
  for (const replacement of replacements) {
    const spot = locate(text, replacement, lines);
    if (!spot) return { ok: false, refused: replacement };
    located.push(spot);
  }

  located.sort((a, b) => a.start - b.start || a.end - b.end);
  const overlapping = firstOverlap(located);
  if (overlapping) return { ok: false, refused: overlapping };

  let result = text;
  for (const { replacement, start, end } of located.reverse()) {
    const inserted = lines.isCrlf(replacement.range.startLine)
      ? replacement.replacement.replace(/\r?\n/g, "\r\n")
      : replacement.replacement;
    result = result.slice(0, start) + inserted + result.slice(end);
  }
  return { ok: true, text: result };
}

type Located = { replacement: Replacement; start: number; end: number };

/** Where each line of a text starts, to turn a line and a column into an offset. */
function indexLines(text: string) {
  const starts = [0];
  for (let i = text.indexOf("\n"); i !== -1; i = text.indexOf("\n", i + 1)) starts.push(i + 1);
  const startOf = (line: number): number => starts[line] ?? text.length;
  // Where the content of a line ends: before its terminator, the CR of a CRLF included.
  const contentEnd = (line: number): number => {
    if (line + 1 >= starts.length) return text.length;
    const lf = startOf(line + 1) - 1;
    return text[lf - 1] === "\r" ? lf - 1 : lf;
  };
  return {
    /** The offset of a column, or -1 past the end of its line (the CR of a CRLF is not part of the line). */
    offsetOf(line: number, column: number): number {
      if (line < 0 || line >= starts.length || column < 0) return -1;
      return column <= contentEnd(line) - startOf(line) ? startOf(line) + column : -1;
    },
    /** Whether the line ends in CRLF; the last line has no terminator and takes the one of the line before it. */
    isCrlf(line: number): boolean {
      const terminated = Math.min(line, starts.length - 2);
      return terminated >= 0 && contentEnd(terminated) < startOf(terminated + 1) - 1;
    },
  };
}

/** The offsets of a replacement, or null when its range is not in the text or no longer holds the expected text. */
function locate(text: string, replacement: Replacement, lines: ReturnType<typeof indexLines>): Located | null {
  const { range } = replacement;
  const start = lines.offsetOf(range.startLine, range.startColumn);
  const end = lines.offsetOf(range.endLine, range.endColumn);
  if (start === -1 || end < start || toLf(text.slice(start, end)) !== toLf(replacement.expected)) return null;
  return { replacement, start, end };
}

/** The first replacement, in start order, that begins before the one before it ends. */
function firstOverlap(sorted: Located[]): Replacement | null {
  for (let i = 1; i < sorted.length; i++) {
    const [previous, current] = [sorted[i - 1], sorted[i]];
    if (previous && current && current.start < previous.end) return current.replacement;
  }
  return null;
}
