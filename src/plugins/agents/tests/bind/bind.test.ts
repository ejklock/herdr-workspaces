import { afterEach, beforeEach, describe, it, mock } from "node:test";
import assert from "node:assert/strict";
import { TerminalBinder, type BindableTerminal, type Binding } from "../../src/bind/bind.ts";
import type { HelperRun, HelperRunner, HelperRunners, HelperTarget, MachineSystem } from "@herdr-ade/agent-port";

const SESSION = "11111111-2222-4333-8444-555555555555";
const NEXT_SESSION = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
const transcriptOf = (id: string) => `/home/me/.claude/projects/-work/${id}.jsonl`;
/** The local time a binder given no clock of its own reads, so what it says it asked at is known. */
const NOW = 1_000_000;

beforeEach(() => mock.method(Date, "now", () => NOW));
afterEach(() => mock.restoreAll());
const windowsTranscriptOf = (id: string) => `C:\\Users\\me\\.claude\\projects\\-work\\${id}.jsonl`;

type Asked = { target: HelperTarget; args: string[] };
type Answer = HelperRun | ((args: string[]) => HelperRun | Promise<HelperRun>);

/**
 * Runners whose runs answer through `answer` and are recorded with the terminal they were asked for. With a `system`
 * the runners tell it as their machine's; without one they cannot tell, as a runner that never probed.
 */
function fakeRunners(answer: Answer, system?: MachineSystem): { runners: HelperRunners; asked: Asked[] } {
  const asked: Asked[] = [];
  const runners: HelperRunners = {
    runnerFor: (target): HelperRunner => ({
      run: async (args) => {
        asked.push({ target, args });
        return typeof answer === "function" ? answer(args) : answer;
      },
      ...(system === undefined ? {} : { system: async () => system }),
    }),
  };
  return { runners, asked };
}

const ran = (stdout: string, code = 0, stderr = ""): HelperRun => ({ kind: "ran", code, stdout, stderr });
const bindAnswer = (id = SESSION, path = transcriptOf(id)): HelperRun => ran(`${id}\n${path}\n`);

const claude = (pid = 4242, turn = 1): BindableTerminal => ({
  terminal: "t7",
  machine: null,
  local: true,
  turn,
  foreground: { pid, name: "claude", argv: ["claude"], cwd: "/work" },
});

const bound = (id = SESSION, askedAt = NOW): Binding => ({
  kind: "bound",
  agent: "claude-code",
  sessionId: id,
  transcript: transcriptOf(id),
  askedAt,
});

const cantTellBecause = (binding: Binding): string => {
  assert.equal(binding.kind, "cant-tell");
  return binding.kind === "cant-tell" ? binding.reason : "";
};

describe("binding a terminal to its Claude Code session", () => {
  it("asks the helper for the foreground pid and answers the session and its transcript", async () => {
    const { runners, asked } = fakeRunners(bindAnswer());
    const binding = await new TerminalBinder(runners).bindTerminal(claude(4242));
    assert.deepEqual(binding, bound());
    assert.deepEqual(asked, [{ target: { terminal: "t7", machine: null, local: true }, args: ["bind", "4242"] }]);
  });

  it("asks on the terminal's own machine when the terminal is not on this computer", async () => {
    const { runners, asked } = fakeRunners(bindAnswer());
    const remote: BindableTerminal = { ...claude(), terminal: "build/t3", machine: "build", local: false };
    assert.deepEqual(await new TerminalBinder(runners).bindTerminal(remote), bound());
    assert.deepEqual(
      asked.map((entry) => entry.target),
      [{ terminal: "build/t3", machine: "build", local: false }],
    );
  });

  it("does not ask again for the same pid and turn", async () => {
    const { runners, asked } = fakeRunners(bindAnswer());
    const binder = new TerminalBinder(runners);
    const first = await binder.bindTerminal(claude(4242, 3));
    const second = await binder.bindTerminal(claude(4242, 3));
    assert.deepEqual([first, second, asked.length], [bound(), bound(), 1]);
  });

  it("shares one ask between calls made while it is still running", async () => {
    let release: (run: HelperRun) => void = () => {};
    const { runners, asked } = fakeRunners(() => new Promise<HelperRun>((resolve) => (release = resolve)));
    const binder = new TerminalBinder(runners);
    const first = binder.bindTerminal(claude(4242, 3));
    const second = binder.bindTerminal(claude(4242, 3));
    release(bindAnswer());
    assert.deepEqual([await first, await second, asked.length], [bound(), bound(), 1]);
  });

  it("asks again, and answers the new session, when the turn is one higher: the conversation was cleared", async () => {
    let id = SESSION;
    const { runners, asked } = fakeRunners(() => bindAnswer(id));
    const binder = new TerminalBinder(runners);
    const before = await binder.bindTerminal(claude(4242, 3));
    id = NEXT_SESSION;
    const after = await binder.bindTerminal(claude(4242, 4));
    assert.deepEqual([before, after, asked.length], [bound(SESSION), bound(NEXT_SESSION), 2]);
  });

  it("asks again once a session answer is 20 seconds old though the pid and turn are the same: /resume or a fork in a long turn", async () => {
    let id = SESSION;
    let clock = 1_000;
    const { runners, asked } = fakeRunners(() => bindAnswer(id));
    const binder = new TerminalBinder(runners, () => clock);
    const first = await binder.bindTerminal(claude(4242, 3));
    id = NEXT_SESSION;
    clock += 20_000 - 1;
    const justBefore = await binder.bindTerminal(claude(4242, 3));
    clock += 1;
    const after = await binder.bindTerminal(claude(4242, 3));
    assert.deepEqual(
      [first, justBefore, after, asked.length],
      [bound(SESSION, 1_000), bound(SESSION, 1_000), bound(NEXT_SESSION, 21_000), 2],
    );
  });

  it("asks the helper again at the chat's 30 s recheck even when the asks take time, so the recheck is not answered from memory", async () => {
    let id = SESSION;
    let clock = 0;
    // Each ask takes 50 ms, as `hc get` and the helper do: the first answer lands at 100 ms, the recheck reaches the
    // binder 50 ms after its 30 s mark.
    const { runners, asked } = fakeRunners(() => {
      clock += 50;
      return bindAnswer(id);
    });
    const binder = new TerminalBinder(runners, () => clock);
    clock = 50;
    const first = await binder.bindTerminal(claude(4242, 3));
    id = NEXT_SESSION;
    clock = 30_050;
    const recheck = await binder.bindTerminal(claude(4242, 3));
    assert.deepEqual([first, recheck, asked.length], [bound(SESSION, 50), bound(NEXT_SESSION, 30_050), 2]);
  });

  it("asks again when the foreground pid changed", async () => {
    const { runners, asked } = fakeRunners(bindAnswer());
    const binder = new TerminalBinder(runners);
    await binder.bindTerminal(claude(4242, 3));
    await binder.bindTerminal(claude(4300, 3));
    assert.deepEqual(
      asked.map((entry) => entry.args),
      [
        ["bind", "4242"],
        ["bind", "4300"],
      ],
    );
  });

  it("keeps each terminal's answer apart", async () => {
    const { runners, asked } = fakeRunners((args) => bindAnswer(args[1] === "4242" ? SESSION : NEXT_SESSION));
    const binder = new TerminalBinder(runners);
    const other: BindableTerminal = { ...claude(4300, 3), terminal: "t8" };
    const results = [
      await binder.bindTerminal(claude(4242, 3)),
      await binder.bindTerminal(other),
      await binder.bindTerminal(claude(4242, 3)),
    ];
    assert.deepEqual([results, asked.length], [[bound(SESSION), bound(NEXT_SESSION), bound(SESSION)], 2]);
  });

  describe("when the helper could not tell", () => {
    it("answers from memory for 5 seconds on the same pid and turn", async () => {
      let clock = 1_000;
      const { runners, asked } = fakeRunners(ran("can't tell\n"));
      const binder = new TerminalBinder(runners, () => clock);
      const first = await binder.bindTerminal(claude(4242, 1));
      clock += 5_000 - 1;
      const justBefore = await binder.bindTerminal(claude(4242, 1));
      assert.deepEqual([first.kind, justBefore.kind, asked.length], ["cant-tell", "cant-tell", 1]);
    });

    it("asks the helper again from 5 seconds on, and answers the session it now finds", async () => {
      let answer = ran("can't tell\n");
      let clock = 1_000;
      const { runners, asked } = fakeRunners(() => answer);
      const binder = new TerminalBinder(runners, () => clock);
      const first = await binder.bindTerminal(claude(4242, 1));
      answer = bindAnswer();
      clock += 5_000;
      const after = await binder.bindTerminal(claude(4242, 1));
      assert.deepEqual([first.kind, after, asked.length], ["cant-tell", bound(SESSION, 6_000), 2]);
    });

    it("asks again at once when the turn is higher, before the 5 seconds have passed", async () => {
      let answer = ran("can't tell\n");
      const { runners, asked } = fakeRunners(() => answer);
      const binder = new TerminalBinder(runners, () => 1_000);
      const early = await binder.bindTerminal(claude(4242, 1));
      answer = bindAnswer();
      const nextTurn = await binder.bindTerminal(claude(4242, 2));
      assert.deepEqual([early.kind, nextTurn, asked.length], ["cant-tell", bound(SESSION, 1_000), 2]);
    });
  });

  const notClaudeCode: [string, BindableTerminal["foreground"]][] = [
    ["a shell", { pid: 4242, name: "zsh", argv: ["-zsh"] }],
    ["Node running a server", { pid: 4242, name: "node", argv: ["node", "server.js"] }],
    ["nothing in the foreground", null],
  ];
  for (const [title, foreground] of notClaudeCode) {
    it(`does not ask the helper when the foreground is ${title}`, async () => {
      const { runners, asked } = fakeRunners(bindAnswer());
      const binding = await new TerminalBinder(runners).bindTerminal({ ...claude(), foreground });
      assert.deepEqual([binding.kind, asked.length], ["cant-tell", 0]);
      assert.match(cantTellBecause(binding), /not Claude Code/);
    });
  }

  const malformedForegrounds: [string, unknown][] = [
    ["undefined", undefined],
    ["a process with no argv", { pid: 5, name: "claude" }],
    ["a process whose argv is a string", { pid: 5, name: "claude", argv: "claude" }],
    ["a process whose argv holds a number", { pid: 5, name: "claude", argv: ["claude", 7] }],
  ];
  for (const [title, foreground] of malformedForegrounds) {
    it(`answers can't tell, without asking and without rejecting, when the foreground is ${title}`, async () => {
      const { runners, asked } = fakeRunners(bindAnswer());
      const pending = new TerminalBinder(runners).bindTerminal({
        ...claude(),
        foreground,
      } as unknown as BindableTerminal);
      await assert.doesNotReject(pending);
      const binding = await pending.catch((): Binding => ({
        kind: "bound",
        agent: "claude-code",
        sessionId: "",
        transcript: "",
      }));
      assert.deepEqual([binding.kind, asked.length], ["cant-tell", 0]);
    });
  }

  const invalidPids: [string, number][] = [
    ["zero", 0],
    ["negative", -4],
    ["a fraction", 12.5],
    ["not a number", Number.NaN],
    ["infinite", Number.POSITIVE_INFINITY],
    ["the first one past the largest", 4_194_304],
    ["far past the largest", 99_999_999_999],
  ];
  for (const [title, pid] of invalidPids) {
    it(`never sends a pid that is ${title}`, async () => {
      const { runners, asked } = fakeRunners(bindAnswer());
      const binding = await new TerminalBinder(runners).bindTerminal(claude(pid));
      assert.deepEqual([binding.kind, asked.length], ["cant-tell", 0]);
      assert.match(cantTellBecause(binding), /pid/);
    });
  }

  it("sends the largest pid below the limit", async () => {
    const { runners, asked } = fakeRunners(bindAnswer());
    await new TerminalBinder(runners).bindTerminal(claude(4_194_303));
    assert.deepEqual(
      asked.map((entry) => entry.args),
      [["bind", "4194303"]],
    );
  });

  it("sends a pid past Linux's largest to a Windows machine, up to the largest 32-bit number, where a process id is that wide", async () => {
    for (const pid of [4_194_304, 4_194_305, 100_000_000, 4_294_967_295]) {
      const { runners, asked } = fakeRunners(ran(`${SESSION}\n${windowsTranscriptOf(SESSION)}\n`), "windows");
      const binding = await new TerminalBinder(runners).bindTerminal(claude(pid));
      assert.deepEqual(
        [binding.kind, asked.map((entry) => entry.args)],
        ["bound", [["bind", String(pid)]]],
        String(pid),
      );
    }
  });

  const windowsInvalidPids: [string, number][] = [
    ["zero", 0],
    ["negative", -4],
    ["a fraction", 12.5],
    ["not a number", Number.NaN],
    ["infinite", Number.POSITIVE_INFINITY],
    ["the first one past the largest 32-bit number", 4_294_967_296],
  ];
  for (const [title, pid] of windowsInvalidPids) {
    it(`never sends a pid that is ${title} to a Windows machine`, async () => {
      const { runners, asked } = fakeRunners(bindAnswer(), "windows");
      const binding = await new TerminalBinder(runners).bindTerminal(claude(pid));
      assert.deepEqual([binding.kind, asked.length], ["cant-tell", 0]);
      assert.match(cantTellBecause(binding), /pid/);
    });
  }

  for (const [title, system] of [
    ["a Unix machine", "unix"],
    ["a machine whose system is not known", undefined],
  ] as const) {
    it(`never sends a pid past Linux's largest to ${title}`, async () => {
      for (const pid of [4_194_304, 4_194_305, 4_294_967_295]) {
        const { runners, asked } = fakeRunners(bindAnswer(), system);
        const binding = await new TerminalBinder(runners).bindTerminal(claude(pid));
        assert.deepEqual([binding.kind, asked.length], ["cant-tell", 0], String(pid));
        assert.match(cantTellBecause(binding), /pid/);
      }
    });
  }

  it("can't tell, naming the machine's lack of a binary, when the runner says it is unsupported", async () => {
    const { runners } = fakeRunners({ kind: "unsupported", message: "can't read conversations on this machine" });
    const binding = await new TerminalBinder(runners).bindTerminal(claude());
    assert.equal(cantTellBecause(binding), "can't read conversations on this machine");
  });

  it("can't tell, naming the failure, when the run failed", async () => {
    const { runners } = fakeRunners({
      kind: "failed",
      message: "the reader helper is not installed; run the installer",
    });
    const binding = await new TerminalBinder(runners).bindTerminal(claude());
    assert.equal(cantTellBecause(binding), "the reader helper is not installed; run the installer");
  });

  it("can't tell, naming the exit code and the helper's complaint, when the helper exits non-zero", async () => {
    const { runners } = fakeRunners(ran("", 2, "pid refused: 0\n"));
    const binding = await new TerminalBinder(runners).bindTerminal(claude());
    assert.equal(cantTellBecause(binding), "the reader helper exited with code 2: pid refused: 0");
  });

  it("can't tell, saying so, when the helper answers can't tell", async () => {
    const { runners } = fakeRunners(ran("can't tell\n"));
    const binding = await new TerminalBinder(runners).bindTerminal(claude());
    assert.equal(cantTellBecause(binding), "the helper could not tell which session the terminal is in");
  });

  it("can't tell, saying the conversation has no transcript yet and naming its session, when the helper says so", async () => {
    const { runners } = fakeRunners(ran(`no transcript yet ${SESSION}\n`));
    const binding = await new TerminalBinder(runners).bindTerminal(claude());
    assert.deepEqual(binding, {
      kind: "cant-tell",
      reason: "the conversation has no transcript yet",
      sessionId: SESSION,
    });
  });

  it("asks the helper again on the next ask for the same pid and turn after it said there is no transcript yet", async () => {
    let answer = ran(`no transcript yet ${SESSION}\n`);
    const { runners, asked } = fakeRunners(() => answer);
    const binder = new TerminalBinder(runners, () => 1_000);
    const early = await binder.bindTerminal(claude(4242, 3));
    answer = bindAnswer();
    const later = await binder.bindTerminal(claude(4242, 3));
    assert.deepEqual([early.kind, later, asked.length], ["cant-tell", bound(SESSION, 1_000), 2]);
  });

  const noTranscriptMalformed: [string, string][] = [
    ["no id", "no transcript yet\n"],
    ["no id after a trailing space", "no transcript yet \n"],
    ["an id that is not a UUID", "no transcript yet ../etc\n"],
    ["an id with a stray character", `no transcript yet ${SESSION.slice(0, -1)}g\n`],
    ["a second line", `no transcript yet ${SESSION}\nextra\n`],
    ["a path after the id", `no transcript yet ${SESSION} ${transcriptOf(SESSION)}\n`],
    ["a carriage return", `no transcript yet ${SESSION}\r\n`],
  ];
  for (const [title, stdout] of noTranscriptMalformed) {
    it(`can't tell, temporarily and with no session, when the helper's no-transcript answer has ${title}`, async () => {
      let clock = 0;
      let answer = ran(stdout);
      const { runners, asked } = fakeRunners(() => answer);
      const binder = new TerminalBinder(runners, () => clock);
      const binding = await binder.bindTerminal(claude(4242, 3));
      assert.equal(binding.kind, "cant-tell");
      assert.equal("sessionId" in binding, false);
      assert.match(cantTellBecause(binding), /answer/);
      answer = bindAnswer();
      await binder.bindTerminal(claude(4242, 3));
      const beforeRetry = asked.length;
      clock += 10_000;
      assert.deepEqual(
        [beforeRetry, await binder.bindTerminal(claude(4242, 3)), asked.length],
        [1, bound(SESSION, 10_000), 2],
      );
    });
  }

  const malformed: [string, string][] = [
    ["nothing", ""],
    ["one line", `${SESSION}\n`],
    ["an id that is not a UUID", `../etc\n${transcriptOf("x")}\n`],
    ["an id with a stray character", `${SESSION.slice(0, -1)}g\n${transcriptOf(SESSION.slice(0, -1) + "g")}\n`],
    ["a relative path", `${SESSION}\nprojects/-work/${SESSION}.jsonl\n`],
    ["a path to another session's file", `${SESSION}\n${transcriptOf(NEXT_SESSION)}\n`],
    ["a path that is not a transcript", `${SESSION}\n/home/me/.claude/projects/-work/notes.txt\n`],
    ["a third line", `${SESSION}\n${transcriptOf(SESSION)}\nextra\n`],
    ["a control character in the path", `${SESSION}\n/home/me/\u0007/${SESSION}.jsonl\n`],
    ["a carriage return", `${SESSION}\r\n${transcriptOf(SESSION)}\r\n`],
    ["an empty path", `${SESSION}\n\n`],
  ];
  for (const [title, stdout] of malformed) {
    it(`can't tell when the helper's answer has ${title}`, async () => {
      const { runners } = fakeRunners(ran(stdout));
      const binding = await new TerminalBinder(runners).bindTerminal(claude());
      assert.equal(binding.kind, "cant-tell");
      assert.match(cantTellBecause(binding), /answer/);
    });
  }

  it("takes a Windows machine's transcript path, a drive path with backslashes", async () => {
    const { runners } = fakeRunners(ran(`${SESSION}\n${windowsTranscriptOf(SESSION)}\n`), "windows");
    const binding = await new TerminalBinder(runners).bindTerminal(claude());
    assert.deepEqual(binding, { ...bound(), transcript: windowsTranscriptOf(SESSION) });
  });

  const malformedForWindows: [string, string][] = [
    ["a Unix path", `${SESSION}\n${transcriptOf(SESSION)}\n`],
    ["a relative path", `${SESSION}\nprojects\\-work\\${SESSION}.jsonl\n`],
    ["a drive-relative path", `${SESSION}\nC:projects\\-work\\${SESSION}.jsonl\n`],
    ["a path with forward slashes", `${SESSION}\nC:/Users/me/.claude/projects/-work/${SESSION}.jsonl\n`],
    ["another session's file", `${SESSION}\n${windowsTranscriptOf(NEXT_SESSION)}\n`],
    ["a name that is not a transcript", `${SESSION}\nC:\\Users\\me\\notes.txt\n`],
    ["a control character", `${SESSION}\nC:\\Users\\\u0007\\${SESSION}.jsonl\n`],
  ];
  for (const [title, stdout] of malformedForWindows) {
    it(`can't tell when a Windows machine's answer has ${title}`, async () => {
      const { runners } = fakeRunners(ran(stdout), "windows");
      const binding = await new TerminalBinder(runners).bindTerminal(claude());
      assert.equal(binding.kind, "cant-tell");
      assert.match(cantTellBecause(binding), /answer/);
    });
  }

  it("can't tell when a Unix machine, or one of unknown system, answers a Windows path", async () => {
    for (const system of ["unix", undefined] as const) {
      const { runners } = fakeRunners(ran(`${SESSION}\n${windowsTranscriptOf(SESSION)}\n`), system);
      const binding = await new TerminalBinder(runners).bindTerminal(claude());
      assert.match(cantTellBecause(binding), /answer/, String(system));
    }
  });

  it("takes a path that holds spaces", async () => {
    const path = `/home/me/my config/projects/-work/${SESSION}.jsonl`;
    const { runners } = fakeRunners(ran(`${SESSION}\n${path}\n`));
    assert.deepEqual(await new TerminalBinder(runners).bindTerminal(claude()), { ...bound(), transcript: path });
  });
});

describe("asking again after a temporary failure", () => {
  const RETRY_AFTER_MS = 10_000;
  const temporary: [string, HelperRun][] = [
    ["a run that failed", { kind: "failed", message: "the machine is unreachable" }],
    ["a machine with no binary", { kind: "unsupported", message: "can't read conversations on this machine" }],
    ["a helper that exited non-zero", ran("", 4, "I/O error")],
    ["an answer that is not a binding", ran("garbage\n")],
  ];
  for (const [title, failure] of temporary) {
    it(`asks again once 10 seconds have passed after ${title}, and not before`, async () => {
      let clock = 1_000;
      let answer: HelperRun = failure;
      const { runners, asked } = fakeRunners(() => answer);
      const binder = new TerminalBinder(runners, () => clock);
      const first = await binder.bindTerminal(claude(4242, 3));
      clock += RETRY_AFTER_MS - 1;
      const justBefore = await binder.bindTerminal(claude(4242, 3));
      const askedBefore = asked.length;
      clock += 1;
      answer = bindAnswer();
      const justAfter = await binder.bindTerminal(claude(4242, 3));
      assert.deepEqual(
        [first.kind, justBefore, askedBefore, justAfter, asked.length],
        ["cant-tell", first, 1, bound(SESSION, 11_000), 2],
      );
    });
  }

  it("asks at once, however recently it failed, when the turn changes", async () => {
    const clock = 0;
    const { runners, asked } = fakeRunners({ kind: "failed", message: "the machine is unreachable" });
    const binder = new TerminalBinder(runners, () => clock);
    await binder.bindTerminal(claude(4242, 3));
    await binder.bindTerminal(claude(4242, 4));
    assert.equal(asked.length, 2);
  });
});

describe("the time a binding says the helper was asked for its reading", () => {
  it("is when the ask was made, not when the helper answered", async () => {
    let clock = 1_000;
    const { runners } = fakeRunners(() => {
      clock = 5_000;
      return bindAnswer();
    });
    const binding = await new TerminalBinder(runners, () => clock).bindTerminal(claude(4242, 3));
    assert.deepEqual(binding, bound(SESSION, 1_000));
  });

  it("stays that of the first ask for an answer given again from memory", async () => {
    let clock = 1_000;
    const { runners, asked } = fakeRunners(bindAnswer());
    const binder = new TerminalBinder(runners, () => clock);
    await binder.bindTerminal(claude(4242, 3));
    clock = 11_000;
    assert.deepEqual([await binder.bindTerminal(claude(4242, 3)), asked.length], [bound(SESSION, 1_000), 1]);
  });
});

describe("forgetting a terminal", () => {
  it("asks again for a terminal that was forgotten, though its pid and turn are the same", async () => {
    const { runners, asked } = fakeRunners(bindAnswer());
    const binder = new TerminalBinder(runners);
    await binder.bindTerminal(claude(4242, 3));
    binder.forget("t7");
    await binder.bindTerminal(claude(4242, 3));
    assert.equal(asked.length, 2);
  });

  it("keeps the other terminals' answers when one is forgotten", async () => {
    const { runners, asked } = fakeRunners(bindAnswer());
    const binder = new TerminalBinder(runners);
    const other: BindableTerminal = { ...claude(4300, 3), terminal: "t8" };
    await binder.bindTerminal(claude(4242, 3));
    await binder.bindTerminal(other);
    binder.forget("t7");
    await binder.bindTerminal(other);
    assert.equal(asked.length, 2);
  });
});
