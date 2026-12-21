// Publishes the usage of the terminals a consumer wants: one watch per wanted terminal, started when it is first
// wanted and closed when it is not, each handing over the snapshot it computes, and one shared key holding them all.
import { BY_TERMINAL_KEY, WANT_KEY, isName, nameOf, type UsageSnapshot } from "@herdr-ade/agent-port";

/**
 * A terminal whose usage a consumer shows: Herdr's terminal id, the machine it runs on (null for this computer) and
 * the key of its program in Herdr's program table, which picks the agent whose usage is read.
 */
export type UsageTarget = { terminal: string; machine: string | null; program: string };

/** What a started watch of one terminal gives back: the way to end it. */
export type UsageWatch = { close(): void };

/**
 * Starts the watch of one terminal, which calls `publish` with its snapshot each time that changes.
 *
 * @returns {UsageWatch | undefined} The running watch; undefined for a program whose usage is not computed.
 */
export type StartWatch = (target: UsageTarget, publish: (snapshot: UsageSnapshot) => void) => UsageWatch | undefined;

/** The machine an entry names: null for this computer when it names none; undefined when what it names is not a name. */
const machineOf = (value: unknown): string | null | undefined =>
  value === undefined || value === null ? null : nameOf(value);

function targetOf(entry: unknown): UsageTarget | undefined {
  if (typeof entry !== "object" || entry === null) return undefined;
  const { terminal, machine, program } = entry as Record<string, unknown>;
  const machineName = machineOf(machine);
  if (!isName(terminal) || !isName(program) || machineName === undefined) return undefined;
  return { terminal, machine: machineName, program };
}

/**
 * The terminals a consumer asked for in the shared want key.
 *
 * @param {unknown} value - The key's value, as any mod may have set it.
 * @returns {UsageTarget[]} Each well-formed entry once, by terminal; an entry with no terminal, no program or a machine
 *   that is not a name is left out, and a value that is not a list wants nothing.
 */
export function parseWant(value: unknown): UsageTarget[] {
  if (!Array.isArray(value)) return [];
  const byTerminal = new Map<string, UsageTarget>();
  for (const entry of value) {
    const target = targetOf(entry);
    if (target !== undefined && !byTerminal.has(target.terminal)) byTerminal.set(target.terminal, target);
  }
  return [...byTerminal.values()];
}

/** What the publisher reaches: Herdr's shared state, and the start of a watch. */
export type PublishHost = {
  shared: (key: string) => unknown;
  setShared: (key: string, value: unknown) => unknown;
  startWatch: StartWatch;
};

/** A terminal's running watch, the target it was started for and the snapshot it last published. */
type Running = { target: UsageTarget; watch: UsageWatch; snapshot: UsageSnapshot | undefined };

/**
 * Keeps one watch per wanted terminal and publishes their snapshots under the by-terminal key: a watch is started the
 * first time its terminal is wanted and closed, with its snapshot removed, when it is not wanted any more.
 */
export class UsagePublisher {
  private readonly host: PublishHost;
  private readonly running = new Map<string, Running>();

  constructor(host: PublishHost) {
    this.host = host;
  }

  /** Reconciles the watches with the terminals the shared want key names now. */
  refresh(): void {
    this.reconcile(parseWant(this.host.shared(WANT_KEY)));
  }

  /**
   * Starts the watch of each terminal newly wanted (or wanted on another machine or as another program), closes the
   * watch of each that is not wanted, and publishes the snapshots when they changed.
   *
   * @param {readonly UsageTarget[]} wanted - The terminals whose usage is shown, each once.
   */
  reconcile(wanted: readonly UsageTarget[]): void {
    const names = new Set(wanted.map((target) => target.terminal));
    for (const [terminal, running] of this.running) {
      if (!names.has(terminal)) this.stop(terminal, running);
    }
    for (const target of wanted) {
      const running = this.running.get(target.terminal);
      if (running !== undefined && sameTarget(running.target, target)) continue;
      if (running !== undefined) this.stop(target.terminal, running);
      this.start(target);
    }
    this.publish();
  }

  /** Closes every watch, for a window that is going away; what was published stays as it was. */
  close(): void {
    for (const [terminal, running] of this.running) this.stop(terminal, running);
  }

  private start(target: UsageTarget): void {
    const entry: { running: Running | undefined } = { running: undefined };
    const watch = this.host.startWatch(target, (snapshot) => {
      // A snapshot that arrives after its watch was closed or replaced is not published.
      if (entry.running === undefined || this.running.get(target.terminal) !== entry.running) return;
      entry.running.snapshot = snapshot;
      this.publish();
    });
    if (watch === undefined) return;
    entry.running = { target, watch, snapshot: undefined };
    this.running.set(target.terminal, entry.running);
  }

  private stop(terminal: string, running: Running): void {
    this.running.delete(terminal);
    running.watch.close();
  }

  /** Sets the shared key only when the snapshots changed, since every mod redraws on each set. */
  private publish(): void {
    const byTerminal: Record<string, UsageSnapshot> = {};
    for (const [terminal, running] of this.running) {
      if (running.snapshot !== undefined) byTerminal[terminal] = running.snapshot;
    }
    if (JSON.stringify(this.host.shared(BY_TERMINAL_KEY)) === JSON.stringify(byTerminal)) return;
    this.host.setShared(BY_TERMINAL_KEY, byTerminal);
  }
}

const sameTarget = (a: UsageTarget, b: UsageTarget): boolean => a.machine === b.machine && a.program === b.program;
