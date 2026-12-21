// The chat toggle: the chat.toggle key turns the focused terminal pane into that terminal's chat in the same place, and a
// focused chat pane back into its terminal; every other pane of the tab keeps what it shows. The chat button in a pane's
// header sends chat.pane:<pane>, which does the same for that pane whichever pane has the focus, and the chat view's
// Terminal button sends chat.back:<terminal>, which turns that terminal's chat pane back.
// The block takes no room and draws nothing: Herdr runs a mod only in a layout block. It shares which pane header shows a
// chat button, and keeps which chat pane it opened for which terminal, stored so a restart that keeps the pane ids still
// knows them. Before it parks a terminal or closes a chat pane it stores that it is about to, and the next instance of the
// block gives its pane back to a terminal a mods reload left with neither its pane nor a chat pane.
import { View, div } from "gpui-kit";
import type { Context, AsyncContext, Element } from "gpui-kit";
import {
  appHome,
  focused,
  keys,
  machines,
  nextCommand,
  notify,
  panes,
  readTextFile,
  run,
  setShared,
  shared,
  terminals,
  writeTextFile,
} from "herdr";
import { CHAT_PANES_SHARED, LogWriter } from "@herdr-ade/kernel";
import { hasChatAdapter } from "#adapters/chat-programs.ts";
import { PANE_BUTTONS_SHARED, paneButtons } from "./pane-buttons.ts";
import {
  anchorOf,
  backTerminalOf,
  chatsFromText,
  chatsToText,
  decide,
  decideBack,
  decidePane,
  focusAfter,
  focusShown,
  forgetClosed,
  keepPlacement,
  landed,
  paneOfCommand,
  recovery,
  remembered,
  repairKeep,
  resolve,
  terminalsOf,
  type FocusRow,
  type PaneRow,
  type PendingSwap,
  type Step,
} from "./pane-swap.ts";
import {
  commandWaitLine,
  endLine,
  errorLine,
  landedLine,
  notLandedLine,
  overrideLine,
  recoveryLine,
  repairLine,
  startLine,
  stoppedLine,
} from "./toggle-log.ts";
import {
  decideRepair,
  LAND_TIMEOUT_MS,
  pendingBefore,
  pendingFromText,
  withKeepSent,
  withoutPending,
  withPending,
  withTimesNotAfter,
} from "./toggle-intent.ts";
import { ToggleLock } from "./toggle-lock.ts";
import { tooltipOf } from "./tooltip.ts";

const TOGGLE = "toggle";
/** The storage key of the chat panes the toggle opened. */
const CHATS_KEY = "chat-panes";
/** The storage key of the intents: the terminals a toggle took a pane from and has not ended for. */
const PENDING_KEY = "chat-pending";
/** How often the pane list is looked at, to forget closed chat panes and to share the pane headers' chat buttons. */
const WATCH_MS = 100;
/** How often the pane list is looked at for a step to land before the next one runs. */
const LAND_POLL_MS = 50;
/** How long at most a focus step is waited for before the next step runs anyway. */
const FOCUS_TIMEOUT_MS = 1000;
/** How long the toggle waits after the wait for a command failed, before it waits again. */
const COMMAND_RETRY_MS = 1000;

/**
 * The app's focus, as the toggle reads it.
 *
 * @returns {FocusRow | undefined} The focused pane and terminal; undefined when nothing has the focus.
 */
const focusNow = (): FocusRow | undefined => focused() ?? undefined;

/**
 * Tells the user that the toggle hit an error.
 *
 * @param {unknown} error - What was thrown.
 * @param {string} then - The sentence that says what happens next.
 */
function reportFailure(error: unknown, then: string): void {
  const reason = (error instanceof Error ? error.message : String(error)).trim();
  try {
    notify({
      title: "The chat toggle hit an error",
      body: `${/[.!?]$/.test(reason) ? reason : `${reason}.`} ${then}`,
      level: "warning",
    });
  } catch {
    // Nothing is left to tell when the notification itself fails.
  }
}

export default class ChatToggle extends View {
  /** Each chat pane this block opened, with the terminal it stands in for. */
  private chats: ReadonlyMap<string, string> = new Map();
  /**
   * The toggle whose steps run now: a press while it runs is ignored, until it has shown no progress for the limit and
   * is taken to have stopped without finishing. Its ids number the toggles in the log.
   */
  private readonly lock = new ToggleLock();
  /** The toggle's lines in `logs/chat-toggle.log`, a file of its own; a write is never waited for. */
  private readonly log = new LogWriter(
    { appHome, readTextFile: (path) => readTextFile(path), writeTextFile },
    "chat-toggle.log",
  );
  /** Whether an intent an earlier instance left may still wait to be decided or repaired. */
  private repairDue = true;
  /** The lines of the storage failures already logged: a storage that keeps failing is told once for each reason. */
  private readonly storageFailures = new Set<string>();
  /** The text of the chat panes the storage holds: it stays behind `chats` while the storage refuses a write. */
  private storedChats = "[]";
  /** What each intent time found ahead of the clock is counted as, held here since the storage may refuse to hold it. */
  private readonly countedTimes = new Map<number, number>();

  override init(_props: unknown, cx: AsyncContext): void {
    this.storedChats = localStorage.getItem(CHATS_KEY) ?? "[]";
    this.chats = chatsFromText(this.storedChats);
    cx.spawn(async (cx) => {
      this.log.useSleep((ms) => cx.sleep(ms));
      let waitFailing = false;
      for (;;) {
        let command: string;
        try {
          command = await nextCommand();
          waitFailing = false;
        } catch (error) {
          // Told once per run of failures; a failing wait would otherwise fail again at once, for ever.
          if (!waitFailing) {
            this.say(undefined, commandWaitLine(error));
            reportFailure(error, "Presses are not heard until it recovers; it tries again every second.");
          }
          waitFailing = true;
          await cx.sleep(COMMAND_RETRY_MS);
          continue;
        }
        this.handle(command, cx);
      }
    });
    cx.timer.every(WATCH_MS, (cx) => this.watch(cx));
  }

  /**
   * Runs one command of the toggle; a throw is told to the user and leaves the next command free to run.
   *
   * @param {string} command - The command heard.
   * @param {AsyncContext} cx - The block's context.
   */
  private handle(command: string, cx: AsyncContext): void {
    try {
      const back = backTerminalOf(command);
      const pane = paneOfCommand(command);
      if (command === TOGGLE) this.toggle(cx);
      else if (back !== undefined) this.turnBack(back, cx);
      else if (pane !== undefined) this.start(decidePane(pane, panes(), this.chats), cx);
    } catch (error) {
      this.say(undefined, errorLine(error));
      reportFailure(error, "The next press still works.");
    }
  }

  /**
   * Adds one line to the toggle's log, after this call returns.
   *
   * @param {number | undefined} toggle - The toggle the line belongs to; undefined for a line that belongs to none.
   * @param {string} message - What to say.
   */
  private say(toggle: number | undefined, message: string): void {
    this.log.write("chat-toggle", toggle === undefined ? message : `#${toggle} ${message}`);
  }

  /**
   * Forgets the chat panes that are gone and shares the pane headers' chat buttons when they changed. While an intent an
   * earlier instance left is undecided or unrepaired, each look with a filled pane list and no toggle running also takes
   * it up.
   *
   * @param {Context} cx - The context the repair's steps run from.
   */
  private watch(cx: Context): void {
    const listed = panes();
    // The pane list is empty while the app restores its tabs after a start; forgetting then would drop every chat pane.
    if (!this.lock.held() && listed.length > 0) this.remember(forgetClosed(this.chats, listed));
    const bound = keys();
    const buttons = paneButtons(listed, this.chats, hasChatAdapter, (label) => tooltipOf(bound, label));
    // Every mod redraws on a shared value's change, so the list is shared only when it differs.
    if (JSON.stringify(shared(PANE_BUTTONS_SHARED) ?? {}) !== JSON.stringify(buttons))
      setShared(PANE_BUTTONS_SHARED, buttons);
    if (this.repairDue && !this.lock.held() && listed.length > 0) this.repairDue = this.repair(listed, cx);
  }

  /**
   * Gives its pane back to a terminal an earlier instance left with neither its pane nor a chat pane, one terminal at a
   * time, so a keep that never lands does not drop the others. The intents that need nothing are cleared at once, that of
   * the repaired terminal when its repair ends.
   *
   * @param {readonly PaneRow[]} listed - Every pane, as listed now.
   * @param {Context} cx - The context the repair's steps run from.
   * @returns {boolean} True while an intent waits or another repair is left, so the pane list is looked at again.
   */
  private repair(listed: readonly PaneRow[], cx: Context): boolean {
    const now = Date.now();
    const asOfNow = (stored: string | null): string => withTimesNotAfter(stored, now, this.countedTimes);
    const { repairs, cleared, waiting } = decideRepair(pendingFromText(asOfNow(localStorage.getItem(PENDING_KEY))), {
      panes: listed,
      chats: this.chats,
      terminals: terminals().map((row) => String(row.address)),
      machines: machines(),
      now,
    });
    const repaired = repairs.map(({ terminal }) => terminal);
    this.storePending((stored) =>
      withoutPending(
        asOfNow(stored),
        cleared.filter((terminal) => !repaired.includes(terminal)),
      ),
    );
    const [next, ...left] = repairs;
    if (next !== undefined) {
      this.say(undefined, repairLine(next.terminal, next.steps));
      this.start(next.steps, cx);
    }
    return waiting.length > 0 || left.length > 0;
  }

  /**
   * Writes to storage. A write that fails never stops the toggle: it is logged, once for each reason.
   *
   * @param {() => void} write - Writes what has to be stored.
   */
  private storing(write: () => void): void {
    try {
      write();
    } catch (error) {
      const line = errorLine(error);
      if (this.storageFailures.has(line)) return;
      this.storageFailures.add(line);
      this.say(undefined, line);
    }
  }

  /**
   * Stores the intents a change leaves, when they differ from the stored ones.
   *
   * @param {(stored: string | null) => string} change - Gives the text to store from the stored one.
   */
  private storePending(change: (stored: string | null) => string): void {
    this.storing(() => {
      const stored = localStorage.getItem(PENDING_KEY);
      const text = change(stored);
      if (text !== (stored ?? "[]")) localStorage.setItem(PENDING_KEY, text);
    });
  }

  /**
   * Runs one step; before a park or a close it stores the intent, so a reload after it still leaves what to repair, and
   * before a keep it marks the intent, so a reload after it does not send the keep again while it may still apply.
   *
   * @param {Step} step - The step to run.
   */
  private command(step: Step): void {
    const now = Date.now();
    const intent = pendingBefore(step, { panes: panes(), chats: this.chats, now });
    if (intent !== undefined) this.storePending((stored) => withPending(stored, intent));
    if (step.command === "terminal.keep") this.storePending((stored) => withKeepSent(stored, step.args.terminal, now));
    run(step.command, step.args);
  }

  /**
   * Turns the focused pane into its chat, or a focused chat pane back into its terminal.
   *
   * @param {Context} cx - The context the steps run from.
   */
  private toggle(cx: Context): void {
    this.start(decide({ focus: focusNow(), panes: panes(), chats: this.chats }), cx);
  }

  /**
   * Turns back the chat pane that stands in for a terminal, whichever pane has the focus: the chat view's Terminal
   * button names its terminal, so the toggle reads no focus. A terminal with no chat pane of this block is left alone.
   *
   * @param {string} terminal - The terminal whose chat pane is turned back.
   * @param {Context} cx - The context the steps run from.
   */
  private turnBack(terminal: string, cx: Context): void {
    this.start(decideBack(terminal, panes(), this.chats), cx);
  }

  /**
   * Runs the steps of one toggle and writes each toggle's start, steps, end and the error it threw to the log. A press
   * while another toggle runs, and a decision with no steps, do nothing; a press while the running toggle has shown no
   * progress for the limit starts anyway and says in the log that the earlier one never finished. The earlier toggle,
   * if it ever ends, leaves the later one's claim as it is.
   *
   * @param {readonly (Step | PendingSwap)[]} steps - The commands the decision gave.
   * @param {Context} cx - The context the steps run from.
   */
  private start(steps: readonly (Step | PendingSwap)[], cx: Context): void {
    const startedAt = Date.now();
    const start = startLine(steps);
    const press = this.lock.claim(steps.length, startedAt);
    if (!press.starts) return;
    const id = press.id;
    if (press.overriddenAfter !== undefined) this.say(id, overrideLine(press.overriddenAfter));
    this.say(id, start);
    cx.spawn(async (cx) => {
      try {
        await this.perform(steps, cx, id);
      } catch (error) {
        this.say(id, errorLine(error));
        reportFailure(error, "The next press still works.");
      } finally {
        this.say(id, endLine(Date.now() - startedAt));
        this.storePending((stored) => withoutPending(stored, terminalsOf(steps)));
        this.lock.release(id);
        cx.notify();
      }
    });
  }

  /**
   * Runs the steps in order, each once the one before shows in the pane list: parking and keeping finish in the
   * background, and a step run before that would act on a pane list that is about to change. A step that never lands
   * stops the rest and is followed by the recovery the decision gives, which tries to give a parked terminal a pane
   * again and is waited on like any step; a warning names the step and says whether the terminal got its pane back. A
   * chat pane that shows only after that is not adopted. A swap whose pane is not listed stops the rest too. After a
   * split the new chat pane gets the focus, after a keep the terminal's pane does, and after a swap the pane it moved,
   * whatever Herdr focused. A keep places the terminal right of the focused pane, so the step before it waits until the
   * focus shows, and a keep that landed beside another pane is put right, or the toggle stops with a warning.
   *
   * @param {readonly (Step | PendingSwap)[]} steps - The commands the decision gave.
   * @param {AsyncContext} cx - The context that waits between looks at the pane list.
   * @param {number} toggle - The toggle's number in the log.
   */
  private async perform(steps: readonly (Step | PendingSwap)[], cx: AsyncContext, toggle: number): Promise<void> {
    const ran: Step[] = [];
    for (const planned of steps) {
      const before = panes();
      const step = resolve(planned, before, this.chats);
      if (step === undefined) {
        const reason = "Herdr did not list the pane to move left.";
        this.say(toggle, stoppedLine(reason));
        notify({ title: "The chat toggle stopped", body: reason, level: "warning" });
        return;
      }
      if (step.command === "terminal.keep") await this.focusShows(ran.at(-1), cx);
      this.command(step);
      if (!(await this.lands(step, before, cx, toggle))) {
        await this.recover(ran, step, cx, toggle);
        return;
      }
      ran.push(step);
      if (!(await this.keepBesideAnchor(step, ran, cx, toggle))) return;
      const after = panes();
      this.remember(remembered(this.chats, step, before, after));
      const focus = focusAfter(step, before, after);
      if (focus !== undefined) run(focus.command, focus.args);
    }
  }

  /**
   * Waits for a focus step to show in the app's focus, for at most a second: a keep places the terminal by focus, so the
   * step before it must have taken. A focus that does not show in time does not stop the toggle, and a step that names
   * its own target has no focus to wait for.
   *
   * @param {Step | undefined} step - The step that ran before the keep; none to wait for when undefined.
   * @param {AsyncContext} cx - The context that waits between looks at the focus.
   */
  private async focusShows(step: Step | undefined, cx: AsyncContext): Promise<void> {
    for (
      let waited = 0;
      step !== undefined && !focusShown(step, focusNow()) && waited < FOCUS_TIMEOUT_MS;
      waited += LAND_POLL_MS
    ) {
      await cx.sleep(LAND_POLL_MS);
    }
  }

  /**
   * Checks that a keep that landed put the terminal right of the pane it was kept beside, and puts it right when it did
   * not: the terminal is parked, the anchor pane focused and the terminal kept again, up to twice. A repair step that
   * never lands gets the recovery any step gets; a keep still misplaced after the repairs stops the toggle with a
   * warning, leaving the terminal where it is.
   *
   * @param {Step} step - The keep that landed.
   * @param {Step[]} ran - The steps that landed before it; the repair steps are added as they land.
   * @param {AsyncContext} cx - The context that waits between looks at the pane list.
   * @param {number} toggle - The toggle's number in the log.
   * @returns {Promise<boolean>} True when the terminal is right of its anchor pane; false when the toggle stopped.
   */
  private async keepBesideAnchor(step: Step, ran: Step[], cx: AsyncContext, toggle: number): Promise<boolean> {
    if (step.command !== "terminal.keep") return true;
    const terminal = step.args.terminal;
    const anchor = anchorOf(ran);
    for (
      let repairs = 0;
      anchor !== undefined && keepPlacement(terminal, anchor, panes()) === "misplaced";
      repairs += 1
    ) {
      const repair = repairKeep(terminal, anchor, repairs);
      if ("warning" in repair) {
        this.say(toggle, stoppedLine(repair.warning));
        notify({ title: "The chat toggle stopped", body: repair.warning, level: "warning" });
        return false;
      }
      for (const again of repair.steps) {
        const prior = panes();
        this.command(again);
        if (!(await this.lands(again, prior, cx, toggle))) {
          await this.recover(ran, again, cx, toggle);
          return false;
        }
        ran.push(again);
        await this.focusShows(again, cx);
      }
    }
    return true;
  }

  /**
   * Runs the recovery for a step that never landed, waits for each of its steps like any other, and shows a warning
   * naming the step and whether the terminal got its pane back.
   *
   * @param {readonly Step[]} ran - The steps that landed before it.
   * @param {Step} failed - The step that never landed.
   * @param {AsyncContext} cx - The context that waits between looks at the pane list.
   * @param {number} toggle - The toggle's number in the log.
   */
  private async recover(ran: readonly Step[], failed: Step, cx: AsyncContext, toggle: number): Promise<void> {
    const undo = recovery(ran, failed);
    let restored = true;
    for (const back of undo) {
      const prior = panes();
      this.command(back);
      restored = (await this.lands(back, prior, cx, toggle)) && restored;
    }
    this.say(toggle, recoveryLine(undo.length, restored));
    const outcome =
      undo.length === 0
        ? ""
        : restored
          ? " Its terminal was put back in the tab."
          : " Its terminal has no pane yet: place it from the sidebar's Unplaced list.";
    notify({
      title: "The chat toggle stopped",
      body: `${failed.command} did not finish within ${LAND_TIMEOUT_MS / 1000} s.${outcome}`,
      level: "warning",
    });
  }

  /**
   * Waits for a step to show in the pane list, and writes to the log how long it took, or that it did not show. Either
   * way the wait is progress of the toggle, so the lock counts its limit from the wait's end.
   *
   * @param {Step} step - The step that ran.
   * @param {readonly PaneRow[]} before - The panes listed before it ran.
   * @param {AsyncContext} cx - The context that waits between looks at the pane list.
   * @param {number} toggle - The toggle's number in the log.
   * @returns {Promise<boolean>} True once it shows; false when it has not after the landing timeout.
   */
  private async lands(step: Step, before: readonly PaneRow[], cx: AsyncContext, toggle: number): Promise<boolean> {
    const began = Date.now();
    for (let waited = 0; !landed(step, before, panes()); waited += LAND_POLL_MS) {
      if (waited >= LAND_TIMEOUT_MS) {
        this.lock.progress(toggle, Date.now());
        this.say(toggle, notLandedLine(step, LAND_TIMEOUT_MS));
        return false;
      }
      await cx.sleep(LAND_POLL_MS);
    }
    this.lock.progress(toggle, Date.now());
    this.say(toggle, landedLine(step, Date.now() - began));
    return true;
  }

  /**
   * Keeps the chat panes, and stores them while the storage holds another text so a restart that keeps their pane ids
   * still knows them: a write that failed is tried again at the next call.
   *
   * @param {ReadonlyMap<string, string>} chats - The chat panes the toggle knows now.
   */
  private remember(chats: ReadonlyMap<string, string>): void {
    const text = chatsToText(chats);
    if (text !== this.storedChats)
      this.storing(() => {
        localStorage.setItem(CHATS_KEY, text);
        this.storedChats = text;
      });
    this.chats = chats;
    // The sidebar lists an agent whose terminal is parked behind its chat pane from these pairs.
    if (JSON.stringify(shared(CHAT_PANES_SHARED) ?? []) !== text) setShared(CHAT_PANES_SHARED, [...chats]);
  }

  /** The block takes no room in the layout and draws nothing: the chat buttons sit in the pane headers. */
  render(): Element {
    return div();
  }
}
