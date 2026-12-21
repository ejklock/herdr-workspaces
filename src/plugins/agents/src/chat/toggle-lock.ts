// The lock one chat toggle holds while its steps run. One toggle at a time keeps two sets of steps from interleaving over
// the same panes, but a toggle whose task stopped without finishing would block every later press. So the lock is held
// by a toggle as long as that toggle makes progress: a press starts over a toggle that has shown none for the limit.
// The holder reads no clock: each call carries the time, so a test runs it over a frozen one.

/** How long a toggle may show no progress before a press starts another one anyway, in milliseconds. */
export const STUCK_TOGGLE_MS = 30_000;

/**
 * What a press does: it starts a toggle with the id the lock gave it, or it does nothing; `overriddenAfter` is how long
 * the earlier toggle had shown no progress when this one starts over it.
 */
export type Press = { starts: false } | { starts: true; id: number; overriddenAfter?: number };

/** The toggle that holds the lock and the time of its last progress, in milliseconds on one clock. */
type Holder = { id: number; progressAt: number };

/** The lock of the chat toggle: at most one holder, replaced only when it has shown no progress for the limit. */
export class ToggleLock {
  private holder: Holder | undefined;
  /** How many claims were given, so no id is given twice. */
  private claims = 0;

  /**
   * Decides whether a press starts a toggle, and takes the lock for the toggle that starts.
   *
   * @param {number} steps - How many steps the press's decision has.
   * @param {number} now - The time now, in milliseconds.
   * @returns {Press} Nothing starts for a decision with no steps, and for a holder that showed progress less than the limit ago. A clock earlier than the holder's last progress counts as the holder's progress at that clock, so that press is refused and the limit is counted from there. Otherwise a toggle starts with a new id, and over the holder when there is one.
   */
  claim(steps: number, now: number): Press {
    if (steps === 0) return { starts: false };
    const held = this.holder;
    if (held === undefined) return { starts: true, id: this.take(now) };
    if (now < held.progressAt) held.progressAt = now;
    const idle = now - held.progressAt;
    if (idle < STUCK_TOGGLE_MS) return { starts: false };
    return { starts: true, id: this.take(now), overriddenAfter: idle };
  }

  /**
   * Tells the lock that a toggle made progress: a step landed or failed. A toggle that was started over changes nothing.
   *
   * @param {number} id - The toggle that made it.
   * @param {number} now - The time now, in milliseconds.
   */
  progress(id: number, now: number): void {
    if (this.holder?.id === id) this.holder.progressAt = now;
  }

  /**
   * Frees the lock when the toggle still holds it; a toggle that was started over leaves the later one's claim as it is.
   *
   * @param {number} id - The toggle that ended.
   */
  release(id: number): void {
    if (this.holder?.id === id) this.holder = undefined;
  }

  /**
   * Whether a toggle holds the lock.
   *
   * @returns {boolean} True while a toggle holds it.
   */
  held(): boolean {
    return this.holder !== undefined;
  }

  /**
   * Gives the lock to a new toggle.
   *
   * @param {number} now - When it starts, in milliseconds.
   * @returns {number} Its id.
   */
  private take(now: number): number {
    this.claims += 1;
    this.holder = { id: this.claims, progressAt: now };
    return this.claims;
  }
}
