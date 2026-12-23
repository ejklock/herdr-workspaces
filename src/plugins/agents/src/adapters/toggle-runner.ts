// Runs the steps of one chat toggle against Herdr, in order: parking and keeping finish in the background, so each step
// waits until the one before shows in the pane list. It imports nothing from Herdr or the kit.
import {
  anchorOf,
  focusAfter,
  focusShown,
  keepPlacement,
  landed,
  withoutOpenedSince,
  recovery,
  remembered,
  repairKeep,
  resolve,
  terminalsOf,
  type FocusRow,
  type PaneRow,
  type PendingSwap,
  type Step,
} from "#chat/pane-swap.ts";
import { LAND_TIMEOUT_MS } from "#chat/toggle-intent.ts";
import {
  endLine,
  errorLine,
  landedLine,
  notLandedLine,
  overrideLine,
  recoveryLine,
  repairLine,
  startLine,
  stoppedLine,
} from "#chat/toggle-log.ts";
import type { ToggleRun } from "#ui/chat-toggle/model.ts";
import type { ToggleMemory } from "./toggle-memory.ts";

/** How often the pane list is looked at for a step to land before the next one runs. */
const LAND_POLL_MS = 50;
/** How long at most a focus step is waited for before the next step runs anyway. */
const FOCUS_TIMEOUT_MS = 1000;

/** A split as it was sent: the ids of the panes listed then, whether its chat pane showed, and when it is given up. */
type SentSplit = { readonly listed: ReadonlySet<string>; readonly until: number; shown: boolean };

/** What a toggle's steps are run through. */
export type RunnerHost = {
  readonly panes: () => readonly PaneRow[];
  /** The app's focus; undefined when nothing has it. */
  readonly focus: () => FocusRow | undefined;
  readonly run: (command: string, args: Record<string, unknown>) => void;
  /** Warns the person that the toggle stopped, and why. */
  readonly stopped: (reason: string) => void;
  /** Tells the person of an error that ended the toggle. */
  readonly failed: (error: unknown) => void;
  /** Adds one line to the toggle's log; undefined for a line that belongs to no toggle. */
  readonly say: (toggle: number | undefined, line: string) => void;
  readonly memory: Pick<ToggleMemory, "chats" | "remember" | "beforeStep" | "dropIntents" | "leaveIntents">;
  /** The split sent last, by any run of the block; a run that sends one sets it. */
  readonly splits: { last: SentSplit | undefined };
};

/** What a run has of its own: its number, the wait of its task, and what hears that it made progress. */
export type RunnerTask = {
  readonly id: number;
  readonly sleep: (ms: number) => Promise<void>;
  readonly progressed: () => void;
};

/** The steps of one toggle, run one after the other. */
class StepRunner {
  private readonly host: RunnerHost;
  private readonly task: RunnerTask;
  /** The steps that landed, in order. */
  private readonly ran: Step[] = [];
  /** The split this run sent; undefined before that. */
  private split: SentSplit | undefined;

  constructor(host: RunnerHost, task: RunnerTask) {
    this.host = host;
    this.task = task;
  }

  /**
   * Runs the steps in order, each once the one before shows in the pane list: a step run before that would act on a pane
   * list that is about to change. A step that never lands stops the rest and is followed by the recovery the decision
   * gives, which tries to give a parked terminal a pane again and is waited on like any step; a warning names the step and
   * says whether the terminal got its pane back. A chat pane that shows only after that is not adopted. A swap whose pane
   * is not listed stops the rest too. After a split the new chat pane gets the focus, after a keep the terminal's pane
   * does, and after a swap the pane it moved, whatever Herdr focused. A keep places the terminal right of the focused pane,
   * so the step before it waits until the focus shows, and a keep that landed beside another pane is put right, or the
   * toggle stops with a warning.
   *
   * @param {readonly (Step | PendingSwap)[]} steps - The commands the decision gave.
   */
  async perform(steps: readonly (Step | PendingSwap)[]): Promise<void> {
    const { host, ran } = this;
    for (const planned of steps) {
      // oxlint-disable-next-line eslint/no-await-in-loop -- each step runs once the one before shows
      await this.otherSplitShows(planned);
      const before = this.panes();
      const step = resolve(planned, before, host.memory.chats());
      if (step === undefined) {
        this.stop("Herdr did not list the pane to move left.");
        return;
      }
      // oxlint-disable-next-line eslint/no-await-in-loop -- each step runs once the one before shows
      if (step.command === "terminal.keep") await this.focusShows(ran.at(-1));
      // oxlint-disable-next-line eslint/no-await-in-loop -- as above
      if (!(await this.tried(step, before))) return;
      // oxlint-disable-next-line eslint/no-await-in-loop -- as above
      if (!(await this.keepBesideAnchor(step))) return;
      this.follow(step, before);
    }
  }

  /** What a step that landed leaves to do: its chat pane is known from here on, and the pane it means gets the focus. */
  private follow(step: Step, before: readonly PaneRow[]): void {
    const { host, split } = this;
    const after = this.panes();
    host.memory.remember(remembered(host.memory.chats(), step, before, after));
    if (step.command === "pane.split" && split !== undefined) split.shown = true;
    const focus = focusAfter(step, before, after);
    if (focus !== undefined) host.run(focus.command, focus.args);
  }

  /**
   * Every pane, without the chat panes that opened since another run sent a split after this one's: a run that was started
   * over and wakes while it waits for its own split would take the later run's chat pane for its own.
   */
  private panes(): readonly PaneRow[] {
    const { last } = this.host.splits;
    const rows = this.host.panes();
    return this.split === undefined || last === undefined || last === this.split
      ? rows
      : withoutOpenedSince(rows, last.listed);
  }

  /**
   * Before a split, waits while the split of another run is on its way: a chat pane does not say which split opened it, so of two on their
   * way at once each run could take the other's. One that does not show within the landing limit is waited for no longer.
   */
  private async otherSplitShows(next: Step | PendingSwap): Promise<void> {
    if ("swapLeft" in next || next.command !== "pane.split") return;
    const { last } = this.host.splits;
    for (
      let waited = 0;
      last !== undefined && !last.shown && Date.now() < last.until && waited < LAND_TIMEOUT_MS;
      waited += LAND_POLL_MS
    ) {
      // oxlint-disable-next-line eslint/no-await-in-loop -- the wait between two looks
      await this.task.sleep(LAND_POLL_MS);
    }
  }

  /** Runs a step and waits for it; one that never lands is recovered from. False when it did not land. */
  private async tried(step: Step, before: readonly PaneRow[]): Promise<boolean> {
    this.command(step);
    if (await this.lands(step, before)) {
      this.ran.push(step);
      return true;
    }
    await this.recover(step);
    return false;
  }

  /** Runs one step; what a reload right after it needs is stored before it. */
  private command(step: Step): void {
    const panes = this.panes();
    this.host.memory.beforeStep(step, panes, Date.now());
    if (step.command === "pane.split") {
      const listed = new Set(panes.map(({ pane }) => pane));
      this.split = { listed, until: Date.now() + LAND_TIMEOUT_MS, shown: false };
      this.host.splits.last = this.split;
    }
    this.host.run(step.command, step.args);
  }

  private stop(reason: string): void {
    this.host.say(this.task.id, stoppedLine(reason));
    this.host.stopped(reason);
  }

  /**
   * Waits for a focus step to show in the app's focus, for at most a second: a keep places the terminal by focus, so the
   * step before it must have taken. A focus that does not show in time does not stop the toggle, and a step that names
   * its own target has no focus to wait for.
   *
   * @param {Step | undefined} step - The step that ran before the keep; none to wait for when undefined.
   */
  private async focusShows(step: Step | undefined): Promise<void> {
    for (
      let waited = 0;
      step !== undefined && !focusShown(step, this.host.focus()) && waited < FOCUS_TIMEOUT_MS;
      waited += LAND_POLL_MS
    ) {
      // oxlint-disable-next-line eslint/no-await-in-loop -- the wait between two looks
      await this.task.sleep(LAND_POLL_MS);
    }
  }

  /**
   * Checks that a keep that landed put the terminal right of the pane it was kept beside, and puts it right when it did
   * not: the terminal is parked, the anchor pane focused and the terminal kept again, up to twice. A repair step that
   * never lands gets the recovery any step gets; a keep still misplaced after the repairs stops the toggle with a
   * warning, leaving the terminal where it is.
   *
   * @param {Step} step - The step that landed.
   * @returns {Promise<boolean>} True when it is no keep or the terminal is right of its anchor pane; false when the toggle stopped.
   */
  private async keepBesideAnchor(step: Step): Promise<boolean> {
    if (step.command !== "terminal.keep") return true;
    const terminal = step.args.terminal;
    const anchor = anchorOf(this.ran);
    for (
      let repairs = 0;
      anchor !== undefined && keepPlacement(terminal, anchor, this.panes()) === "misplaced";
      repairs += 1
    ) {
      const repair = repairKeep(terminal, anchor, repairs);
      if ("warning" in repair) {
        this.stop(repair.warning);
        return false;
      }
      for (const again of repair.steps) {
        // oxlint-disable-next-line eslint/no-await-in-loop -- each step runs once the one before shows
        if (!(await this.tried(again, this.panes()))) return false;
        // oxlint-disable-next-line eslint/no-await-in-loop -- as above
        await this.focusShows(again);
      }
    }
    return true;
  }

  /** Runs the recovery for a step that never landed, waits for each of its steps like any other, and shows a warning naming the step and whether the terminal got its pane back. */
  private async recover(failed: Step): Promise<void> {
    const undo = recovery(this.ran, failed);
    let restored = true;
    for (const back of undo) {
      const prior = this.panes();
      this.command(back);
      // oxlint-disable-next-line eslint/no-await-in-loop -- each step runs once the one before shows
      restored = (await this.lands(back, prior)) && restored;
    }
    this.host.say(this.task.id, recoveryLine(undo.length, restored));
    const outcome =
      undo.length === 0
        ? ""
        : restored
          ? " Its terminal was put back in the tab."
          : " Its terminal has no pane yet: place it from the sidebar's Unplaced list.";
    this.host.stopped(`${failed.command} did not finish within ${LAND_TIMEOUT_MS / 1000} s.${outcome}`);
  }

  /**
   * Waits for a step to show in the pane list, and writes to the log how long it took, or that it did not show. Either
   * way the wait is progress of the toggle, so the lock counts its limit from the wait's end.
   *
   * @param {Step} step - The step that ran.
   * @param {readonly PaneRow[]} before - The panes listed before it ran.
   * @returns {Promise<boolean>} True once it shows; false when it has not after the landing timeout.
   */
  private async lands(step: Step, before: readonly PaneRow[]): Promise<boolean> {
    const { host, task } = this;
    const began = Date.now();
    for (let waited = 0; !landed(step, before, this.panes()); waited += LAND_POLL_MS) {
      if (waited >= LAND_TIMEOUT_MS) {
        task.progressed();
        host.say(task.id, notLandedLine(step, LAND_TIMEOUT_MS));
        return false;
      }
      // oxlint-disable-next-line eslint/no-await-in-loop -- the wait between two looks
      await task.sleep(LAND_POLL_MS);
    }
    task.progressed();
    host.say(task.id, landedLine(step, Date.now() - began));
    return true;
  }
}

/**
 * Runs one toggle and writes its start, steps, end and the error it threw to the log. Its intents are dropped once it
 * ended, except those of a press's toggle that threw: the throw may be the block's own end at a mods reload, and what the
 * toggle left parked is given its pane from them. A repair that threw leaves its own to the next instance of the block: this
 * one does not try it again, or it would throw at every look.
 *
 * @param {RunnerHost} host - What its steps are run through.
 * @param {ToggleRun} run - The toggle.
 * @param {RunnerTask} task - What the run has of its own.
 * @returns {Promise<{ intentsLeft: boolean }>} Once it ended, whether it left its intents to be looked at; never rejects.
 */
export async function runToggle(host: RunnerHost, run: ToggleRun, task: RunnerTask): Promise<{ intentsLeft: boolean }> {
  let threw = false;
  if (run.repairs !== undefined) host.say(undefined, repairLine(run.repairs, repairSteps(run)));
  if (run.overriddenAfter !== undefined) host.say(run.id, overrideLine(run.overriddenAfter));
  host.say(run.id, startLine(run.steps));
  try {
    await new StepRunner(host, task).perform(run.steps);
  } catch (error) {
    threw = true;
    host.say(run.id, errorLine(error));
    host.failed(error);
  }
  host.say(run.id, endLine(Date.now() - run.startedAt));
  if (!threw) host.memory.dropIntents(terminalsOf(run.steps));
  else if (run.repairs !== undefined) host.memory.leaveIntents([run.repairs]);
  return { intentsLeft: threw && run.repairs === undefined };
}

/** The steps of a repair, which holds no swap still to be decided. */
const repairSteps = ({ steps }: ToggleRun): readonly Step[] =>
  steps.filter((step): step is Step => !("swapLeft" in step));
