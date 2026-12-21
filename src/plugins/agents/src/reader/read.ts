// Reads a terminal's usage snapshot on the machine the terminal runs on, through an exec Herdr routes there.
import { BY_TERMINAL_KEY, MAX_SNAPSHOT_CHARS, WANT_KEY, parseSnapshot, type UsageSnapshot } from "../port/snapshot.ts";

export type ExecResult = { code: number; stdout: string; stderr: string };

/** Herdr's `exec`: runs a program on `on` (a machine's name), or on this computer when `on` is null. */
export type Exec = (
  command: string,
  args?: string[],
  options?: { on?: string | null; timeout?: number },
) => Promise<ExecResult>;

/** A terminal whose usage a consumer shows: Herdr's terminal id and the machine it runs on, null for this computer. */
export type UsageTarget = { terminal: string; machine: string | null };

export type ReadHost = { exec: Exec };

/** How long one read may take on a slow or distant machine before it counts as failed. */
const READ_TIMEOUT_MS = 5000;

/**
 * Prints the snapshot file of the terminal whose id is `$1`, cut one character past the size cap so a huge file is
 * never carried whole; exits non-zero when there is no such file. The id comes in as an argument, never in the text.
 * Each core numbers its terminals from t1, and cores reached through `sh -c` share this computer's home, so the files
 * sit in a folder per core session: the exec runs through the terminal's own core, whose HC_SESSION is the one its
 * agent wrote under ("default" for a core that sets none).
 */
const READ_SCRIPT = `f="\${XDG_STATE_HOME:-$HOME/.local/state}/herdr-usage/\${HC_SESSION:-default}/$1.json"; [ -f "$f" ] || exit 3; exec head -c ${MAX_SNAPSHOT_CHARS + 1} "$f"`;

/** A file name an agent's core can give a terminal: no slash, no leading dot or dash, no space. */
const FILE_ID = /^[A-Za-z0-9_][A-Za-z0-9_.-]*$/;

/**
 * The id the terminal's own core knows it by, which names its snapshot file: Herdr shows a terminal of another core
 * as `<machine>/<id>`, while the agent there sees only `<id>`.
 *
 * @param {UsageTarget} target - Herdr's terminal id and its machine.
 * @returns {string | undefined} The file id; undefined when the id lacks its machine's prefix or is no safe file name.
 */
function fileIdOf(target: UsageTarget): string | undefined {
  let id = target.terminal;
  if (target.machine !== null) {
    const prefix = `${target.machine}/`;
    if (!id.startsWith(prefix)) return undefined;
    id = id.slice(prefix.length);
  }
  return FILE_ID.test(id) ? id : undefined;
}

/**
 * Reads one terminal's snapshot with one exec on the terminal's machine.
 *
 * @param {ReadHost} host - The exec that reaches the machine.
 * @param {UsageTarget} target - The terminal and its machine.
 * @returns {Promise<UsageSnapshot | undefined>} The snapshot; undefined, with nothing run, for an id that is no safe
 *   file name, and undefined for a missing file, an exec that fails or exits non-zero, or a file that is no snapshot.
 */
export async function readSnapshot(host: ReadHost, target: UsageTarget): Promise<UsageSnapshot | undefined> {
  const id = fileIdOf(target);
  if (id === undefined) return undefined;
  try {
    const result = await host.exec("sh", ["-c", READ_SCRIPT, "herdr-usage", id], {
      on: target.machine,
      timeout: READ_TIMEOUT_MS,
    });
    return result.code === 0 ? parseSnapshot(result.stdout) : undefined;
  } catch {
    return undefined;
  }
}

function targetOf(entry: unknown): UsageTarget | undefined {
  if (typeof entry !== "object" || entry === null) return undefined;
  const { terminal, machine } = entry as Record<string, unknown>;
  if (typeof terminal !== "string" || terminal === "") return undefined;
  if (machine === undefined || machine === null) return { terminal, machine: null };
  return typeof machine === "string" && machine !== "" ? { terminal, machine } : undefined;
}

/**
 * The terminals a consumer asked for in the shared want key.
 *
 * @param {unknown} value - The key's value, as any mod may have set it.
 * @returns {UsageTarget[]} Each well-formed entry once, by terminal; an entry with no terminal or a machine that is
 *   not a name is left out, and a value that is not a list wants nothing.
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

/**
 * Reads every wanted terminal at once, one exec each.
 *
 * @param {ReadHost} host - The exec that reaches each machine.
 * @param {readonly UsageTarget[]} targets - The terminals to read.
 * @returns {Promise<Record<string, UsageSnapshot>>} Each snapshot read, keyed by Herdr's terminal id; a terminal
 *   whose read failed is absent.
 */
export async function readWanted(
  host: ReadHost,
  targets: readonly UsageTarget[],
): Promise<Record<string, UsageSnapshot>> {
  const read = await Promise.all(
    targets.map(async (target) => [target.terminal, await readSnapshot(host, target)] as const),
  );
  const byTerminal: Record<string, UsageSnapshot> = {};
  for (const [terminal, snapshot] of read) {
    if (snapshot !== undefined) byTerminal[terminal] = snapshot;
  }
  return byTerminal;
}

/** The host the publisher reads through and publishes to: Herdr's exec and its shared state. */
export type PublishHost = ReadHost & {
  shared: (key: string) => unknown;
  setShared: (key: string, value: unknown) => unknown;
};

/** Reads the terminals the shared want key names and publishes their snapshots under the by-terminal key. */
export class UsagePublisher {
  private readonly host: PublishHost;
  private reading = false;

  constructor(host: PublishHost) {
    this.host = host;
  }

  /**
   * Reads every wanted terminal once and publishes the result. A call while a read still runs returns at once, so a
   * slow machine never stacks reads; with nothing wanted no exec runs.
   *
   * @returns {Promise<void>} Settles when this call's read and publish are done, or at once when one already runs.
   */
  async refresh(): Promise<void> {
    if (this.reading) return;
    this.reading = true;
    try {
      this.publish(await readWanted(this.host, parseWant(this.host.shared(WANT_KEY))));
    } finally {
      this.reading = false;
    }
  }

  /** Sets the shared key only when the snapshots changed, since every mod redraws on each set. */
  private publish(byTerminal: Record<string, UsageSnapshot>): void {
    if (JSON.stringify(this.host.shared(BY_TERMINAL_KEY)) === JSON.stringify(byTerminal)) return;
    this.host.setShared(BY_TERMINAL_KEY, byTerminal);
  }
}
