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
import type { ClaudeUsageRead } from "../../src/usage/claude-usage.ts";

// One watch of a Claude Code terminal, driven through fakes of everything outside the process: Herdr's `hc`, the binder,
// the transcript follower, the token totals and the clock. Time moves only when a test advances the clock.

const SESSION = "11111111-2222-4333-8444-555555555555";
const TRANSCRIPT = `/home/me/.claude/projects/-work/${SESSION}.jsonl`;
const KIB = 1024;
const MIB = 1024 * KIB;
const START = Date.parse("2026-12-21T10:00:00.000Z");

/** Lets every promise that can settle without a timer settle. */
const settle = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

/** A clock that moves only when advanced; a sleep ends when the time reaches it. */
class ManualClock {
  time = START;
  readonly slept: number[] = [];
  private timers: { at: number; wake: () => void }[] = [];
  now = (): number => this.time;
  sleep = (milliseconds: number): Promise<void> => {
    this.slept.push(milliseconds);
    return new Promise<void>((resolve) => this.timers.push({ at: this.time + milliseconds, wake: resolve }));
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
  bind: (terminal: BindableTerminal) => Promise<Binding> = (terminal) => {
    this.binds.push(terminal);
    return Promise.resolve(bound);
  };
  follower = new FakeFollower([lines(line(reply("claude-opus-4-1", 100, 1000, 50)))]);
  /** What the next token reads give, each used once; the last one is used again. */
  readAnswers: (ClaudeUsageRead | Promise<ClaudeUsageRead>)[] = [counted(1)];
  watch: ClaudeWatch | undefined;

  deps(): ClaudeWatchDeps {
    return {
      hc: (args) => this.hc(args),
      bind: (terminal) => this.bind(terminal),
      follow: (target, transcript, options) => {
        this.follows.push({ target, transcript, options });
        return this.follower;
      },
      totals: (target, transcript) => {
        this.reads.push({ target, transcript });
        const answer = this.readAnswers.length > 1 ? this.readAnswers.shift() : this.readAnswers[0];
        return answer === undefined ? Promise.resolve(counted(0)) : Promise.resolve(answer);
      },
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

  it("gives no context for a window that ends in a compaction, and does not page back", async () => {
    const rig = new Rig();
    rig.follower = new FakeFollower([lines(line(reply("claude-opus-4-1", 100, 1000, 50)), line(boundary()))]);
    await rig.start();
    assert.equal(rig.follower.earliers, 0);
    assert.equal(rig.last?.model, null);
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

  it("stops paging at a page whose newest conversation line is a compaction, leaving the context null", async () => {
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
    assert.equal(rig.last?.model, null);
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

  it("empties the context for a window after a reset that ends in a compaction", async () => {
    const rig = await new Rig().start();
    rig.follower.say(reset(line(reply("claude-haiku-4-5", 55)), line(boundary())));
    await settle();
    assert.equal(rig.last?.model, null);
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

  it("follows no more once the follower refuses, or has closed, and keeps what it published", async () => {
    for (const stop of [{ kind: "refused", reason: "not a transcript" }, { kind: "closed" }] as const) {
      const rig = await new Rig().start();
      const published = rig.published.length;
      rig.follower.say(stop);
      await settle();
      const nexts = rig.follower.nexts;
      await rig.clock.advance(60_000);
      assert.equal(rig.follower.nexts, nexts, stop.kind);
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
