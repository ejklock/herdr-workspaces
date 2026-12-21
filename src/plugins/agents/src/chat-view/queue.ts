// The messages the chat holds for each terminal until the agent's turn ends: an ordered list per terminal, oldest first,
// kept in memory. It imports nothing from Herdr or gpui, so the composer drives it and its tests need no fake.
import type { Attachment } from "./attachments.ts";

/** What is typed and attached for a message that waits. */
export type QueuedInput = { text: string; files: readonly Attachment[] };

/** A message that waits for the turn to end; its id is its own, and a later message has a larger one. */
export type QueuedMessage = QueuedInput & { id: number };

/** The messages of every terminal that have not landed yet (waiting, or being sent), each terminal's in the order they were added. */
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
   * The oldest message of the terminal's queue, which stays in it: a message leaves only when it was sent and landed, or was dropped or edited.
   *
   * @param {string} terminal - The terminal's address.
   * @returns {QueuedMessage | undefined} The message; undefined when nothing waits.
   */
  first(terminal: string): QueuedMessage | undefined {
    return this.list(terminal)[0];
  }

  /**
   * Takes one message out of the terminal's queue once it landed, or to drop it or edit it; the others keep their order.
   *
   * @param {string} terminal - The terminal's address.
   * @param {number} id - The message's id.
   * @returns {QueuedMessage | undefined} The message, which no longer waits; undefined when the terminal's queue holds none with that id.
   */
  take(terminal: string, id: number): QueuedMessage | undefined {
    const list = this.list(terminal);
    const message = list.find((candidate) => candidate.id === id);
    if (message !== undefined)
      this.lists.set(
        terminal,
        list.filter((candidate) => candidate !== message),
      );
    return message;
  }

  /**
   * Drops the queues of the terminals that no longer exist. An empty set drops nothing: it says the app listed no
   * terminal, which is not a sign that every one of them closed.
   *
   * @param {ReadonlySet<string>} open - The addresses of every terminal that exists.
   */
  forgetClosed(open: ReadonlySet<string>): void {
    if (open.size === 0) return;
    for (const terminal of this.lists.keys()) if (!open.has(terminal)) this.lists.delete(terminal);
  }
}
