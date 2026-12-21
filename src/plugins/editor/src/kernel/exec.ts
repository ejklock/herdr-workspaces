/** The machine a command runs on: a named one, or null for this one. */
export type Machine = string | null;

/** What a finished command left: its exit code and what it printed. */
export type ExecResult = { code: number; stdout: string; stderr: string };

/** Runs a command, in `cwd` on `on`, and resolves once it exits; Herdr's `exec` is one. */
export type Exec = (
  command: string,
  args?: string[],
  options?: { cwd?: string; on?: Machine; timeout?: number },
) => Promise<ExecResult>;
