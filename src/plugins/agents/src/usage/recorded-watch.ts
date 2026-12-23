// The watch of one terminal whose agent records the usage of each call in its transcript, as Pi does: it finds the
// terminal's session, reads the whole transcript once (its newest window, then every earlier page down to the
// beginning), then what the agent writes next, hands every line to the harness's tally and publishes the usage snapshot
// of what the tally holds. It asks for the terminal's session again every 30 s, so another session moves it to the new
// transcript. It names no agent: the harness's adapter gives the tally and the agent's name. It is plain code over what
// it is given (Herdr's `hc`, the binder, the follower, the tally and the clock), so every wait is the clock's.
import {
  SNAPSHOT_VERSION,
  type FollowLine,
  type HelperTarget,
  type TokenTally,
  type UsageSnapshot,
} from "@herdr-ade/agent-port";
import { describeTerminal, type BindableTerminal, type Binding, type HcRun } from "#bind/bind.ts";
import type { Clock, EarlierAnswer, NextAnswer, OpenAnswer, TranscriptFollower } from "#follow/follow.ts";
import type { UsageWatch } from "#reader/read.ts";
import type { WatchedTerminal } from "./claude-watch.ts";

/** What a harness's transcript says of its usage so far; each part is null until a line tells it. */
export type RecordedUsage = { model: string | null; tokens: TokenTally | null; costUsd: number | null };

/** The sums a harness keeps of the usage its transcript's lines record; the lines come once each, in any order. */
export type UsageTally = {
  add(lines: readonly FollowLine[]): void;
  /** Forgets every line, as for a file that was replaced. */
  clear(): void;
  usage(): RecordedUsage;
};

/** What a watch reaches outside the process through, and what the harness gives it. */
export type RecordedWatchDeps = {
  /** The agent's name in the snapshot, such as `pi`. */
  agent: string;
  /** Runs `hc`, which describes the terminal. */
  hc: HcRun;
  /** Which session and transcript the terminal's agent is in; never rejects. */
  bind(terminal: BindableTerminal): Promise<Binding>;
  /** Follows the transcript on the terminal's machine. */
  follow(target: HelperTarget, transcript: string): TranscriptFollower;
  /** A new, empty tally of the harness. */
  newTally(): UsageTally;
  clock: Clock;
};

/** How long the watch waits before it asks again which session the terminal is in, whether or not it found one. */
const ASK_AGAIN_MS = 30_000;

/** The least time one call of the follower takes when it answers idle, so a follower that answers at once cannot make a busy loop. */
const IDLE_FLOOR_MS = 100;

const BACKOFF_START_MS = 250;
const BACKOFF_MAX_MS = 10_000;

/** The wait after the `failures`th failed call in a row, doubling from 250 ms up to 10 s. */
const backoffAfter = (failures: number): number =>
  Math.min(BACKOFF_START_MS * 2 ** Math.max(0, failures - 1), BACKOFF_MAX_MS);

/** The call the follower is asked: its first window, the lines before those read, or what the agent writes next. */
type Call = "open" | "page" | "next";

type Answer = OpenAnswer | NextAnswer | EarlierAnswer;

/** The failures a backoff counts apart: the newest window and what the agent writes, and the earlier pages. */
type FailureKind = "live" | "page";

const kindOf = (call: Call): FailureKind => (call === "page" ? "page" : "live");

/** The session a watch follows now, with the tally of its transcript. */
type Session = { id: string; transcript: string; tally: UsageTally };

/** Watches one terminal and publishes the snapshot of the usage its agent recorded, each time it changes. */
export class RecordedUsageWatch implements UsageWatch {
  private readonly deps: RecordedWatchDeps;
  private readonly terminal: WatchedTerminal;
  private readonly publish: (snapshot: UsageSnapshot) => void;
  private closed = false;
  private session: Session | undefined;
  private follower: TranscriptFollower | undefined;
  /** Whether the follower answered that it can follow no transcript, so the next check builds another. */
  private refused = false;
  /**
   * The call to make next: `open` first, again after a failed `open` (a follower that opened once keeps its old place
   * when a later `open` fails, so `next` would go on from there and the earlier pages would never be read), and after
   * a page the follower can read only once the file is read again (it was replaced or reset); `page` while earlier
   * lines are still to be read; `next` otherwise. After an ordinary failed page the watch takes what the agent wrote
   * meanwhile with one `next` and then asks for the same page again, as the follower keeps where it pages from. The
   * tally is never cleared but by a newest window, so a page that keeps failing publishes no smaller sum.
   */
  private upcoming: Call = "open";
  /** Whether lines before those read are still to be read. */
  private paging = false;
  /** The follower's failed calls in a row, the pages counted apart, so each kind backs off on its own. */
  private failures: Record<FailureKind, number> = { live: 0, page: 0 };
  /** What was last published, as text, so that a state that did not change is not published again. */
  private lastPublished: string | undefined;

  /**
   * Starts watching at once; `close` ends it.
   *
   * @param {RecordedWatchDeps} deps - What the watch reaches outside the process through.
   * @param {WatchedTerminal} terminal - The terminal to watch.
   * @param {(snapshot: UsageSnapshot) => void} publish - Receives each snapshot, when what it holds changed.
   */
  constructor(deps: RecordedWatchDeps, terminal: WatchedTerminal, publish: (snapshot: UsageSnapshot) => void) {
    this.deps = deps;
    this.terminal = terminal;
    this.publish = publish;
    // The loops end on a throw only when the clock's own sleep rejects; the watch is over then, and ends as if closed.
    this.run().catch(() => this.close());
  }

  /** Ends every loop and closes the follower; nothing is published or asked afterwards. */
  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.follower?.close();
  }

  /** Asks which session the terminal is in, now and every 30 s, and follows the answer. */
  private async run(): Promise<void> {
    const { terminal, machine } = this.terminal;
    const target: HelperTarget = { terminal, machine, local: machine === null };
    while (!this.closed) {
      const binding = await this.findBinding(target);
      if (this.closed) return;
      if (binding !== undefined) this.follow(target, binding);
      await this.deps.clock.sleep(ASK_AGAIN_MS);
    }
  }

  /** The binding of the session the terminal is in; undefined when it cannot be described or told, or the watch closed meanwhile. */
  private async findBinding(target: HelperTarget): Promise<Extract<Binding, { kind: "bound" }> | undefined> {
    const described = await describeTerminal(this.deps.hc, target.terminal, 0);
    if (this.closed || described.kind !== "described") return undefined;
    const binding = await this.deps.bind({
      ...target,
      foreground: described.foreground,
      turn: described.turn,
      ...(described.launch === undefined ? {} : { launch: described.launch }),
    });
    return !this.closed && binding.kind === "bound" ? binding : undefined;
  }

  /** Follows the bound session: a new one starts afresh with a new tally, the one followed already is given another follower only when its follower refused. */
  private follow(target: HelperTarget, binding: Extract<Binding, { kind: "bound" }>): void {
    if (this.session?.id === binding.sessionId) {
      if (this.refused) this.startFollower(target, this.session);
      return;
    }
    const session: Session = { id: binding.sessionId, transcript: binding.transcript, tally: this.deps.newTally() };
    this.session = session;
    this.emit();
    this.startFollower(target, session);
  }

  private startFollower(target: HelperTarget, session: Session): void {
    this.follower?.close();
    const follower = this.deps.follow(target, session.transcript);
    this.follower = follower;
    this.refused = false;
    this.upcoming = "open";
    this.paging = false;
    this.failures = { live: 0, page: 0 };
    this.followTranscript(follower, session).catch(() => this.close());
  }

  /** Reads the first window, the earlier pages down to the beginning, then what the agent writes, until the follower says it will answer no more. */
  private async followTranscript(follower: TranscriptFollower, session: Session): Promise<void> {
    while (this.follows(follower)) {
      const call = this.upcoming;
      const startedAt = this.deps.clock.now();
      const answer = await this.ask(follower, call);
      if (!this.follows(follower)) return;
      const pause = this.take(call, answer, session.tally);
      if (pause === undefined) {
        this.refused = answer.kind === "refused";
        return;
      }
      const wait = pause - (this.deps.clock.now() - startedAt);
      if (wait > 0) await this.deps.clock.sleep(wait);
    }
  }

  /** Whether the follower is the one the watch follows with, and the watch is open. */
  private follows(follower: TranscriptFollower): boolean {
    return !this.closed && this.follower === follower;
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
  private take(call: Call, answer: Answer, tally: UsageTally): number | undefined {
    if (answer.kind === "failed" || answer.kind === "unsupported") return this.takeFailure(call, answer);
    this.failures[kindOf(call)] = 0;
    switch (answer.kind) {
      case "lines":
        this.takeLines(call, answer.lines, "reset" in answer && answer.reset, tally);
        return 0;
      case "beginning":
        this.paging = false;
        this.upcoming = "next";
        return 0;
      case "idle":
        this.upcoming = this.liveOrPage();
        return IDLE_FLOOR_MS;
      case "refused":
      case "closed":
        return undefined;
    }
  }

  /**
   * Counts a failed call and picks the call after it: `open` again after a failed `open` or a page that needs the file
   * read again; `next` after an ordinary failed page, so what the agent writes still counts; after a failed `next`, the
   * page still to read, if any.
   *
   * @returns {number} The wait before that call, doubling with the failures of its kind in a row.
   */
  private takeFailure(call: Call, answer: Answer): number {
    const kind = kindOf(call);
    this.failures[kind] += 1;
    if (call === "open" || (call === "page" && "readAgainFirst" in answer)) this.upcoming = "open";
    else this.upcoming = call === "page" ? "next" : this.liveOrPage();
    return backoffAfter(this.failures[kind]);
  }

  /** The call after what the agent wrote: the page still to read, if any, else what it writes next. */
  private liveOrPage(): Call {
    return this.paging ? "page" : "next";
  }

  /** Hands lines to the tally; a first window, or one of a replaced file, starts the sums over and reads its earlier pages. */
  private takeLines(call: Call, lines: readonly FollowLine[], reset: boolean, tally: UsageTally): void {
    if (call === "open" || reset) {
      tally.clear();
      this.paging = true;
      this.upcoming = "page";
    } else if (call === "next") this.upcoming = this.liveOrPage();
    tally.add(lines);
    this.emit();
  }

  /** Publishes the snapshot of the session's usage when it differs from the last one published; nothing while nothing was ever known. */
  private emit(): void {
    if (this.closed || this.session === undefined) return;
    const { model, tokens, costUsd } = this.session.tally.usage();
    const key = JSON.stringify({ model, tokens, costUsd });
    if (key === this.lastPublished) return;
    if (this.lastPublished === undefined && model === null && tokens === null && costUsd === null) return;
    this.lastPublished = key;
    this.publish({
      version: SNAPSHOT_VERSION,
      agent: this.deps.agent,
      terminal: this.terminal.terminal,
      at: new Date(this.deps.clock.now()).toISOString(),
      model,
      context: null,
      tokens,
      costUsd,
      limitsNote: null,
      windows: [],
    });
  }
}
