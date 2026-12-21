// Which of Herdr's machines run on this computer. The rule is the editor plugin's (plugins share no code), so a core
// reached through a plain `sh -c` is read as this computer is.
const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * Names the machines in an `hc machine ls --json` listing that run on this computer through a plain `sh -c`, sharing its
 * files, paths and programs.
 *
 * @param {string} listing - The JSON text `hc machine ls --json` printed.
 * @returns {ReadonlySet<string>} The names of those machines; empty when the listing cannot be read.
 */
export function localMachines(listing: string): ReadonlySet<string> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(listing);
  } catch {
    return new Set();
  }
  const machines = isRecord(parsed) && Array.isArray(parsed["machines"]) ? parsed["machines"] : [];
  return new Set(
    machines.flatMap((machine) =>
      isRecord(machine) && typeof machine["name"] === "string" && machine["target"] === "sh -c"
        ? [machine["name"]]
        : [],
    ),
  );
}

/**
 * The machine a terminal's files must be reached through.
 *
 * @param {string | null} on - The terminal's machine, null for this computer's own core.
 * @param {ReadonlySet<string>} local - The machines that run on this computer, from `localMachines`.
 * @returns {string | null} The machine's name, or null when the terminal's files are on this computer.
 */
export function machineToReach(on: string | null, local: ReadonlySet<string>): string | null {
  return on !== null && local.has(on) ? null : on;
}
