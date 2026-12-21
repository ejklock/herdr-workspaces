import type { Machine } from "./exec.ts";

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * Names the machines in an `hc machine ls --json` listing that run on this computer through a plain `sh -c`, sharing
 * its files, paths and programs.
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
 * The machine a file must be reached through.
 *
 * @param {Machine} on - The machine of a space, pane or terminal, null for this computer's own core.
 * @param {ReadonlySet<string>} local - The machines that run on this computer, from `localMachines`.
 * @returns {Machine} The machine's name, or null when the file is on this computer.
 */
export function machineToReach(on: Machine, local: ReadonlySet<string>): Machine {
  return on !== null && local.has(on) ? null : on;
}
