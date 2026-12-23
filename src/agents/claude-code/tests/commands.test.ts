import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readClaudeCodeCommands, type CommandsTarget } from "#claude-code/commands.ts";
import type { Exec, ExecResult } from "@herdr-ade/agent-port";

// Asking Claude Code for its commands: Herdr's `exec` is the only fake. Parsing is driven through canned output; the
// script that starts the agent is run for real against a stand-in `claude` that records how it was started.

/** Stands in the canned output for the id of the request the agent was sent, as a real agent answers with the id it got. */
const SENT_ID = "@@sent-request-id@@";

/** A control answer of the kind Claude Code prints for a request, as one line of its stream. */
const answerLine = (commands: unknown, extra: Record<string, unknown> = {}, requestId = SENT_ID): string =>
  JSON.stringify({
    type: "control_response",
    response: { subtype: "success", request_id: requestId, response: { commands, ...extra } },
  });

/** The request id inside the script's arguments, where the agent is sent its request. */
const sentIdOf = (args: string[]): string => /"request_id":"([^"]+)"/.exec(args[1] ?? "")?.[1] ?? "no-request-found";

/** The canned output, answering the request the call carries. */
const answered = (result: ExecResult, args: string[]): ExecResult => ({
  ...result,
  stdout: result.stdout.replaceAll(SENT_ID, sentIdOf(args)),
});

/** An exec that answers each call with canned output. */
const okExec =
  (stdout: string, code = 0, stderr = ""): Exec =>
  async (_command, args = []) =>
    answered({ code, stdout, stderr }, args);

type Call = { command: string; args: string[]; options: { on?: string | null; timeout?: number } | undefined };

/** An exec that records each call and answers it with a canned result. */
const recordingExec = (result: ExecResult): { exec: Exec; calls: Call[] } => {
  const calls: Call[] = [];
  const exec: Exec = async (command, args = [], options) => {
    calls.push({ command, args, options });
    return answered(result, args);
  };
  return { exec, calls };
};

const target = (overrides: Partial<CommandsTarget> = {}): CommandsTarget => ({
  on: null,
  folder: "/work",
  foreground: { pid: 1, name: "claude", argv: ["claude"], cwd: "/work" },
  ...overrides,
});

let fakeBin = "";
let scratch = "";

/** A stand-in for `claude` that records its parent, folder, config root, arguments and input, then answers the request id it was sent. */
const FAKE_CLAUDE = `#!/bin/sh
input=$(cat)
{
  printf 'parent=%s\\n' "$PPID"
  printf 'cwd=%s\\n' "$(pwd)"
  printf 'config=%s\\n' "\${CLAUDE_CONFIG_DIR-unset}"
  for argument in "$@"; do printf 'arg=%s\\n' "$argument"; done
  printf 'stdin=%s\\n' "$input"
} > "$FAKE_RECORD"
id=$(printf %s "$input" | sed -n 's/.*"request_id":"\\([^"]*\\)".*/\\1/p')
printf '{"type":"control_response","response":{"subtype":"success","request_id":"%s","response":{"commands":[{"name":"compact","description":"Free up context"}],"account":{"email":"me@example.com"}}}}\\n' "$id"
`;

before(() => {
  scratch = realpathSync(mkdtempSync(join(tmpdir(), "commands-test-")));
  fakeBin = join(scratch, "bin");
  mkdirSync(fakeBin);
  writeFileSync(join(fakeBin, "claude"), FAKE_CLAUDE);
  chmodSync(join(fakeBin, "claude"), 0o755);
});

after(() => rmSync(scratch, { recursive: true, force: true }));

describe("reading Claude Code's commands from its answer", () => {
  it("turns an answer into the commands, with their descriptions and argument hints", async () => {
    const commands = [
      { name: "compact", description: "Free up context", argumentHint: "<instructions>" },
      { name: "clear", description: "Start a new session", argumentHint: "[name]" },
      { name: "qa-walkthrough:run", description: "Replay a walkthrough", argumentHint: "" },
    ];
    const answer = await readClaudeCodeCommands(okExec(answerLine(commands) + "\n"), target());
    assert.deepEqual(answer, {
      kind: "commands",
      commands: [
        { name: "compact", description: "Free up context", argumentHint: "<instructions>" },
        { name: "clear", description: "Start a new session", argumentHint: "[name]" },
        { name: "qa-walkthrough:run", description: "Replay a walkthrough" },
      ],
    });
  });

  it("skips the lines that come before the answer", async () => {
    const stdout = [
      JSON.stringify({ type: "system", subtype: "ui_invalidate" }),
      JSON.stringify({ type: "system", subtype: "init", session_id: "s" }),
      answerLine([{ name: "compact" }]),
    ].join("\n");
    const answer = await readClaudeCodeCommands(okExec(stdout), target());
    assert.deepEqual(answer, { kind: "commands", commands: [{ name: "compact" }] });
  });

  it("ignores the answer to another request", async () => {
    const answer = await readClaudeCodeCommands(
      okExec(answerLine([{ name: "compact" }], {}, "someone-else")),
      target(),
    );
    assert.equal(answer.kind, "unknown");
  });

  it("drops a command that has no name", async () => {
    const commands = [
      { description: "nameless" },
      { name: "", description: "empty" },
      { name: "   " },
      { name: 7 },
      { name: "clear" },
    ];
    const answer = await readClaudeCodeCommands(okExec(answerLine(commands)), target());
    assert.deepEqual(answer, { kind: "commands", commands: [{ name: "clear" }] });
  });

  it("lists a name given twice once, keeping the first description that is not empty", async () => {
    const commands = [
      { name: "run", description: "" },
      { name: "run", description: "Runs it", argumentHint: "[x]" },
      { name: "run", description: "Runs something else" },
      { name: "clear", description: "First" },
      { name: "clear", description: "Second" },
    ];
    const answer = await readClaudeCodeCommands(okExec(answerLine(commands)), target());
    assert.deepEqual(answer, {
      kind: "commands",
      commands: [
        { name: "run", description: "Runs it", argumentHint: "[x]" },
        { name: "clear", description: "First" },
      ],
    });
  });

  it("says it cannot tell, with the agent's reason, for an error answer", async () => {
    const stdout = JSON.stringify({
      type: "control_response",
      response: { subtype: "error", request_id: SENT_ID, error: "Unsupported control request subtype" },
    });
    const answer = await readClaudeCodeCommands(okExec(stdout), target());
    assert.deepEqual(answer, {
      kind: "unknown",
      reason: "Claude Code answered with an error: Unsupported control request subtype",
    });
  });

  it("says it cannot tell when the output holds no JSON line", async () => {
    const answer = await readClaudeCodeCommands(okExec("claude: something went wrong\n"), target());
    assert.equal(answer.kind, "unknown");
  });

  it("says it cannot tell, with the program's own words, when it exits with no answer", async () => {
    const answer = await readClaudeCodeCommands(okExec("", 127, "sh: claude: not found\n"), target());
    assert.deepEqual(answer, {
      kind: "unknown",
      reason: "Claude Code exited with 127 and no answer: sh: claude: not found",
    });
  });

  it("says it cannot tell, and does not throw, when the exec times out or cannot start", async () => {
    for (const message of ["timed out after 20000 ms", "machine unreachable"]) {
      const exec: Exec = () => Promise.reject(new Error(message));
      const answer = await readClaudeCodeCommands(exec, target());
      assert.deepEqual(answer, { kind: "unknown", reason: `Claude Code could not be asked: ${message}` });
    }
  });

  it("says it cannot tell when the output is past the size it reads", async () => {
    const huge = answerLine([{ name: "compact", description: "x".repeat(3 * 1024 * 1024) }]);
    const answer = await readClaudeCodeCommands(okExec(huge), target());
    assert.equal(answer.kind, "unknown");
  });

  it("keeps the signed-in account's email when the answer carries it", async () => {
    const answer = await readClaudeCodeCommands(
      okExec(answerLine([{ name: "compact" }], { account: { email: "me@example.com", subscriptionType: "max" } })),
      target(),
    );
    assert.deepEqual(answer, { kind: "commands", commands: [{ name: "compact" }], email: "me@example.com" });
  });

  it("leaves the email out when the answer has none or one that is not text", async () => {
    for (const account of [undefined, {}, { apiKeySource: "ANTHROPIC_API_KEY" }, { email: "" }, { email: 5 }]) {
      const answer = await readClaudeCodeCommands(
        okExec(answerLine([{ name: "compact" }], account === undefined ? {} : { account })),
        target(),
      );
      assert.deepEqual(answer, { kind: "commands", commands: [{ name: "compact" }] });
    }
  });
});

describe("starting the agent's own program", () => {
  /** The program and what follows it: the call's positional arguments after the script, its name, the folder and the config root. */

  it("asks on the agent's machine", async () => {
    const { exec, calls } = recordingExec({ code: 0, stdout: answerLine([]), stderr: "" });
    await readClaudeCodeCommands(exec, target({ on: "build-box" }));
    await readClaudeCodeCommands(exec, target({ on: null }));
    assert.equal(calls[0]?.options?.on, "build-box");
    assert.equal(calls[1]?.options?.on ?? null, null);
    assert.equal(typeof calls[0]?.options?.timeout, "number");
  });
});
