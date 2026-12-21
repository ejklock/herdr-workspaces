import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { isClaudeCode, type Foreground } from "../../../src/adapters/claude-code/recognize.ts";

const foregroundOf = (name: string, argv: string[]): Foreground => ({ pid: 4242, name, argv, cwd: "/work" });

describe("recognizing Claude Code in a terminal's foreground", () => {
  const claudeCode: [string, Foreground][] = [
    ["started as claude", foregroundOf("claude", ["claude"])],
    ["claude with its own arguments", foregroundOf("claude", ["claude", "--resume", "--model", "opus"])],
    [
      "Node running Claude Code's package",
      foregroundOf("node", ["node", "/usr/lib/node_modules/@anthropic-ai/claude-code/cli.js"]),
    ],
    [
      "Node running the package from a user's prefix",
      foregroundOf("node", [
        "/usr/bin/node",
        "/home/me/.npm-global/lib/node_modules/@anthropic-ai/claude-code/cli.js",
        "-c",
      ]),
    ],
    ["an absolute path ending in /claude", foregroundOf("claude", ["/home/me/.local/bin/claude"])],
    [
      "an absolute path ending in /claude, shown under another name",
      foregroundOf("2.1.351", ["/home/me/.local/share/claude/bin/claude", "--continue"]),
    ],
  ];
  for (const [title, foreground] of claudeCode) {
    it(`recognizes ${title}`, () => {
      assert.equal(isClaudeCode(foreground), true);
    });
  }

  const others: [string, Foreground][] = [
    ["a shell", foregroundOf("zsh", ["-zsh"])],
    ["a shell with no arguments", foregroundOf("zsh", [])],
    ["Node running a server", foregroundOf("node", ["node", "server.js"])],
    [
      "Node running another package's cli.js",
      foregroundOf("node", ["node", "/usr/lib/node_modules/typescript/lib/cli.js"]),
    ],
    [
      "Node running a package that only sits beside Claude Code's",
      foregroundOf("node", ["node", "/usr/lib/node_modules/@anthropic-ai/claude-code-extras/cli.js"]),
    ],
    ["a program called claude-helper", foregroundOf("claude-helper", ["claude-helper"])],
    ["a program in a folder called claude", foregroundOf("tool", ["/home/me/claude/tool"])],
    ["an editor opening a file called claude", foregroundOf("vim", ["vim", "claude"])],
    ["a relative name that only ends in claude", foregroundOf("xclaude", ["./xclaude"])],
    ["no foreground process", null],
  ];
  for (const [title, foreground] of others) {
    it(`does not take ${title} for Claude Code`, () => {
      assert.equal(isClaudeCode(foreground), false);
    });
  }

  const malformed: [string, unknown][] = [
    ["an undefined foreground", undefined],
    ["a foreground that is not an object", "claude"],
    ["a foreground with no argv", { pid: 5, name: "claude" }],
    ["an argv that is a string", { pid: 5, name: "claude", argv: "claude" }],
    ["an argv that is an object", { pid: 5, name: "claude", argv: { 0: "claude", length: 1 } }],
    ["an argv with a number in it", { pid: 5, name: "claude", argv: ["claude", 7] }],
    ["an argv whose program is not text", { pid: 5, name: "claude", argv: [null] }],
  ];
  for (const [title, foreground] of malformed) {
    it(`answers false, never throws, for ${title}`, () => {
      assert.doesNotThrow(() => isClaudeCode(foreground));
      assert.equal(isClaudeCode(foreground), false);
    });
  }
});
