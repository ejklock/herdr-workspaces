// The account's rate limits, read once for every watch of the account: the watches of terminals on one machine under
// one config root share what was last read, why it may be old, and when it may be read again, so moving between
// terminals, or showing several, starts no more `claude` than one watch does, and no watch waits longer than one does.
import { projectsRootOf, type LimitWindow } from "@herdr-ade/agent-port";
import type { LimitsReading, LimitsTarget } from "@herdr-ade/agent-claude-code";

/** How long the limits go without a read after one was answered: the account's windows move slowly. */
const LIMITS_EVERY_MS = 180_000;

/** How long the limits go without a read after one failed. */
const LIMITS_RETRY_MS = 300_000;

/** How early a reader may come and still read anew: a timer may end a little before the time it was set for. */
const EARLY_WAKE_MS = 100;

/** Why an account has no windows to show, as a bar may say it. */
const UNAVAILABLE_NOTES: Readonly<Record<Extract<LimitsReading, { kind: "unavailable" }>["reason"], string>> = {
  "no-plan-limits": "The account has no plan limits",
  "program-too-old": "This claude is too old to tell its limits",
  "program-missing": "No claude was found to ask for the limits",
};

/**
 * What a watch shows of the account's limits: the windows last read, why they are not the account's now (a failed
 * read, whose windows are those read before it, or an account with none to show), and when they may be read again.
 */
export type AccountLimits = { windows: readonly LimitWindow[]; note: string | null; nextAt: number };

/** One account's limits and the ask on its way, if any. */
type Entry = { limits: AccountLimits | undefined; asking: Promise<AccountLimits> | undefined };

/** The account a target runs under: its machine and the projects root of its transcript, which tells the config root. */
const accountOf = (target: LimitsTarget): string =>
  JSON.stringify([target.on, target.transcript === undefined ? null : (projectsRootOf(target.transcript) ?? null)]);

/**
 * What a reading makes of the limits shown before it: a failure keeps their windows; an account with no windows to
 * show drops them and says why; windows, even none, replace them.
 */
function limitsAfter(reading: LimitsReading, before: AccountLimits | undefined, now: number): AccountLimits {
  if (reading.kind === "failed")
    return { windows: before?.windows ?? [], note: reading.message, nextAt: now + LIMITS_RETRY_MS };
  const nextAt = now + LIMITS_EVERY_MS;
  return reading.kind === "unavailable"
    ? { windows: [], note: UNAVAILABLE_NOTES[reading.reason], nextAt }
    : { windows: reading.windows, note: null, nextAt };
}

/** The limits read shared by the watches of one account. */
export class SharedLimits {
  private readonly ask: (target: LimitsTarget) => Promise<LimitsReading>;
  private readonly now: () => number;
  private readonly entries = new Map<string, Entry>();

  /**
   * @param {(target: LimitsTarget) => Promise<LimitsReading>} ask - Asks the agent's own program; never rejects.
   * @param {() => number} now - The time in milliseconds.
   */
  constructor(ask: (target: LimitsTarget) => Promise<LimitsReading>, now: () => number) {
    this.ask = ask;
    this.now = now;
  }

  /**
   * The account's limits: those last read until their time to read again (3 minutes after an answer, 5 after a
   * failure, a reader up to 100 ms early counting as on time), the ask on its way when there is one, else a new ask of
   * this target's program.
   *
   * @param {LimitsTarget} target - The terminal's agent, which tells the machine and the config root.
   * @returns {Promise<AccountLimits>} The limits to show and when to read again; never rejects.
   */
  read(target: LimitsTarget): Promise<AccountLimits> {
    const key = accountOf(target);
    const entry = this.entries.get(key) ?? { limits: undefined, asking: undefined };
    this.entries.set(key, entry);
    if (entry.asking !== undefined) return entry.asking;
    if (entry.limits !== undefined && this.now() + EARLY_WAKE_MS < entry.limits.nextAt)
      return Promise.resolve(entry.limits);
    entry.asking = this.ask(target).then((reading) => {
      entry.limits = limitsAfter(reading, entry.limits, this.now());
      entry.asking = undefined;
      return entry.limits;
    });
    return entry.asking;
  }
}
