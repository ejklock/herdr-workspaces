// The lock one chat toggle holds while its steps run. One toggle at a time keeps two sets of steps from interleaving over
// the same panes, but a toggle whose task stopped without finishing would block every later press. So the lock is held
// by a toggle as long as that toggle makes progress: a press starts over a toggle that has shown none for the limit.
// The lock is a value and reads no clock: each call takes the lock and the time and gives the next lock.

/** How long a toggle may show no progress before a press starts another one anyway, in milliseconds. */
export const STUCK_TOGGLE_MS = 30_000;

/**
 * What a press does: it starts a toggle with the id the lock gave it, or it does nothing; `overriddenAfter` is how long
 * the earlier toggle had shown no progress when this one starts over it.
 */
export type Press = { starts: false } | { starts: true; id: number; overriddenAfter?: number };

/** The toggle that holds the lock and the time of its last progress, in milliseconds on one clock. */
type Holder = { readonly id: number; readonly progressAt: number };

/** The lock: at most one holder, and how many claims were given, so no id is given twice. */
export type ToggleLock = { readonly claims: number; readonly holder: Holder | undefined };

/** The lock no toggle has claimed yet. */
export const FREE_LOCK: ToggleLock = { claims: 0, holder: undefined };

/** The lock given to a new toggle that starts at `now`; its id is the number of claims given. */
const taken = ({ claims }: ToggleLock, now: number): ToggleLock => ({
  claims: claims + 1,
  holder: { id: claims + 1, progressAt: now },
});

/**
 * Decides whether a press starts a toggle, and gives the lock to the toggle that starts.
 *
 * @param {ToggleLock} lock - The lock as the press finds it.
 * @param {number} steps - How many steps the press's decision has.
 * @param {number} now - The time now, in milliseconds.
 * @returns {readonly [ToggleLock, Press]} The lock after the press, and what the press does. Nothing starts for a decision with no steps, and for a holder that showed progress less than the limit ago. A clock earlier than the holder's last progress counts as the holder's progress at that clock, so that press is refused and the limit is counted from there. Otherwise a toggle starts with a new id, and over the holder when there is one. A press that changes nothing gives the same lock.
 */
export function claim(lock: ToggleLock, steps: number, now: number): readonly [ToggleLock, Press] {
  if (steps === 0) return [lock, { starts: false }];
  const next = taken(lock, now);
  const started = { starts: true, id: next.claims } as const;
  const { holder } = lock;
  if (holder === undefined) return [next, started];
  if (now < holder.progressAt) return [progressed(lock, holder.id, now), { starts: false }];
  const idle = now - holder.progressAt;
  return idle < STUCK_TOGGLE_MS ? [lock, { starts: false }] : [next, { ...started, overriddenAfter: idle }];
}

/**
 * The lock after a toggle made progress: a step landed or failed.
 *
 * @param {ToggleLock} lock - The lock before it.
 * @param {number} id - The toggle that made it.
 * @param {number} now - The time now, in milliseconds.
 * @returns {ToggleLock} The next lock; the same one for a toggle that was started over.
 */
export const progressed = (lock: ToggleLock, id: number, now: number): ToggleLock =>
  lock.holder?.id === id ? { ...lock, holder: { id, progressAt: now } } : lock;

/**
 * The lock after a toggle ended.
 *
 * @param {ToggleLock} lock - The lock before it.
 * @param {number} id - The toggle that ended.
 * @returns {ToggleLock} The freed lock; the same one for a toggle that was started over, which leaves the later one's claim.
 */
export const released = (lock: ToggleLock, id: number): ToggleLock =>
  lock.holder?.id === id ? { ...lock, holder: undefined } : lock;

/**
 * Whether a toggle holds the lock.
 *
 * @param {ToggleLock} lock - The lock.
 * @returns {boolean} True while a toggle holds it.
 */
export const isHeld = (lock: ToggleLock): boolean => lock.holder !== undefined;
