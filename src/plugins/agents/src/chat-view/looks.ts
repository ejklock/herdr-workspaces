// How a copy of the chat view looks at the agents for the messages queued behind a turn: the hidden host copy of the
// layout on a timer of its own, so a message goes out with every chat pane closed too, and a pane's copy at each look of
// its program, so that no pane wakes the app for this alone. It imports nothing from Herdr or gpui, so its tests drive it
// with a fake timer registry whose tasks can be killed without a word.
import type { SharedComposer } from "#ui/composer/store.ts";
import type { Status } from "./state.ts";

/** What a timer started for a copy of the chat view hands back: the copy cancels it when it closes. */
export type LookTask = { cancel(): void };

/** Every terminal's address and its agent's status. */
export type Observed = readonly (readonly [string, Status | undefined])[];

/** What the look of a copy reaches: the app's terminals, the shared composer and the actions to run later. */
export type LookDeps = {
  /** Every terminal the app has, with its agent's status now. */
  terminals(): Observed;
  shared: Pick<SharedComposer, "composer" | "watch">;
  later: Pick<LaterActions, "runDue">;
  /** Told of a look that threw, once for each run of looks that did. */
  report(error: unknown): void;
};

/** A copy's own timer: runs the tick every so many milliseconds until the task is cancelled. */
export type Every = (milliseconds: number, tick: () => void) => LookTask;

/** One action that waits for its time. */
type Waiting = { due: number; action: () => void };

/**
 * Actions that run after a wait, on the timer of whichever copy of the chat view is open, the host copy among them: the
 * composer's waits (a note taken off the card, a read of the prompt that follows a key) belong to no pane, and with no
 * copy open they wait until one ticks.
 */
export class LaterActions {
  private waiting: Waiting[] = [];
  private readonly now: () => number;

  /** @param {() => number} now - The local time, in milliseconds since the epoch. */
  constructor(now: () => number) {
    this.now = now;
  }

  /**
   * Keeps an action to run once the wait has passed.
   *
   * @param {number} milliseconds - How long to wait.
   * @param {() => void} action - What to run.
   */
  after(milliseconds: number, action: () => void): void {
    this.waiting.push({ due: this.now() + milliseconds, action });
  }

  /**
   * Runs each action whose time has come, once, oldest first. An action that throws does not stop the others; the first
   * error is thrown after they all ran.
   */
  runDue(): void {
    const now = this.now();
    const due = this.waiting.filter((item) => item.due <= now);
    this.waiting = this.waiting.filter((item) => item.due > now);
    let failure: { error: unknown } | undefined;
    for (const { action } of due) {
      try {
        action();
      } catch (error) {
        failure ??= { error };
      }
    }
    if (failure !== undefined) throw failure.error;
  }
}

/** How often the copy with a timer of its own looks at the agents, in milliseconds: the composer's shortest wait, so a wait runs about when it is due. */
export const LOOK_MS = 100;

/** Reads the app's terminals and gives each agent's status to the shared composer. */
function lookOnce(deps: LookDeps): void {
  const terminals = deps.terminals();
  deps.shared.composer.forgetClosed(new Set(terminals.map(([address]) => address)));
  void deps.shared.watch(terminals);
}

/**
 * A copy's look: the actions that are due run and, while a message waits or is being sent, the app's terminals are read and
 * each agent's status is given to the shared composer, which sends the queued message of a terminal whose turn has ended.
 * The terminals the app lists also tell the composer which ones no longer exist, and a list with none leaves everything
 * kept. Every open copy looks, and the composer sends a message once however many do. It never throws: a due action that
 * does not stop the look at the terminals, the first throw of a run of failing looks is reported, and a good one ends the
 * run.
 *
 * @param {LookDeps} deps - The app's terminals, the shared composer, the actions to run later and where a failure is reported.
 * @returns {() => void} Looks once.
 */
export function queueLook(deps: LookDeps): () => void {
  let failing = false;
  return () => {
    let failure: { error: unknown } | undefined;
    const attempt = (step: () => void): void => {
      try {
        step();
      } catch (error) {
        failure ??= { error };
      }
    };
    attempt(() => deps.later.runDue());
    attempt(() => {
      if (deps.shared.composer.busy()) lookOnce(deps);
    });
    if (failure === undefined) {
      failing = false;
      return;
    }
    if (!failing) deps.report(failure.error);
    failing = true;
  };
}

/**
 * Starts the look of a copy that has no program to look for it.
 *
 * @param {LookDeps} deps - What the look reaches.
 * @param {Every} every - The copy's own timer.
 * @returns {LookTask} The timer, for the copy to cancel when it closes.
 */
export const startLooking = (deps: LookDeps, every: Every): LookTask => every(LOOK_MS, queueLook(deps));
