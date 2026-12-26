import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { CHAT_PROGRAM_KEYS, hasChatAdapter } from "../../src/adapters/chat-programs.ts";
import { adapterChooser, harnessFor, promptReaderFor, requestAdapterFor } from "../../src/adapters/registry.ts";
import { describeTerminal, type BindableTerminal, type HcRun } from "../../src/bind/bind.ts";
import { ChatSession } from "../../src/chat-view/session.ts";
import { claudeCodeRequestKeys, readClaudeCodeRequest } from "@herdr-ade/agent-claude-code";
import type { Exec, HelperRun, HelperRunner, HelperRunners, HelperTarget } from "@herdr-ade/agent-port";

// The adapter the chat view chooses for the program Herdr detects in a terminal, driven through the real binder,
// follower and conversation with a fake of the helper's runner.

const SESSION = "11111111-2222-4333-8444-555555555555";
const TRANSCRIPT = `/home/me/.claude/projects/-work/${SESSION}.jsonl`;

type Run = { target: HelperTarget; args: string[] };

function fakeRunners(answer: (args: string[]) => HelperRun): { runners: HelperRunners; runs: Run[] } {
  const runs: Run[] = [];
  const runners: HelperRunners = {
    runnerFor: (target): HelperRunner => ({
      run: async (args) => {
        runs.push({ target, args });
        return answer(args);
      },
    }),
  };
  return { runners, runs };
}

const clock = { now: () => 0, sleep: () => Promise.resolve() };

/** An exec for the tests that never run a program. */
const noExec: Exec = () => Promise.reject(new Error("no program was expected to run"));

describe("the adapter the chat view chooses", () => {
  it("reads Claude Code and Pi by the program key Herdr detects, and no other program", () => {
    const choose = adapterChooser(
      fakeRunners(() => ({ kind: "ran", code: 0, stdout: "", stderr: "" })).runners,
      clock,
      noExec,
    );
    assert.notEqual(choose("claude"), undefined);
    assert.notEqual(choose("pi"), undefined);
    for (const key of ["", "shell", "opencode", "program"]) assert.equal(choose(key), undefined, key);
  });

  it("is chosen for exactly the programs the pane headers offer the chat button on, and for Pi, whose button waits", () => {
    const choose = adapterChooser(
      fakeRunners(() => ({ kind: "ran", code: 0, stdout: "", stderr: "" })).runners,
      clock,
      noExec,
    );
    for (const key of ["claude", "", "shell", "opencode", "program", "agent", "nvim"])
      assert.equal(hasChatAdapter(key), choose(key) !== undefined, key);
    assert.deepEqual([hasChatAdapter("pi"), choose("pi") !== undefined], [false, true]);
  });

  it("binds a Claude Code terminal through the helper of its machine", async () => {
    const { runners, runs } = fakeRunners(() => ({
      kind: "ran",
      code: 0,
      stdout: `${SESSION}\n${TRANSCRIPT}\n`,
      stderr: "",
    }));
    const adapter = adapterChooser(runners, clock, noExec)("claude");
    const foreground = { pid: 4242, name: "claude", argv: ["claude"] };
    const binding = await adapter?.bind({ terminal: "box/t3", machine: "box", local: false, foreground, turn: 1 });
    assert.deepEqual(binding, {
      kind: "bound",
      agent: "claude-code",
      sessionId: SESSION,
      transcript: TRANSCRIPT,
      askedAt: 0,
    });
    assert.deepEqual(runs, [{ target: { terminal: "box/t3", machine: "box", local: false }, args: ["bind", "4242"] }]);
  });

  it("keeps a terminal's binding until the session forgets the terminal", async () => {
    const { runners, runs } = fakeRunners(() => ({
      kind: "ran",
      code: 0,
      stdout: `${SESSION}\n${TRANSCRIPT}\n`,
      stderr: "",
    }));
    const adapter = adapterChooser(runners, clock, noExec)("claude");
    const terminal = {
      terminal: "t3",
      machine: null,
      local: true,
      foreground: { pid: 4242, name: "claude", argv: ["claude"] },
      turn: 1,
    };
    await adapter?.bind(terminal);
    await adapter?.bind(terminal);
    assert.equal(runs.length, 1);
    adapter?.forget("t3");
    await adapter?.bind(terminal);
    assert.equal(runs.length, 2);
  });

  it("follows the transcript through the helper of the terminal's machine", async () => {
    const { runners, runs } = fakeRunners(() => ({
      kind: "ran",
      code: 0,
      stdout: "F\t0\t0\t0\t0\t\t801:1a2b3c\n",
      stderr: "",
    }));
    const adapter = adapterChooser(runners, clock, noExec)("claude");
    const follower = adapter?.follow({ terminal: "t3", machine: null, local: true }, TRANSCRIPT);
    const opened = await follower?.open();
    follower?.close();
    assert.equal(opened?.kind, "lines");
    assert.equal(runs[0]?.args[0], "follow");
    assert.deepEqual(runs[0]?.target, { terminal: "t3", machine: null, local: true });
  });

  it("makes a conversation with no turns, for the first lines to be fed to", () => {
    const adapter = adapterChooser(
      fakeRunners(() => ({ kind: "ran", code: 0, stdout: "", stderr: "" })).runners,
      clock,
      noExec,
    )("claude");
    assert.deepEqual(adapter?.newConversation().turns(), []);
  });

  it("asks Claude Code for its commands through the exec of the agent's machine, in its folder and config root", async () => {
    const calls: { command: string; args: string[]; on: string | null | undefined }[] = [];
    const stdout = JSON.stringify({
      type: "control_response",
      response: {
        subtype: "success",
        request_id: "commands",
        response: { commands: [{ name: "compact", description: "Free up context" }] },
      },
    });
    const exec: Exec = async (command, args = [], options) => {
      calls.push({ command, args, on: options?.on });
      return { code: 0, stdout: `${stdout}\n`, stderr: "" };
    };
    const adapter = adapterChooser(
      fakeRunners(() => ({ kind: "ran", code: 0, stdout: "", stderr: "" })).runners,
      clock,
      exec,
    )("claude");
    const foreground = { pid: 4242, name: "claude", argv: ["claude"], cwd: "/work" };
    const answer = await adapter?.commands({ on: "box", folder: "/work", foreground, transcript: TRANSCRIPT });
    assert.deepEqual(answer, { kind: "commands", commands: [{ name: "compact", description: "Free up context" }] });
    assert.equal(calls.length, 1);
    assert.deepEqual([calls[0]?.command, calls[0]?.on], ["sh", "box"]);
    assert.deepEqual(calls[0]?.args.slice(2, 6), ["claude-commands", "/work", "/home/me/.claude", "claude"]);
  });

  it("answers why the commands could not be read when Claude Code gives none", async () => {
    const exec: Exec = async () => ({ code: 1, stdout: "", stderr: "not signed in" });
    const adapter = adapterChooser(
      fakeRunners(() => ({ kind: "ran", code: 0, stdout: "", stderr: "" })).runners,
      clock,
      exec,
    )("claude");
    const answer = await adapter?.commands({ on: null, folder: "/work", foreground: null });
    assert.deepEqual(answer, { kind: "unknown", reason: "Claude Code exited with 1 and no answer: not signed in" });
  });
});

const SCREENS = join(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
  "..",
  "..",
  "agents",
  "claude-code",
  "tests",
  "fixtures",
);

describe("the prompt reading the chat view chooses", () => {
  it("reads Claude Code's prompt by the program key Herdr detects, and no other program's", () => {
    const read = promptReaderFor("claude");
    const drafted = read?.(readFileSync(join(SCREENS, "draft-one-line.txt"), "utf8"));
    assert.deepEqual(drafted?.kind === "draft" ? { text: drafted.text, appendable: drafted.appendable } : drafted, {
      text: "hello",
      appendable: true,
    });
    assert.equal(read?.(readFileSync(join(SCREENS, "empty.txt"), "utf8"))?.kind, "empty");
    for (const key of ["", "shell", "pi", "opencode", "program"]) assert.equal(promptReaderFor(key), undefined, key);
  });
});

describe("the request reading the chat view chooses", () => {
  it("reads and answers Claude Code's questions, plans and permissions, and no other program's", () => {
    assert.deepEqual(requestAdapterFor("claude"), { read: readClaudeCodeRequest, keys: claudeCodeRequestKeys });
    for (const key of ["", "shell", "pi", "opencode", "__proto__", "toString"])
      assert.equal(requestAdapterFor(key), undefined, key);
  });
});

describe("the registry's adapter object per harness", () => {
  const runners = fakeRunners(() => ({ kind: "ran", code: 0, stdout: "", stderr: "" })).runners;

  it("holds Claude Code's adapter under the program key Herdr detects, with a chat to offer (Proves: the five lookups for Claude Code)", () => {
    const adapter = harnessFor("claude");
    assert.notEqual(adapter, undefined);
    assert.equal(adapter?.programKey, "claude");
    assert.deepEqual(adapter?.newConversation().turns(), []);
    assert.notEqual(adapter?.chat, undefined);
    assert.equal(hasChatAdapter("claude"), true);
    assert.notEqual(promptReaderFor("claude"), undefined);
    assert.notEqual(requestAdapterFor("claude"), undefined);
    assert.notEqual(adapterChooser(runners, clock, noExec)("claude"), undefined);
  });

  it("holds Pi's adapter, which has a chat session but no button, prompt or request reading yet (Proves: the five lookups for Pi)", () => {
    const adapter = harnessFor("pi");
    assert.notEqual(adapter, undefined);
    assert.equal(adapter?.programKey, "pi");
    assert.deepEqual(adapter?.newConversation().turns(), []);
    assert.notEqual(adapter?.chat, undefined);
    assert.equal(hasChatAdapter("pi"), false);
    assert.equal(promptReaderFor("pi"), undefined);
    assert.equal(requestAdapterFor("pi"), undefined);
    assert.notEqual(adapterChooser(runners, clock, noExec)("pi"), undefined);
  });

  it("answers every lookup with nothing for a harness it does not hold, whatever the key (Proves: the five lookups for an unknown harness)", () => {
    for (const key of ["", "shell", "opencode", "program", "Claude", "__proto__", "toString", "constructor"]) {
      assert.equal(harnessFor(key), undefined, key);
      assert.equal(hasChatAdapter(key), false, key);
      assert.equal(promptReaderFor(key), undefined, key);
      assert.equal(requestAdapterFor(key), undefined, key);
      assert.equal(adapterChooser(runners, clock, noExec)(key), undefined, key);
    }
  });

  it("holds a harness with a chat for every key the chat toggle offers, and chooses a session adapter for it (Proves: no offered chat key goes without a harness)", () => {
    const choose = adapterChooser(runners, clock, noExec);
    for (const key of CHAT_PROGRAM_KEYS) {
      assert.notEqual(harnessFor(key)?.chat, undefined, `${key} has a harness with a chat`);
      assert.notEqual(choose(key), undefined, `${key} has a session adapter`);
    }
  });

  it("gives one binder to every call of the chooser it returned, and a new one to each chooser (Proves: one binder per chooser)", async () => {
    const answer = (): HelperRun => ({
      kind: "ran",
      code: 0,
      stdout: `${SESSION}\n${TRANSCRIPT}\n`,
      stderr: "",
    });
    const { runners: counted, runs } = fakeRunners(answer);
    const choose = adapterChooser(counted, clock, noExec);
    const terminal = {
      terminal: "t3",
      machine: null,
      local: true,
      foreground: { pid: 4242, name: "claude", argv: ["claude"] },
      turn: 1,
    };
    await choose("claude")?.bind(terminal);
    await choose("claude")?.bind(terminal);
    assert.equal(runs.length, 1);
    await adapterChooser(counted, clock, noExec)("claude")?.bind(terminal);
    assert.equal(runs.length, 2);
  });
});

describe("the session adapter the chat view chooses for Pi", () => {
  const PI_SESSION = "01a28c06-bb9a-77ca-a9f1-abfbdb4cb532";
  const PI_ROOT = "/home/me/.pi/agent/sessions";
  const PI_FILE = `${PI_ROOT}/--work--/${PI_SESSION}.jsonl`;
  /** `hc get --json` of a Pi herdr-core started with these flags: Pi rewrites its title, so only `argv` keeps them. */
  const startedPi = (flags: readonly string[]) => ({
    pid: 1304,
    argv: ["pi", "--offline", "--no-context-files", ...flags],
    foreground: { argv: ["pi"], cwd: "/work", name: "pi", pid: 1304 },
    status: null,
    turn: 0,
  });
  /** `hc get --json` of a Pi typed into an hc shell: the process hc started is the shell. */
  const typedPi = {
    pid: 1069,
    argv: ["bash"],
    foreground: { argv: ["pi", "--session", PI_FILE], cwd: "/work", name: "pi", pid: 1097 },
    status: null,
    turn: 0,
  };
  const hcAnswering =
    (answer: unknown): HcRun =>
    () =>
      Promise.resolve({ code: 0, stdout: JSON.stringify(answer), stderr: "" });

  /** The terminal Herdr describes, as the chat session and the usage watch hand it to the adapter. */
  async function describedPi(answer: unknown): Promise<BindableTerminal> {
    const described = await describeTerminal(hcAnswering(answer), "box/t4", 0);
    assert.equal(described.kind, "described");
    if (described.kind !== "described") throw new Error("not described");
    const { kind: _described, ...told } = described;
    return { terminal: "box/t4", machine: "box", local: false, ...told };
  }

  it("binds a Pi that Herdr started with a session file from the argv Herdr started it with, and runs no helper for it", async () => {
    const { runners, runs } = fakeRunners(() => ({ kind: "ran", code: 0, stdout: "", stderr: "" }));
    const adapter = adapterChooser(runners, clock, noExec)("pi");
    const binding = await adapter?.bind(await describedPi(startedPi(["--session", PI_FILE])));
    assert.deepEqual(binding, { kind: "bound", agent: "pi", sessionId: PI_SESSION, transcript: PI_FILE });
    assert.deepEqual(runs, []);
  });

  it("cannot tell a Pi started with no session file, and says what it lacks", async () => {
    const { runners } = fakeRunners(() => ({ kind: "ran", code: 0, stdout: "", stderr: "" }));
    const binding = await adapterChooser(runners, clock, noExec)("pi")?.bind(await describedPi(startedPi([])));
    assert.equal(binding?.kind, "cant-tell");
    assert.match(binding?.kind === "cant-tell" ? binding.reason : "", /--session/);
  });

  it("cannot tell a Pi typed into a shell, even with flags in its foreground's argv", async () => {
    const { runners } = fakeRunners(() => ({ kind: "ran", code: 0, stdout: "", stderr: "" }));
    const binding = await adapterChooser(runners, clock, noExec)("pi")?.bind(await describedPi(typedPi));
    assert.match(binding?.kind === "cant-tell" ? binding.reason : "", /did not start/);
  });

  it("is followed by the chat session from what hc says of the terminal, through the helper of its machine", async () => {
    const asleep = { now: () => 0, sleep: () => new Promise<void>(() => undefined) };
    const { runners, runs } = fakeRunners(() => ({ kind: "ran", code: 3, stdout: "", stderr: "missing" }));
    const real = adapterChooser(runners, asleep, noExec)("pi");
    const session = new ChatSession({
      hc: hcAnswering(startedPi(["--session", PI_FILE])),
      adapterFor: (key) => (key === "pi" ? real : undefined),
      exec: noExec,
      clock: asleep,
      worksIn: () => undefined,
      changed: () => undefined,
    });
    const shown = { terminal: "box/t4", machine: "box", local: false, programKey: "pi", turn: 0 };
    session.observe({ shown, open: new Set(["box/t4"]) });
    for (let tick = 0; tick < 20; tick += 1) await new Promise((resolve) => setImmediate(resolve));
    session.observe({ shown: undefined, open: new Set(["box/t4"]) });
    assert.deepEqual([runs[0]?.args[0], runs[0]?.args[1], runs[0]?.args[4]], ["follow", PI_ROOT, PI_FILE]);
  });

  it("follows the session file below the folder above its own, through the helper of the terminal's machine", async () => {
    const { runners, runs } = fakeRunners(() => ({
      kind: "ran",
      code: 0,
      stdout: "F\t0\t0\t0\t0\t\t801:1a2b3c\n",
      stderr: "",
    }));
    const target = { terminal: "box/t4", machine: "box", local: false };
    const follower = adapterChooser(runners, clock, noExec)("pi")?.follow(target, PI_FILE);
    const opened = await follower?.open();
    follower?.close();
    assert.equal(opened?.kind, "lines");
    assert.deepEqual([runs[0]?.args[0], runs[0]?.args[1], runs[0]?.args[4]], ["follow", PI_ROOT, PI_FILE]);
    assert.deepEqual(runs[0]?.target, target);
  });

  it("refuses to follow a file the helper would refuse, and runs nothing", async () => {
    const { runners, runs } = fakeRunners(() => ({ kind: "ran", code: 0, stdout: "", stderr: "" }));
    const follower = adapterChooser(
      runners,
      clock,
      noExec,
    )("pi")?.follow(
      { terminal: "t4", machine: null, local: true },
      `${PI_ROOT}/--work--/2026-12-19T01-59-41-211Z_${PI_SESSION}.jsonl`,
    );
    const opened = await follower?.open();
    follower?.close();
    assert.equal(opened?.kind, "refused");
    assert.deepEqual(runs, []);
  });

  it("answers that Pi lists no commands to the chat, and runs nothing", async () => {
    const commands = await adapterChooser(
      fakeRunners(() => ({ kind: "ran", code: 0, stdout: "", stderr: "" })).runners,
      clock,
      noExec,
    )("pi")?.commands({ terminal: "t4", machine: null, local: true, folder: "/work" } as never);
    assert.equal(commands?.kind, "unknown");
  });

  it("shows no sub-agents for Pi", () => {
    const adapter = adapterChooser(
      fakeRunners(() => ({ kind: "ran", code: 0, stdout: "", stderr: "" })).runners,
      clock,
      noExec,
    )("pi");
    assert.notEqual(adapter, undefined);
    assert.equal(adapter?.subAgents, undefined);
  });
});
