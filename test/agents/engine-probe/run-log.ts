// The records a bundle writes for the harness: one JSON line each, kept in memory when made and appended to the log by a
// shell once a short timer flushes them, so the time each is stamped with is the time the thing happened, not the time the
// shell ran. Both bundles carry this file, so it adds the same bytes to each.
import type { AsyncContext } from "gpui-kit";
import { checking, exec } from "herdr";

export const LOG_FILE = "/tmp/engine-probe.log";
/** How often the pending records are appended to the log. */
const FLUSH_EVERY_MS = 200;
/** After how many seconds of the timer a liveness record is kept, again and again. */
const LIVE_EVERY = 3;

export type Variant = "plain" | "effect";

export class RunLog {
  readonly copy = Math.random().toString(36).slice(2, 6);
  private pending: string[] = [];
  private readonly seen = new Set<string>();

  constructor(
    readonly variant: Variant,
    private readonly loadedAt: number,
  ) {}

  /** Keeps one record, stamped now. */
  record(what: string, data: object = {}): void {
    this.pending.push(JSON.stringify({ at: Date.now(), variant: this.variant, copy: this.copy, what, ...data }));
  }

  /** Keeps a record the first time it is asked for and ignores the later asks. */
  once(what: string, data: object = {}): void {
    if (this.seen.has(what)) return;
    this.seen.add(what);
    this.record(what, data);
  }

  /** Keeps a liveness record every LIVE_EVERY seconds of the timer: how many renders the view has made by then. */
  ticked(seconds: number, renders: number): void {
    if (seconds % LIVE_EVERY === 0) this.record("live", { seconds, renders });
  }

  /** The time the bundle began to evaluate, in milliseconds since the epoch. */
  get loaded(): number {
    return this.loadedAt;
  }

  /** Appends the pending records to the log; nothing while the app only checks the mod. */
  async flush(): Promise<void> {
    if (this.pending.length === 0 || checking()) return;
    const lines = this.pending;
    this.pending = [];
    await exec("sh", ["-c", 'file=$1; shift; printf "%s\\n" "$@" >> "$file"', "sh", LOG_FILE, ...lines]);
  }

  /** Starts the timer that flushes for as long as the view lives. */
  flushEvery(cx: AsyncContext): void {
    cx.spawn(async (task) => {
      for (;;) {
        await task.sleep(FLUSH_EVERY_MS);
        await this.flush();
      }
    });
  }
}
