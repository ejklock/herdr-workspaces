import type { Color } from "./palette.ts";

/** The theme color names a view draws a syntax name with. */
export type SyntaxName =
  | "keyword"
  | "string"
  | "comment"
  | "function"
  | "type"
  | "number"
  | "constant"
  | "variable"
  | "operator"
  | "punctuation"
  | "boolean"
  | "string.escape";

/** The theme color each syntax name takes, the same in the editor and in the diff. */
export const SYNTAX_THEME_KEYS: Readonly<Record<SyntaxName, string>> = {
  keyword: "ansi5",
  string: "ansi2",
  comment: "dim",
  function: "ansi4",
  type: "ansi3",
  number: "ansi1",
  constant: "ansi6",
  variable: "foreground",
  operator: "ansi6",
  punctuation: "muted",
  boolean: "ansi3",
  "string.escape": "ansi6",
};

const HEX = /^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;

/**
 * The color of each syntax name from the theme, as the editor draws it.
 *
 * @param {Record<string, string>} theme - The app's named theme colors.
 * @returns {Record<string, string>} Each name's theme value, as it is; a name whose theme color is missing is left out.
 */
export function syntaxColors(theme: Record<string, string>): Record<string, string> {
  const colors: Record<string, string> = {};
  for (const [name, key] of Object.entries(SYNTAX_THEME_KEYS)) {
    const value = theme[key];
    if (value !== undefined) colors[name] = value;
  }
  return colors;
}

/**
 * The color of each syntax name from the theme, as the diff draws it.
 *
 * @param {Record<string, string>} theme - The app's named theme colors.
 * @returns {Partial<Record<SyntaxName, Color>>} Each name's theme value; a name whose theme color is missing or not hex is left out.
 */
export function syntaxHexColors(theme: Record<string, string>): Partial<Record<SyntaxName, Color>> {
  const colors: Partial<Record<SyntaxName, Color>> = {};
  for (const [name, key] of Object.entries(SYNTAX_THEME_KEYS) as [SyntaxName, string][]) {
    const value = theme[key];
    if (value !== undefined && HEX.test(value)) colors[name] = value as Color;
  }
  return colors;
}

/** The theme color of a mark that says nothing about the change: the file's mark is none of the known ones. */
export const UNKNOWN_CHANGE_THEME_KEY = "blocked";

/** The theme color of a changed file's mark in the file lists: green added, red deleted or untracked. */
export const FILE_MARK_THEME_KEYS: Readonly<Record<string, string>> = { A: "ansi2", D: "ansi1", U: "ansi1" };

/** The theme color of a file's status in a commit: green added, red deleted. */
export const COMMIT_FILE_STATUS_THEME_KEYS: Readonly<Record<string, string>> = { A: "ansi2", D: "ansi1" };

/** The theme color of each mark on the diff's ruler. */
export const CHANGE_RULER_THEME_KEYS = { added: "ansi2", removed: "ansi1", changed: "blocked" } as const;

/** The block's black: a terminal's own, the same in light and dark themes. */
export const SHELL_BLACK: Color = "#0c0c0c";

/** The block's text: a terminal's light gray. */
export const SHELL_TEXT: Color = "#e4e4e4";

/** The gray the block's prompt, comments and "…" are drawn in at half strength, before it is made legible on the black. */
export const SHELL_DIM_BASE: Color = "#787878";

/** The theme color each kind of shell token takes; a kind left out is drawn in the block's text color. */
export const SHELL_TOKEN_THEME_KEYS = {
  command: "ansi10",
  flag: "ansi14",
  string: "ansi11",
  heredoc: "ansi11",
  variable: "ansi13",
  substitution: "ansi13",
  operator: "ansi12",
  symbol: "ansi12",
} as const;

/** The theme color of each part of the chat's prompt line. */
export const PROMPT_LINE_THEME_KEYS = {
  arrow: "ansi10",
  folder: "ansi6",
  git: "ansi12",
  branch: "ansi1",
  email: "muted",
} as const;

/** The theme color of a sub-agent in each state. */
export const SUB_AGENT_STATE_THEME_KEYS = { running: "working", done: "ansi2", failed: "blocked" } as const;

/** The theme's terminal green, which the mark of a call that ran takes. */
export const TOOL_RAN_THEME_KEY = "ansi2";

/** The theme's red, which the card's border and status mark take while the draft is a shell command. */
export const SHELL_DRAFT_THEME_KEY = "ansi1";
