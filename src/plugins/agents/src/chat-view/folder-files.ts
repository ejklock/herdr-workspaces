// The files of an agent's working folder, listed on the agent's machine for the composer to complete a name from.
import type { FilesAnswer } from "@herdr-ade/agent-port/conversation.ts";
import type { Exec } from "../reader/read.ts";

/** The most paths kept: the rest of a longer list is left out and the answer says so. */
const MAX_PATHS = 20_000;

/**
 * The most output carried, in bytes. It only backs the path count for a list of very long names; a list of ordinary
 * names reaches the count first.
 */
const MAX_OUTPUT_BYTES = 4 * 1024 * 1024;

/** What the script is told to read: one byte more than is kept, so output that reaches it proves there was more, even when the kept part ends on a name. */
const READ_BYTES = MAX_OUTPUT_BYTES + 1;

/** How long listing may take on a slow or distant machine, or in a folder of a great many files, before it counts as failed. */
const LIST_TIMEOUT_MS = 15_000;

/** The most of a program's own words kept in a reason. */
const MAX_REASON_CHARS = 300;

/**
 * Prints the files of the folder `$1`, each path ended by a NUL so a name with a space or a newline survives, at most
 * `$2` bytes of them (more is never read): in a git work tree the tracked files and the untracked files that are not ignored, otherwise the
 * regular files below the folder except those under a `.git`. Both flags used are in the GNU and the BSD tools. The
 * values come in as arguments, never in the text; exit 3 when the folder cannot be entered.
 */
const LIST_SCRIPT = `cd -- "$1" || exit 3
if git rev-parse --is-inside-work-tree >/dev/null 2>&1; then
  git ls-files -z --cached --others --exclude-standard
else
  find . -name .git -prune -o -type f -print0
fi | head -c "$2"`;

/** find prints each path from the folder as `./path`. */
const FIND_PREFIX = "./";

const reasonOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/** How many bytes the text takes in UTF-8, which is how the script's output was counted. */
function utf8Length(text: string): number {
  let bytes = 0;
  for (const character of text) {
    const code = character.codePointAt(0) ?? 0;
    bytes += code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4;
  }
  return bytes;
}

/** Whether the output is as long as the script was told to read; a UTF-16 unit takes at most three bytes, so a short text cannot be. */
const reachedReadLimit = (output: string): boolean =>
  output.length * 3 >= READ_BYTES && utf8Length(output) >= READ_BYTES;

/**
 * Lists the files in an agent's working folder.
 *
 * @param {Exec} exec - Herdr's `exec`.
 * @param {{ on: string | null; folder: string }} target - The machine the agent runs on (null for this computer) and
 *   its working folder, as an absolute path there.
 * @returns {Promise<FilesAnswer>} The paths relative to the folder, at most 20,000, with `cut` set when more were
 *   left out, the output ended in the middle of a name or reached the most bytes carried; or the reason the folder could not be listed. Never rejects.
 */
export async function listFolderFiles(exec: Exec, target: { on: string | null; folder: string }): Promise<FilesAnswer> {
  let result;
  try {
    result = await exec("sh", ["-c", LIST_SCRIPT, "list-folder-files", target.folder, String(READ_BYTES)], {
      on: target.on,
      timeout: LIST_TIMEOUT_MS,
    });
  } catch (error) {
    return { kind: "unknown", reason: `listing ${target.folder} failed: ${reasonOf(error)}` };
  }
  if (result.code !== 0) {
    const said = result.stderr.trim().slice(0, MAX_REASON_CHARS);
    return {
      kind: "unknown",
      reason: `listing ${target.folder} exited with ${result.code}${said === "" ? "" : `: ${said}`}`,
    };
  }
  const paths = result.stdout.split("\0");
  const endedInTheMiddle = (paths.pop() ?? "") !== "";
  const kept = paths
    .slice(0, MAX_PATHS)
    .map((path) => (path.startsWith(FIND_PREFIX) ? path.slice(FIND_PREFIX.length) : path));
  return {
    kind: "files",
    paths: kept,
    cut: endedInTheMiddle || paths.length > MAX_PATHS || reachedReadLimit(result.stdout),
  };
}
