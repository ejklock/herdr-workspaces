// Fakes for a usage watch's tests: a clock that moves only when a test advances it, a promise a test settles by hand,
// and a transcript follower whose answers a test scripts.
import type { EarlierAnswer, NextAnswer, OpenAnswer, TranscriptFollower } from "../../src/follow/follow.ts";

export const START = Date.parse("2026-12-21T10:00:00.000Z");

/** Lets every promise that can settle without a timer settle. */
export const settle = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

/** A clock that moves only when advanced; a sleep ends when the time reaches it. */
export class ManualClock {
  time = START;
  readonly slept: number[] = [];
  /** How much earlier than asked a sleep ends, as a timer may. */
  early = 0;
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

export class Deferred<T> {
  readonly promise: Promise<T>;
  resolve: (value: T) => void = () => undefined;
  constructor() {
    this.promise = new Promise<T>((resolve) => {
      this.resolve = resolve;
    });
  }
}

/** A follower that answers `open` and `earlier` from a script and holds each `next` until the test says what it brings. */
export class FakeFollower implements TranscriptFollower {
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
