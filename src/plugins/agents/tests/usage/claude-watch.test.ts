import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { parseSnapshot, type FollowLine, type HelperTarget, type UsageSnapshot } from "@herdr-ade/agent-port";
import type { BindableTerminal, Binding, HcRun } from "../../src/bind/bind.ts";
import type {
  EarlierAnswer,
  FollowerOptions,
  NextAnswer,
  OpenAnswer,
  TranscriptFollower,
} from "../../src/follow/follow.ts";
import { ClaudeWatch, type ClaudeWatchDeps } from "../../src/usage/claude-watch.ts";
import { SharedLimits } from "../../src/usage/shared-limits.ts";
import type { ClaudeUsageRead } from "../../src/usage/claude-usage.ts";
import type { LimitsReading, LimitsTarget } from "@herdr-ade/agent-claude-code";

// One watch of a Claude Code terminal, driven through fakes of everything outside the process: Herdr's `hc`, the binder,
// the transcript follower, the token totals and the clock. Time moves only when a test advances the clock.

const SESSION = "11111111-2222-4333-8444-555555555555";
const TRANSCRIPT = `/home/me/.claude/projects/-work/${SESSION}.jsonl`;
const OTHER_SESSION = "99999999-8888-4777-8666-555555555555";
const OTHER_TRANSCRIPT = `/home/me/.claude/projects/-work/${OTHER_SESSION}.jsonl`;
const KIB = 1024;
const MIB = 1024 * KIB;
const START = Date.parse("2026-12-21T10:00:00.000Z");

/** Lets every promise that can settle without a timer settle. */
const settle = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

/** A clock that moves only when advanced; a sleep ends when the time reaches it. */
class ManualClock {
  time = START;
  /** How much earlier than asked a sleep ends, as a timer may. */
  early = 0;
  readonly slept: number[] = [];
  private timers: { at: number; wake: () => void }[] = [];
  now = (): number => this.time;
  sleep = (milliseconds: number): Promise<void> => {
    this.slept.push(milliseconds);
    return new Promise<void>((resolve) =>
      this.timers.push({
        at: this.time + (milliseconds > this.early ? milliseconds - this.early : milliseconds),
        wake: resolve,
      }),
    );
  };
  async advance(milliseconds: number): Promise<void> {
    const end = this.time + milliseconds;
    await settle();
    for (;;) {
      const due = this.timers
        .filter((timer) => timer.at <= end)
        .reduce<(typeof this.timers)[number] | undefined>(
          (first, timer) => (first === undefined || timer.at < first.at ? timer : first),
          undefined,
        );
      if (due === undefined) break;
      this.timers = this.timers.filter((timer) => timer !== due);
      this.time = Math.max(this.time, due.at);
      due.wake();
      await settle();
    }
    this.time = end;
    await settle();
  }
}

class Deferred<T> {
  readonly promise: Promise<T>;
  resolve: (value: T) => void = () => undefined;
  constructor() {
    this.promise = new Promise<T>((resolve) => {
      this.resolve = resolve;
    });
  }
}

/** A follower that answers `open` and `earlier` from a script and holds each `next` until the test says what it brings. */
class FakeFollower implements TranscriptFollower {
  readonly calls: string[] = [];
  closed = false;
  private readonly waiting: ((answer: NextAnswer) => void)[] = [];
  private readonly said: NextAnswer[] = [];
  private readonly opens: OpenAnswer[];
  private readonly pages: EarlierAnswer[];
  constructor(opens: OpenAnswer[], pages: EarlierAnswer[] = []) {
    this.opens = opens;
    this.pages = pages;
  }
  open(): Promise<OpenAnswer> {
    this.calls.push("open");
    return Promise.resolve(this.opens.shift() ?? { kind: "failed", message: "nothing scripted" });
  }
  next(): Promise<NextAnswer> {
    this.calls.push("next");
    const answer = this.said.shift();
    if (answer !== undefined) return Promise.resolve(answer);
    return new Promise<NextAnswer>((resolve) => this.waiting.push(resolve));
  }
  earlier(): Promise<EarlierAnswer> {
    this.calls.push("earlier");
    return Promise.resolve(this.pages.shift() ?? { kind: "beginning" });
  }
  close(): void {
    this.closed = true;
    for (const resolve of this.waiting.splice(0)) resolve({ kind: "closed" });
  }
  /** What the next wait brings, as soon as one is made. */
  say(answer: NextAnswer): void {
    const resolve = this.waiting.shift();
    if (resolve === undefined) this.said.push(answer);
    else resolve(answer);
  }
  get nexts(): number {
    return this.calls.filter((call) => call === "next").length;
  }
  get earliers(): number {
    return this.calls.filter((call) => call === "earlier").length;
  }
}

/** A follower that goes on answering what is waiting on it after it was closed, as one whose answer was already on its way. */
class LateFollower extends FakeFollower {
  override close(): void {
    this.closed = true;
  }
}

/** One reply of the main conversation, as Claude Code writes it into the transcript. */
const reply = (model: string, input: number, cacheRead = 0, cacheWrite = 0, extra: object = {}): string =>
  JSON.stringify({
    type: "assistant",
    ...extra,
    message: {
      model,
      usage: {
        input_tokens: input,
        output_tokens: 7,
        cache_read_input_tokens: cacheRead,
        cache_creation_input_tokens: cacheWrite,
      },
    },
  });

/** The line Claude Code writes when the conversation is compacted. */
const boundary = (extra: object = {}): string =>
  JSON.stringify({ type: "system", subtype: "compact_boundary", ...extra });

let offset = 0;
/** A transcript line holding `text`, or one of `size` bytes whatever its text. */
const line = (text: string, size = text.length + 1): FollowLine => {
  const start = offset;
  offset += size;
  return { start, end: offset, text };
};
const filler = (size: number): FollowLine => line(JSON.stringify({ type: "user" }), size);

const lines = (...found: FollowLine[]): OpenAnswer => ({ kind: "lines", lines: found });
const more = (...found: FollowLine[]): NextAnswer => ({ kind: "lines", lines: found, reset: false });
const reset = (...found: FollowLine[]): NextAnswer => ({ kind: "lines", lines: found, reset: true });

const counted = (n: number): ClaudeUsageRead => ({
  kind: "totals",
  totals: { messages: n, input: n * 10, output: n, cacheRead: n * 100, cacheWrite: n * 5 },
});
const tallyOf = (n: number) => ({ input: n * 10, output: n, cacheRead: n * 100, cacheWrite: n * 5 });

const CLAUDE_FOREGROUND = { pid: 4242, name: "claude", argv: ["claude"], cwd: "/work" };
const hcAnswers = (turn = 3): ReturnType<HcRun> =>
  Promise.resolve({ code: 0, stdout: JSON.stringify({ foreground: CLAUDE_FOREGROUND, turn }), stderr: "" });
const bound: Binding = { kind: "bound", agent: "claude-code", sessionId: SESSION, transcript: TRANSCRIPT };
const boundToOther: Binding = {
  kind: "bound",
  agent: "claude-code",
  sessionId: OTHER_SESSION,
  transcript: OTHER_TRANSCRIPT,
};

/** Everything a watch reaches, with what it was asked of each. */
class Rig {
  readonly clock = new ManualClock();
  readonly published: UsageSnapshot[] = [];
  readonly described: string[][] = [];
  readonly binds: BindableTerminal[] = [];
  readonly follows: { target: HelperTarget; transcript: string; options: FollowerOptions | undefined }[] = [];
  readonly reads: { target: HelperTarget; transcript: string }[] = [];
  hc: HcRun = (args) => {
    this.described.push(args);
    return hcAnswers();
  };
  /** What the next binds answer, each used once; the last one is used again. */
  bindings: Binding[] = [bound];
  bind: (terminal: BindableTerminal) => Promise<Binding> = (terminal) => {
    this.binds.push(terminal);
    return Promise.resolve((this.bindings.length > 1 ? this.bindings.shift() : this.bindings[0]) ?? bound);
  };
  follower = new FakeFollower([lines(line(reply("claude-opus-4-1", 100, 1000, 50)))]);
  /** The followers the next follows get, each used once; when none is left the current one is used again. */
  nextFollowers: FakeFollower[] = [];
  /** What the token reads of a transcript give, when it is listed; the others are answered by `readAnswers`. */
  readsOf = new Map<string, (ClaudeUsageRead | Promise<ClaudeUsageRead>)[]>();
  /** What the next token reads give, each used once; the last one is used again. */
  readAnswers: (ClaudeUsageRead | Promise<ClaudeUsageRead>)[] = [counted(1)];
  /** Each ask for the account's limits, with what it was asked for. */
  readonly limitsAsked: LimitsTarget[] = [];
  /** What the next asks for the limits give, each used once; the last one is used again. */
  limitAnswers: (LimitsReading | Promise<LimitsReading>)[] = [{ kind: "windows", windows: [] }];
  /** The limits read the watches of this rig share, over the answers above. */
  readonly shared = new SharedLimits((target) => {
    this.limitsAsked.push(target);
    const answer = this.limitAnswers.length > 1 ? this.limitAnswers.shift() : this.limitAnswers[0];
    return Promise.resolve(answer ?? { kind: "windows", windows: [] });
  }, this.clock.now);
  watch: ClaudeWatch | undefined;

  deps(): ClaudeWatchDeps {
    return {
      hc: (args) => this.hc(args),
      bind: (terminal) => this.bind(terminal),
      follow: (target, transcript, options) => {
        this.follows.push({ target, transcript, options });
        this.follower = this.nextFollowers.shift() ?? this.follower;
        return this.follower;
      },
      totals: (target, transcript) => {
        this.reads.push({ target, transcript });
        const listed = this.readsOf.get(transcript) ?? this.readAnswers;
        const answer = listed.length > 1 ? listed.shift() : listed[0];
        return answer === undefined ? Promise.resolve(counted(0)) : Promise.resolve(answer);
      },
      limits: (target) => this.shared.read(target),
      clock: this.clock,
    };
  }

  async start(terminal = { terminal: "t7", machine: null as string | null }): Promise<this> {
    this.watch = new ClaudeWatch(this.deps(), terminal, (snapshot) => this.published.push(snapshot));
    await settle();
    return this;
  }

  get last(): UsageSnapshot | undefined {
    return this.published.at(-1);
  }
}

describe("a watch finds the terminal's session", () => {
  it("describes the terminal and binds it on its own machine, with the foreground and turn Herdr gave", async () => {
    const rig = new Rig();
    await rig.start({ terminal: "box/t3", machine: "box" });
    assert.deepEqual(rig.described, [["get", "box/t3", "--json"]]);
    assert.deepEqual(rig.binds, [
      { terminal: "box/t3", machine: "box", local: false, foreground: CLAUDE_FOREGROUND, turn: 3 },
    ]);
    rig.watch?.close();
  });

  it("binds a terminal of this computer as local", async () => {
    const rig = new Rig();
    await rig.start();
    assert.equal(rig.binds[0]?.machine, null);
    assert.equal(rig.binds[0]?.local, true);
    rig.watch?.close();
  });

  it("follows and counts the transcript the binding names, on the terminal's machine", async () => {
    const rig = new Rig();
    await rig.start({ terminal: "box/t3", machine: "box" });
    const target = { terminal: "box/t3", machine: "box", local: false };
    assert.deepEqual(
      rig.follows.map(({ target: followed, transcript }) => ({ followed, transcript })),
      [{ followed: target, transcript: TRANSCRIPT }],
    );
    assert.deepEqual(rig.reads, [{ target, transcript: TRANSCRIPT }]);
    rig.watch?.close();
  });

  it("publishes nothing and asks again after 30 s when the binder cannot tell, describing the terminal anew", async () => {
    const rig = new Rig();
    rig.bind = (terminal) => {
      rig.binds.push(terminal);
      return Promise.resolve(rig.binds.length === 1 ? { kind: "cant-tell", reason: "not yet" } : bound);
    };
    await rig.start();
    assert.equal(rig.published.length, 0);
    assert.equal(rig.binds.length, 1);
    await rig.clock.advance(29_999);
    assert.equal(rig.binds.length, 1);
    assert.equal(rig.described.length, 1);
    await rig.clock.advance(1);
    assert.equal(rig.described.length, 2);
    assert.equal(rig.binds.length, 2);
    assert.equal(rig.follows.length, 1);
    assert.equal(rig.published.length > 0, true);
    rig.watch?.close();
  });

  it("publishes nothing and asks again after 30 s when the description fails", async () => {
    const rig = new Rig();
    let asks = 0;
    rig.hc = (args) => {
      rig.described.push(args);
      asks += 1;
      return asks === 1 ? Promise.reject(new Error("hc is not installed")) : hcAnswers();
    };
    await rig.start();
    assert.equal(rig.binds.length, 0);
    assert.equal(rig.published.length, 0);
    await rig.clock.advance(29_999);
    assert.equal(rig.described.length, 1);
    await rig.clock.advance(1);
    assert.equal(rig.described.length, 2);
    assert.equal(rig.binds.length, 1);
    rig.watch?.close();
  });

  it("asks again after 30 s when hc exits with a failure", async () => {
    const rig = new Rig();
    rig.hc = (args) => {
      rig.described.push(args);
      return Promise.resolve({ code: 1, stdout: "", stderr: "no such terminal" });
    };
    await rig.start();
    await rig.clock.advance(30_000);
    await rig.clock.advance(30_000);
    assert.equal(rig.described.length, 3);
    assert.equal(rig.binds.length, 0);
    rig.watch?.close();
  });

  it("publishes nothing and opens no follower when it is closed while the terminal binds", async () => {
    const rig = new Rig();
    const binding = new Deferred<Binding>();
    rig.bind = () => binding.promise;
    await rig.start();
    rig.watch?.close();
    binding.resolve(bound);
    await rig.clock.advance(60_000);
    assert.equal(rig.follows.length, 0);
    assert.equal(rig.reads.length, 0);
    assert.equal(rig.published.length, 0);
  });

  it("binds nothing when it is closed while the terminal is described", async () => {
    const rig = new Rig();
    const described = new Deferred<Awaited<ReturnType<HcRun>>>();
    rig.hc = () => described.promise;
    await rig.start();
    rig.watch?.close();
    described.resolve({ code: 0, stdout: JSON.stringify({ foreground: CLAUDE_FOREGROUND, turn: 1 }), stderr: "" });
    await rig.clock.advance(60_000);
    assert.equal(rig.binds.length, 0);
    assert.equal(rig.follows.length, 0);
  });
});

describe("a watch reads the model and the context from the transcript", () => {
  it("opens the follower with a window of 256 KiB", async () => {
    const rig = await new Rig().start();
    assert.deepEqual(rig.follows[0]?.options, { window: 256 * KIB });
    rig.watch?.close();
  });

  it("gives the model and the context of the latest main-chain reply in the window", async () => {
    const rig = new Rig();
    rig.follower = new FakeFollower([
      lines(
        line(reply("claude-opus-4-1", 5)),
        line(reply("claude-opus-4-1", 100, 1000, 50)),
        line(reply("claude-opus-4-1", 9, 0, 0, { isSidechain: true })),
      ),
    ]);
    await rig.start();
    assert.equal(rig.last?.model, "claude-opus-4-1");
    assert.deepEqual(rig.last?.context, { used: 1150, size: 200_000 });
    assert.equal(rig.follower.earliers, 0);
    rig.watch?.close();
  });

  it("pages back until a reply is found when the window holds none", async () => {
    const rig = new Rig();
    rig.follower = new FakeFollower(
      [lines(filler(100 * KIB))],
      [
        { kind: "lines", lines: [filler(100 * KIB)] },
        { kind: "lines", lines: [line(reply("claude-sonnet-5-5", 300))] },
      ],
    );
    await rig.start();
    assert.equal(rig.follower.earliers, 2);
    assert.equal(rig.last?.model, "claude-sonnet-5-5");
    assert.deepEqual(rig.last?.context, { used: 300, size: 1_000_000 });
    rig.watch?.close();
  });

  it("stops paging at the beginning of the file and leaves the model and the context null", async () => {
    const rig = new Rig();
    rig.follower = new FakeFollower([lines(filler(KIB))], [{ kind: "lines", lines: [filler(KIB)] }]);
    await rig.start();
    assert.equal(rig.follower.earliers, 2);
    assert.equal(rig.last?.model, null);
    assert.equal(rig.last?.context, null);
    assert.deepEqual(rig.last?.tokens, tallyOf(1));
    rig.watch?.close();
  });

  it("stops after exactly 8 MiB from the end of the file, the window and every page counted", async () => {
    const rig = new Rig();
    const pages: EarlierAnswer[] = Array.from({ length: 30 }, () => ({ kind: "lines", lines: [filler(MIB)] }));
    pages[0] = { kind: "lines", lines: [filler(768 * KIB)] };
    pages[8] = { kind: "lines", lines: [line(reply("claude-opus-4-1", 40))] };
    rig.follower = new FakeFollower([lines(filler(256 * KIB))], pages);
    await rig.start();
    // 256 KiB, one page of 768 KiB and seven of 1 MiB are 8 MiB: the eighth call reaches the limit, and no ninth follows.
    assert.equal(rig.follower.earliers, 8);
    assert.equal(rig.last?.model, null);
    rig.watch?.close();
  });

  it("does not page back when the window alone is 8 MiB", async () => {
    const rig = new Rig();
    rig.follower = new FakeFollower(
      [lines(filler(8 * MIB))],
      [{ kind: "lines", lines: [line(reply("claude-opus-4-1", 40))] }],
    );
    await rig.start();
    assert.equal(rig.follower.earliers, 0);
    assert.equal(rig.last?.model, null);
    rig.watch?.close();
  });

  it("looks back at most 8 MiB from the end of the file, the window included, and then leaves them null", async () => {
    const rig = new Rig();
    const pages: EarlierAnswer[] = Array.from({ length: 30 }, () => ({ kind: "lines", lines: [filler(MIB)] }));
    rig.follower = new FakeFollower([lines(filler(256 * KIB))], pages);
    await rig.start();
    // 256 KiB and seven pages of 1 MiB are 7.25 MiB, below the limit; the eighth page reaches it.
    assert.equal(rig.follower.earliers, 8);
    assert.equal(rig.last?.model, null);
    assert.equal(rig.last?.context, null);
    rig.watch?.close();
  });

  it("still finds a reply in the last page read below the limit", async () => {
    const rig = new Rig();
    const pages: EarlierAnswer[] = Array.from({ length: 30 }, () => ({ kind: "lines", lines: [filler(MIB)] }));
    pages[7] = { kind: "lines", lines: [line(reply("claude-opus-4-1", 40)), filler(MIB)] };
    rig.follower = new FakeFollower([lines(filler(256 * KIB))], pages);
    await rig.start();
    assert.equal(rig.follower.earliers, 8);
    assert.equal(rig.last?.model, "claude-opus-4-1");
    rig.watch?.close();
  });

  it("never reaches a reply that lies past the limit", async () => {
    const rig = new Rig();
    const pages: EarlierAnswer[] = Array.from({ length: 30 }, () => ({ kind: "lines", lines: [filler(MIB)] }));
    pages[8] = { kind: "lines", lines: [line(reply("claude-opus-4-1", 40))] };
    rig.follower = new FakeFollower([lines(filler(256 * KIB))], pages);
    await rig.start();
    assert.equal(rig.follower.earliers, 8);
    assert.equal(rig.last?.model, null);
    rig.watch?.close();
  });

  it("gives the model of the reply before a compaction, and no context, for a window that ends in one, without paging back", async () => {
    const rig = new Rig();
    rig.follower = new FakeFollower([lines(line(reply("claude-opus-4-1", 100, 1000, 50)), line(boundary()))]);
    await rig.start();
    assert.equal(rig.follower.earliers, 0);
    assert.equal(rig.last?.model, "claude-opus-4-1");
    assert.equal(rig.last?.context, null);
    assert.deepEqual(rig.last?.tokens, tallyOf(1));
    rig.watch?.close();
  });

  it("gives the context of a reply written after the compaction in the window", async () => {
    const rig = new Rig();
    rig.follower = new FakeFollower([lines(line(boundary()), line(reply("claude-opus-4-1", 20, 30, 0)))]);
    await rig.start();
    assert.deepEqual(rig.last?.context, { used: 50, size: 200_000 });
    rig.watch?.close();
  });

  it("stops paging at a page whose newest conversation line is a compaction, taking the model of the reply before it", async () => {
    const rig = new Rig();
    rig.follower = new FakeFollower(
      [lines(filler(100 * KIB))],
      [
        { kind: "lines", lines: [filler(100 * KIB)] },
        { kind: "lines", lines: [line(reply("claude-opus-4-1", 800)), line(boundary()), filler(10)] },
        { kind: "lines", lines: [line(reply("claude-opus-4-1", 900))] },
      ],
    );
    await rig.start();
    assert.equal(rig.follower.earliers, 2);
    assert.equal(rig.last?.model, "claude-opus-4-1");
    assert.equal(rig.last?.context, null);
    rig.watch?.close();
  });

  it("still pages back when the window holds a boundary of a sub-agent only", async () => {
    const rig = new Rig();
    rig.follower = new FakeFollower(
      [lines(line(boundary({ isSidechain: true })))],
      [{ kind: "lines", lines: [line(reply("claude-sonnet-5-5", 300))] }],
    );
    await rig.start();
    assert.equal(rig.follower.earliers, 1);
    assert.deepEqual(rig.last?.context, { used: 300, size: 1_000_000 });
    rig.watch?.close();
  });

  it("empties the context when the agent compacts, keeping the model, and takes the next reply's", async () => {
    const rig = await new Rig().start();
    assert.deepEqual(rig.last?.context, { used: 1150, size: 200_000 });
    rig.follower.say(more(line(boundary())));
    await settle();
    assert.equal(rig.last?.model, "claude-opus-4-1");
    assert.equal(rig.last?.context, null);
    rig.follower.say(more(line(reply("claude-opus-4-1", 40, 60, 0))));
    await settle();
    assert.deepEqual(rig.last?.context, { used: 100, size: 200_000 });
    rig.watch?.close();
  });

  it("keeps the context of a reply that comes after the compaction in the same new lines", async () => {
    const rig = await new Rig().start();
    rig.follower.say(more(line(boundary()), line(reply("claude-opus-4-1", 15))));
    await settle();
    assert.deepEqual(rig.last?.context, { used: 15, size: 200_000 });
    rig.watch?.close();
  });

  it("empties the context for a window after a reset that ends in a compaction, with the model of the reply before it", async () => {
    const rig = await new Rig().start();
    rig.follower.say(reset(line(reply("claude-haiku-4-5", 55)), line(boundary())));
    await settle();
    assert.equal(rig.last?.model, "claude-haiku-4-5");
    assert.equal(rig.last?.context, null);
    assert.equal(rig.follower.earliers, 0);
    rig.watch?.close();
  });

  it("updates them from new lines, and keeps them when new lines hold no reply", async () => {
    const rig = await new Rig().start();
    rig.follower.say(more(line(reply("claude-sonnet-5-5", 700, 0, 0))));
    await settle();
    assert.equal(rig.last?.model, "claude-sonnet-5-5");
    assert.deepEqual(rig.last?.context, { used: 700, size: 1_000_000 });
    const before = rig.published.length;
    rig.follower.say(more(filler(10)));
    await settle();
    assert.equal(rig.last?.model, "claude-sonnet-5-5");
    assert.equal(rig.published.length, before);
    rig.watch?.close();
  });

  it("reads them from the new window after a reset, and leaves them null when it holds no reply", async () => {
    const rig = await new Rig().start();
    rig.follower.say(reset(line(reply("claude-haiku-4-5", 55))));
    await settle();
    assert.equal(rig.last?.model, "claude-haiku-4-5");
    assert.deepEqual(rig.last?.context, { used: 55, size: 200_000 });
    rig.follower.say(reset(filler(KIB)));
    await settle();
    assert.equal(rig.last?.model, null);
    assert.equal(rig.last?.context, null);
    rig.watch?.close();
  });

  it("keeps the model and gives no context for a model with no known window", async () => {
    const rig = new Rig();
    rig.follower = new FakeFollower([lines(line(reply("claude-unreleased-9", 100)))]);
    await rig.start();
    assert.equal(rig.last?.model, "claude-unreleased-9");
    assert.equal(rig.last?.context, null);
    rig.watch?.close();
  });

  it("calls the follower again after its backoff when it stops with a failure, doubling it while the failures go on", async () => {
    const rig = await new Rig().start();
    const slept = rig.clock.slept.length;
    rig.follower.say({ kind: "failed", message: "machine is away" });
    await settle();
    const nexts = rig.follower.nexts;
    await rig.clock.advance(249);
    assert.equal(rig.follower.nexts, nexts);
    await rig.clock.advance(1);
    assert.equal(rig.follower.nexts, nexts + 1);
    rig.follower.say({ kind: "unsupported", message: "no helper" });
    await settle();
    assert.deepEqual(
      rig.clock.slept.slice(slept).filter((ms) => ms < 1000),
      [250, 500],
    );
    rig.watch?.close();
  });

  it("starts the backoff over once a call has brought lines", async () => {
    const rig = await new Rig().start();
    rig.follower.say({ kind: "failed", message: "machine is away" });
    await rig.clock.advance(250);
    rig.follower.say(more(line(reply("claude-opus-4-1", 1))));
    await settle();
    rig.follower.say({ kind: "failed", message: "away again" });
    await settle();
    const nexts = rig.follower.nexts;
    await rig.clock.advance(250);
    assert.equal(rig.follower.nexts, nexts + 1);
    rig.watch?.close();
  });

  it("asks a follower no more once it refuses, or has closed, and keeps what it published", async () => {
    for (const stop of [{ kind: "refused", reason: "not a transcript" }, { kind: "closed" }] as const) {
      const rig = await new Rig().start();
      const published = rig.published.length;
      const first = rig.follower;
      rig.follower.say(stop);
      await settle();
      const nexts = first.nexts;
      await rig.clock.advance(29_999);
      assert.equal(first.nexts, nexts, stop.kind);
      assert.equal(rig.published.length, published, stop.kind);
      rig.watch?.close();
    }
  });

  it("waits a moment before asking a follower that answers idle at once, so no loop spins", async () => {
    const rig = await new Rig().start();
    rig.follower.say({ kind: "idle" });
    await settle();
    const nexts = rig.follower.nexts;
    await settle();
    await settle();
    assert.equal(rig.follower.nexts, nexts);
    await rig.clock.advance(100);
    assert.equal(rig.follower.nexts, nexts + 1);
    rig.watch?.close();
  });
});

describe("a watch follows the session its terminal is in now", () => {
  it("asks the binder again 30 s after it bound, and every 30 s after", async () => {
    const rig = await new Rig().start();
    assert.equal(rig.binds.length, 1);
    await rig.clock.advance(29_999);
    assert.equal(rig.binds.length, 1);
    await rig.clock.advance(1);
    assert.equal(rig.binds.length, 2);
    assert.equal(rig.described.length, 2);
    await rig.clock.advance(30_000);
    assert.equal(rig.binds.length, 3);
    rig.watch?.close();
  });

  it("starts no new follower and keeps what it published when the session is the same", async () => {
    const rig = await new Rig().start();
    const published = rig.published.length;
    await rig.clock.advance(65_000);
    assert.equal(rig.binds.length >= 3, true);
    assert.equal(rig.follows.length, 1);
    assert.equal(rig.follower.closed, false);
    assert.equal(rig.published.length, published);
    assert.equal(rig.last?.model, "claude-opus-4-1");
    rig.watch?.close();
  });

  it("keeps the follower and what it read when the binder cannot tell", async () => {
    const rig = new Rig();
    rig.bindings = [bound, { kind: "cant-tell", reason: "not yet", sessionId: OTHER_SESSION }];
    await rig.start();
    await rig.clock.advance(30_000);
    assert.equal(rig.binds.length, 2);
    assert.equal(rig.follows.length, 1);
    assert.equal(rig.follower.closed, false);
    assert.equal(rig.last?.model, "claude-opus-4-1");
    assert.deepEqual(rig.last?.context, { used: 1150, size: 200_000 });
    rig.follower.say(more(line(reply("claude-opus-4-1", 40, 60, 0))));
    await settle();
    assert.deepEqual(rig.last?.context, { used: 100, size: 200_000 });
    rig.watch?.close();
  });

  it("keeps the follower and what it read when the terminal cannot be described", async () => {
    const rig = new Rig();
    rig.hc = (args) => {
      rig.described.push(args);
      return rig.described.length === 1 ? hcAnswers() : Promise.reject(new Error("hc is not installed"));
    };
    await rig.start();
    await rig.clock.advance(30_000);
    assert.equal(rig.described.length, 2);
    assert.equal(rig.binds.length, 1);
    assert.equal(rig.follows.length, 1);
    assert.equal(rig.follower.closed, false);
    assert.equal(rig.last?.model, "claude-opus-4-1");
    rig.watch?.close();
  });

  it("moves to the transcript of another session, closing the old follower and counting the new transcript's tokens", async () => {
    const rig = new Rig();
    rig.bindings = [bound, boundToOther];
    rig.readsOf.set(TRANSCRIPT, [counted(1)]);
    rig.readsOf.set(OTHER_TRANSCRIPT, [counted(2)]);
    const old = rig.follower;
    const next = new FakeFollower([lines(line(reply("claude-sonnet-5-5", 300)))]);
    rig.nextFollowers = [old, next];
    await rig.start();
    assert.equal(rig.last?.model, "claude-opus-4-1");
    await rig.clock.advance(30_000);
    assert.equal(rig.follows.length, 2);
    assert.equal(rig.follows[1]?.transcript, OTHER_TRANSCRIPT);
    assert.equal(old.closed, true);
    assert.equal(next.closed, false);
    assert.equal(rig.last?.model, "claude-sonnet-5-5");
    assert.deepEqual(rig.last?.context, { used: 300, size: 1_000_000 });
    assert.deepEqual(rig.last?.tokens, tallyOf(2));
    assert.equal(rig.reads.at(-1)?.transcript, OTHER_TRANSCRIPT);
    rig.watch?.close();
    assert.equal(next.closed, true);
  });

  it("drops the old session's model, context and tokens at once, before the new transcript has told anything", async () => {
    const rig = new Rig();
    rig.bindings = [bound, boundToOther];
    rig.readsOf.set(TRANSCRIPT, [counted(1)]);
    rig.readsOf.set(OTHER_TRANSCRIPT, [{ kind: "failed", message: "the helper stopped" }]);
    rig.nextFollowers = [new FakeFollower([lines(filler(KIB))])];
    await rig.start();
    assert.deepEqual(rig.last?.tokens, tallyOf(1));
    await rig.clock.advance(30_000);
    assert.equal(rig.last?.model, null);
    assert.equal(rig.last?.context, null);
    assert.equal(rig.last?.tokens, null);
    rig.watch?.close();
  });

  it("looks for the new session's reply from its own start, not from what the old one had read", async () => {
    const rig = new Rig();
    rig.bindings = [bound, boundToOther];
    rig.follower = new FakeFollower([lines(filler(7 * MIB))], [{ kind: "lines", lines: [filler(512 * KIB)] }]);
    const next = new FakeFollower(
      [lines(filler(KIB))],
      [{ kind: "lines", lines: [line(reply("claude-opus-4-1", 40))] }],
    );
    rig.nextFollowers = [rig.follower, next];
    await rig.start();
    await rig.clock.advance(30_000);
    assert.equal(next.earliers, 1);
    assert.equal(rig.last?.model, "claude-opus-4-1");
    rig.watch?.close();
  });

  it("changes nothing for an answer of the old follower that arrives after the swap", async () => {
    const rig = new Rig();
    rig.bindings = [bound, boundToOther];
    const old = new LateFollower([lines(line(reply("claude-opus-4-1", 100, 1000, 50)))]);
    rig.follower = old;
    rig.nextFollowers = [old, new FakeFollower([lines(line(reply("claude-sonnet-5-5", 300)))])];
    await rig.start();
    await rig.clock.advance(30_000);
    assert.equal(rig.follows.length, 2);
    const published = rig.published.length;
    old.say(more(line(reply("claude-haiku-4-5", 55))));
    await settle();
    assert.equal(rig.published.length, published);
    assert.equal(rig.last?.model, "claude-sonnet-5-5");
    await rig.clock.advance(1000);
    assert.equal(old.nexts, 1);
    rig.watch?.close();
  });

  it("changes nothing for a token read of the old session that ends after the swap, and reads it no more", async () => {
    const rig = new Rig();
    rig.bindings = [bound, boundToOther];
    const slow = new Deferred<ClaudeUsageRead>();
    rig.readsOf.set(TRANSCRIPT, [slow.promise]);
    rig.readsOf.set(OTHER_TRANSCRIPT, [counted(2)]);
    rig.nextFollowers = [rig.follower, new FakeFollower([lines(line(reply("claude-sonnet-5-5", 300)))])];
    await rig.start();
    await rig.clock.advance(30_000);
    assert.deepEqual(rig.last?.tokens, tallyOf(2));
    const published = rig.published.length;
    slow.resolve(counted(9));
    await settle();
    assert.deepEqual(rig.last?.tokens, tallyOf(2));
    assert.equal(rig.published.length, published);
    await rig.clock.advance(120_000);
    assert.equal(rig.reads.filter((read) => read.transcript === TRANSCRIPT).length, 1);
    assert.equal(rig.reads.filter((read) => read.transcript === OTHER_TRANSCRIPT).length >= 2, true);
    rig.watch?.close();
  });

  it("rebuilds a follower that refused at the next check, though the session is the same", async () => {
    const rig = new Rig();
    const refusing = rig.follower;
    const rebuilt = new FakeFollower([lines(line(reply("claude-sonnet-5-5", 300)))]);
    rig.nextFollowers = [refusing, rebuilt];
    await rig.start();
    refusing.say({ kind: "refused", reason: "not a transcript" });
    await rig.clock.advance(29_999);
    assert.equal(rig.follows.length, 1);
    await rig.clock.advance(1);
    assert.equal(rig.follows.length, 2);
    assert.equal(rig.follows[1]?.transcript, TRANSCRIPT);
    assert.equal(refusing.closed, true);
    assert.equal(rig.last?.model, "claude-sonnet-5-5");
    await rig.clock.advance(30_000);
    assert.equal(rig.follows.length, 2);
    rig.watch?.close();
  });

  it("keeps the tokens of a session whose follower is rebuilt", async () => {
    const rig = new Rig();
    const refusing = rig.follower;
    rig.nextFollowers = [refusing, new FakeFollower([lines(filler(KIB))])];
    await rig.start();
    refusing.say({ kind: "refused", reason: "not a transcript" });
    await rig.clock.advance(30_000);
    assert.equal(rig.follows.length, 2);
    assert.deepEqual(rig.last?.tokens, tallyOf(1));
    rig.watch?.close();
  });

  it("starts nothing when it is closed while the binder answers a check", async () => {
    const rig = new Rig();
    const binding = new Deferred<Binding>();
    await rig.start();
    rig.bind = () => binding.promise;
    await rig.clock.advance(30_000);
    const published = rig.published.length;
    rig.watch?.close();
    binding.resolve(boundToOther);
    await rig.clock.advance(120_000);
    assert.equal(rig.follows.length, 1);
    assert.equal(rig.published.length, published);
    assert.equal(rig.binds.length, 1);
  });

  it("asks the binder again when the terminal first could not be bound, then follows the session it finds, still checking it", async () => {
    const rig = new Rig();
    rig.bindings = [{ kind: "cant-tell", reason: "not yet" }, bound, boundToOther];
    rig.nextFollowers = [rig.follower, new FakeFollower([lines(line(reply("claude-sonnet-5-5", 300)))])];
    await rig.start();
    assert.equal(rig.follows.length, 0);
    await rig.clock.advance(30_000);
    assert.equal(rig.follows.length, 1);
    await rig.clock.advance(30_000);
    assert.equal(rig.follows.length, 2);
    assert.equal(rig.last?.model, "claude-sonnet-5-5");
    rig.watch?.close();
  });
});

describe("a watch counts the tokens when the transcript grows", () => {
  it("reads the totals once bound, and publishes them without the message count", async () => {
    const rig = await new Rig().start();
    assert.equal(rig.reads.length, 1);
    assert.deepEqual(rig.last?.tokens, tallyOf(1));
    assert.deepEqual(
      new Set(Object.keys(rig.last?.tokens ?? {})),
      new Set(["cacheRead", "cacheWrite", "input", "output"]),
    );
    rig.watch?.close();
  });

  it("reads again at once for lines that arrive 2 s or more after the last read", async () => {
    const rig = new Rig();
    rig.readAnswers = [counted(1), counted(2)];
    await rig.start();
    await rig.clock.advance(5000);
    rig.follower.say(more(filler(10)));
    await settle();
    assert.equal(rig.reads.length, 2);
    assert.deepEqual(rig.last?.tokens, tallyOf(2));
    rig.watch?.close();
  });

  it("reads once, when the 2 s pass, for lines that arrive sooner, however many batches there are", async () => {
    const rig = new Rig();
    rig.readAnswers = [counted(1), counted(2), counted(3)];
    await rig.start();
    await rig.clock.advance(500);
    rig.follower.say(more(filler(10)));
    await rig.clock.advance(500);
    rig.follower.say(more(filler(10)));
    await rig.clock.advance(500);
    rig.follower.say(more(filler(10)));
    await rig.clock.advance(499);
    assert.equal(rig.reads.length, 1);
    await rig.clock.advance(1);
    assert.equal(rig.reads.length, 2);
    await rig.clock.advance(1999);
    assert.equal(rig.reads.length, 2);
    assert.deepEqual(rig.last?.tokens, tallyOf(2));
    rig.watch?.close();
  });

  it("reads again every 30 s when nothing grew", async () => {
    const rig = new Rig();
    await rig.start();
    await rig.clock.advance(29_999);
    assert.equal(rig.reads.length, 1);
    await rig.clock.advance(1);
    assert.equal(rig.reads.length, 2);
    await rig.clock.advance(30_000);
    assert.equal(rig.reads.length, 3);
    rig.watch?.close();
  });

  it("keeps the last tokens when a read fails, and publishes them with a later change", async () => {
    const rig = new Rig();
    rig.readAnswers = [counted(1), { kind: "failed", message: "the helper stopped" }];
    await rig.start();
    const published = rig.published.length;
    await rig.clock.advance(30_000);
    assert.equal(rig.reads.length, 2);
    assert.equal(rig.published.length, published);
    rig.follower.say(more(line(reply("claude-sonnet-5-5", 9))));
    await settle();
    assert.deepEqual(rig.last?.tokens, tallyOf(1));
    assert.equal(rig.last?.model, "claude-sonnet-5-5");
    rig.watch?.close();
  });

  it("publishes no tokens until a read succeeds", async () => {
    const rig = new Rig();
    rig.readAnswers = [{ kind: "failed", message: "the helper stopped" }, counted(4)];
    await rig.start();
    assert.equal(rig.last?.tokens, null);
    assert.equal(rig.last?.model, "claude-opus-4-1");
    await rig.clock.advance(30_000);
    assert.deepEqual(rig.last?.tokens, tallyOf(4));
    rig.watch?.close();
  });

  it("does not read again while a read still runs, and reads once more after it, once 2 s have passed", async () => {
    const rig = new Rig();
    const slow = new Deferred<ClaudeUsageRead>();
    rig.readAnswers = [counted(1), slow.promise, counted(3)];
    await rig.start();
    await rig.clock.advance(30_000);
    assert.equal(rig.reads.length, 2);
    rig.follower.say(more(filler(10)));
    await rig.clock.advance(60_000);
    assert.equal(rig.reads.length, 2);
    slow.resolve(counted(2));
    await settle();
    assert.equal(rig.reads.length, 2);
    await rig.clock.advance(1999);
    assert.equal(rig.reads.length, 2);
    await rig.clock.advance(1);
    assert.equal(rig.reads.length, 3);
    assert.deepEqual(rig.last?.tokens, tallyOf(3));
    rig.watch?.close();
  });

  it("reads again for the lines a reset brings", async () => {
    const rig = new Rig();
    rig.readAnswers = [counted(1), counted(2)];
    await rig.start();
    await rig.clock.advance(5000);
    rig.follower.say(reset(line(reply("claude-opus-4-1", 3))));
    await settle();
    assert.equal(rig.reads.length, 2);
    rig.watch?.close();
  });
});

const FIVE_HOUR = { id: "five_hour", label: "5h", usedPercent: 40, resetsAt: "2026-12-21T15:00:00.000Z", minutes: 300 };
const SEVEN_DAY = { id: "seven_day", label: "7d", usedPercent: 70, resetsAt: null, minutes: 10080 };
const windowsOf = (...windows: (typeof FIVE_HOUR | typeof SEVEN_DAY)[]): LimitsReading => ({
  kind: "windows",
  windows,
});
const UNDER_OTHER_ROOT = `/home/me/.claude-work/projects/-work/${OTHER_SESSION}.jsonl`;

describe("a watch reads the account's rate limits", () => {
  it("asks the agent's own program once bound, on its machine, in its folder, for the bound transcript, and publishes the windows", async () => {
    const rig = new Rig();
    rig.limitAnswers = [windowsOf(FIVE_HOUR, SEVEN_DAY)];
    await rig.start({ terminal: "box/t3", machine: "box" });
    assert.deepEqual(rig.limitsAsked, [
      { on: "box", folder: "/work", foreground: CLAUDE_FOREGROUND, transcript: TRANSCRIPT },
    ]);
    assert.deepEqual(rig.last?.windows, [FIVE_HOUR, SEVEN_DAY]);
    rig.watch?.close();
  });

  it("asks in the root folder when Herdr gives no working folder for the program", async () => {
    const rig = new Rig();
    rig.hc = () =>
      Promise.resolve({
        code: 0,
        stdout: JSON.stringify({ foreground: { ...CLAUDE_FOREGROUND, cwd: null }, turn: 1 }),
        stderr: "",
      });
    await rig.start();
    assert.equal(rig.limitsAsked[0]?.folder, "/");
    rig.watch?.close();
  });

  it("asks again 3 minutes after an answer, and not before, at 0, 180 and 360 s", async () => {
    const rig = await new Rig().start();
    await rig.clock.advance(180_000 - 1);
    assert.equal(rig.limitsAsked.length, 1);
    await rig.clock.advance(1);
    assert.equal(rig.limitsAsked.length, 2);
    await rig.clock.advance(180_000 - 1);
    assert.equal(rig.limitsAsked.length, 2);
    await rig.clock.advance(1);
    assert.equal(rig.limitsAsked.length, 3);
    rig.watch?.close();
  });

  it("asks on time when its clock wakes it a little early, at 0, about 180 and about 360 s", async () => {
    const rig = new Rig();
    rig.clock.early = 1;
    await rig.start();
    await rig.clock.advance(180_000 - 2);
    assert.equal(rig.limitsAsked.length, 1);
    await rig.clock.advance(1);
    assert.equal(rig.limitsAsked.length, 2);
    await rig.clock.advance(180_000 - 2);
    assert.equal(rig.limitsAsked.length, 2);
    await rig.clock.advance(1);
    assert.equal(rig.limitsAsked.length, 3);
    rig.watch?.close();
  });

  it("asks a terminal switched to 179 s after an answer at 180 s, not a full period after the switch", async () => {
    const rig = new Rig();
    rig.limitAnswers = [windowsOf(FIVE_HOUR)];
    const watchOf = (terminal: string) => new ClaudeWatch(rig.deps(), { terminal, machine: null }, () => undefined);
    const first = watchOf("t1");
    await settle();
    await rig.clock.advance(179_000);
    first.close();
    const second = watchOf("t2");
    await settle();
    assert.equal(rig.limitsAsked.length, 1);
    await rig.clock.advance(1000 - 1);
    assert.equal(rig.limitsAsked.length, 1);
    await rig.clock.advance(1);
    assert.equal(rig.limitsAsked.length, 2);
    second.close();
  });

  it("gives a terminal reopened after a failure the windows last read with the reason, and asks 5 minutes after the failure", async () => {
    const rig = new Rig();
    rig.limitAnswers = [windowsOf(FIVE_HOUR), { kind: "failed", message: "timed out" }, windowsOf(SEVEN_DAY)];
    const published: UsageSnapshot[] = [];
    const watchOf = (terminal: string) =>
      new ClaudeWatch(rig.deps(), { terminal, machine: null }, (snapshot) => published.push(snapshot));
    const first = watchOf("t1");
    await settle();
    await rig.clock.advance(180_000);
    assert.equal(rig.limitsAsked.length, 2);
    await rig.clock.advance(299_000);
    first.close();
    const second = watchOf("t2");
    await settle();
    const shown = published.filter((snapshot) => snapshot.terminal === "t2").at(-1);
    assert.deepEqual(shown?.windows, [FIVE_HOUR]);
    assert.equal(shown?.limitsNote, "timed out");
    assert.equal(rig.limitsAsked.length, 2);
    await rig.clock.advance(1000 - 1);
    assert.equal(rig.limitsAsked.length, 2);
    await rig.clock.advance(1);
    assert.equal(rig.limitsAsked.length, 3);
    second.close();
  });

  it("keeps the last windows when a read fails, and asks again 5 minutes later", async () => {
    const rig = new Rig();
    rig.limitAnswers = [windowsOf(FIVE_HOUR), { kind: "failed", message: "timed out" }, windowsOf(SEVEN_DAY)];
    await rig.start();
    await rig.clock.advance(180_000);
    assert.equal(rig.limitsAsked.length, 2);
    assert.deepEqual(rig.last?.windows, [FIVE_HOUR]);
    assert.equal(rig.last?.limitsNote, "timed out");
    await rig.clock.advance(300_000 - 1);
    assert.equal(rig.limitsAsked.length, 2);
    await rig.clock.advance(1);
    assert.equal(rig.limitsAsked.length, 3);
    assert.deepEqual(rig.last?.windows, [SEVEN_DAY]);
    assert.equal(rig.last?.limitsNote, null);
    rig.watch?.close();
  });

  it("shows no windows for an account with no plan limits or a program too old to tell, dropping those it showed and saying why", async () => {
    const notes = {
      "no-plan-limits": "The account has no plan limits",
      "program-too-old": "This claude is too old to tell its limits",
      "program-missing": "No claude was found to ask for the limits",
    } as const;
    for (const reason of ["no-plan-limits", "program-too-old", "program-missing"] as const) {
      const rig = new Rig();
      rig.limitAnswers = [windowsOf(FIVE_HOUR), { kind: "unavailable", reason }];
      await rig.start();
      assert.deepEqual(rig.last?.windows, [FIVE_HOUR]);
      assert.equal(rig.last?.limitsNote, null);
      await rig.clock.advance(180_000);
      assert.deepEqual(rig.last?.windows, [], reason);
      assert.equal(rig.last?.limitsNote, notes[reason]);
      rig.watch?.close();
    }
  });

  it("shares one read of the limits between the watches of terminals on one machine under one config root", async () => {
    const rig = new Rig();
    rig.limitAnswers = [windowsOf(FIVE_HOUR)];
    const asked = rig.limitsAsked;
    const published: UsageSnapshot[] = [];
    const watchOf = (terminal: string) =>
      new ClaudeWatch(rig.deps(), { terminal, machine: null }, (snapshot) => published.push(snapshot));
    const first = watchOf("t1");
    await settle();
    assert.equal(asked.length, 1);
    await rig.clock.advance(60_000);
    first.close();
    const second = watchOf("t2");
    await settle();
    assert.equal(asked.length, 1);
    assert.deepEqual(published.filter((snapshot) => snapshot.terminal === "t2").at(-1)?.windows, [FIVE_HOUR]);
    await rig.clock.advance(180_000);
    assert.equal(asked.length, 2);
    second.close();
  });

  it("keeps the windows of a new session under the same config root, without asking again at once", async () => {
    const rig = new Rig();
    rig.bindings = [bound, boundToOther];
    rig.limitAnswers = [windowsOf(FIVE_HOUR)];
    rig.nextFollowers = [rig.follower, new FakeFollower([lines(line(reply("claude-sonnet-5-5", 300)))])];
    await rig.start();
    await rig.clock.advance(30_000);
    assert.equal(rig.follows.at(-1)?.transcript, OTHER_TRANSCRIPT);
    assert.equal(rig.limitsAsked.length, 1);
    assert.deepEqual(rig.last?.windows, [FIVE_HOUR]);
    rig.watch?.close();
  });

  it("drops the windows and asks at once for a new session under another config root, which may be another account", async () => {
    const rig = new Rig();
    rig.bindings = [bound, { ...boundToOther, transcript: UNDER_OTHER_ROOT }];
    rig.limitAnswers = [windowsOf(FIVE_HOUR), windowsOf(SEVEN_DAY)];
    rig.nextFollowers = [rig.follower, new FakeFollower([lines(line(reply("claude-sonnet-5-5", 300)))])];
    await rig.start();
    await rig.clock.advance(30_000);
    assert.equal(rig.limitsAsked.length, 2);
    assert.equal(rig.limitsAsked[1]?.transcript, UNDER_OTHER_ROOT);
    assert.deepEqual(rig.last?.windows, [SEVEN_DAY]);
    rig.watch?.close();
  });

  it("drops an answer for the old config root that arrives after the swap", async () => {
    const rig = new Rig();
    rig.bindings = [bound, { ...boundToOther, transcript: UNDER_OTHER_ROOT }];
    const late = new Deferred<LimitsReading>();
    rig.limitAnswers = [late.promise, windowsOf(SEVEN_DAY)];
    rig.nextFollowers = [rig.follower, new FakeFollower([lines(line(reply("claude-sonnet-5-5", 300)))])];
    await rig.start();
    await rig.clock.advance(30_000);
    late.resolve(windowsOf(FIVE_HOUR));
    await settle();
    assert.deepEqual(rig.last?.windows, [SEVEN_DAY]);
    rig.watch?.close();
  });

  it("asks nothing before the terminal is bound", async () => {
    const rig = new Rig();
    rig.bindings = [{ kind: "cant-tell", reason: "no session yet" }];
    await rig.start();
    await rig.clock.advance(600_000);
    assert.equal(rig.limitsAsked.length, 0);
    rig.watch?.close();
  });

  it("publishes nothing and asks no more once closed while asking", async () => {
    const rig = new Rig();
    const pending = new Deferred<LimitsReading>();
    rig.limitAnswers = [pending.promise];
    await rig.start();
    const published = rig.published.length;
    rig.watch?.close();
    pending.resolve(windowsOf(FIVE_HOUR));
    await rig.clock.advance(600_000);
    assert.equal(rig.published.length, published);
    assert.equal(rig.limitsAsked.length, 1);
  });

  it("publishes the windows when they are all that is known of the session", async () => {
    const rig = new Rig();
    rig.follower = new FakeFollower([lines(filler(KIB))]);
    rig.readAnswers = [{ kind: "failed", message: "the helper stopped" }];
    rig.limitAnswers = [windowsOf(FIVE_HOUR)];
    await rig.start();
    assert.deepEqual(rig.last?.windows, [FIVE_HOUR]);
    assert.equal(rig.last?.model, null);
    rig.watch?.close();
  });
});

describe("the snapshot a watch publishes", () => {
  it("is the port's, for Claude Code and Herdr's terminal id, with the clock's time and no cost or limits", async () => {
    const rig = new Rig();
    await rig.start({ terminal: "box/t3", machine: "box" });
    assert.deepEqual(rig.last, {
      version: 1,
      agent: "claude-code",
      terminal: "box/t3",
      at: "2026-12-21T10:00:00.000Z",
      model: "claude-opus-4-1",
      context: { used: 1150, size: 200_000 },
      tokens: tallyOf(1),
      costUsd: null,
      limitsNote: null,
      windows: [],
    });
    rig.watch?.close();
  });

  it("is read back unchanged by the port's parser, and its time is the clock's when it changed", async () => {
    const rig = await new Rig().start();
    await rig.clock.advance(5000);
    rig.follower.say(more(line(reply("claude-opus-4-1", 3))));
    await settle();
    const snapshot = rig.last;
    assert.notEqual(snapshot, undefined);
    assert.deepEqual(parseSnapshot(JSON.stringify(snapshot)), snapshot);
    assert.equal(snapshot?.at, new Date(START + 5000).toISOString());
    rig.watch?.close();
  });

  it("is published only when something in it changed", async () => {
    const rig = await new Rig().start();
    const published = rig.published.length;
    await rig.clock.advance(65_000);
    assert.equal(rig.reads.length >= 3, true);
    assert.equal(rig.published.length, published);
    rig.watch?.close();
  });

  it("is not published while nothing is known of the session", async () => {
    const rig = new Rig();
    rig.follower = new FakeFollower([lines(filler(KIB))]);
    rig.readAnswers = [{ kind: "failed", message: "the helper stopped" }];
    await rig.start();
    assert.equal(rig.published.length, 0);
    rig.watch?.close();
  });
});

describe("closing a watch", () => {
  it("closes the follower and stops every loop, so no more is asked of anything", async () => {
    const rig = await new Rig().start();
    rig.watch?.close();
    await settle();
    assert.equal(rig.follower.closed, true);
    const asked = {
      described: rig.described.length,
      binds: rig.binds.length,
      reads: rig.reads.length,
      nexts: rig.follower.nexts,
      published: rig.published.length,
    };
    rig.follower.say(more(line(reply("claude-sonnet-5-5", 1))));
    await rig.clock.advance(120_000);
    assert.deepEqual(
      {
        described: rig.described.length,
        binds: rig.binds.length,
        reads: rig.reads.length,
        nexts: rig.follower.nexts,
        published: rig.published.length,
      },
      asked,
    );
  });

  it("publishes nothing from a read that finishes after it", async () => {
    const rig = new Rig();
    const slow = new Deferred<ClaudeUsageRead>();
    rig.readAnswers = [slow.promise];
    await rig.start();
    const published = rig.published.length;
    rig.watch?.close();
    slow.resolve(counted(5));
    await rig.clock.advance(60_000);
    assert.equal(rig.published.length, published);
    assert.equal(rig.reads.length, 1);
  });

  it("is closed once however many times it is asked", async () => {
    const rig = await new Rig().start();
    rig.watch?.close();
    rig.watch?.close();
    assert.equal(rig.follower.closed, true);
  });
});
