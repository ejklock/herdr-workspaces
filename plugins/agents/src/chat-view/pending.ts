// The messages a person has just sent from the input card, shown at the end of the conversation until the transcript
// holds them. The transcript's person items are the only record of what the agent received, so the pending messages are
// matched to it by the ids of its person items, never by text (the sent text gains file paths) or by clock (the agent
// may run on another machine).
import type { Turn } from "../port/conversation.ts";

/** How long a pending message is kept when the transcript never shows it, by the local clock. */
const EXPIRY_MS = 30_000;

/** What the person sent: the text as typed, the names of the files that went with it, and when. */
export type PendingMessage = {
  text: string;
  files: readonly string[];
  /** When the message was sent, by the local clock, in milliseconds. */
  at: number;
};

/**
 * The ids of the conversation's person items. Loading earlier turns puts older ones in front and leaves the rest as they were.
 *
 * @param {readonly Turn[]} turns - The conversation's turns, oldest first.
 * @returns {string[]} The id of the person item of each turn that has one, oldest first.
 */
export function personIds(turns: readonly Turn[]): string[] {
  const ids: string[] = [];
  for (const turn of turns) {
    const first = turn.items[0];
    if (first?.kind === "person") ids.push(first.id);
  }
  return ids;
}

/**
 * The id of the conversation's newest person item.
 *
 * @param {readonly Turn[]} turns - The conversation's turns, oldest first.
 * @returns {string | undefined} The id of the person item of the last turn that has one; undefined when none has.
 */
export function newestPersonId(turns: readonly Turn[]): string | undefined {
  return personIds(turns).at(-1);
}

/** The messages one terminal waits for, oldest first, and the newest person item the conversation held at the first of them. */
type Waiting = { after: string | undefined; messages: PendingMessage[] };

/** The pending messages of each terminal, in the order sent. */
export class PendingMessages {
  private readonly waiting = new Map<string, Waiting>();

  /**
   * Adds a message just sent to the terminal after those still pending.
   *
   * @param {string} terminal - The terminal's address.
   * @param {PendingMessage} message - What was sent.
   * @param {string | undefined} newest - The id of the conversation's newest person item when it was sent; undefined when it held none.
   */
  record(terminal: string, message: PendingMessage, newest: string | undefined): void {
    const waiting = this.waiting.get(terminal);
    if (waiting === undefined || waiting.messages.every(kept => message.at - kept.at >= EXPIRY_MS)) {
      this.waiting.set(terminal, { after: newest, messages: [message] });
      return;
    }
    waiting.messages.push(message);
  }

  /**
   * The messages to draw at the end of the terminal's conversation, oldest first. Each person item newer than the one
   * held at the first pending message is taken to be the oldest message that is still pending, so that message is
   * dropped; a message typed in the terminal is taken for one too, which is the closest the transcript allows. A message
   * that is dropped, or 30 s old, is forgotten and never comes back. When the conversation no longer holds the item the
   * first message was sent after, it is another conversation (`/clear`, a new session) and every message is dropped.
   *
   * @param {string} terminal - The terminal's address.
   * @param {readonly string[]} ids - The ids of the conversation's person items now, oldest first.
   * @param {number} now - The local time, in milliseconds.
   * @returns {PendingMessage[]} The messages; none when there is nothing to draw.
   */
  current(terminal: string, ids: readonly string[], now: number): PendingMessage[] {
    const waiting = this.waiting.get(terminal);
    if (waiting === undefined) return [];
    const at = waiting.after === undefined ? -1 : ids.lastIndexOf(waiting.after);
    const landed = waiting.after !== undefined && at < 0 ? waiting.messages.length : ids.length - 1 - at;
    if (landed >= waiting.messages.length) {
      this.waiting.delete(terminal);
      return [];
    }
    if (landed > 0) {
      waiting.messages.splice(0, landed);
      waiting.after = ids[at + landed];
    }
    const alive = waiting.messages.filter(message => now - message.at < EXPIRY_MS);
    if (alive.length === 0) this.waiting.delete(terminal);
    return alive;
  }

  /** @param {ReadonlySet<string>} open - The addresses of every terminal that exists; the others' messages are dropped. */
  forgetClosed(open: ReadonlySet<string>): void {
    for (const terminal of this.waiting.keys()) if (!open.has(terminal)) this.waiting.delete(terminal);
  }
}
