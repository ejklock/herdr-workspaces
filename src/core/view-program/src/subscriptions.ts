import type { Task, Timer } from "gpui-kit";
import type { ReadingSub, SourceHost, SourceSub, Sub, TickSub } from "#view-program/program.ts";

/** What starting a tick or a source needs: the host's timer, the way to send a message into the loop and the host's `spawn`. */
export type StartHost<Msg> = {
  readonly timer: Timer;
  readonly send: (msg: Msg) => void;
  readonly spawn: SourceHost["spawn"];
};

type Held = { readonly kind: "tick" | "source"; readonly stop: () => void };
type Taken<Msg> = { sub: ReadingSub<Msg>; last: string | null };

/** The task a source gets for a spawn made after it stopped: nothing runs, and it reports itself finished. */
const FINISHED_TASK: Task = { cancel: () => {}, is_done: () => true };

/**
 * The host tasks one source spawned. They belong to the source's life: `release` cancels every one still running and ends
 * it, after which the source can start no task.
 */
class SourceTasks {
  private readonly tasks = new Set<Task>();
  private open = true;
  private readonly startTask: SourceHost["spawn"];

  /** @param {SourceHost["spawn"]} startTask - The host's `spawn`, which this class keeps the tasks of. */
  constructor(startTask: SourceHost["spawn"]) {
    this.startTask = startTask;
  }

  /** Starts a host task kept until the source stops; once it has stopped, starts nothing. */
  readonly spawn: SourceHost["spawn"] = (body) => {
    if (!this.open) return FINISHED_TASK;
    for (const task of this.tasks) if (task.is_done()) this.tasks.delete(task);
    const task = this.startTask(body);
    this.tasks.add(task);
    return task;
  };

  /** Ends the source: cancels the tasks still running, each one even when an earlier cancel throws. */
  release(): void {
    this.open = false;
    const running = [...this.tasks];
    this.tasks.clear();
    const errors: unknown[] = [];
    for (const task of running) {
      try {
        task.cancel();
      } catch (error) {
        errors.push(error);
      }
    }
    if (errors.length > 0) throw errors[0];
  }
}

/** Stops a source: its tasks are cancelled first, so they end even when the source's own stop throws. */
function stopSource(tasks: SourceTasks, stop: () => void): void {
  try {
    tasks.release();
  } finally {
    stop();
  }
}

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
   *
   * @param {StartHost<Msg>} host - The host's timer, the way to send a message into the loop and the host's `spawn`.
   * @throws {unknown} What a source's `start` threw, or what `update` threw on a message a source sent from `start`.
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
      if (sub.kind === "tick") this.startTick(sub, host);
      else this.startSource(sub, host);
    }
  }

  /** Starts a tick, which sends what it finds to tell and nothing when it finds nothing. */
  private startTick(sub: TickSub<Msg>, host: StartHost<Msg>): void {
    const task = host.timer.every(sub.ms, () => {
      const msg = sub.toMsg();
      if (msg !== undefined) host.send(msg);
    });
    this.held.set(sub.key, { kind: "tick", stop: () => task.cancel() });
  }

  /**
   * Starts a source and records its stop handle before any message it sent from `start` reaches the program. Such a message
   * is held back until `start` has ended: delivered at once, it could make `update` throw out of `start`, and the handle
   * would be lost, leaving a source nobody can stop that every later pass starts again. Once `start` has ended, whether it
   * returned or threw, the source sends straight into the loop, until it stops: a stopped source's `send` is ignored.
   *
   * The tasks the source spawns are kept with it: they are cancelled at its stop, or at once when `start` throws.
   *
   * @param {SourceSub<Msg>} sub - The source to start.
   * @param {StartHost<Msg>} host - The host's timer, the way to send a message into the loop and the host's `spawn`.
   * @throws {unknown} The error of `start` itself, when the source did not start: the messages it sent before throwing are
   *   still delivered, in order, and it has no stop handle and is not recorded. Otherwise, once the source is recorded, the
   *   first error the delivery of the held messages threw (every held message is still delivered).
   */
  private startSource(sub: SourceSub<Msg>, host: StartHost<Msg>): void {
    const sent: Msg[] = [];
    const tasks = new SourceTasks(host.spawn);
    let starting = true;
    let stopped = false;
    let stop: () => void;
    try {
      stop = sub.start(
        (msg) => {
          if (stopped) return;
          if (starting) sent.push(msg);
          else host.send(msg);
        },
        { spawn: tasks.spawn },
      );
    } catch (startError) {
      starting = false;
      try {
        tasks.release();
      } catch {
        // The error of `start` is the one the caller gets; a task that would not cancel must not hide it.
      }
      for (const msg of sent) {
        try {
          host.send(msg);
        } catch {
          // The error of `start` is the one the caller gets; a held message's own error must not hide it.
        }
      }
      throw startError;
    }
    starting = false;
    this.held.set(sub.key, {
      kind: "source",
      stop: () => {
        stopped = true;
        stopSource(tasks, stop);
      },
    });
    let failure: { readonly error: unknown } | undefined;
    for (const msg of sent) {
      try {
        host.send(msg);
      } catch (error) {
        failure ??= { error };
      }
    }
    if (failure !== undefined) throw failure.error;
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
