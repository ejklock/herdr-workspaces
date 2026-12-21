// The watch of one Claude Code terminal: it finds the terminal's session, follows the session's transcript for the model
// and the context its latest reply shows, counts the session's tokens when the transcript grows, and hands the usage
// snapshot of what it knows to its publisher. It is plain code over what it is given (Herdr's `hc`, the binder, the
// follower, the token totals and the clock), so every wait is the clock's.
import {
  SNAPSHOT_VERSION,
  type ContextUse,
  type FollowLine,
  type HelperTarget,
  type TokenTally,
  type UsageSnapshot,
} from "@herdr-ade/agent-port";
import { contextWindowOf, latestContextOf, type LatestContext } from "@herdr-ade/agent-claude-code";
import { describeTerminal, type BindableTerminal, type Binding, type HcRun } from "#bind/bind.ts";
import type { Clock, EarlierAnswer, NextAnswer, OpenAnswer, TranscriptFollower } from "#follow/follow.ts";
import type { UsageWatch } from "#reader/read.ts";
import type { ClaudeUsageRead } from "./claude-usage.ts";

/** What a watch reaches outside the process through. */
export type ClaudeWatchDeps = {
  /** Runs `hc`, which describes the terminal. */
  hc: HcRun;
  /** Which session and transcript the terminal's Claude Code is in; never rejects. */
  bind(terminal: BindableTerminal): Promise<Binding>;
  /** Follows the transcript on the terminal's machine, reading `options.window` bytes of its end first. */
  follow(target: HelperTarget, transcript: string, options: { window: number }): TranscriptFollower;
  /** Counts the session's tokens over its transcript; never rejects. */
  totals(target: HelperTarget, transcript: string): Promise<ClaudeUsageRead>;
  clock: Clock;
};

/** The terminal a watch is of: Herdr's id for it and the machine it runs on, null for this computer. */
export type WatchedTerminal = { terminal: string; machine: string | null };

/** The bytes of the transcript's end the follower reads first. */
const FIRST_WINDOW_BYTES = 256 * 1024;

/** How far back from the transcript's end, in bytes, a reply is looked for before the model and the context stay unknown. */
const LOOK_BACK_LIMIT_BYTES = 8 * 1024 * 1024;

/** How long a terminal that could not be described or bound waits before it is asked about again. */
const ASK_AGAIN_MS = 30_000;

/** The least time between the end of one token read and the start of the next one that the transcript's growth asks for. */
const READ_GAP_MS = 2000;

/** How long the tokens go without a read when the transcript does not grow. */
const RECHECK_MS = 30_000;

/** The least time one call of the follower takes when it answers idle, so a follower that answers at once cannot make a busy loop. */
const IDLE_FLOOR_MS = 100;

const BACKOFF_START_MS = 250;
const BACKOFF_MAX_MS = 10_000;

/** The wait after the `failures`th failed call in a row, doubling from 250 ms up to 10 s. */
const backoffAfter = (failures: number): number =>
  Math.min(BACKOFF_START_MS * 2 ** Math.max(0, failures - 1), BACKOFF_MAX_MS);

const bytesOf = (lines: readonly FollowLine[]): number => lines.reduce((sum, line) => sum + (line.end - line.start), 0);

/** The call the follower is asked: its first window, what the agent writes next, or the lines before those read. */
type Call = "open" | "next" | "page";

/** What the follower answers to any call. */
type Answer = OpenAnswer | NextAnswer | EarlierAnswer;

/** What a watch knows of the session; each part is null until it is read. */
type Known = { model: string | null; context: ContextUse | null; tokens: TokenTally | null };

/** Watches one Claude Code terminal and publishes the snapshot of its usage each time what it knows changes. */
export class ClaudeWatch implements UsageWatch {
  private readonly deps: ClaudeWatchDeps;
  private readonly terminal: WatchedTerminal;
  private readonly publish: (snapshot: UsageSnapshot) => void;
  private closed = false;
  private follower: TranscriptFollower | undefined;
  private known: Known = { model: null, context: null, tokens: null };
  /** What was last published, as text, so that a state that did not change is not published again. */
  private lastPublished: string | undefined;
  /** Whether the transcript grew since the last token read began. */
  private grown = true;
  /** Ends the token loop's wait; replaced with each wait. */
  private wakeReader: (() => void) | undefined;
  /** Whether a reply is still looked for in lines before those read, and how many bytes from the end were read so far. */
  private paging = false;
  private looked = 0;
  /** The follower's failed calls in a row. */
  private failures = 0;

  /**
   * Starts watching at once; `close` ends it.
   *
   * @param {ClaudeWatchDeps} deps - What the watch reaches outside the process through.
   * @param {WatchedTerminal} terminal - The terminal to watch.
   * @param {(snapshot: UsageSnapshot) => void} publish - Receives each snapshot, when what it holds changed.
   */
  constructor(deps: ClaudeWatchDeps, terminal: WatchedTerminal, publish: (snapshot: UsageSnapshot) => void) {
    this.deps = deps;
    this.terminal = terminal;
    this.publish = publish;
    // The loops end on a throw only when the clock's own sleep rejects; the watch is over then, and ends as if closed.
    this.run().catch(() => this.close());
  }

  /** Ends every loop and closes the follower. A snapshot still on its way is dropped, and nothing is asked afterwards. */
  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.follower?.close();
    this.wakeReader?.();
  }

  /** Finds the terminal's session, asking again after a wait while it cannot be found, then watches its transcript. */
  private async run(): Promise<void> {
    const target: HelperTarget = { ...this.terminal, local: this.terminal.machine === null };
    while (!this.closed) {
      const transcript = await this.findTranscript(target);
      if (this.closed) return;
      if (transcript !== undefined) {
        await this.watchTranscript(target, transcript);
        return;
      }
      await this.deps.clock.sleep(ASK_AGAIN_MS);
    }
  }

  /** The transcript of the session the terminal is in; undefined when it cannot be described or told, or the watch closed meanwhile. */
  private async findTranscript(target: HelperTarget): Promise<string | undefined> {
    const described = await describeTerminal(this.deps.hc, target.terminal, 0);
    if (this.closed || described.kind !== "described") return undefined;
    const binding = await this.deps.bind({ ...target, foreground: described.foreground, turn: described.turn });
    return !this.closed && binding.kind === "bound" ? binding.transcript : undefined;
  }

  private async watchTranscript(target: HelperTarget, transcript: string): Promise<void> {
    const follower = this.deps.follow(target, transcript, { window: FIRST_WINDOW_BYTES });
    this.follower = follower;
    await Promise.all([this.followTranscript(follower), this.countTokens(target, transcript)]);
  }

  /** Reads the transcript's first window, then what the agent writes, until the follower says it will answer no more. */
  private async followTranscript(follower: TranscriptFollower): Promise<void> {
    for (let call: Call = "open"; !this.closed; call = this.paging ? "page" : "next") {
      const startedAt = this.deps.clock.now();
      const answer = await this.ask(follower, call);
      if (this.closed) return;
      const pause = this.take(call, answer);
      if (pause === undefined) return;
      const wait = pause - (this.deps.clock.now() - startedAt);
      if (wait > 0) await this.deps.clock.sleep(wait);
    }
  }

  /** One call of the follower; a call that throws, which it should not, is a failed one. */
  private async ask(follower: TranscriptFollower, call: Call): Promise<Answer> {
    try {
      if (call === "open") return await follower.open();
      return call === "page" ? await follower.earlier() : await follower.next();
    } catch (error) {
      return { kind: "failed", message: error instanceof Error ? error.message : String(error) };
    }
  }

  /**
   * Takes what the follower answered.
   *
   * @returns {number | undefined} The least time the call takes before the next one, in milliseconds; undefined when
   *   the follower will answer no more.
   */
  private take(call: Call, answer: Answer): number | undefined {
    if (answer.kind === "failed" || answer.kind === "unsupported") {
      this.failures += 1;
      return backoffAfter(this.failures);
    }
    this.failures = 0;
    switch (answer.kind) {
      case "lines":
        this.takeLines(call, answer.lines, "reset" in answer && answer.reset);
        return 0;
      case "beginning":
        this.paging = false;
        return 0;
      case "idle":
        return IDLE_FLOOR_MS;
      case "refused":
      case "closed":
        return undefined;
    }
  }

  /**
   * Takes lines of the transcript. A window (the first, or one after a reset) replaces what was known of the model
   * and the context; lines the agent wrote since are growth, which asks for a token read.
   */
  private takeLines(call: Call, lines: readonly FollowLine[], reset: boolean): void {
    const reading = latestContextOf(lines.map((line) => line.text));
    if (call === "page") {
      this.takePage(lines, reading);
      return;
    }
    if (call === "open" || reset) {
      this.known = { ...this.known, model: null, context: null };
      this.looked = bytesOf(lines);
      this.paging = reading === undefined && this.looked < LOOK_BACK_LIMIT_BYTES;
    }
    this.learn(reading);
    // The first window is covered by the read the watch starts with.
    if (call === "next") this.markGrown();
    this.emit();
  }

  /** Takes lines before those read: they end the search when they hold a reply or a compaction, the limit is reached or none came. */
  private takePage(lines: readonly FollowLine[], reading: LatestContext): void {
    this.looked += bytesOf(lines);
    this.learn(reading);
    if (reading !== undefined || lines.length === 0 || this.looked >= LOOK_BACK_LIMIT_BYTES) this.paging = false;
    this.emit();
  }

  /**
   * Keeps the model and the context of a reply; the window of a model the table does not list is unknown. A
   * compaction empties the context and leaves the model as it was.
   */
  private learn(reading: LatestContext): void {
    if (reading === undefined) return;
    if (reading === "compacted") {
      this.known = { ...this.known, context: null };
      return;
    }
    const size = contextWindowOf(reading.model, reading.used);
    this.known = {
      ...this.known,
      model: reading.model,
      context: size === undefined ? null : { used: reading.used, size },
    };
  }

  private markGrown(): void {
    const wasGrown = this.grown;
    this.grown = true;
    if (!wasGrown) this.wakeReader?.();
  }

  /**
   * Counts the session's tokens once, then again 2 s after the last read ended when the transcript grew, and every
   * 30 s when it did not. A read never starts while another runs.
   */
  private async countTokens(target: HelperTarget, transcript: string): Promise<void> {
    let endedAt: number | undefined;
    while (!this.closed) {
      const due = endedAt === undefined ? 0 : endedAt + (this.grown ? READ_GAP_MS : RECHECK_MS);
      const wait = due - this.deps.clock.now();
      if (wait > 0) {
        await Promise.race([this.deps.clock.sleep(wait), new Promise<void>((resolve) => (this.wakeReader = resolve))]);
        continue;
      }
      this.grown = false;
      const read = await this.deps.totals(target, transcript);
      endedAt = this.deps.clock.now();
      if (this.closed) return;
      if (read.kind === "totals") {
        const { input, output, cacheRead, cacheWrite } = read.totals;
        this.known = { ...this.known, tokens: { input, output, cacheRead, cacheWrite } };
        this.emit();
      }
    }
  }

  /** Publishes the snapshot of what is known when it differs from the last one published; nothing while nothing is known. */
  private emit(): void {
    if (this.closed) return;
    const { model, context, tokens } = this.known;
    const key = JSON.stringify({ model, context, tokens });
    if (key === this.lastPublished) return;
    if (this.lastPublished === undefined && model === null && tokens === null) return;
    this.lastPublished = key;
    this.publish({
      version: SNAPSHOT_VERSION,
      agent: "claude-code",
      terminal: this.terminal.terminal,
      at: new Date(this.deps.clock.now()).toISOString(),
      model,
      context,
      tokens,
      costUsd: null,
      windows: [],
    });
  }
}
