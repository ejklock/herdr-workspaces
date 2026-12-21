// The folder picker for a new space: the shell script that lists one folder on a machine, the parse of what it writes,
// and which folder "Create space" makes the space in. Pure: it imports no Herdr, so it runs under Node.

/**
 * The shell script that lists one folder on a machine, run as `sh -c SCRIPT sh <folder> <hidden>`: the folder is `$1`,
 * never part of the script. It expands a leading `~`, enters the folder, and writes NUL-separated records: the
 * resolved folder, then `g<name>` for each child folder holding `.git` and `-<name>` for the rest. It exits 3 when the
 * path is not a folder.
 */
export const FOLDER_LIST_SCRIPT = [
  "p=$1; h=$2",
  'case $p in "~") p=$HOME;; "~/"*) p=$HOME/${p#"~/"};; esac',
  'cd -- "$p" 2>/dev/null || { printf \'not a folder: %s\\n\' "$1" >&2; exit 3; }',
  "printf '%s\\0' \"$PWD\"",
  'if [ "$h" = 1 ]; then set -- * .[!.]* ..?*; else set -- *; fi',
  "for d do",
  '  [ -d "$d" ] || continue',
  '  if [ -e "$d/.git" ]; then m=g; else m=-; fi',
  '  printf \'%s%s\\0\' "$m" "$d"',
  "done",
  "",
].join("\n");

/** The most child folders a listing shows. */
const FOLDER_LIST_LIMIT = 2000;

/** The confirm button text of the folder picker opened for a new space. */
export const FOLDER_PICKER_BUTTON = "Create space";

/**
 * The arguments of `exec("sh", …)` that list a folder on a machine.
 *
 * @param {string} folder - `~` or a path.
 * @param {boolean} hidden - Whether to list the dot folders too.
 * @returns {string[]} The arguments.
 */
export function folderListArgs(folder: string, hidden: boolean): string[] {
  return ["-c", FOLDER_LIST_SCRIPT, "sh", folder, hidden ? "1" : "0"];
}

const compareFolderNames = (a: string, b: string): number => {
  const [x, y] = [a.toLowerCase(), b.toLowerCase()];
  if (x !== y) return x < y ? -1 : 1;
  return a < b ? -1 : a > b ? 1 : 0;
};

/** A child folder of a listing: its name, and whether it holds `.git`. */
export type FolderRow = { name: string; git: boolean };

/** A parsed listing: the resolved folder, its child folders, and how many more there are than shown. */
export type FolderListing = { folder: string; rows: FolderRow[]; more: number };

/**
 * Parses what `FOLDER_LIST_SCRIPT` wrote to stdout.
 *
 * @param {unknown} stdout - What the script wrote.
 * @returns {FolderListing | undefined} The resolved folder, its child folders sorted by name ignoring case (at most 2000), and how many more there are; undefined when stdout holds no folder.
 */
export function parseFolderList(stdout: unknown): FolderListing | undefined {
  const records = String(stdout).split("\0");
  if (records.at(-1) === "") records.pop();
  const [folder, ...children] = records;
  if (!folder) return undefined;
  const all = children
    .map((r) => ({ name: r.slice(1), git: r[0] === "g" }))
    .sort((a, b) => compareFolderNames(a.name, b.name));
  return { folder, rows: all.slice(0, FOLDER_LIST_LIMIT), more: Math.max(0, all.length - FOLDER_LIST_LIMIT) };
}

/**
 * The line under a capped listing that says how many child folders it leaves out.
 *
 * @param {number} more - How many child folders the listing leaves out.
 * @returns {string} The line.
 */
export function folderMoreLine(more: number): string {
  return `and ${more} more; type a path to narrow`;
}

/**
 * The message for a listing that failed.
 *
 * @param {unknown} outcome - What `exec` resolved (`{ code }`) or the error it rejected with (a timeout or an unreachable machine).
 * @param {string} machine - The machine that was asked.
 * @param {string} path - The folder that was asked for.
 * @returns {string | undefined} The message, or undefined when the listing succeeded.
 */
export function folderListMessage(outcome: unknown, machine: string, path: string): string | undefined {
  const code = typeof outcome === "object" && outcome !== null && "code" in outcome ? outcome.code : undefined;
  if (typeof code !== "number") return `${machine} did not answer`;
  if (code === 0) return undefined;
  if (code === 3) return `Not a folder on ${machine}: ${path}`;
  return `Could not list ${path} on ${machine}`;
}

/**
 * The folder above an absolute folder.
 *
 * @param {string} folder - An absolute folder.
 * @returns {string | undefined} The parent, or undefined at the root.
 */
export function folderParent(folder: string): string | undefined {
  if (folder === "/") return undefined;
  return folder.slice(0, folder.lastIndexOf("/")) || "/";
}

/**
 * The absolute path of a child folder.
 *
 * @param {string} folder - An absolute folder.
 * @param {string} name - The child folder's name.
 * @returns {string} The child's absolute path.
 */
export function folderChild(folder: string, name: string): string {
  return folder === "/" ? `/${name}` : `${folder}/${name}`;
}

/**
 * The folder "Create space" makes the space in, or undefined when it must not create. `folder` is the folder the last
 * successful listing resolved and `typed` the text in the path field: text that differs from it was never listed, so
 * nothing is created. A `selected` row is `{ name }` (a child of `folder`) or `{ up: true }` (the folder above); with
 * none selected it is `folder` itself. A pending or failed listing gives none.
 *
 * @param {{ typed: string, folder: string | undefined, selected: { up: true } | { up?: false, name: string } | undefined, pending: boolean, failed: boolean }} state -
 *   The path field's text, the folder the last listing resolved, the selected row, and whether a listing is pending or failed.
 * @returns {string | undefined} The folder to create the space in.
 */
export function folderToCreate({
  typed,
  folder,
  selected,
  pending,
  failed,
}: {
  typed: string;
  folder: string | undefined;
  selected: { up: true } | { up?: false; name: string } | undefined;
  pending: boolean;
  failed: boolean;
}): string | undefined {
  if (folder === undefined || pending || failed) return undefined;
  if (typed.trim() !== folder) return undefined;
  if (selected === undefined) return folder;
  return selected.up ? folderParent(folder) : folderChild(folder, selected.name);
}
