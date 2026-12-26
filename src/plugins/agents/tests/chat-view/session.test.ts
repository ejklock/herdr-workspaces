import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  ChatSession,
  type Observation,
  type SessionAdapter,
  type SessionState,
  type ShownTerminal,
} from "../../src/chat-view/session.ts";
import type { ImageSource } from "../../src/chat-view/images.ts";
import { TerminalBinder, type BindableTerminal, type Binding } from "../../src/bind/bind.ts";
import type { Clock, EarlierAnswer, NextAnswer, OpenAnswer, TranscriptFollower } from "../../src/follow/follow.ts";
import type { CommandsTarget } from "@herdr-ade/agent-claude-code";
import type { SubAgentSource } from "../../src/chat-view/subagents.ts";
import type {
  CommandsAnswer,
  ConversationSource,
  ExecResult,
  FollowLine,
  HelperTarget,
  SubAgentIds,
  SubAgentState,
  Turn,
  TurnItem,
} from "@herdr-ade/agent-port";

// The session controller of the terminal the chat shows, driven by fakes of everything outside the process: Herdr's
// `hc`, the agent's adapter (binder, follower, conversation) and the clock.

const SESSION_A = "11111111-2222-4333-8444-555555555555";
const SESSION_B = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
const transcriptOf = (id: string) => `/home/me/.claude/projects/-work/${id}.jsonl`;
const bound = (id: string): Binding => ({
  kind: "bound",
  agent: "claude-code",
  sessionId: id,
  transcript: transcriptOf(id),
});

/** Lets every promise that can settle settle: the fakes only answer through promises. */
const settle = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

/** A clock the test moves: `sleep` ends when `advance` passes its time. */
class FakeClock implements Clock {
  private time = 0;
  private sleepers: { at: number; wake: () => void }[] = [];
  now = (): number => this.time;
  sleep = (milliseconds: number): Promise<void> =>
    new Promise((wake) => this.sleepers.push({ at: this.time + milliseconds, wake }));
  async advance(milliseconds: number): Promise<void> {
    const target = this.time + milliseconds;
    await settle();
    for (;;) {
      const due = this.sleepers.filter((sleeper) => sleeper.at <= target).sort((a, b) => a.at - b.at)[0];
      if (due === undefined) break;
      this.sleepers = this.sleepers.filter((sleeper) => sleeper !== due);
      this.time = Math.max(this.time, due.at);
      due.wake();
      await settle();
    }
    this.time = target;
  }
}

const lineAt = (text: string, start = 0): FollowLine => ({ start, end: start + text.length + 1, text });
type ConversationFaults = { reset?: () => void; append?: () => void };
/** A line `agent:<call id>:<state>[:<agent id>]` is a turn whose one item is the call that started that sub-agent. */
function agentItems(text: string): TurnItem[] {
  const [mark, callId = "", state = "running", agentId] = text.split(":");
  if (mark !== "agent") return [];
  const view = {
    kind: "agent",
    agentType: "Explore",
    task: "Look",
    background: false,
    agentId: agentId ?? null,
    state: state as SubAgentState,
    toolUses: null,
    durationMs: null,
    summary: null,
  } as const;
  return [{ kind: "tool-call", id: `item-${callId}`, callId, name: "Agent", input: {}, result: null, view }];
}
const turnNamed = (id: string): Turn => ({ id, items: agentItems(id), startedAt: null, endedAt: null, finished: true });

/** A conversation whose turns are the texts of the lines it was given, so what the session fed it can be read back. */
class FakeConversation implements ConversationSource {
  readonly log: string[] = [];
  private readonly faults: ConversationFaults;
  /** `faults` is what the test runs when the session feeds lines, to make the conversation throw. */
  constructor(faults: ConversationFaults = {}) {
    this.faults = faults;
  }
  private held: string[] = [];
  private drawn: readonly Turn[] = [];
  private redraw(): void {
    this.drawn = this.held.map(turnNamed);
  }
  reset(lines: readonly FollowLine[]): void {
    this.faults.reset?.();
    this.log.push(`reset ${lines.map((line) => line.text).join(",")}`);
    this.held = lines.map((line) => line.text);
    this.redraw();
  }
  append(lines: readonly FollowLine[]): void {
    this.faults.append?.();
    this.log.push(`append ${lines.map((line) => line.text).join(",")}`);
    this.held = [...this.held, ...lines.map((line) => line.text)];
    this.redraw();
  }
  prepend(lines: readonly FollowLine[]): void {
    this.log.push(`prepend ${lines.map((line) => line.text).join(",")}`);
    this.held = [...lines.map((line) => line.text), ...this.held];
    this.redraw();
  }
  turns(): readonly Turn[] {
    return this.drawn;
  }
  /** The label the conversation says its permission mode has; the test sets it. */
  label: string | undefined;
  permissionLabel(): string | undefined {
    return this.label;
  }
  readonly shellPrefix = "!";
}

type Waiter<T> = (answer: T) => void;

/** A follower whose waits end when the test says so; `automatic` answers each `next` at once instead. */
class FakeFollower implements TranscriptFollower {
  readonly transcript: string;
  opened: OpenAnswer = { kind: "lines", lines: [lineAt("first")] };
  automatic: (() => NextAnswer) | undefined;
  nextCalls = 0;
  earlierCalls = 0;
  closed = false;
  private nexts: Waiter<NextAnswer>[] = [];
  private earliers: Waiter<EarlierAnswer>[] = [];
  constructor(transcript: string) {
    this.transcript = transcript;
  }
  open(): Promise<OpenAnswer> {
    return Promise.resolve(this.opened);
  }
  next(): Promise<NextAnswer> {
    this.nextCalls += 1;
    if (this.closed) return Promise.resolve({ kind: "closed" });
    if (this.automatic !== undefined) return Promise.resolve(this.automatic());
    return new Promise((resolve) => this.nexts.push(resolve));
  }
  earlier(): Promise<EarlierAnswer> {
    this.earlierCalls += 1;
    return new Promise((resolve) => this.earliers.push(resolve));
  }
  close(): void {
    this.closed = true;
    for (const resolve of this.nexts.splice(0)) resolve({ kind: "closed" });
    for (const resolve of this.earliers.splice(0)) resolve({ kind: "closed" });
  }
  /** Ends the wait that `next` is in. */
  answerNext(answer: NextAnswer): void {
    this.nexts.shift()?.(answer);
  }
  answerEarlier(answer: EarlierAnswer): void {
    this.earliers.shift()?.(answer);
  }
  get waiting(): number {
    return this.nexts.length;
  }
}

type Harness = {
  session: ChatSession;
  clock: FakeClock;
  hcCalls: string[][];
  bindCalls: BindableTerminal[];
  forgotten: string[];
  followers: FakeFollower[];
  conversations: FakeConversation[];
  /** Makes every conversation the adapter makes throw when it is fed lines. */
  faults: ConversationFaults;
  changes: () => number;
  /** What the session told of where each terminal's agent works, in order. */
  worksIn: [terminal: string, folder: string][];
  /** What `hc get` answers for each terminal; a function is called on each ask. */
  hcAnswer: { turn: number; fail: boolean; foreground: unknown };
  /** What the binder answers for each session; the next call's answer. */
  binding: { answer: Binding | (() => Promise<Binding>) };
  /** Followers the adapter makes are told to start with these answers. */
  openWith: { answer: OpenAnswer | undefined };
  /** What the adapter was asked for the agent's commands, and what it answers. */
  commandCalls: CommandsTarget[];
  commandsAnswer: { answer: CommandsAnswer | Error };
  /** What the session ran through `exec` to list the folder, and what it answers. */
  execCalls: { command: string; args: string[]; on: string | null | undefined }[];
  execAnswer: { result: ExecResult | Error };
};

/** What a test sees of the sub-agent source it gave the harness: what it listed and the followers it made. */
type SubAgentFakes = { lists: number; listing: SubAgentIds; followers: FakeFollower[] };

/** A sub-agent source whose listing answers what `fakes.listing` holds, and whose followers wait for the test. */
function subAgentSource(fakes: SubAgentFakes): SubAgentSource {
  return {
    list: async () => {
      fakes.lists += 1;
      return fakes.listing;
    },
    path: (transcript, agentId) => `${transcript.slice(0, -".jsonl".length)}/subagents/agent-${agentId}.jsonl`,
    follow: (_target, path) => {
      const made = new FakeFollower(path);
      fakes.followers.push(made);
      return made;
    },
    newConversation: () => new FakeConversation(),
  };
}

function harness(subAgents?: SubAgentSource): Harness {
  const clock = new FakeClock();
  const hcCalls: string[][] = [];
  const bindCalls: BindableTerminal[] = [];
  const forgotten: string[] = [];
  const followers: FakeFollower[] = [];
  const conversations: FakeConversation[] = [];
  const faults: ConversationFaults = {};
  let changed = 0;
  const worksIn: Harness["worksIn"] = [];
  const hcAnswer: Harness["hcAnswer"] = {
    turn: 1,
    fail: false,
    foreground: { pid: 4242, name: "claude", argv: ["claude"], cwd: "/work" },
  };
  const binding: Harness["binding"] = { answer: bound(SESSION_A) };
  const openWith: Harness["openWith"] = { answer: undefined };
  const commandCalls: CommandsTarget[] = [];
  const commandsAnswer: Harness["commandsAnswer"] = {
    answer: { kind: "commands", commands: [{ name: "compact", description: "Compacts" }] },
  };
  const execCalls: Harness["execCalls"] = [];
  const execAnswer: Harness["execAnswer"] = { result: { code: 0, stdout: "notes/plan.md\0src/a.ts\0", stderr: "" } };
  const adapter: SessionAdapter = {
    commands: async (target) => {
      commandCalls.push(target);
      if (commandsAnswer.answer instanceof Error) throw commandsAnswer.answer;
      return commandsAnswer.answer;
    },
    newConversation: () => {
      const made = new FakeConversation(faults);
      conversations.push(made);
      return made;
    },
    bind: async (terminal) => {
      bindCalls.push(terminal);
      return typeof binding.answer === "function" ? binding.answer() : binding.answer;
    },
    forget: (terminal) => void forgotten.push(terminal),
    follow: (_target: HelperTarget, transcript: string) => {
      const made = new FakeFollower(transcript);
      if (openWith.answer !== undefined) made.opened = openWith.answer;
      followers.push(made);
      return made;
    },
    ...(subAgents === undefined ? {} : { subAgents }),
  };
  const session = new ChatSession({
    hc: async (args) => {
      hcCalls.push(args);
      if (hcAnswer.fail) return { code: 1, stdout: "", stderr: "no such terminal" };
      return {
        code: 0,
        stdout: JSON.stringify({ address: args[1], turn: hcAnswer.turn, foreground: hcAnswer.foreground }),
        stderr: "",
      };
    },
    adapterFor: (programKey) => (programKey === "claude" ? adapter : undefined),
    exec: async (command, args = [], options) => {
      execCalls.push({ command, args, on: options?.on });
      if (execAnswer.result instanceof Error) throw execAnswer.result;
      return execAnswer.result;
    },
    clock,
    worksIn: (terminal, folder) => void worksIn.push([terminal, folder]),
    changed: () => void (changed += 1),
  });
  return {
    session,
    clock,
    hcCalls,
    bindCalls,
    forgotten,
    followers,
    conversations,
    faults,
    changes: () => changed,
    worksIn,
    hcAnswer,
    binding,
    openWith,
    commandCalls,
    commandsAnswer,
    execCalls,
    execAnswer,
  };
}

const shown = (over: Partial<ShownTerminal> = {}): ShownTerminal => ({
  terminal: "t7",
  machine: null,
  local: true,
  programKey: "claude",
  turn: 1,
  ...over,
});
const observation = (
  over: Partial<ShownTerminal> | null = {},
  open: readonly string[] = ["t7", "t8"],
): Observation => ({
  shown: over === null ? undefined : shown(over),
  open: new Set(open),
});

const kindOf = (session: ChatSession): SessionState["kind"] => session.state().kind;
const turnsOf = (session: ChatSession): string[] => {
  const state = session.state();
  return state.kind === "conversation" ? state.turns.map((turn) => turn.id) : [];
};

const sourceOf = (session: ChatSession): ImageSource | undefined => {
  const state = session.state();
  return state.kind === "conversation" ? state.source : undefined;
};

/** Shows a Claude Code terminal and lets the ask, the bind and the open finish: a conversation is on screen. */
async function following(h: Harness, over: Partial<ShownTerminal> = {}): Promise<FakeFollower> {
  h.session.observe(observation(over));
  await settle();
  const follower = h.followers.at(-1);
  assert.ok(follower !== undefined, "a follower was opened");
  return follower;
}

describe("asking Herdr about the shown terminal", () => {
  it("does nothing for a terminal that does not run Claude Code, and says no conversation is linked", async () => {
    const h = harness();
    h.session.observe(observation({ programKey: "zsh" }));
    await settle();
    assert.deepEqual(
      [h.hcCalls.length, h.bindCalls.length, h.followers.length, kindOf(h.session)],
      [0, 0, 0, "no-conversation"],
    );
  });

  it("does nothing when no terminal is shown", async () => {
    const h = harness();
    h.session.observe(observation(null));
    await settle();
    assert.deepEqual([h.hcCalls.length, kindOf(h.session)], [0, "no-conversation"]);
  });

  it("asks hc get for a Claude Code terminal once, however many frames draw it", async () => {
    const h = harness();
    for (let frame = 0; frame < 6; frame += 1) {
      h.session.observe(observation());
      await settle();
    }
    assert.deepEqual(h.hcCalls, [["get", "t7", "--json"]]);
    assert.equal(h.bindCalls.length, 1);
  });

  it("asks again when the terminal's turn changes, not before", async () => {
    const h = harness();
    await following(h, { turn: 1 });
    h.hcAnswer.turn = 2;
    h.session.observe(observation({ turn: 1 }));
    await settle();
    assert.equal(h.hcCalls.length, 1);
    h.session.observe(observation({ turn: 2 }));
    await settle();
    assert.equal(h.hcCalls.length, 2);
  });

  it("asks again every 30 seconds on the same turn, so a session that changed without a turn ending is found", async () => {
    const h = harness();
    await following(h, { turn: 1 });
    await h.clock.advance(30_000 - 1);
    h.session.observe(observation({ turn: 1 }));
    await settle();
    assert.equal(h.hcCalls.length, 1);
    await h.clock.advance(1);
    h.session.observe(observation({ turn: 1 }));
    await settle();
    assert.deepEqual([h.hcCalls.length, h.bindCalls.length], [2, 2]);
  });

  it("says a recheck is due once 30 seconds passed on one turn, so a chat that does not draw still asks", async () => {
    const h = harness();
    await following(h, { turn: 1 });
    await h.clock.advance(30_000 - 1);
    const before = h.session.recheckDue() !== undefined;
    await h.clock.advance(1);
    const due = h.session.recheckDue() !== undefined;
    h.session.observe(observation({ turn: 1 }));
    await settle();
    assert.deepEqual([before, due, h.session.recheckDue(), h.forgotten], [false, true, undefined, []]);
  });

  it("asks again once, 3 seconds after a send the conversation does not show yet, past the binding kept", async () => {
    const h = harness();
    await following(h, { turn: 1 });
    h.session.awaitSent([h.clock.now()]);
    await h.clock.advance(3_000 - 1);
    const early = h.session.recheckDue() !== undefined;
    h.session.observe(observation({ turn: 1 }));
    await settle();
    const before = h.hcCalls.length;
    await h.clock.advance(1);
    const due = h.session.recheckDue() !== undefined;
    h.session.observe(observation({ turn: 1 }));
    await settle();
    await h.clock.advance(5_000);
    h.session.observe(observation({ turn: 1 }));
    await settle();
    assert.deepEqual([early, before, due, h.hcCalls.length, h.session.recheckDue()], [false, 1, true, 2, undefined]);
    assert.deepEqual([h.bindCalls.length, h.forgotten], [2, ["t7"]]);
  });

  it("asks again 3 seconds after a later send, while an earlier one is still not shown", async () => {
    const h = harness();
    await following(h, { turn: 1 });
    const first = h.clock.now();
    h.session.awaitSent([first]);
    await h.clock.advance(3_000);
    h.session.observe(observation({ turn: 1 }));
    await settle();
    await h.clock.advance(7_000);
    h.session.awaitSent([first, h.clock.now()]);
    await h.clock.advance(3_000);
    const due = h.session.recheckDue() !== undefined;
    h.session.observe(observation({ turn: 1 }));
    await settle();
    assert.deepEqual([due, h.hcCalls.length, h.forgotten], [true, 3, ["t7", "t7"]]);
  });

  it("asks nothing early once the conversation shows every message sent", async () => {
    const h = harness();
    await following(h, { turn: 1 });
    h.session.awaitSent([h.clock.now()]);
    h.session.awaitSent([]);
    await h.clock.advance(3_000);
    h.session.observe(observation({ turn: 1 }));
    await settle();
    assert.deepEqual([h.session.recheckDue(), h.hcCalls.length], [undefined, 1]);
  });

  it("never says a recheck is due for a terminal no adapter reads, nor once no terminal is shown", async () => {
    const h = harness();
    h.session.observe(observation({ programKey: "codex" }));
    await settle();
    await h.clock.advance(30_000);
    const unread = h.session.recheckDue();
    await following(h, { turn: 1 });
    h.session.observe(observation(null));
    await settle();
    await h.clock.advance(30_000);
    assert.deepEqual([unread, h.session.recheckDue()], [undefined, undefined]);
  });

  /** Tells the session what the chat sees, as the draw a due recheck asks for does. */
  async function looked(h: Harness): Promise<void> {
    h.session.observe(observation({ turn: 1 }));
    await settle();
  }

  it("has no key while no recheck is due", async () => {
    const h = harness();
    await following(h, { turn: 1 });
    const atOnce = h.session.recheckDue();
    await h.clock.advance(30_000 - 1);
    assert.deepEqual([atOnce, h.session.recheckDue()], [undefined, undefined]);
  });

  it("keeps one key for as long as one period stays due", async () => {
    const h = harness();
    await h.clock.advance(100);
    await following(h, { turn: 1 });
    await h.clock.advance(30_000);
    const first = h.session.recheckDue();
    await h.clock.advance(45_000);
    assert.equal(typeof first, "number");
    assert.equal(h.session.recheckDue(), first);
  });

  it("counts a key of 0 as due", async () => {
    const h = harness();
    await following(h, { turn: 1 });
    await h.clock.advance(30_000);
    assert.equal(h.session.recheckDue(), 0);
  });

  it("has no key once the terminal was asked about again", async () => {
    const h = harness();
    await following(h, { turn: 1 });
    await h.clock.advance(30_000);
    const due = h.session.recheckDue();
    await looked(h);
    assert.deepEqual([typeof due, h.session.recheckDue(), h.hcCalls.length], ["number", undefined, 2]);
  });

  it("gives each of five idle periods a key of its own", async () => {
    const h = harness();
    await following(h, { turn: 1 });
    const keys: unknown[] = [];
    for (let period = 0; period < 5; period += 1) {
      // oxlint-disable-next-line eslint/no-await-in-loop -- each period follows the one before
      await h.clock.advance(30_000);
      keys.push(h.session.recheckDue());
      // oxlint-disable-next-line eslint/no-await-in-loop -- the ask ends the period before the next begins
      await looked(h);
    }
    assert.deepEqual(
      keys.map((key) => typeof key),
      ["number", "number", "number", "number", "number"],
    );
    assert.deepEqual([new Set(keys).size, h.hcCalls.length], [5, 6]);
  });

  it("has a key 3 seconds after a send not shown, forgets and asks once, and never again for that send", async () => {
    const h = harness();
    await h.clock.advance(100);
    await following(h, { turn: 1 });
    h.session.awaitSent([h.clock.now()]);
    await h.clock.advance(3_000 - 1);
    const early = h.session.recheckDue();
    await h.clock.advance(1);
    const due = h.session.recheckDue();
    await looked(h);
    await h.clock.advance(5_000);
    const after = h.session.recheckDue();
    await looked(h);
    assert.deepEqual([early, typeof due, after], [undefined, "number", undefined]);
    assert.deepEqual([h.hcCalls.length, h.forgotten], [2, ["t7"]]);
  });

  it("gives a later send a key of its own", async () => {
    const h = harness();
    await following(h, { turn: 1 });
    h.session.awaitSent([h.clock.now()]);
    await h.clock.advance(3_000);
    const first = h.session.recheckDue();
    await looked(h);
    h.session.awaitSent([h.clock.now()]);
    await h.clock.advance(3_000);
    const second = h.session.recheckDue();
    assert.deepEqual([typeof first, typeof second], ["number", "number"]);
    assert.notEqual(second, first);
  });

  it("asks once when the 30 s recheck and the one for a send come due together", async () => {
    const h = harness();
    await following(h, { turn: 1 });
    await h.clock.advance(27_000);
    h.session.awaitSent([h.clock.now()]);
    await h.clock.advance(3_000);
    const due = h.session.recheckDue();
    await looked(h);
    await looked(h);
    assert.deepEqual([typeof due, h.session.recheckDue()], ["number", undefined]);
    assert.deepEqual([h.hcCalls.length, h.forgotten], [2, ["t7"]]);
  });

  it("follows the new session's transcript when the binder names it 30 seconds later on the same turn", async () => {
    const h = harness();
    const old = await following(h, { turn: 1 });
    h.binding.answer = bound(SESSION_B);
    h.openWith.answer = { kind: "lines", lines: [lineAt("resumed")] };
    await h.clock.advance(30_000);
    h.session.observe(observation({ turn: 1 }));
    await settle();
    assert.deepEqual(
      [old.closed, h.followers[1]?.transcript, turnsOf(h.session)],
      [true, transcriptOf(SESSION_B), ["resumed"]],
    );
  });

  it("asks again when another Claude Code terminal is shown", async () => {
    const h = harness();
    await following(h, { terminal: "t7" });
    h.session.observe(observation({ terminal: "t8" }));
    await settle();
    assert.deepEqual(h.hcCalls, [
      ["get", "t7", "--json"],
      ["get", "t8", "--json"],
    ]);
  });

  it("hands the binder the terminal with its machine, the foreground and the turn hc get reported", async () => {
    const h = harness();
    h.hcAnswer.turn = 5;
    await following(h, { terminal: "box/t3", machine: "box", local: false, turn: 4 });
    assert.deepEqual(h.bindCalls, [
      {
        terminal: "box/t3",
        machine: "box",
        local: false,
        turn: 5,
        foreground: { pid: 4242, name: "claude", argv: ["claude"], cwd: "/work" },
      },
    ]);
    assert.deepEqual(h.hcCalls, [["get", "box/t3", "--json"]]);
  });

  it("binds with no foreground when hc get names none", async () => {
    const h = harness();
    h.hcAnswer.foreground = null;
    await following(h);
    assert.equal(h.bindCalls[0]?.foreground, null);
  });

  it("never reports a change while it is observing, so a frame that is drawing is not asked to draw again", async () => {
    const h = harness();
    h.session.observe(observation());
    h.session.observe(observation({ terminal: "t8" }));
    h.session.observe(observation({ programKey: "zsh" }));
    h.session.observe(observation(null));
    assert.equal(h.changes(), 0);
  });
});

describe("following the bound transcript", () => {
  it("opens one follower on the transcript the binder named and feeds its first lines to reset", async () => {
    const h = harness();
    const follower = await following(h);
    assert.equal(follower.transcript, transcriptOf(SESSION_A));
    assert.deepEqual(h.conversations[0]?.log, ["reset first"]);
    assert.deepEqual(turnsOf(h.session), ["first"]);
    assert.equal(follower.waiting, 1);
  });

  it("feeds each answer of next to append, and waits again", async () => {
    const h = harness();
    const follower = await following(h);
    follower.answerNext({ kind: "lines", lines: [lineAt("second")], reset: false });
    await settle();
    follower.answerNext({ kind: "idle" });
    await h.clock.advance(100);
    follower.answerNext({ kind: "lines", lines: [lineAt("third"), lineAt("fourth")], reset: false });
    await settle();
    assert.deepEqual(h.conversations[0]?.log, ["reset first", "append second", "append third,fourth"]);
    assert.deepEqual(turnsOf(h.session), ["first", "second", "third", "fourth"]);
    assert.equal(follower.waiting, 1);
  });

  it("feeds a next answer that says reset to reset, so what was shown is dropped", async () => {
    const h = harness();
    const follower = await following(h);
    follower.answerNext({ kind: "lines", lines: [lineAt("fresh")], reset: true });
    await settle();
    assert.deepEqual(h.conversations[0]?.log, ["reset first", "reset fresh"]);
    assert.deepEqual(turnsOf(h.session), ["fresh"]);
  });

  it("says the permission label and the shell prefix of the conversation it holds", async () => {
    const h = harness();
    const follower = await following(h);
    const modeOf = (): unknown => {
      const state = h.session.state();
      return state.kind === "conversation" ? [state.permissionLabel, state.shellPrefix] : undefined;
    };
    assert.deepEqual(modeOf(), [undefined, "!"]);
    const conversation = h.conversations[0];
    assert.ok(conversation);
    conversation.label = "plan";
    follower.answerNext({ kind: "lines", lines: [lineAt("second")], reset: false });
    await settle();
    assert.deepEqual(modeOf(), ["plan", "!"]);
  });

  it("tells the view when the conversation changes", async () => {
    const h = harness();
    const follower = await following(h);
    const before = h.changes();
    assert.ok(before > 0);
    follower.answerNext({ kind: "lines", lines: [lineAt("second")], reset: false });
    await settle();
    assert.ok(h.changes() > before);
  });

  it("names the terminal and the transcript the conversation was read from, as the follower was given them", async () => {
    const h = harness();
    await following(h, { terminal: "box/t3", machine: "box", local: false });
    assert.deepEqual(sourceOf(h.session), {
      target: { terminal: "box/t3", machine: "box", local: false },
      transcript: transcriptOf(SESSION_A),
    });
  });

  it("keeps the same source while the session is the same, and gives another when the session changes", async () => {
    const h = harness();
    await following(h, { turn: 1 });
    const first = sourceOf(h.session);
    h.session.observe(observation({ turn: 2 }));
    await settle();
    assert.equal(sourceOf(h.session), first);
    h.binding.answer = bound(SESSION_B);
    h.session.observe(observation({ turn: 3 }));
    await settle();
    const second = sourceOf(h.session);
    assert.notEqual(second, first);
    assert.equal(second?.transcript, transcriptOf(SESSION_B));
  });

  it("keeps one follower when the turn changes but the session is the same", async () => {
    const h = harness();
    await following(h, { turn: 1 });
    h.session.observe(observation({ turn: 2 }));
    await settle();
    assert.deepEqual([h.followers.length, h.followers[0]?.closed, h.bindCalls.length], [1, false, 2]);
  });

  it("closes the follower and opens the new session's transcript when the session changes after /clear", async () => {
    const h = harness();
    const old = await following(h, { turn: 1 });
    h.binding.answer = bound(SESSION_B);
    h.openWith.answer = { kind: "lines", lines: [lineAt("cleared")] };
    h.session.observe(observation({ turn: 2 }));
    await settle();
    assert.equal(old.closed, true);
    assert.equal(h.followers.length, 2);
    assert.equal(h.followers[1]?.transcript, transcriptOf(SESSION_B));
    assert.equal(h.followers[1]?.closed, false);
    assert.deepEqual(turnsOf(h.session), ["cleared"]);
    assert.equal(h.conversations.length, 2);
  });

  it("ignores what the old follower answers after it was closed", async () => {
    const h = harness();
    const old = await following(h, { turn: 1 });
    h.binding.answer = bound(SESSION_B);
    h.openWith.answer = { kind: "lines", lines: [lineAt("cleared")] };
    h.session.observe(observation({ turn: 2 }));
    await settle();
    old.answerNext({ kind: "lines", lines: [lineAt("stale")], reset: false });
    await settle();
    assert.deepEqual(turnsOf(h.session), ["cleared"]);
    assert.equal(old.nextCalls, 1);
  });
});

describe("how many followers are open", () => {
  const openCount = (h: Harness): number => h.followers.filter((follower) => !follower.closed).length;

  it("closes the follower when the chat hides, even while next waits, and the wait's answer changes nothing", async () => {
    const h = harness();
    const follower = await following(h);
    const before = h.changes();
    h.session.hide();
    await settle();
    assert.equal(follower.closed, true);
    assert.equal(openCount(h), 0);
    assert.equal(h.changes(), before);
    assert.equal(follower.nextCalls, 1);
  });

  it("starts again when the chat is shown after it hid", async () => {
    const h = harness();
    await following(h);
    h.session.hide();
    h.session.observe(observation());
    await settle();
    assert.equal(h.followers.length, 2);
    assert.equal(openCount(h), 1);
  });

  it("closes the follower when another terminal is shown", async () => {
    const h = harness();
    const follower = await following(h, { terminal: "t7" });
    h.session.observe(observation({ terminal: "t8", programKey: "zsh" }));
    assert.equal(follower.closed, true);
    assert.equal(kindOf(h.session), "no-conversation");
  });

  it("opens at most one follower through two quick focus changes", async () => {
    const h = harness();
    h.session.observe(observation({ terminal: "t7" }));
    h.session.observe(observation({ terminal: "t8" }));
    await settle();
    assert.equal(openCount(h), 1);
    assert.equal(h.followers.length, 1);
    assert.deepEqual(
      h.hcCalls.map((call) => call[1]),
      ["t7", "t8"],
    );
  });

  it("opens one follower through a focus change and back before the first ask answered", async () => {
    const h = harness();
    h.session.observe(observation({ terminal: "t7" }));
    h.session.observe(observation({ terminal: "t8" }));
    h.session.observe(observation({ terminal: "t7" }));
    await settle();
    assert.equal(openCount(h), 1);
    assert.equal(h.followers.at(-1)?.closed, false);
  });

  it("never has two open while focus moves between two terminals with followers", async () => {
    const h = harness();
    await following(h, { terminal: "t7" });
    h.session.observe(observation({ terminal: "t8" }));
    assert.ok(openCount(h) <= 1);
    await settle();
    assert.equal(openCount(h), 1);
    h.session.observe(observation({ terminal: "t7" }));
    assert.ok(openCount(h) <= 1);
    await settle();
    assert.equal(openCount(h), 1);
  });

  it("closes the follower and forgets the terminal when the terminal closes", async () => {
    const h = harness();
    const follower = await following(h, { terminal: "t7" });
    h.session.observe(observation(null, ["t8"]));
    assert.equal(follower.closed, true);
    assert.deepEqual(h.forgotten, ["t7"]);
  });

  it("forgets a closed terminal that is not the one shown, once", async () => {
    const h = harness();
    await following(h, { terminal: "t7" });
    h.session.observe(observation({ terminal: "t8", programKey: "zsh" }, ["t7", "t8"]));
    h.session.observe(observation({ terminal: "t8", programKey: "zsh" }, ["t8"]));
    h.session.observe(observation({ terminal: "t8", programKey: "zsh" }, ["t8"]));
    assert.deepEqual(h.forgotten, ["t7"]);
  });

  it("does not forget a terminal that still lives", async () => {
    const h = harness();
    await following(h, { terminal: "t7" });
    h.session.observe(observation({ terminal: "t7" }, ["t7"]));
    assert.deepEqual(h.forgotten, []);
  });
});

describe("earlier turns", () => {
  it("are not asked for until the view asks, and never before the conversation is loaded", async () => {
    const h = harness();
    const follower = await following(h);
    assert.equal(follower.earlierCalls, 0);
    const fresh = harness();
    fresh.session.loadEarlier();
    await settle();
    assert.equal(fresh.followers.length, 0);
  });

  it("are asked for once however many times the view asks while it runs, and are fed to prepend", async () => {
    const h = harness();
    const follower = await following(h);
    h.session.loadEarlier();
    h.session.loadEarlier();
    h.session.loadEarlier();
    await settle();
    assert.equal(follower.earlierCalls, 1);
    const loading = h.session.state();
    assert.equal(loading.kind === "conversation" ? loading.earlier : undefined, "loading");
    follower.answerEarlier({ kind: "lines", lines: [lineAt("older")] });
    await settle();
    assert.deepEqual(h.conversations[0]?.log, ["reset first", "prepend older"]);
    assert.deepEqual(turnsOf(h.session), ["older", "first"]);
    h.session.loadEarlier();
    await settle();
    assert.equal(follower.earlierCalls, 2);
  });

  it("stop being asked for once the follower says the beginning is shown", async () => {
    const h = harness();
    const follower = await following(h);
    h.session.loadEarlier();
    await settle();
    follower.answerEarlier({ kind: "beginning" });
    await settle();
    h.session.loadEarlier();
    h.session.loadEarlier();
    await settle();
    assert.equal(follower.earlierCalls, 1);
    const state = h.session.state();
    assert.equal(state.kind === "conversation" ? state.earlier : undefined, "beginning");
  });

  it("are asked for again after a reset brought the file's latest window back", async () => {
    const h = harness();
    const follower = await following(h);
    h.session.loadEarlier();
    await settle();
    follower.answerEarlier({ kind: "beginning" });
    await settle();
    follower.answerNext({ kind: "lines", lines: [lineAt("fresh")], reset: true });
    await settle();
    h.session.loadEarlier();
    await settle();
    assert.equal(follower.earlierCalls, 2);
  });

  it("wait out a backoff after a failed page, so a view that asks at every frame does not spin", async () => {
    const h = harness();
    const follower = await following(h);
    h.session.loadEarlier();
    await settle();
    follower.answerEarlier({ kind: "failed", message: "the machine is slow" });
    await settle();
    h.session.loadEarlier();
    await settle();
    assert.equal(follower.earlierCalls, 1);
    await h.clock.advance(250);
    h.session.loadEarlier();
    await settle();
    assert.equal(follower.earlierCalls, 2);
  });

  it("are never asked for again after the follower refused or closed", async () => {
    const h = harness();
    const follower = await following(h);
    h.session.loadEarlier();
    await settle();
    follower.answerEarlier({ kind: "refused", reason: "not a path" });
    await settle();
    h.session.loadEarlier();
    await settle();
    assert.equal(follower.earlierCalls, 1);
  });

  it("are dropped when the answer comes after the session changed", async () => {
    const h = harness();
    const old = await following(h, { turn: 1 });
    h.session.loadEarlier();
    await settle();
    h.binding.answer = bound(SESSION_B);
    h.session.observe(observation({ turn: 2 }));
    await settle();
    old.answerEarlier({ kind: "lines", lines: [lineAt("stale")] });
    await settle();
    assert.ok(!turnsOf(h.session).includes("stale"));
  });
});

describe("what the chat says when there is no conversation to show", () => {
  it("says it is finding the conversation until the binder answers", async () => {
    const h = harness();
    let release: (binding: Binding) => void = () => {};
    h.binding.answer = () => new Promise<Binding>((resolve) => (release = resolve));
    h.session.observe(observation());
    await settle();
    assert.equal(kindOf(h.session), "finding");
    release(bound(SESSION_A));
    await settle();
    assert.equal(kindOf(h.session), "conversation");
  });

  it("gives the binder's reason and says choosing a conversation comes later when it cannot tell", async () => {
    const h = harness();
    h.binding.answer = { kind: "cant-tell", reason: "the helper could not tell which session the terminal is in" };
    h.session.observe(observation());
    await settle();
    assert.deepEqual(h.session.state(), {
      kind: "cant-tell",
      text: "Can't tell which conversation this is",
      hint: "The helper could not tell which session the terminal is in. Choosing a conversation by hand comes later.",
    });
    assert.equal(h.followers.length, 0);
  });

  it("asks the binder again after ten seconds, with the foreground it has, and not hc get", async () => {
    const h = harness();
    h.binding.answer = { kind: "cant-tell", reason: "no helper" };
    h.session.observe(observation());
    await settle();
    await h.clock.advance(9_999);
    assert.equal(h.bindCalls.length, 1);
    h.binding.answer = bound(SESSION_A);
    await h.clock.advance(1);
    assert.equal(h.bindCalls.length, 2);
    assert.equal(h.hcCalls.length, 1);
    assert.equal(kindOf(h.session), "conversation");
  });

  it("keeps the conversation shown when a later ask cannot tell", async () => {
    const h = harness();
    await following(h, { turn: 1 });
    h.binding.answer = { kind: "cant-tell", reason: "the reader helper could not be run" };
    h.session.observe(observation({ turn: 2 }));
    await settle();
    assert.equal(kindOf(h.session), "conversation");
    assert.equal(h.followers[0]?.closed, false);
  });

  it("says it cannot tell when hc get fails, and asks again after ten seconds", async () => {
    const h = harness();
    h.hcAnswer.fail = true;
    h.session.observe(observation());
    await settle();
    const state = h.session.state();
    assert.equal(state.kind, "cant-tell");
    assert.equal(state.kind === "cant-tell" ? state.hint.includes("no such terminal") : undefined, true);
    h.hcAnswer.fail = false;
    await h.clock.advance(10_000);
    assert.equal(h.hcCalls.length, 2);
    assert.equal(kindOf(h.session), "conversation");
  });

  it("says it cannot tell when hc get cannot run at all", async () => {
    const h = harness();
    const session = new ChatSession({
      hc: () => Promise.reject(new Error("hc is not on the PATH")),
      adapterFor: () => ({
        newConversation: () => new FakeConversation(),
        bind: async () => bound(SESSION_A),
        forget: () => undefined,
        follow: () => new FakeFollower("x"),
        commands: async () => ({ kind: "unknown", reason: "not asked" }),
      }),
      exec: () => Promise.reject(new Error("no program was expected to run")),
      clock: h.clock,
      worksIn: () => assert.fail("a folder was told"),
      changed: () => undefined,
    });
    session.observe(observation());
    await settle();
    assert.equal(session.state().kind, "cant-tell");
  });

  it("says it cannot tell when the binder fails outright", async () => {
    const h = harness();
    h.binding.answer = () => Promise.reject(new Error("exploded"));
    h.session.observe(observation());
    await settle();
    assert.equal(kindOf(h.session), "cant-tell");
  });

  it("says the machine cannot be read when its helper has no binary, and keeps asking by the follower's own backoff", async () => {
    const h = harness();
    h.openWith.answer = { kind: "unsupported", message: "can't read conversations on this machine" };
    const follower = await following(h);
    assert.deepEqual(h.session.state(), {
      kind: "unsupported",
      text: "No conversation to show",
      hint: "can't read conversations on this machine",
    });
    follower.automatic = () => ({ kind: "unsupported", message: "can't read conversations on this machine" });
    await h.clock.advance(300);
    assert.ok(follower.nextCalls >= 1);
  });

  it("does not show a failure that passes: the conversation stays as it was until the failure lasts", async () => {
    const h = harness();
    const follower = await following(h);
    follower.answerNext({ kind: "failed", message: "ssh closed" });
    await settle();
    assert.equal(kindOf(h.session), "conversation");
    const state = h.session.state();
    assert.equal(state.kind === "conversation" ? state.notice : "x", undefined);
  });

  it("shows a failure once it has lasted three seconds, and clears it with the next lines", async () => {
    const h = harness();
    const follower = await following(h);
    follower.automatic = () => ({ kind: "failed", message: "ssh closed" });
    follower.answerNext({ kind: "failed", message: "ssh closed" });
    await h.clock.advance(2_999);
    const early = h.session.state();
    assert.equal(early.kind === "conversation" ? early.notice : "x", undefined);
    await h.clock.advance(5_000);
    const lasting = h.session.state();
    assert.equal(
      lasting.kind === "conversation" ? lasting.notice : undefined,
      "Can't reach the conversation: ssh closed. Trying again.",
    );
    let sent = false;
    follower.automatic = () =>
      sent ? { kind: "idle" } : ((sent = true), { kind: "lines", lines: [lineAt("back")], reset: false });
    await h.clock.advance(10_000);
    const recovered = h.session.state();
    assert.equal(recovered.kind === "conversation" ? recovered.notice : "x", undefined);
    assert.ok(turnsOf(h.session).includes("back"));
  });

  it("shows a failure of the first read as its own state once it lasts, when nothing was shown yet", async () => {
    const h = harness();
    h.openWith.answer = { kind: "failed", message: "ssh closed" };
    const follower = await following(h);
    follower.automatic = () => ({ kind: "failed", message: "ssh closed" });
    assert.equal(kindOf(h.session), "finding");
    await h.clock.advance(60_000);
    assert.deepEqual(h.session.state(), {
      kind: "failed",
      text: "The conversation could not be read",
      hint: "ssh closed. Trying again.",
    });
  });

  it("stops for good when the follower refuses before anything was read, and never asks it again", async () => {
    const h = harness();
    h.openWith.answer = { kind: "refused", reason: "the transcript path is not one the reader can follow" };
    const follower = await following(h);
    await h.clock.advance(60_000);
    assert.equal(follower.nextCalls, 0);
    assert.deepEqual(h.session.state(), {
      kind: "stopped",
      text: "The conversation can't be followed",
      hint: "The transcript path is not one the reader can follow.",
    });
  });

  it("keeps the conversation it showed and stops asking when the follower refuses later", async () => {
    const h = harness();
    const follower = await following(h);
    follower.answerNext({ kind: "refused", reason: "the transcript path is not one the reader can follow" });
    await settle();
    await h.clock.advance(60_000);
    assert.equal(follower.nextCalls, 1);
    const state = h.session.state();
    assert.equal(state.kind, "conversation");
    assert.equal(
      state.kind === "conversation" ? state.notice : undefined,
      "Can't follow the conversation any more: the transcript path is not one the reader can follow.",
    );
    assert.deepEqual(turnsOf(h.session), ["first"]);
  });

  it("stops for good when the follower says it is closed though the session did not close it", async () => {
    const h = harness();
    const follower = await following(h);
    follower.answerNext({ kind: "closed" });
    await settle();
    await h.clock.advance(60_000);
    assert.equal(follower.nextCalls, 1);
    const state = h.session.state();
    assert.equal(
      state.kind === "conversation" ? state.notice : undefined,
      "Can't follow the conversation any more: the reader closed it.",
    );
  });
});

describe("a throw inside the loop that follows the transcript", () => {
  /** The promises that rejected with no one to take the rejection while `body` ran. */
  async function unobservedRejections(body: () => Promise<void>): Promise<unknown[]> {
    const rejected: unknown[] = [];
    const listener = (reason: unknown): void => void rejected.push(reason);
    process.on("unhandledRejection", listener);
    try {
      await body();
      await settle();
    } finally {
      process.off("unhandledRejection", listener);
    }
    return rejected;
  }

  it("stops the loop with a notice in the chat's place when the first window cannot be taken", async () => {
    const h = harness();
    h.faults.reset = () => {
      throw new Error("the conversation choked");
    };
    const rejected = await unobservedRejections(async () => {
      h.session.observe(observation());
      await settle();
    });
    const follower = h.followers.at(-1);
    assert.deepEqual(rejected, []);
    assert.deepEqual(h.session.state(), {
      kind: "stopped",
      text: "The conversation can't be followed",
      hint: "Reading it failed: the conversation choked.",
    });
    assert.ok(h.changes() > 0);
    await h.clock.advance(60_000);
    assert.equal(follower?.nextCalls, 0);
  });

  it("stops the loop with a notice under the conversation when lines taken later cannot be taken", async () => {
    const h = harness();
    const follower = await following(h);
    h.faults.append = () => {
      throw new Error("the conversation choked");
    };
    const changesBefore = h.changes();
    const rejected = await unobservedRejections(async () => {
      follower.answerNext({ kind: "lines", lines: [lineAt("second")], reset: false });
      await settle();
    });
    assert.deepEqual(rejected, []);
    const state = h.session.state();
    assert.equal(state.kind, "conversation");
    assert.equal(
      state.kind === "conversation" ? state.notice : undefined,
      "Can't follow the conversation any more: reading it failed: the conversation choked.",
    );
    assert.ok(h.changes() > changesBefore);
    await h.clock.advance(60_000);
    assert.equal(follower.nextCalls, 1);
  });

  it("shows nothing when the throw comes after the terminal changed", async () => {
    const h = harness();
    const follower = await following(h);
    let changesWhenHidden = -1;
    h.faults.append = () => {
      h.session.observe(observation(null));
      changesWhenHidden = h.changes();
      throw new Error("the conversation choked");
    };
    const rejected = await unobservedRejections(async () => {
      follower.answerNext({ kind: "lines", lines: [lineAt("second")], reset: false });
      await settle();
    });
    assert.deepEqual(rejected, []);
    assert.ok(changesWhenHidden >= 0, "the conversation was fed after the terminal changed");
    assert.equal(h.changes(), changesWhenHidden);
    assert.equal(follower.closed, true);
    assert.equal(follower.nextCalls, 1);
  });
});

describe("a loop never runs without a wait", () => {
  it("waits out the backoff between the calls a follower answers failed at once, doubling it", async () => {
    const h = harness();
    h.openWith.answer = { kind: "lines", lines: [lineAt("first")] };
    const follower = await following(h);
    follower.automatic = () => ({ kind: "failed", message: "nope" });
    follower.answerNext({ kind: "failed", message: "nope" });
    await settle();
    assert.equal(follower.nextCalls, 1);
    await h.clock.advance(249);
    assert.equal(follower.nextCalls, 1);
    await h.clock.advance(1);
    assert.equal(follower.nextCalls, 2);
    await h.clock.advance(499);
    assert.equal(follower.nextCalls, 2);
    await h.clock.advance(1);
    assert.equal(follower.nextCalls, 3);
    await h.clock.advance(999);
    assert.equal(follower.nextCalls, 3);
    await h.clock.advance(1);
    assert.equal(follower.nextCalls, 4);
  });

  it("never waits longer between calls than ten seconds", async () => {
    const h = harness();
    const follower = await following(h);
    follower.automatic = () => ({ kind: "failed", message: "nope" });
    follower.answerNext({ kind: "failed", message: "nope" });
    await h.clock.advance(120_000);
    const calls = follower.nextCalls;
    await h.clock.advance(10_000);
    assert.equal(follower.nextCalls, calls + 1);
  });

  it("starts the backoff over once a call brings lines", async () => {
    const h = harness();
    const follower = await following(h);
    follower.automatic = () => ({ kind: "failed", message: "nope" });
    follower.answerNext({ kind: "failed", message: "nope" });
    await h.clock.advance(800);
    let answered = 0;
    follower.automatic = () =>
      answered++ === 0 ? { kind: "lines", lines: [lineAt("ok")], reset: false } : { kind: "failed", message: "again" };
    await h.clock.advance(1_000);
    assert.ok(turnsOf(h.session).includes("ok"));
    const calls = follower.nextCalls;
    await h.clock.advance(199);
    assert.equal(follower.nextCalls, calls);
    await h.clock.advance(1);
    assert.equal(follower.nextCalls, calls + 1);
  });

  it("does not spin on a follower that answers idle at once", async () => {
    const h = harness();
    const follower = await following(h);
    follower.automatic = () => ({ kind: "idle" });
    follower.answerNext({ kind: "idle" });
    await settle();
    const calls = follower.nextCalls;
    await h.clock.advance(99);
    assert.equal(follower.nextCalls, calls);
    await h.clock.advance(1);
    assert.equal(follower.nextCalls, calls + 1);
  });

  it("does not add its own wait after a call that already waited as long as the floor", async () => {
    const h = harness();
    const follower = await following(h);
    await h.clock.advance(150);
    const calls = follower.nextCalls;
    follower.answerNext({ kind: "idle" });
    await settle();
    assert.equal(follower.nextCalls, calls + 1);
  });

  it("counts a follower that throws as a failure and waits before it calls again", async () => {
    const h = harness();
    const follower = await following(h);
    let attempts = 0;
    follower.next = () => {
      attempts += 1;
      return Promise.reject(new Error("exploded"));
    };
    follower.answerNext({ kind: "idle" });
    await h.clock.advance(100);
    assert.equal(attempts, 1);
    await h.clock.advance(249);
    assert.equal(attempts, 1);
    await h.clock.advance(1);
    assert.equal(attempts, 2);
    assert.equal(follower.closed, false);
  });
});

describe("what the composer's menu lists for the shown terminal", () => {
  const FOREGROUND = { pid: 4242, name: "claude", argv: ["claude"], cwd: "/work" };

  it("asks the adapter for the agent's commands with its machine, folder, foreground and bound transcript", async () => {
    const h = harness();
    await following(h, { terminal: "box/t3", machine: "box", local: false });
    const answer = await h.session.commands();
    assert.deepEqual(answer, { kind: "commands", commands: [{ name: "compact", description: "Compacts" }] });
    assert.deepEqual(h.commandCalls, [
      { on: "box", folder: "/work", foreground: FOREGROUND, transcript: transcriptOf(SESSION_A) },
    ]);
    assert.equal(h.execCalls.length, 0);
  });

  it("lists the commands and files of a shown conversation without changing the source its images are read from", async () => {
    const h = harness();
    await following(h, { terminal: "box/t3", machine: "box", local: false });
    const source = sourceOf(h.session);
    assert.equal((await h.session.commands()).kind, "commands");
    assert.equal((await h.session.files()).kind, "files");
    assert.equal(sourceOf(h.session), source);
    assert.equal(source?.transcript, transcriptOf(SESSION_A));
  });

  it("passes no machine for a terminal on this computer, or on a core that shares its files", async () => {
    const here = harness();
    await following(here);
    await here.session.commands();
    assert.equal(here.commandCalls[0]?.on, null);
    const shared = harness();
    await following(shared, { terminal: "box/t3", machine: "box", local: true });
    await shared.session.commands();
    assert.equal(shared.commandCalls[0]?.on, null);
  });

  it("asks with no transcript while the terminal is not bound to one", async () => {
    const h = harness();
    h.binding.answer = { kind: "cant-tell", reason: "two conversations fit" };
    h.session.observe(observation());
    await settle();
    await h.session.commands();
    assert.deepEqual(h.commandCalls, [{ on: null, folder: "/work", foreground: FOREGROUND }]);
  });

  it("answers unknown with a reason, and runs nothing, for a terminal whose folder is not known", async () => {
    for (const foreground of [
      { pid: 4242, name: "claude", argv: ["claude"] },
      { pid: 4242, name: "claude", argv: ["claude"], cwd: null },
      null,
    ]) {
      const h = harness();
      h.hcAnswer.foreground = foreground;
      await following(h);
      const commands = await h.session.commands();
      const files = await h.session.files();
      assert.equal(commands.kind, "unknown");
      assert.match(commands.kind === "unknown" ? commands.reason : "", /folder/);
      assert.equal(files.kind, "unknown");
      assert.match(files.kind === "unknown" ? files.reason : "", /folder/);
      assert.deepEqual([h.commandCalls.length, h.execCalls.length], [0, 0]);
    }
  });

  it("answers unknown with a reason, and runs nothing, for a terminal hc has not described yet", async () => {
    const h = harness();
    h.session.observe(observation());
    const commands = await h.session.commands();
    const files = await h.session.files();
    assert.deepEqual([commands.kind, files.kind], ["unknown", "unknown"]);
    assert.match(commands.kind === "unknown" ? commands.reason : "", /not .*yet/);
    assert.deepEqual([h.commandCalls.length, h.execCalls.length], [0, 0]);
    assert.deepEqual(h.hcCalls, [["get", "t7", "--json"]]);
  });

  it("answers unknown when no terminal is shown", async () => {
    const h = harness();
    h.session.observe(observation(null));
    assert.equal((await h.session.commands()).kind, "unknown");
    assert.equal((await h.session.files()).kind, "unknown");
    assert.deepEqual([h.commandCalls.length, h.execCalls.length, h.hcCalls.length], [0, 0, 0]);
  });

  it("answers unknown, never rejecting, when the adapter fails", async () => {
    const h = harness();
    h.commandsAnswer.answer = new Error("it exploded");
    await following(h);
    assert.deepEqual(await h.session.commands(), { kind: "unknown", reason: "it exploded" });
  });

  it("lists the files of the folder on the terminal's machine", async () => {
    const h = harness();
    await following(h, { terminal: "box/t3", machine: "box", local: false });
    assert.deepEqual(await h.session.files(), { kind: "files", paths: ["notes/plan.md", "src/a.ts"], cut: false });
    assert.equal(h.execCalls.length, 1);
    assert.deepEqual([h.execCalls[0]?.command, h.execCalls[0]?.on, h.execCalls[0]?.args[3]], ["sh", "box", "/work"]);
  });

  it("lists the files on this computer for a local terminal", async () => {
    const h = harness();
    await following(h);
    await h.session.files();
    assert.deepEqual([h.execCalls[0]?.on, h.execCalls[0]?.args[3]], [null, "/work"]);
  });

  it("answers for commands that the program has no adapter, and still lists its files", async () => {
    const h = harness();
    h.session.observe(observation({ programKey: "shell" }));
    await settle();
    assert.deepEqual(h.hcCalls, []);
    const commands = await h.session.commands();
    assert.equal(commands.kind, "unknown");
    assert.match(commands.kind === "unknown" ? commands.reason : "", /commands/);
    const files = await h.session.files();
    assert.deepEqual(files, { kind: "files", paths: ["notes/plan.md", "src/a.ts"], cut: false });
    assert.deepEqual([h.execCalls[0]?.on, h.execCalls[0]?.args[3]], [null, "/work"]);
    assert.deepEqual(h.hcCalls, [["get", "t7", "--json"]]);
    assert.equal(h.commandCalls.length, 0);
  });

  it("lists no files for a program that hc names no folder for", async () => {
    const h = harness();
    h.hcAnswer.foreground = { pid: 1, name: "zsh", argv: ["zsh"] };
    h.session.observe(observation({ programKey: "shell" }));
    const files = await h.session.files();
    assert.equal(files.kind, "unknown");
    assert.equal(h.execCalls.length, 0);
  });

  it("answers unknown with the reason when listing the folder fails", async () => {
    const h = harness();
    h.execAnswer.result = { code: 3, stdout: "", stderr: "" };
    await following(h);
    assert.deepEqual(await h.session.files(), { kind: "unknown", reason: "listing /work exited with 3" });
  });

  it("gives the shown terminal's working folder from its description", async () => {
    const h = harness();
    await following(h);
    assert.equal(h.session.folder(), "/work");
  });

  it("gives no working folder before the terminal is described, or when none is shown", async () => {
    const h = harness();
    assert.equal(h.session.folder(), undefined);
    h.session.observe(observation());
    assert.equal(h.session.folder(), undefined);
    await settle();
    assert.equal(h.session.folder(), "/work");
    h.session.observe(observation(null));
    assert.equal(h.session.folder(), undefined);
    assert.deepEqual(h.worksIn, [["t7", "/work"]]);
  });

  it("gives no working folder when the description names none", async () => {
    for (const foreground of [
      { pid: 4242, name: "claude", argv: ["claude"] },
      { pid: 4242, name: "claude", argv: ["claude"], cwd: null },
      { pid: 4242, name: "claude", argv: ["claude"], cwd: "" },
      null,
    ]) {
      const h = harness();
      h.hcAnswer.foreground = foreground;
      await following(h);
      assert.equal(h.session.folder(), undefined);
      assert.deepEqual(h.worksIn, []);
    }
  });

  it("gives the new working folder once the terminal's turn changes and it is described again", async () => {
    const h = harness();
    await following(h);
    h.hcAnswer.foreground = { pid: 4242, name: "claude", argv: ["claude"], cwd: "/work/sub" };
    h.hcAnswer.turn = 2;
    h.session.observe(observation({ turn: 2 }));
    await settle();
    assert.equal(h.session.folder(), "/work/sub");
    assert.deepEqual(h.worksIn.at(-1), ["t7", "/work/sub"]);
  });

  it("tells no folder for a terminal that left the chat before Herdr answered", async () => {
    const h = harness();
    h.session.observe(observation());
    h.session.observe(observation(null));
    await settle();
    assert.deepEqual(h.worksIn, []);
  });

  it("never reports a change when it lists", async () => {
    const h = harness();
    await following(h);
    const before = h.changes();
    await h.session.commands();
    await h.session.files();
    assert.equal(h.changes(), before);
  });
});

describe("the sub-agents of the followed conversation", () => {
  /** A harness whose adapter lists and follows sub-agents, following a conversation that opened on `lines`. */
  async function withSubAgents(lines: string[]) {
    const fakes: SubAgentFakes = { lists: 0, listing: { kind: "ids", ids: new Map() }, followers: [] };
    const h = harness(subAgentSource(fakes));
    h.openWith.answer = { kind: "lines", lines: lines.map((text, index) => lineAt(text, index * 100)) };
    const follower = await following(h);
    await settle();
    return { h, fakes, follower };
  }
  const followedIds = (fakes: SubAgentFakes): string[] =>
    fakes.followers.map((made) =>
      made.transcript.slice(made.transcript.lastIndexOf("agent-") + "agent-".length, -".jsonl".length),
    );

  it("are none before the conversation is loaded, then the ones its turns started, in order", async () => {
    const fakes: SubAgentFakes = { lists: 0, listing: { kind: "ids", ids: new Map() }, followers: [] };
    const h = harness(subAgentSource(fakes));
    assert.deepEqual(h.session.subAgents(), []);
    h.openWith.answer = {
      kind: "lines",
      lines: [lineAt("first"), lineAt("agent:toolu_1:done:a1", 10), lineAt("agent:toolu_2:running:a2", 40)],
    };
    await following(h);
    assert.deepEqual(
      h.session.subAgents().map((agent) => [agent.callId, agent.state]),
      [
        ["toolu_1", "done"],
        ["toolu_2", "running"],
      ],
    );
  });

  it("follows each running sub-agent the parent named, and says what it did through subAgentLive", async () => {
    const { h, fakes } = await withSubAgents(["first", "agent:toolu_1:done:a1", "agent:toolu_2:running:a2"]);
    assert.deepEqual(followedIds(fakes), ["a2"]);
    assert.equal(h.session.subAgentLive("toolu_2")?.loaded, true);
    assert.equal(h.session.subAgentLive("toolu_1"), undefined);
  });

  it("follows an ended sub-agent only while it is open, and stops when it is left", async () => {
    const { h, fakes } = await withSubAgents(["agent:toolu_1:done:a1"]);
    assert.deepEqual(followedIds(fakes), []);
    h.session.openSubAgent("toolu_1");
    await settle();
    assert.deepEqual(followedIds(fakes), ["a1"]);
    h.session.openSubAgent(undefined);
    assert.equal(fakes.followers[0]?.closed, true);
  });

  it("hands the watch the sub-agents of lines the follower brings later, and of an earlier page", async () => {
    const { h, fakes, follower } = await withSubAgents(["first"]);
    follower.answerNext({ kind: "lines", lines: [lineAt("agent:toolu_3:running:a3", 200)], reset: false });
    await settle();
    assert.deepEqual(followedIds(fakes), ["a3"]);
    h.session.loadEarlier();
    await settle();
    follower.answerEarlier({ kind: "lines", lines: [lineAt("agent:toolu_0:done:a0")] });
    await settle();
    h.session.openSubAgent("toolu_0");
    await settle();
    assert.deepEqual(followedIds(fakes), ["a3", "a0"]);
  });

  it("leaves no sub-agent follower or listing running once another terminal is shown", async () => {
    const { h, fakes } = await withSubAgents(["agent:toolu_1:running", "agent:toolu_2:running:a2"]);
    assert.deepEqual([followedIds(fakes), fakes.lists], [["a2"], 1]);
    h.binding.answer = bound(SESSION_B);
    h.openWith.answer = { kind: "lines", lines: [lineAt("first")] };
    h.session.observe(observation({ terminal: "t8" }));
    await settle();
    assert.deepEqual(
      h.followers.map((made) => made.transcript),
      [transcriptOf(SESSION_A), transcriptOf(SESSION_B)],
    );
    assert.equal(
      fakes.followers.every((made) => made.closed),
      true,
    );
    const lists = fakes.lists;
    await h.clock.advance(60_000);
    assert.equal(fakes.lists, lists);
    assert.equal(h.session.subAgentLive("toolu_2"), undefined);
  });

  it("leaves no sub-agent follower or listing running once the chat hides", async () => {
    const { h, fakes } = await withSubAgents(["agent:toolu_1:running", "agent:toolu_2:running:a2"]);
    h.session.hide();
    await settle();
    assert.equal(
      fakes.followers.every((made) => made.closed),
      true,
    );
    const lists = fakes.lists;
    await h.clock.advance(60_000);
    assert.equal(fakes.lists, lists);
  });

  it("closes the sub-agent followers of a session that /clear replaced, and opens with none open", async () => {
    const { h, fakes } = await withSubAgents(["agent:toolu_2:done:a2"]);
    h.session.openSubAgent("toolu_2");
    await settle();
    h.binding.answer = bound(SESSION_B);
    h.hcAnswer.turn = 2;
    h.session.observe(observation({ turn: 2 }));
    await settle();
    assert.equal(fakes.followers[0]?.closed, true);
    assert.equal(h.session.subAgentLive("toolu_2"), undefined);
  });
});

describe("the time a conversation state says the helper was asked for its session", () => {
  type Bound = { h: Harness; helper: { id: string; asks: number } };

  /** A session bound by the real binder, whose helper takes `takes` ms of the session's clock to say the session it holds. */
  function boundByHelper(takes = 0): Bound {
    const h = harness();
    const helper = { id: SESSION_A, asks: 0 };
    const binder = new TerminalBinder(
      {
        runnerFor: () => ({
          run: async () => {
            helper.asks += 1;
            const id = helper.id;
            if (takes > 0) await h.clock.sleep(takes);
            return { kind: "ran", code: 0, stdout: `${id}\n${transcriptOf(id)}\n`, stderr: "" };
          },
        }),
      },
      h.clock.now,
    );
    h.binding.answer = () => {
      for (const terminal of h.forgotten.splice(0)) binder.forget(terminal);
      return binder.bindTerminal(h.bindCalls.at(-1) as BindableTerminal);
    };
    return { h, helper };
  }

  const askedAtOf = (session: ChatSession): number | undefined => {
    const state = session.state();
    return state.kind === "conversation" ? state.askedAt : undefined;
  };

  /** The terminal's conversation is on screen, asked for when the clock was at 1 s. */
  async function followingFromOneSecond(): Promise<Bound> {
    const made = boundByHelper();
    await made.h.clock.advance(1_000);
    await following(made.h);
    return made;
  }

  it("is the one the binding carries, whichever harness bound it", async () => {
    const h = harness();
    h.binding.answer = {
      kind: "bound",
      agent: "pi",
      sessionId: SESSION_A,
      transcript: transcriptOf(SESSION_A),
      askedAt: 7_000,
    };
    await following(h);
    assert.equal(askedAtOf(h.session), 7_000);
  });

  it("is when the helper was asked, not when it answered", async () => {
    const { h } = boundByHelper(4_000);
    await h.clock.advance(1_000);
    h.session.observe(observation());
    await h.clock.advance(4_000);
    assert.deepEqual([kindOf(h.session), askedAtOf(h.session)], ["conversation", 1_000]);
  });

  it("is still that of the first ask when the terminal is followed again on an answer the binder kept", async () => {
    const { h, helper } = await followingFromOneSecond();
    h.session.observe(observation(null));
    await h.clock.advance(10_000);
    await following(h);
    assert.deepEqual([helper.asks, h.followers.length, askedAtOf(h.session)], [1, 2, 1_000]);
  });

  it("stays through a recheck after 30 s that finds the same session", async () => {
    const { h, helper } = await followingFromOneSecond();
    await h.clock.advance(30_000);
    h.session.observe(observation());
    await settle();
    assert.deepEqual([helper.asks, askedAtOf(h.session)], [2, 1_000]);
  });

  it("stays through the recheck 3 s after a send the conversation does not show", async () => {
    const { h, helper } = await followingFromOneSecond();
    h.session.awaitSent([h.clock.now()]);
    await h.clock.advance(3_000);
    h.session.observe(observation());
    await settle();
    assert.deepEqual([helper.asks, askedAtOf(h.session)], [2, 1_000]);
  });

  it("is that of the new ask once a recheck reaches the helper and finds another session", async () => {
    const { h, helper } = await followingFromOneSecond();
    helper.id = SESSION_B;
    await h.clock.advance(30_000);
    h.session.observe(observation());
    await settle();
    assert.deepEqual([helper.asks, askedAtOf(h.session)], [2, 31_000]);
  });
});
