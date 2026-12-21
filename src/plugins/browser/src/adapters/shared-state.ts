// The values the copies of the browser pane share through Herdr's shared state. A copy's `localStorage` is not visible to the
// other copies, so who holds which pane, when each copy last stamped itself and each copy's job record live here.
import {
  claimsEqual,
  parseClaims,
  parseJobRecords,
  parseStamps,
  releaseClaim,
  withEntry,
  withoutEntry,
} from "#pane/claims.ts";

/** Which copy holds each pane, by pane. */
const CLAIMS_KEY = "browser.claims";

/** When each copy last stamped itself, by token. */
const STAMPS_KEY = "browser.seen";

/** The job record of each copy's browser, by token. */
const JOBS_KEY = "browser.jobs";

/** Reads and writes one value of Herdr's shared state by key. */
export type SharedPort = {
  readonly get: (key: string) => unknown;
  readonly set: (key: string, value: unknown) => void;
};

/** What the copies of the pane share through Herdr, read and written as the validated maps the pane's rules take. */
export class SharedState {
  private readonly port: SharedPort;

  /**
   * @param {SharedPort} port - Herdr's shared state.
   */
  constructor(port: SharedPort) {
    this.port = port;
  }

  /** Which copy holds each pane, by pane. */
  claims(): Record<string, string> {
    return parseClaims(this.port.get(CLAIMS_KEY));
  }

  /** When each copy last stamped itself, in epoch milliseconds, by token. */
  stamps(): Record<string, number> {
    return parseStamps(this.port.get(STAMPS_KEY));
  }

  /** The job record of each copy's browser, by token. */
  jobs(): Record<string, string> {
    return parseJobRecords(this.port.get(JOBS_KEY));
  }

  /**
   * Replaces the claims.
   *
   * @param {Readonly<Record<string, string>>} claims - Which copy holds each pane, by pane.
   */
  writeClaims(claims: Readonly<Record<string, string>>): void {
    this.port.set(CLAIMS_KEY, claims);
  }

  /**
   * Stamps a copy, leaving every other copy's stamp as it is; the stamps are read again just before the write.
   *
   * @param {string} token - The copy.
   * @param {number} now - Epoch milliseconds.
   */
  writeStamp(token: string, now: number): void {
    this.port.set(STAMPS_KEY, withEntry(this.stamps(), token, now));
  }

  /**
   * Removes a copy's stamp when it has one.
   *
   * @param {string} token - The copy.
   */
  removeStamp(token: string): void {
    const stamps = this.stamps();
    if (Object.hasOwn(stamps, token)) this.port.set(STAMPS_KEY, withoutEntry(stamps, token));
  }

  /**
   * Keeps a copy's job record, or removes it.
   *
   * @param {string} token - The copy.
   * @param {string | undefined} stored - The serialized job; none removes the record.
   */
  storeJob(token: string, stored: string | undefined): void {
    const jobs = this.jobs();
    this.port.set(JOBS_KEY, stored === undefined ? withoutEntry(jobs, token) : withEntry(jobs, token, stored));
  }

  /**
   * Gives up every pane a copy holds, leaving the other copies' claims as they are.
   *
   * @param {string} token - The copy.
   */
  releaseClaim(token: string): void {
    const current = this.claims();
    const next = releaseClaim(current, token);
    if (!claimsEqual(current, next)) this.port.set(CLAIMS_KEY, next);
  }
}
