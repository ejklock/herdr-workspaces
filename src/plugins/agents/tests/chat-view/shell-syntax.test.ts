import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  consoleLines,
  contrast,
  legibleOn,
  shellFences,
  shellLines,
  shellTokens,
  type ShellToken,
} from "../../src/chat-view/shell-syntax.ts";

// The chat draws a shell command in a black block, colored by its syntax and broken before its top-level &&, ||, | and
// ; when it does not fit. These cases fix how the command splits into tokens, where it breaks, which Markdown fences
// count as shell and how the syntax colors stay legible on the black.

/** The tokens that are not spaces or line ends, as "kind:text". */
const marked = (command: string): string[] =>
  shellTokens(command)
    .filter((token) => token.kind !== "space" && token.kind !== "newline")
    .map((token) => `${token.kind}:${token.text}`);

/** Each line's text, joined back. */
const lineTexts = (lines: readonly (readonly ShellToken[])[]): string[] =>
  lines.map((line) => line.map((token) => token.text).join(""));

describe("a command's tokens", () => {
  it("give back the command when joined", () => {
    const command = `cd app && FOO=1 npm run "test:e2e" -- --grep='a|b' $(git rev-parse HEAD) | tee out.log # done\ncat <<EOF\nx && y\nEOF`;
    assert.equal(
      shellTokens(command)
        .map((token) => token.text)
        .join(""),
      command,
    );
  });

  it("give back every command when joined, whatever whitespace it holds", () => {
    const alphabet = [
      "a",
      "-",
      " ",
      "\t",
      "\n",
      "\r",
      "\v",
      "\f",
      "\u00a0",
      "\u2003",
      "&",
      "|",
      ";",
      "(",
      ")",
      "{",
      "}",
      "'",
      '"',
      "$",
      "`",
      "\\",
      "<",
      ">",
      "#",
      "=",
    ];
    let seed = 7;
    const next = (): number => (seed = (seed * 1103515245 + 12345) % 2147483648);
    for (let round = 0; round < 500; round += 1) {
      const command = Array.from({ length: next() % 40 }, () => alphabet[next() % alphabet.length]).join("");
      assert.equal(
        shellTokens(command)
          .map((token) => token.text)
          .join(""),
        command,
        JSON.stringify(command),
      );
    }
    for (const command of ["ls\r\necho hi", "echo\u00a0hi", "echo a\u000bb", "echo a\fb", "\r", ""])
      assert.equal(
        shellTokens(command)
          .map((token) => token.text)
          .join(""),
        command,
        JSON.stringify(command),
      );
  });

  it("mark the command name, its flags and its words", () => {
    assert.deepEqual(marked("git commit -m msg --amend"), [
      "command:git",
      "word:commit",
      "flag:-m",
      "word:msg",
      "flag:--amend",
    ]);
  });

  it("mark the first word after each operator as a command", () => {
    assert.deepEqual(marked("a && b || c | d; e"), [
      "command:a",
      "operator:&&",
      "command:b",
      "operator:||",
      "command:c",
      "operator:|",
      "command:d",
      "operator:;",
      "command:e",
    ]);
  });

  it("keep && and | inside quotes in the string", () => {
    assert.deepEqual(marked(`echo "a && b" 'c | d'`), ["command:echo", 'string:"a && b"', "string:'c | d'"]);
  });

  it("keep an escaped quote inside its string", () => {
    assert.deepEqual(marked(String.raw`echo "say \"hi\" && go"`), [
      "command:echo",
      String.raw`string:"say \"hi\" && go"`,
    ]);
  });

  it("mark $VAR and ${VAR} as variables", () => {
    assert.deepEqual(marked("echo $HOME ${USER}x"), ["command:echo", "variable:$HOME", "variable:${USER}", "word:x"]);
  });

  it("take $(…) whole, an operator inside it included", () => {
    assert.deepEqual(marked("echo $(ls | wc -l) done"), ["command:echo", "substitution:$(ls | wc -l)", "word:done"]);
  });

  it("take a nested $(…) whole", () => {
    assert.deepEqual(marked("echo $(dirname $(pwd))"), ["command:echo", "substitution:$(dirname $(pwd))"]);
  });

  it("mark a variable assignment before the command and keep the command after it", () => {
    assert.deepEqual(marked("NODE_ENV=test npm ci"), ["variable:NODE_ENV=", "word:test", "command:npm", "word:ci"]);
  });

  it("mark a heredoc's marker and body and resume after its terminator", () => {
    assert.deepEqual(marked("cat <<'EOF' | sort\nb && a\nEOF\nls"), [
      "command:cat",
      "heredoc:<<'EOF'",
      "operator:|",
      "command:sort",
      "heredoc:b && a",
      "heredoc:EOF",
      "command:ls",
    ]);
  });

  it("mark a comment to the end of its line, and not a # inside a word", () => {
    assert.deepEqual(marked("echo a#b # it && that\nls"), [
      "command:echo",
      "word:a#b",
      "comment:# it && that",
      "command:ls",
    ]);
  });

  it("run an unterminated quote to the end without failing", () => {
    assert.deepEqual(marked(`echo "a && b`), ["command:echo", `string:"a && b`]);
  });

  it("mark redirections apart from the operators that break", () => {
    assert.deepEqual(marked("make 2>&1 > out.log &"), [
      "command:make",
      "symbol:2>&1",
      "symbol:>",
      "word:out.log",
      "symbol:&",
    ]);
  });
});

describe("a command's lines in the block", () => {
  const command = `cd app && npm ci && npm run "e2e && more" | tee out.log`;

  it("stay one line when the command fits", () => {
    assert.deepEqual(lineTexts(shellLines(shellTokens(command), command.length)), [command]);
  });

  it("break before each top-level operator when the command is one column too wide, the rest indented", () => {
    assert.deepEqual(lineTexts(shellLines(shellTokens(command), command.length - 1)), [
      "cd app",
      "  && npm ci",
      `  && npm run "e2e && more"`,
      "  | tee out.log",
    ]);
  });

  it("never break at an operator inside $(…)", () => {
    const tokens = shellTokens("echo $(a && b | c) ; ls");
    assert.deepEqual(lineTexts(shellLines(tokens, 5)), ["echo $(a && b | c)", "  ; ls"]);
  });

  it("break each of the command's own lines apart", () => {
    assert.deepEqual(lineTexts(shellLines(shellTokens("a && b\nshort"), 5)), ["a", "  && b", "short"]);
  });

  it("never breaks inside a subshell or a brace group", () => {
    assert.deepEqual(lineTexts(shellLines(shellTokens("(cd app && npm ci) && npm test --long"), 20)), [
      "(cd app && npm ci)",
      "  && npm test --long",
    ]);
    assert.deepEqual(lineTexts(shellLines(shellTokens("{ a; b; } || echo failed_here_long"), 20)), [
      "{ a; b; }",
      "  || echo failed_here_long",
    ]);
  });

  it("keep a heredoc's body lines as they are", () => {
    assert.deepEqual(lineTexts(shellLines(shellTokens("cat <<EOF && ls\nx | y | z | w\nEOF"), 6)), [
      "cat <<EOF",
      "  && ls",
      "x | y | z | w",
      "EOF",
    ]);
  });
});

describe("the agent's Markdown around shell fences", () => {
  it("cuts a sh fence out of the text around it", () => {
    assert.deepEqual(shellFences("Run:\n\n```sh\nnpm ci && npm test\n```\n\nThen look."), [
      { kind: "markdown", text: "Run:\n" },
      { kind: "shell", code: "npm ci && npm test", console: false },
      { kind: "markdown", text: "\nThen look." },
    ]);
  });

  it("takes bash, shell, zsh and console fences, and ~~~ fences, by the info string's first word", () => {
    const kinds = ["```bash\na\n```", "```shell title\na\n```", "~~~zsh\na\n~~~", "```Console\n$ a\n```"].map((md) =>
      shellFences(md).map((segment) => segment.kind),
    );
    assert.deepEqual(kinds, [["shell"], ["shell"], ["shell"], ["shell"]]);
  });

  it("leaves a fence of another language in the Markdown, and a shell fence inside it", () => {
    const md = "````md\n```sh\nls\n```\n````";
    assert.deepEqual(shellFences(md), [{ kind: "markdown", text: md }]);
  });

  it("leaves an indented fence inside a list in the Markdown", () => {
    const md = "1. Run\n   ```sh\n   ls\n   ```";
    assert.deepEqual(shellFences(md), [{ kind: "markdown", text: md }]);
  });

  it("reads a sh fence whose lines start with a $ prompt as a console fence", () => {
    assert.deepEqual(shellFences("```sh\n$ echo ok\nok\n```"), [
      { kind: "shell", code: "$ echo ok\nok", console: true },
    ]);
  });

  it("runs an unclosed shell fence to the end", () => {
    assert.deepEqual(shellFences("```sh\nls\npwd"), [{ kind: "shell", code: "ls\npwd", console: false }]);
  });

  it("marks a console fence's prompt lines as commands and the rest as output", () => {
    assert.deepEqual(consoleLines("$ npm test\nok 1\n% ls"), [
      { kind: "command", text: "npm test" },
      { kind: "output", text: "ok 1" },
      { kind: "command", text: "ls" },
    ]);
  });
});

describe("a syntax color on the black block", () => {
  it("is kept when it already reads at 4.5:1", () => {
    assert.equal(legibleOn("#0c0c0c", "#ffffff"), "#ffffff");
  });

  it("is lightened until it reads at 4.5:1 when it is too dark", () => {
    const lightened = legibleOn("#0c0c0c", "#0000aa");
    assert.ok(contrast("#0c0c0c", "#0000aa") < 4.5);
    assert.ok(contrast("#0c0c0c", lightened) >= 4.5, lightened);
  });
});
