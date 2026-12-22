import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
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

/** The environment the exec gives a program, apart from the PATH: the user's home, and the variables the user's shell sets. */
type ExecEnvironment = { home?: string; variables?: Record<string, string> };

/**
 * Herdr's exec as a real subprocess gives it: the program is found on a PATH that starts with the stand-in's folder, and
 * the home is a scratch folder unless a test names one, so the host's own home and config root never count.
 */
const realExec =
  (record: string, environment: ExecEnvironment = {}): Exec =>
  (command, args = [], options) =>
    new Promise((resolve, reject) => {
      const { CLAUDE_CONFIG_DIR: _theHostsOwn, ...inherited } = process.env;
      const env = {
        ...inherited,
        HOME: environment.home ?? join(scratch, "home"),
        PATH: `${fakeBin}:${process.env["PATH"] ?? ""}`,
        FAKE_RECORD: record,
        ...environment.variables,
      };
      execFile(command, args, { env, timeout: options?.timeout ?? 30000 }, (error, stdout, stderr) => {
        if (error !== null && typeof error.code !== "number") reject(error);
        else resolve({ code: typeof error?.code === "number" ? error.code : 0, stdout, stderr });
      });
    });

const recordOf = (path: string): { parent: string; cwd: string; config: string; args: string[]; stdin: string } => {
  const lines = readFileSync(path, "utf8").split("\n");
  const value = (prefix: string): string => lines.find((line) => line.startsWith(prefix))?.slice(prefix.length) ?? "";
  return {
    parent: value("parent="),
    cwd: value("cwd="),
    config: value("config="),
    args: lines.filter((line) => line.startsWith("arg=")).map((line) => line.slice(4)),
    stdin: value("stdin="),
  };
};

/** A transcript's path under a config root. */
const transcriptUnder = (root: string): string =>
  join(root, "projects", "-project", "0b1c2d3e-0000-4000-8000-000000000000.jsonl");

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
  const programOf = (call: Call): string[] => call.args.slice(5);
  const ask = async (foreground: CommandsTarget["foreground"]): Promise<Call> => {
    const { exec, calls } = recordingExec({ code: 0, stdout: answerLine([]), stderr: "" });
    await readClaudeCodeCommands(exec, target({ foreground }));
    const [call] = calls;
    assert.ok(call !== undefined);
    return call;
  };

  it("runs the program the agent was started as, without its flags", async () => {
    const call = await ask({ pid: 1, name: "claude", argv: ["/usr/local/bin/claude", "--model", "x"], cwd: "/work" });
    assert.deepEqual(programOf(call), ["/usr/local/bin/claude"]);
    assert.equal(call.args.includes("--model"), false);
  });

  it("runs Node with the package's entry file when the agent runs under Node", async () => {
    const entry = "/usr/lib/node_modules/@anthropic-ai/claude-code/cli.js";
    const call = await ask({ pid: 1, name: "node", argv: ["node", entry, "--resume"], cwd: "/work" });
    assert.deepEqual(programOf(call), ["node", entry]);
  });

  it("runs `claude` on the PATH for another program or for none", async () => {
    for (const foreground of [
      { pid: 1, name: "zsh", argv: ["-zsh"], cwd: "/work" },
      { pid: 1, name: "node", argv: ["node", "server.js"], cwd: null },
      null,
    ]) {
      assert.deepEqual(programOf(await ask(foreground)), ["claude"]);
    }
  });

  it("asks on the agent's machine", async () => {
    const { exec, calls } = recordingExec({ code: 0, stdout: answerLine([]), stderr: "" });
    await readClaudeCodeCommands(exec, target({ on: "build-box" }));
    await readClaudeCodeCommands(exec, target({ on: null }));
    assert.equal(calls[0]?.options?.on, "build-box");
    assert.equal(calls[1]?.options?.on ?? null, null);
    assert.equal(typeof calls[0]?.options?.timeout, "number");
  });

  it("starts it in the working folder with the config root, no saved session and hooks off, sending one initialize request", async () => {
    const record = join(scratch, "record-plain");
    const folder = join(scratch, "project");
    const root = join(scratch, "config");
    mkdirSync(folder);
    const transcript = join(root, "projects", "-project", "0b1c2d3e-0000-4000-8000-000000000000.jsonl");
    const answer = await readClaudeCodeCommands(realExec(record), target({ folder, transcript }));
    assert.deepEqual(answer, {
      kind: "commands",
      commands: [{ name: "compact", description: "Free up context" }],
      email: "me@example.com",
    });
    const started = recordOf(record);
    assert.equal(started.cwd, folder);
    assert.equal(started.config, root);
    for (const wanted of ["-p", "--no-session-persistence"])
      assert.ok(started.args.includes(wanted), `${wanted} is passed`);
    assert.equal(started.args.includes("--strict-mcp-config"), false, "the user's MCP servers are left as they are");
    assert.equal(started.args[started.args.indexOf("--settings") + 1], '{"disableAllHooks":true}');
    assert.equal(started.args[started.args.indexOf("--input-format") + 1], "stream-json");
    assert.equal(started.args[started.args.indexOf("--output-format") + 1], "stream-json");
    const request = JSON.parse(started.stdin) as { request_id: string };
    assert.deepEqual(request, {
      type: "control_request",
      request_id: request.request_id,
      request: { subtype: "initialize" },
    });
  });

  describe("the config root", () => {
    const ask = async (
      name: string,
      environment: ExecEnvironment,
      transcript: string | undefined,
    ): Promise<ReturnType<typeof recordOf>> => {
      const record = join(scratch, `record-${name}`);
      const folder = join(scratch, `folder-${name}`);
      mkdirSync(folder);
      await readClaudeCodeCommands(
        realExec(record, environment),
        target(transcript === undefined ? { folder } : { folder, transcript }),
      );
      return recordOf(record);
    };

    it("leaves the variable unset when no transcript says where the root is", async () => {
      assert.equal((await ask("no-transcript", {}, undefined)).config, "unset");
    });

    it("leaves the variable unset for a transcript under the user's default folder, which is how the agent itself reads its state", async () => {
      const home = join(scratch, "home-default");
      assert.equal((await ask("default", { home }, transcriptUnder(join(home, ".claude")))).config, "unset");
    });

    it("leaves the variable unset for the default folder when the user's home is written with a trailing slash", async () => {
      const home = join(scratch, "home-slash");
      assert.equal(
        (await ask("default-slash", { home: `${home}/` }, transcriptUnder(join(home, ".claude")))).config,
        "unset",
      );
    });

    it("sets the variable to a root that is not the default folder", async () => {
      const home = join(scratch, "home-other");
      const other = join(scratch, "another config");
      assert.equal((await ask("other", { home }, transcriptUnder(other))).config, other);
      const lookalike = join(home, ".claude-work");
      assert.equal((await ask("lookalike", { home }, transcriptUnder(lookalike))).config, lookalike);
    });

    it("sets the variable to the root when the exec's environment sets another", async () => {
      const home = join(scratch, "home-set");
      const other = join(scratch, "other-root");
      const started = await ask(
        "env-differs",
        { home, variables: { CLAUDE_CONFIG_DIR: join(scratch, "from-env") } },
        transcriptUnder(other),
      );
      assert.equal(started.config, other);
    });

    it("unsets a variable the exec's environment sets to another root, for a transcript under the default folder", async () => {
      const home = join(scratch, "home-env-differs-default");
      const started = await ask(
        "env-other-default",
        { home, variables: { CLAUDE_CONFIG_DIR: join(scratch, "from-env-other") } },
        transcriptUnder(join(home, ".claude")),
      );
      assert.equal(started.config, "unset");
    });

    it("keeps a variable the exec's environment already sets to the default folder, with or without a trailing slash", async () => {
      const home = join(scratch, "home-env-same");
      const defaultRoot = join(home, ".claude");
      for (const [name, value] of [
        ["plain", defaultRoot],
        ["slash", `${defaultRoot}/`],
      ] as const) {
        const started = await ask(
          `env-same-${name}`,
          { home, variables: { CLAUDE_CONFIG_DIR: value } },
          transcriptUnder(defaultRoot),
        );
        assert.equal(started.config, value);
      }
    });

    it("leaves the exec's own setting of the variable as it is when no transcript names a root", async () => {
      const fromEnv = join(scratch, "from-env-no-transcript");
      assert.equal(
        (await ask("env-no-transcript", { variables: { CLAUDE_CONFIG_DIR: fromEnv } }, undefined)).config,
        fromEnv,
      );
    });
  });

  it("becomes the agent's program, so no shell stays between the exec and it to be left behind", async () => {
    const record = join(scratch, "record-exec");
    const folder = join(scratch, "folder-exec");
    mkdirSync(folder);
    await readClaudeCodeCommands(realExec(record), target({ folder }));
    assert.equal(recordOf(record).parent, String(process.pid));
  });

  it("resolves a program given as a relative path from the working folder", async () => {
    const record = join(scratch, "record-relative");
    const folder = join(scratch, "folder-relative");
    mkdirSync(join(folder, "node_modules", ".bin"), { recursive: true });
    writeFileSync(
      join(folder, "node_modules", ".bin", "claude"),
      FAKE_CLAUDE.replace('"name":"compact"', '"name":"from-the-folder"'),
    );
    chmodSync(join(folder, "node_modules", ".bin", "claude"), 0o755);
    const foreground = { pid: 1, name: "claude", argv: ["./node_modules/.bin/claude", "--resume"], cwd: folder };
    const answer = await readClaudeCodeCommands(realExec(record), target({ folder, foreground }));
    assert.deepEqual(answer.kind === "commands" && answer.commands.map((command) => command.name), ["from-the-folder"]);
    assert.equal(recordOf(record).cwd, folder);
  });

  it("runs nothing from a working folder or config root that holds spaces, quotes, $(...) and backticks", async () => {
    const record = join(scratch, "record-hostile");
    const markers = ["pwned-subshell", "pwned-backtick", "pwned-semicolon"];
    const hostile = (name: string): string =>
      join(scratch, `${name} "quoted" 'single' $(touch ${markers[0]}) \`touch ${markers[1]}\` ; touch ${markers[2]}`);
    const folder = hostile("folder");
    const root = hostile("root");
    mkdirSync(folder);
    const transcript = join(root, "projects", "-folder", "0b1c2d3e-0000-4000-8000-000000000000.jsonl");
    const answer = await readClaudeCodeCommands(realExec(record), target({ folder, transcript }));
    assert.equal(answer.kind, "commands");
    const started = recordOf(record);
    assert.equal(started.cwd, folder);
    assert.equal(started.config, root);
    for (const marker of markers) {
      for (const place of [process.cwd(), folder, root, scratch])
        assert.equal(existsSync(join(place, marker)), false, `${marker} was not made in ${place}`);
    }
  });

  it("says it cannot tell when the working folder does not exist", async () => {
    const answer = await readClaudeCodeCommands(
      realExec(join(scratch, "record-gone")),
      target({ folder: join(scratch, "no-such-folder") }),
    );
    assert.equal(answer.kind, "unknown");
  });
});
