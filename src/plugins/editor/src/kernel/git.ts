import type { Exec, ExecResult, Machine } from "@herdr-ade/kernel";

// Reads write nothing under .git (no index refresh or lock, no fsmonitor cookie):
// the folder watch would see it, and every refresh would start the next one.
export const READ_FLAGS: readonly string[] = [
  "--no-optional-locks",
  "-c",
  "core.fsmonitor=false",
  "-c",
  "diff.autoRefreshIndex=false",
  // A diff run in a subfolder names every changed file from the root, whatever the user's config says.
  "-c",
  "diff.relative=false",
];

/** What a failed git command printed: git splits its report between stderr (a pull's fetch summary) and stdout (its conflict), so both are kept, stderr first; with neither, the exit code. */
export function failureMessage(result: ExecResult): string {
  const text = [result.stderr, result.stdout]
    .map((t) => t.trim())
    .filter(Boolean)
    .join("\n");
  return text || `git exited with code ${result.code}`;
}

/** Git in one repository on one machine. */
export type Git = {
  /** One read-only command with the read flags in front; the result as is, a failure included. */
  read(args: string[]): Promise<ExecResult>;
  /** Each step in order under the C locale and with the credential prompt off; a failing step stops the rest and rejects with git's message. */
  run(steps: string[][], options?: { timeout?: number }): Promise<void>;
};

/** Git in `cwd` on `on`, over the injected `exec`. */
export function gitAt(exec: Exec, cwd: string, on: Machine): Git {
  return {
    read: (args) => exec("git", [...READ_FLAGS, ...args], { cwd, on }),
    async run(steps, options = {}) {
      for (const args of steps) {
        const r = await exec("env", ["LC_ALL=C", "GIT_TERMINAL_PROMPT=0", "git", ...args], { cwd, on, ...options });
        if (r.code !== 0) throw new Error(failureMessage(r));
      }
    },
  };
}
