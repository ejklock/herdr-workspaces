import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  CHANGE_RULER_THEME_KEYS,
  COMMIT_FILE_STATUS_THEME_KEYS,
  FILE_MARK_THEME_KEYS,
  PROMPT_LINE_THEME_KEYS,
  SHELL_BLACK,
  SHELL_DIM_BASE,
  SHELL_DRAFT_THEME_KEY,
  SHELL_TEXT,
  SHELL_TOKEN_THEME_KEYS,
  SUB_AGENT_STATE_THEME_KEYS,
  SYNTAX_THEME_KEYS,
  TOOL_RAN_THEME_KEY,
  UNKNOWN_CHANGE_THEME_KEY,
  syntaxColors,
  syntaxHexColors,
} from "@herdr-ade/look";

describe("the theme color each syntax name takes", () => {
  it("is the one table the editor and the diff both draw with", () => {
    assert.deepEqual(SYNTAX_THEME_KEYS, {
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
    });
  });

  const graphite: Record<string, string> = {
    ansi1: "#e06c75",
    ansi2: "#98c379",
    ansi3: "#e5c07b",
    ansi4: "#61afef",
    ansi5: "#c678dd",
    ansi6: "#56b6c2",
    dim: "#5c6370",
    muted: "#7f848e",
    foreground: "#abb2bf",
    border: "#ffffff18",
  };

  it("colors all twelve names from a full theme", () => {
    assert.deepEqual(syntaxColors(graphite), {
      keyword: "#c678dd",
      string: "#98c379",
      comment: "#5c6370",
      function: "#61afef",
      type: "#e5c07b",
      number: "#e06c75",
      constant: "#56b6c2",
      variable: "#abb2bf",
      operator: "#56b6c2",
      punctuation: "#7f848e",
      boolean: "#e5c07b",
      "string.escape": "#56b6c2",
    });
  });

  it("leaves out the names whose theme color is missing", () => {
    const { ansi6: _omitted, ...theme } = graphite;
    const colors = syntaxColors(theme);
    for (const name of ["constant", "operator", "string.escape"]) assert.equal(name in colors, false, name);
    assert.equal(Object.keys(colors).length, 9);
  });

  it("gives an empty theme no colors", () => {
    assert.deepEqual(syntaxColors({}), {});
    assert.deepEqual(syntaxHexColors({}), {});
  });

  it("passes a theme value through as it is, hex or not, where the diff keeps only hex values", () => {
    const theme = {
      ...graphite,
      ansi5: "rgb(1,2,3)",
      ansi4: "#abc",
      dim: "#12345678",
      muted: "#12",
      foreground: "#GGGGGG",
    };
    assert.equal(syntaxColors(theme)["keyword"], "rgb(1,2,3)");
    assert.deepEqual(
      [syntaxHexColors(theme)["keyword"], syntaxHexColors(theme)["function"], syntaxHexColors(theme)["comment"]],
      [undefined, "#abc", "#12345678"],
    );
    assert.equal("punctuation" in syntaxHexColors(theme), false);
    assert.equal("variable" in syntaxHexColors(theme), false);
  });

  it("drops a five-digit and a seven-digit hex, which are no color, and keeps a six-digit one", () => {
    const colors = syntaxHexColors({ ...graphite, ansi5: "#12345", ansi2: "#1234567", ansi4: "#123456" });
    assert.equal("keyword" in colors, false);
    assert.equal("string" in colors, false);
    assert.equal(colors["function"], "#123456");
  });

  it("keeps an uppercase hex and a four-digit hex", () => {
    const colors = syntaxHexColors({ ...graphite, ansi2: "#98C379", ansi3: "#abcd" });
    assert.equal(colors["string"], "#98C379");
    assert.equal(colors["type"], "#abcd");
  });
});

describe("the theme color of a change's mark", () => {
  it("in the file lists: green added, red deleted or untracked, the blocked color for any other mark", () => {
    assert.deepEqual(FILE_MARK_THEME_KEYS, { A: "ansi2", D: "ansi1", U: "ansi1" });
    assert.equal(UNKNOWN_CHANGE_THEME_KEY, "blocked");
  });

  it("in a commit's files: green added, red deleted, the blocked color for any other status", () => {
    assert.deepEqual(COMMIT_FILE_STATUS_THEME_KEYS, { A: "ansi2", D: "ansi1" });
  });

  it("on the diff's ruler: green added, red removed, the blocked color changed", () => {
    assert.deepEqual(CHANGE_RULER_THEME_KEYS, { added: "ansi2", removed: "ansi1", changed: "blocked" });
  });
});

describe("the theme colors of the chat", () => {
  it("name the shell block's token kinds in the terminal's bright colors", () => {
    assert.deepEqual(SHELL_TOKEN_THEME_KEYS, {
      command: "ansi10",
      flag: "ansi14",
      string: "ansi11",
      heredoc: "ansi11",
      variable: "ansi13",
      substitution: "ansi13",
      operator: "ansi12",
      symbol: "ansi12",
    });
  });

  it("keep the shell block's black, text and dim base the same in light and dark themes", () => {
    assert.deepEqual([SHELL_BLACK, SHELL_TEXT, SHELL_DIM_BASE], ["#0c0c0c", "#e4e4e4", "#787878"]);
  });

  it("name the prompt line's parts", () => {
    assert.deepEqual(PROMPT_LINE_THEME_KEYS, {
      arrow: "ansi10",
      folder: "ansi6",
      git: "ansi12",
      branch: "ansi1",
      email: "muted",
    });
  });

  it("name the sub-agent states, the ran mark and the shell draft", () => {
    assert.deepEqual(SUB_AGENT_STATE_THEME_KEYS, { running: "working", done: "ansi2", failed: "blocked" });
    assert.equal(TOOL_RAN_THEME_KEY, "ansi2");
    assert.equal(SHELL_DRAFT_THEME_KEY, "ansi1");
  });
});
