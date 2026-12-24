// A tool call beside its result, read once. A conversation is drawn anew at every line that changes it, and reading a
// call (its output's lines, its diff) costs in proportion to its output, so what was read is kept with the call.
import type { ToolCallItem } from "./conversation.ts";

/** The calls of a conversation with their results, each read again only when another result answers it. */
export class AnsweredCalls<Answer extends object> {
  private readonly read: (call: ToolCallItem, answer: Answer) => ToolCallItem;
  private readonly held = new WeakMap<ToolCallItem, { answer: Answer; item: ToolCallItem }>();

  /** @param {(call: ToolCallItem, answer: Answer) => ToolCallItem} read - Reads a call from what answered it. */
  constructor(read: (call: ToolCallItem, answer: Answer) => ToolCallItem) {
    this.read = read;
  }

  /**
   * @param {ToolCallItem} call - The call as its line wrote it, the same object at each draw.
   * @param {Answer} answer - What answered it, the same object at each draw.
   * @returns {ToolCallItem} The call with its result; the same object while the answer is the same.
   */
  of(call: ToolCallItem, answer: Answer): ToolCallItem {
    const held = this.held.get(call);
    if (held?.answer === answer) return held.item;
    const item = this.read(call, answer);
    this.held.set(call, { answer, item });
    return item;
  }
}
