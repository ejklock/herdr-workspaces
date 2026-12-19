// The messages the chat holds for each terminal until the agent's turn ends: an ordered list per terminal, oldest first,
// kept in memory. It imports nothing from Herdr or gpui, so the composer drives it and its tests need no fake.
import type { Attachment } from "./attachments.ts";

/** What is typed and attached for a message that waits. */
export type QueuedInput = { text: string; files: readonly Attachment[] };

/** A message that waits for the turn to end; its id is its own, and a later message has a larger one. */
export type QueuedMessage = QueuedInput & { id: number };

/** The waiting messages of every terminal, each terminal's in the order they were added. */
export class MessageQueue {
  private readonly lists = new Map<string, QueuedMessage[]>();
  private lastId = 0;

  /**
   * Puts a message at the end of the terminal's queue.
   *
   * @param {string} terminal - The terminal's address.
   * @param {QueuedInput} message - The text and the files that go with it.
   * @returns {QueuedMessage} The message as kept, with its id.
   */
  add(terminal: string, message: QueuedInput): QueuedMessage {
    this.lastId += 1;
    const queued = { id: this.lastId, text: message.text, files: message.files };
    this.lists.set(terminal, [...this.list(terminal), queued]);
    return queued;
  }

  /**
   * @param {string} terminal - The terminal's address.
   * @returns {readonly QueuedMessage[]} The terminal's waiting messages, oldest first; none when nothing waits.
   */
  list(terminal: string): readonly QueuedMessage[] {
    return this.lists.get(terminal) ?? [];
  }

  /** @returns {boolean} Whether any terminal has a message waiting. */
  waiting(): boolean {
    for (const list of this.lists.values()) if (list.length > 0) return true;
    return false;
  }

  /**
   * Takes the oldest message out of the terminal's queue.
   *
   * @param {string} terminal - The terminal's address.
   * @returns {QueuedMessage | undefined} The message, which no longer waits; undefined when nothing waits.
   */
  takeNext(terminal: string): QueuedMessage | undefined {
    const [next, ...rest] = this.list(terminal);
    if (next !== undefined) this.lists.set(terminal, rest);
    return next;
  }

  /**
   * Takes one message out of the terminal's queue, whether to drop it, to edit it or to send it at once; the others keep their order.
   *
   * @param {string} terminal - The terminal's address.
   * @param {number} id - The message's id.
   * @returns {QueuedMessage | undefined} The message, which no longer waits; undefined when the terminal's queue holds none with that id.
   */
  take(terminal: string, id: number): QueuedMessage | undefined {
    const list = this.list(terminal);
    const message = list.find(candidate => candidate.id === id);
    if (message !== undefined) this.lists.set(terminal, list.filter(candidate => candidate !== message));
    return message;
  }

  /**
   * Puts a message that was taken out and not delivered back in its place: ahead of every message added after it.
   *
   * @param {string} terminal - The terminal's address.
   * @param {QueuedMessage} message - The message, as `add` or a take gave it.
   */
  restore(terminal: string, message: QueuedMessage): void {
    const list = this.list(terminal);
    const after = list.findIndex(candidate => candidate.id > message.id);
    const at = after === -1 ? list.length : after;
    this.lists.set(terminal, [...list.slice(0, at), message, ...list.slice(at)]);
  }

  /**
   * Drops the queues of the terminals that no longer exist.
   *
   * @param {ReadonlySet<string>} open - The addresses of every terminal that exists.
   */
  forgetClosed(open: ReadonlySet<string>): void {
    for (const terminal of this.lists.keys()) if (!open.has(terminal)) this.lists.delete(terminal);
  }
}
