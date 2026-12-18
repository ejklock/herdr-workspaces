/**
 * Tells which turns of a conversation have just arrived while it is shown, so the view draws them at their start and
 * then moves them to their place: the turns a conversation opens with, the turns an earlier page puts in front and a
 * conversation that a reset or another session replaces all appear at once, never as arrivals.
 */
export class Arrivals {
  private seen = new Set<string>();
  private pending = new Set<string>();
  private epoch: number | undefined;

  /**
   * @param {readonly string[]} ids - The ids of the conversation's turns now.
   * @param {number} epoch - The session's epoch: it changes whenever the turns are not simply the old ones plus new ones.
   * @returns {ReadonlySet<string>} The turns that arrived and whose entrance has not started: the same ids until `start`.
   */
  observe(ids: readonly string[], epoch: number): ReadonlySet<string> {
    if (epoch !== this.epoch) {
      this.epoch = epoch;
      this.seen = new Set(ids);
      this.pending = new Set();
      return this.pending;
    }
    for (const id of ids) {
      if (this.seen.has(id)) continue;
      this.seen.add(id);
      this.pending.add(id);
    }
    return this.pending;
  }

  /** The turns that arrived and whose entrance has not started, as the last `observe` left them. */
  get entering(): ReadonlySet<string> {
    return this.pending;
  }

  /** Marks the entrance of every turn that arrived as started: they are drawn at their place from the next frame on. */
  start(): void {
    this.pending = new Set();
  }
}
