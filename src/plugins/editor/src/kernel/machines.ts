const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * Names the machines in an `hc machine ls --json` listing that run on this computer via a plain `sh -c`,
 * sharing this computer's files, paths and programs.
 *
 * @param {string} listing - Raw JSON text printed by `hc machine ls --json`.
 * @returns {ReadonlySet<string>} Set of local machine names; empty when the listing is unreadable.
 */
export function localMachines(listing: string): ReadonlySet<string> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(listing);
  } catch {
    return new Set();
  }
  const machines = isRecord(parsed) && Array.isArray(parsed["machines"]) ? parsed["machines"] : [];
  const names = machines.flatMap((m) =>
    isRecord(m) && typeof m["name"] === "string" && m["target"] === "sh -c" ? [m["name"]] : [],
  );
  return new Set(names);
}

/**
 * Resolves the machine a file must be reached through, returning `null` when it runs on this computer.
 *
 * @param {string | null} on - Space or pane machine name, or `null` for the local core.
 * @param {ReadonlySet<string>} local - Local machine names from `localMachines`.
 * @returns {string | null} Remote machine name, or `null` when local.
 */
export function machineToReach(on: string | null, local: ReadonlySet<string>): string | null {
  return on !== null && local.has(on) ? null : on;
}
