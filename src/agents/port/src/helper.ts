import type { ExecResult } from "./exec.ts";

/**
 * A terminal whose agent the helper reads and the machine it runs on. `local` is true for this computer, and for a core
 * that shares this computer's files (a machine whose target is `sh -c`); `machine` is null for this computer itself.
 */
export type HelperTarget = { terminal: string; machine: string | null; local: boolean };

/** What one run came to: the helper ran, the machine has no binary for its system or CPU, or the run could not be made. */
export type HelperRun =
  | ({ kind: "ran" } & ExecResult)
  | { kind: "unsupported"; message: string }
  | { kind: "failed"; message: string };

/** What a machine runs: a Unix system (Linux or macOS) or Windows, which tell how its paths are written and how the helper is installed. */
export type MachineSystem = "unix" | "windows";

/** One terminal's helper runs. */
export type HelperRunner = {
  /**
   * Runs `reader-helper <args…>` on the terminal's machine.
   *
   * @param {string[]} args - The helper's command and its arguments; each reaches it as its own argument.
   * @param {{timeout: number}} options - How long, in milliseconds, the helper may run once it is installed.
   * @returns {Promise<HelperRun>} The helper's exit status and output, the answer that the machine has no binary, or
   *   the reason the run could not be made; never rejects.
   */
  run(args: string[], options: { timeout: number }): Promise<HelperRun>;

  /**
   * The system of the terminal's machine, asked of the machine once.
   *
   * @returns {Promise<MachineSystem | undefined>} Unix or Windows; undefined when the machine could not be asked or is
   *   neither; never rejects. A runner that cannot tell leaves this out.
   */
  system?(): Promise<MachineSystem | undefined>;
};

/** The helper runners of every terminal a mod reads, which share what is learned about each machine. */
export type HelperRunners = {
  /**
   * The runner of one terminal.
   *
   * @param {HelperTarget} target - The terminal, its machine and whether that is this computer.
   * @returns {HelperRunner} A runner that shares its machine's state with the runners of the machine's other terminals.
   */
  runnerFor(target: HelperTarget): HelperRunner;
};
