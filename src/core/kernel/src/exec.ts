/** The machine a command runs on: a named one, or null for this one. */
export type Machine = string | null;

/** What a finished command left: its exit code and what it printed. */
export type ExecResult = { code: number; stdout: string; stderr: string };

/** What a caller may ask of one run: the folder it starts in, the machine it runs on and how long it may take. */
export type ExecOptions = { cwd?: string; on?: Machine; timeout?: number };

/** Runs a command, in `cwd` on `on`, and resolves once it exits; Herdr's `exec` is one. */
export type Exec = (command: string, args?: string[], options?: ExecOptions) => Promise<ExecResult>;
