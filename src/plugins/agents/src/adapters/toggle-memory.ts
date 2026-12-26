// What the chat toggle keeps outside its state: the chat panes it opened and the intents it stored, in the mod's storage,
// which survives a mods reload, and the chat panes shared with the other mods. Each is written the moment it changes, so a
// reload at any step finds what it needs to repair. A write that fails never stops the toggle. It imports nothing from
// Herdr or the kit.
import { CHAT_PANES_SHARED, parseChatPanePairs } from "@herdr-ade/kernel";
import { chatsFromText, chatsToText, type PaneRow, type Step } from "#chat/pane-swap.ts";
import {
  pendingBefore,
  pendingFromText,
  withKeepSent,
  withoutPending,
  withPending,
  withTimesNotAfter,
  type PendingToggle,
} from "#chat/toggle-intent.ts";
import { errorLine } from "#chat/toggle-log.ts";

/** The storage key of the chat panes the toggle opened. */
const CHATS_KEY = "chat-panes";
/** The storage key of the intents: the terminals a toggle took a pane from and has not ended for. */
const PENDING_KEY = "chat-pending";

/** What the memory is kept in. */
export type MemoryHost = {
  /** The mod's storage; a write may throw. */
  readonly storage: { getItem(key: string): string | null; setItem(key: string, value: string): void };
  readonly shared: (key: string) => unknown;
  readonly setShared: (key: string, value: unknown) => void;
  /** Adds one line to the toggle's log. */
  readonly say: (line: string) => void;
};

/** The chat panes and the intents of one instance of the block. */
export class ToggleMemory {
  private readonly host: MemoryHost;
  /** Each chat pane a toggle opened, in this window or in the one that opened it, with the terminal it stands in for. */
  private known: ReadonlyMap<string, string>;
  /** The text of the chat panes the storage holds: it stays behind `known` while the storage refuses a write. */
  private stored: string;
  /** The lines of the failures already logged: what keeps failing is told once for each reason. */
  private readonly told = new Set<string>();
  /** The terminals whose intent is left to the next instance of the block. */
  private readonly left = new Set<string>();
  /** What each intent time found ahead of the clock is counted as, held here since the storage may refuse to hold it. */
  private readonly countedTimes = new Map<number, number>();

  /** @param {MemoryHost} host - The storage, the shared values and the log. */
  constructor(host: MemoryHost) {
    this.host = host;
    this.stored = host.storage.getItem(CHATS_KEY) ?? "[]";
    // A window opened from another starts with the chats that one knew, which its own storage does not hold.
    this.known = new Map([...parseChatPanePairs(host.shared(CHAT_PANES_SHARED)), ...chatsFromText(this.stored)]);
  }

  /** @returns {ReadonlyMap<string, string>} Each chat pane the toggle opened, with the terminal it stands in for. */
  chats(): ReadonlyMap<string, string> {
    return this.known;
  }

  /** @returns {boolean} True while the storage or the shared value holds other chat panes than the ones known. */
  unsaved(): boolean {
    const text = chatsToText(this.known);
    return text !== this.stored || this.sharedText() !== text;
  }

  /**
   * Keeps the chat panes, and stores them while the storage holds another text so a restart that keeps their pane ids
   * still knows them: a write that failed is tried again at the next call. The sidebar lists an agent whose terminal is
   * parked behind its chat pane from the pairs shared.
   *
   * @param {ReadonlyMap<string, string>} chats - The chat panes the toggle knows now.
   */
  remember(chats: ReadonlyMap<string, string>): void {
    const text = chatsToText(chats);
    if (text !== this.stored)
      this.storing(() => {
        this.host.storage.setItem(CHATS_KEY, text);
        this.stored = text;
      });
    this.known = chats;
    if (this.sharedText() !== text) this.host.setShared(CHAT_PANES_SHARED, [...chats]);
  }

  /**
   * Forgets chat panes, and writes the ones left where they are not written yet.
   *
   * @param {readonly string[]} panes - The ids of the panes that are gone.
   */
  forget(panes: readonly string[]): void {
    this.remember(new Map([...this.known].filter(([pane]) => !panes.includes(pane))));
  }

  /**
   * Keeps chat panes found again, beside the ones known.
   *
   * @param {readonly (readonly [string, string])[]} pairs - Each chat pane with the terminal it stands in for.
   */
  link(pairs: readonly (readonly [string, string])[]): void {
    this.remember(new Map([...this.known, ...pairs]));
  }

  /**
   * The intents stored, but for those left to the next instance, each time ahead of the clock counted as the time it was
   * first found so.
   *
   * @param {number} now - The time now, in milliseconds.
   * @returns {readonly PendingToggle[]} The intents.
   */
  pending(now: number): readonly PendingToggle[] {
    return pendingFromText(this.asOf(now, this.host.storage.getItem(PENDING_KEY))).filter(
      ({ terminal }) => !this.left.has(terminal),
    );
  }

  /**
   * Drops the intents that need nothing more and stores the times of the others as they are counted. An intent stored
   * since for the same terminal stays.
   *
   * @param {readonly PendingToggle[]} done - The intents, as `pending` gave them.
   * @param {number} now - The time now, in milliseconds.
   */
  settle(done: readonly PendingToggle[], now: number): void {
    this.storePending((stored) => {
      const text = this.asOf(now, stored);
      const same = pendingFromText(text).filter(({ terminal, at }) =>
        done.some((intent) => intent.terminal === terminal && intent.at === at),
      );
      return withoutPending(
        text,
        same.map(({ terminal }) => terminal),
      );
    });
  }

  /**
   * Stores what a reload right after a step needs: the intent before a park or a close, and before a keep that it is
   * sent, so the next instance does not send it again while it may still apply.
   *
   * @param {Step} step - The step about to run.
   * @param {readonly PaneRow[]} panes - Every pane, as listed now.
   * @param {number} now - The time now, in milliseconds.
   */
  beforeStep(step: Step, panes: readonly PaneRow[], now: number): void {
    const intent = pendingBefore(step, { panes, chats: this.known, now });
    if (intent !== undefined) {
      this.left.delete(intent.terminal);
      this.storePending((stored) => withPending(stored, intent));
    }
    if (step.command === "terminal.keep") this.storePending((stored) => withKeepSent(stored, step.args.terminal, now));
  }

  /**
   * The terminals whose intent is left to the next instance and that have a pane again, so that the intent is over: kept, it
   * would undo a park the person makes later.
   *
   * @param {readonly PaneRow[]} panes - Every pane, as listed now.
   * @returns {readonly string[]} The terminals.
   */
  leftPlaced(panes: readonly PaneRow[]): readonly string[] {
    return [...this.left].filter((terminal) => panes.some((row) => row.terminal === terminal));
  }

  /**
   * Drops the intents of some terminals: those of a toggle that ended, or those that are over.
   *
   * @param {readonly string[]} terminals - The terminals.
   */
  dropIntents(terminals: readonly string[]): void {
    for (const terminal of terminals) this.left.delete(terminal);
    this.storePending((stored) => withoutPending(stored, terminals));
  }

  /**
   * Leaves the intents of some terminals stored for the next instance of the block, and gives them no more in this one,
   * until a toggle stores a new one.
   *
   * @param {readonly string[]} terminals - The terminals.
   */
  leaveIntents(terminals: readonly string[]): void {
    for (const terminal of terminals) this.left.add(terminal);
  }

  /**
   * Logs a failure, once for each reason.
   *
   * @param {unknown} error - What was thrown.
   */
  failed(error: unknown): void {
    const line = errorLine(error);
    if (this.told.has(line)) return;
    this.told.add(line);
    this.host.say(line);
  }

  private sharedText(): string {
    return JSON.stringify(this.host.shared(CHAT_PANES_SHARED) ?? []);
  }

  private asOf(now: number, stored: string | null): string {
    return withTimesNotAfter(stored, now, this.countedTimes);
  }

  /** Writes to storage; a write that fails is logged and stops nothing. */
  private storing(write: () => void): void {
    try {
      write();
    } catch (error) {
      this.failed(error);
    }
  }

  /** Stores the intents a change of the stored text leaves, when they differ from the stored ones. */
  private storePending(change: (stored: string | null) => string): void {
    this.storing(() => {
      const stored = this.host.storage.getItem(PENDING_KEY);
      const text = change(stored);
      if (text !== (stored ?? "[]")) this.host.storage.setItem(PENDING_KEY, text);
    });
  }
}
