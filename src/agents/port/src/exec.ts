/** What a finished command left: its exit status and what it printed. */
export type ExecResult = { code: number; stdout: string; stderr: string };

/** Herdr's `exec`: runs a program on `on` (a machine's name), or on this computer when `on` is null. */
export type Exec = (
  command: string,
  args?: string[],
  options?: { on?: string | null; timeout?: number },
) => Promise<ExecResult>;
