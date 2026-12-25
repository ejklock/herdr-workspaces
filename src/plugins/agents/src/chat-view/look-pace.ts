// When a chat on screen whose state is settled looks at the app in full: a cheap glance is taken at each tick, and the full
// look and the update it runs are made only for a glance that moved, and now and then. Pure: it imports no Herdr and no kit.

/**
 * What a glance reads, in a fixed order, each compared by identity: that the chat was drawn, the focus, which the keyboard
 * follows, and what moves with no draw, the caret and the scroll area. The draws stand for the agents, the terminals, the
 * panes and the window: Herdr draws a mod again when one that the mod ever read changes, whether a draw or a tick read it
 * (read in the source of Herdr 0.1.21, `LiveReads`). What a glance leaves out, as the values the copies share, waits for the
 * next full look, `SETTLED_LOOK_MS` away at most.
 */
export type Glance = readonly unknown[];

/**
 * The longest a settled chat goes without a full look. It is less than the second without a look after which the other
 * copies take the pane's claim for one of a copy that is gone.
 */
export const SETTLED_LOOK_MS = 500;

/** Says at each tick whether the full look is due. */
export class LookPace {
  private last: Glance | undefined;
  private lookedAt = 0;
  private again = false;

  /**
   * @param {Glance} glance - What this tick's glance read.
   * @param {number} now - The time, in milliseconds since the epoch.
   * @returns {boolean} True for the first glance, for one that moved and for the one after it, since some steps compare a
   *   look with the one before, and once `SETTLED_LOOK_MS` passed since the last full look, or the clock was set back.
   */
  due(glance: Glance, now: number): boolean {
    const { last } = this;
    const moved = last === undefined || glance.some((value, at) => !Object.is(value, last[at]));
    const waited = now - this.lookedAt;
    const due = moved || this.again || waited >= SETTLED_LOOK_MS || waited < 0;
    this.last = glance;
    this.again = moved;
    if (due) this.lookedAt = now;
    return due;
  }
}
