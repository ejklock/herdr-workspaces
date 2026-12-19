/** The foreground process group's leader of a Herdr terminal, as `hc get --json` describes it. */
export type Foreground = { pid: number; name: string; argv: readonly string[]; cwd?: string | null } | null;

/** The key of Claude Code in Herdr's program table. */
export const CLAUDE_CODE_KEY = "claude";

/** The file name of a path: the text after its last slash. */
const baseName = (path: string): string => path.slice(path.lastIndexOf("/") + 1);

/** Claude Code's own entry file under the npm package that ships it, wherever the package is installed. */
const PACKAGE_ENTRY = /\/node_modules\/@anthropic-ai\/claude-code\/[^/]+\.m?js$/;

const isTextList = (value: unknown): value is string[] => Array.isArray(value) && value.every(item => typeof item === "string");

/**
 * Whether a terminal's foreground program is Claude Code.
 *
 * @param {unknown} foreground - The terminal's foreground process as Herdr reported it; anything that is not an object
 *   with an `argv` list of text (null, undefined, a process with no `argv`) is not Claude Code.
 * @returns {boolean} True for a program started as `claude` (by that name or by a path ending in `/claude`), or as
 *   Node running the entry file of Claude Code's npm package; false for anything else, and never throws.
 */
export function isClaudeCode(foreground: unknown): boolean {
  if (typeof foreground !== "object" || foreground === null || !("argv" in foreground) || !isTextList(foreground.argv)) return false;
  const [program, script] = foreground.argv;
  if (program === undefined) return false;
  if (baseName(program) === "claude") return true;
  return baseName(program) === "node" && script !== undefined && PACKAGE_ENTRY.test(script);
}
