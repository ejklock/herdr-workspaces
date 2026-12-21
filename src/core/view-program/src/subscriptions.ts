import type { Timer } from "gpui-kit";
import type { ReadingSub, Sub } from "#view-program/program.ts";

/** What starting a tick or a source needs: the host's timer and the way to send a message into the loop. */
export type StartHost<Msg> = {
  readonly timer: Timer;
  readonly send: (msg: Msg) => void;
};

type Held = { readonly kind: "tick" | "source"; readonly stop: () => void };
type Taken<Msg> = { sub: ReadingSub<Msg>; last: string | null };

/**
 * The subscriptions a program wants, and the ones that are running, kept by key.
 *
 * `want` only records: readings take effect at once, while ticks and sources start and stop in `settle`, which the loop
 * calls outside a render. A key that stays in the wanted set keeps its tick or source running; a reading keeps the last
 * digest it saw, so only a changed value is sent.
 */
export class SubscriptionSet<Msg> {
  private wanted = new Map<string, Sub<Msg>>();
  private readonly held = new Map<string, Held>();
  private readonly readings = new Map<string, Taken<Msg>>();
  private versionOfReadings = 0;

  /** Changes each time a reading is added or removed, so a pass over the readings can tell the set moved under it. */
  get readingsVersion(): number {
    return this.versionOfReadings;
  }

  /**
   * Replaces the wanted set.
   *
   * @param {readonly Sub<Msg>[]} subs - What the program wants for its current model.
   * @throws {Error} When two subscriptions share a key.
   */
  want(subs: readonly Sub<Msg>[]): void {
    const wanted = new Map<string, Sub<Msg>>();
    for (const sub of subs) {
      if (wanted.has(sub.key)) throw new Error(`two subscriptions share the key "${sub.key}"`);
      wanted.set(sub.key, sub);
    }
    this.wanted = wanted;
    for (const key of this.readings.keys()) {
      if (wanted.get(key)?.kind === "reading") continue;
      this.readings.delete(key);
      this.versionOfReadings += 1;
    }
    for (const sub of wanted.values()) {
      if (sub.kind !== "reading") continue;
      const taken = this.readings.get(sub.key);
      if (taken === undefined) {
        this.readings.set(sub.key, { sub, last: null });
        this.versionOfReadings += 1;
      } else taken.sub = sub;
    }
  }

  /** Whether a tick or a source has to start or stop for the running set to match the wanted one. */
  hasUnsettled(): boolean {
    for (const [key, held] of this.held) {
      if (this.wanted.get(key)?.kind !== held.kind) return true;
    }
    for (const sub of this.wanted.values()) {
      if (sub.kind !== "reading" && !this.held.has(sub.key)) return true;
    }
    return false;
  }

  /**
   * Stops the ticks and sources whose key left (or changed kind) and starts the ones whose key appeared.
   *
   * A source may send a message from `start`, and that message may replace the wanted set. The keys to start are the ones wanted
   * when the pass began, each looked up again in the set as it is now: a key that left meanwhile is never started, and a key
   * that appeared meanwhile waits for the next call, which the loop makes because the set no longer matches the running one.
   */
  settle(host: StartHost<Msg>): void {
    for (const [key, held] of this.held) {
      if (this.wanted.get(key)?.kind === held.kind) continue;
      this.held.delete(key);
      held.stop();
    }
    // `want` replaces the map and never edits it, so this iterates the keys of the set as it was when the pass began.
    for (const key of this.wanted.keys()) {
      const sub = this.wanted.get(key);
      if (sub === undefined || sub.kind === "reading" || this.held.has(key)) continue;
      if (sub.kind === "tick") {
        const task = host.timer.every(sub.ms, () => host.send(sub.toMsg()));
        this.held.set(sub.key, { kind: "tick", stop: () => task.cancel() });
      } else this.held.set(sub.key, { kind: "source", stop: sub.start(host.send) });
    }
  }

  /** The keys of the readings now wanted. */
  readingKeys(): string[] {
    return [...this.readings.keys()];
  }

  /**
   * Reads one reading and compares it with the last value it gave.
   *
   * @param {string} key - A reading's key.
   * @returns {{ readonly msg: Msg } | undefined} The message that carries the value when it differs from the last one (or is
   *   the first), and nothing when it is unchanged or the key is no longer wanted.
   */
  sampleReading(key: string): { readonly msg: Msg } | undefined {
    const taken = this.readings.get(key);
    if (taken === undefined) return undefined;
    const sample = taken.sub.sample();
    if (sample.digest === taken.last) return undefined;
    taken.last = sample.digest;
    return { msg: sample.toMsg() };
  }

  /**
   * Stops every tick and source and forgets every reading. Each stop runs even when an earlier one throws.
   *
   * @throws {unknown} The first error a stop threw, after all of them ran.
   */
  stopAll(): void {
    const stops = [...this.held.values()].map((held) => held.stop);
    this.held.clear();
    this.readings.clear();
    this.wanted = new Map();
    const errors: unknown[] = [];
    for (const stop of stops) {
      try {
        stop();
      } catch (error) {
        errors.push(error);
      }
    }
    if (errors.length > 0) throw errors[0];
  }
}
