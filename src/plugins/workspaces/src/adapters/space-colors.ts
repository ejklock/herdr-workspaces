// The colors chosen for the spaces' badges, as the window's shared state holds them.
import { shared } from "herdr";

const isRecord = (value: unknown): value is Record<string, string> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * The stored color of each space's badge.
 *
 * @returns {Readonly<Record<string, string>>} The colors by space id; empty when none is stored.
 */
export function spaceColors(): Readonly<Record<string, string>> {
  const colors = shared("space.colors");
  return isRecord(colors) ? colors : {};
}
