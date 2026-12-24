// What the tree's commands do against the machine and Herdr: list a folder, read the git marks, read where the focus is, and run
// Herdr's commands. The host's calls are handed in, so nothing here imports Herdr or the kit: the entry gives `exec` and the rest.
import type { Exec } from "@herdr-ade/kernel";
import { gitMarks, parseListings, type Entry } from "#files/tree.ts";
import { liesInside } from "#kernel/git.ts";
import type {
  FailedListing,
  FileTreeCommand,
  FileTreeMsg,
  ListFolderCommand,
  Listing,
  Placement,
  ReadPlacementCommand,
  RefreshCommand,
  RunCommand,
} from "./model.ts";

/** The calls of Herdr and of the machine the commands make. */
export type FileTreeEffects = {
  /** Runs a program on this machine or another, as Herdr's `exec` does. */
  readonly exec: Exec;
  /** Whether this computer is a Windows one, where a folder is listed by PowerShell instead of the shell. */
  readonly isWindows: () => boolean;
  /** Where the focus is and which pane shows which file, as Herdr holds them now. */
  readonly readPlacement: () => Placement;
  /** Runs a Herdr command by name; throws when it fails. */
  readonly run: (name: string, args: Record<string, unknown>) => void;
};

const WINDOWS_LISTING =
  "& { param($p) @(Get-ChildItem -LiteralPath $p -Force -ErrorAction Stop | Where-Object Name -ne '.git' | Select-Object -First 501 | ForEach-Object { @{ name=$_.Name; dir=($_.PSIsContainer -and -not ($_.Attributes -band [IO.FileAttributes]::ReparsePoint)) } }) | ConvertTo-Json -Compress }";

/**
 * Prints every folder it is given one after the other: each entry as a kind letter and a name, then "=" and whether the folder
 * could be listed. One program lists them all, so a refresh costs the same however many folders are open.
 */
const SHELL_LISTING =
  'for d in "$@"; do n=0; for p in "$d"/* "$d"/.[!.]* "$d"/..?*; do [ -e "$p" ] || [ -L "$p" ] || continue; name=${p##*/}; [ "$name" = .git ] && continue; if [ -d "$p" ] && [ ! -L "$p" ]; then kind=d; else kind=f; fi; printf "%s\\0%s\\0" "$kind" "$name"; n=$((n+1)); [ "$n" -gt 500 ] && break; done; if [ -d "$d" ]; then printf "=\\0ok\\0"; else printf "=\\0gone\\0"; fi; done';

/** Why a folder has no listing. */
const CANNOT_LIST = "Cannot list this folder";

/** The absolute path of the folder at `path` under `root`; the root itself for an empty path. */
const at = (root: string, path: string): string => (path === "" ? root : `${root}/${path}`);

/** The entries of one folder of this Windows computer, at most one more than the tree shows; throws when it cannot be listed. */
async function windowsFolder(effects: FileTreeEffects, path: string): Promise<Entry[]> {
  const r = await effects.exec("powershell", ["-NoProfile", "-Command", WINDOWS_LISTING, path]);
  if (r.code !== 0) throw new Error(r.stderr || CANNOT_LIST);
  const result: Entry | Entry[] = JSON.parse(r.stdout || "[]");
  return Array.isArray(result) ? result : [result];
}

/** The listing of each folder of this Windows computer, one after the other; a folder that cannot be listed is answered with its error. */
async function windowsFolders(
  effects: FileTreeEffects,
  root: string,
  paths: readonly string[],
): Promise<(Listing | FailedListing)[]> {
  const listings: (Listing | FailedListing)[] = [];
  for (const path of paths) {
    try {
      // oxlint-disable-next-line eslint/no-await-in-loop -- one PowerShell at a time keeps the load small
      listings.push({ path, entries: await windowsFolder(effects, at(root, path)) });
    } catch (error) {
      listings.push({ path, error: String(error) });
    }
  }
  return listings;
}

/**
 * The files and folders of each folder, `.git` left out, at most one more than the tree shows and in no particular order.
 *
 * @param {FileTreeEffects} effects - The calls of Herdr and of the machine.
 * @param {string} root - The folder the tree shows, as an absolute path.
 * @param {readonly string[]} paths - The folders, by their path under the root.
 * @param {string | null} on - The machine they are on, null for this computer.
 * @returns {Promise<(Listing | FailedListing)[]>} One answer for each folder, in the order asked: its entries, or why it has none.
 * @throws {Error} When the machine cannot be asked.
 */
async function folders(
  effects: FileTreeEffects,
  root: string,
  paths: readonly string[],
  on: string | null,
): Promise<(Listing | FailedListing)[]> {
  if (!on && effects.isWindows()) return windowsFolders(effects, root, paths);
  const r = await effects.exec("sh", ["-c", SHELL_LISTING, "files", ...paths.map((path) => at(root, path))], { on });
  if (r.code !== 0) throw new Error(r.stderr || CANNOT_LIST);
  const listed = parseListings(r.stdout);
  return paths.map((path, index) => {
    const entries = listed[index];
    return entries === undefined ? { path, error: String(new Error(CANNOT_LIST)) } : { path, entries };
  });
}

/** The entries of one folder; throws why when it has none. */
function entriesOf(listing: Listing | FailedListing | undefined): readonly Entry[] {
  if (listing === undefined || "error" in listing) throw new Error(CANNOT_LIST);
  return listing.entries;
}

/** The git marks of a folder's files, by absolute path, and whether the git folder they come from lies inside the folder. */
type Marks = { readonly marks: Record<string, string>; readonly gitInside: boolean };

/**
 * The git marks of the files under `cwd`.
 *
 * @param {Exec} exec - Runs a program on this machine or another.
 * @param {string} cwd - The folder the tree shows.
 * @param {string | null} on - The machine it is on, null for this computer.
 * @returns {Promise<Marks>} The marks; none when `cwd` is in no repository, whose git folder then counts as inside, or when git failed.
 */
async function readMarks(exec: Exec, cwd: string, on: string | null): Promise<Marks> {
  const where = await exec("git", ["rev-parse", "--show-toplevel", "--git-path", "HEAD"], { cwd, on }).catch(
    () => null,
  );
  if (where?.code !== 0) return { marks: {}, gitInside: where !== null };
  const printed = where.stdout.trimEnd();
  const lastLine = printed.lastIndexOf("\n");
  const head = printed.slice(lastLine + 1);
  const gitInside = !head.startsWith("../") && liesInside(head, cwd);
  // Writes nothing under .git (index lock, fsmonitor cookie): the folder watch would refresh again.
  const status = await exec(
    "git",
    [
      "--no-optional-locks",
      "-c",
      "core.fsmonitor=false",
      "status",
      "--porcelain=v1",
      "-z",
      "--no-renames",
      "--untracked-files=normal",
    ],
    { cwd, on },
  ).catch(() => null);
  return { marks: status?.code === 0 ? gitMarks(printed.slice(0, lastLine), status.stdout) : {}, gitInside };
}

/**
 * The tree's adapters over the calls of Herdr and of the machine.
 *
 * @param {FileTreeEffects} effects - The calls of Herdr and of the machine.
 * @returns {object} The adapters of `refresh`, `listFolder`, `readPlacement` and `run`.
 */
export function fileTreeAdapters(effects: FileTreeEffects) {
  return {
    /**
     * Lists the root and each open folder, and reads the marks meanwhile. A root that cannot be listed fails the refresh; an
     * open folder that cannot be listed is answered with its error, and the others are listed all the same.
     */
    refresh: async (command: RefreshCommand): Promise<FileTreeMsg> => {
      const [listings, { marks, gitInside }] = await Promise.all([
        folders(effects, command.root, ["", ...command.folders], command.on),
        readMarks(effects.exec, command.root, command.on),
      ]);
      const [root] = listings;
      if (root !== undefined && "error" in root) throw new Error(CANNOT_LIST);
      return { type: "refreshed", context: command.context, listings, marks, gitInside };
    },
    listFolder: async (command: ListFolderCommand): Promise<FileTreeMsg> => ({
      type: "listed",
      context: command.context,
      path: command.path,
      entries: entriesOf((await folders(effects, command.root, [command.path], command.on))[0]),
    }),
    readPlacement: (command: ReadPlacementCommand): FileTreeMsg => ({
      type: "placementRead",
      path: command.path,
      ...effects.readPlacement(),
    }),
    run: (command: RunCommand): void => {
      effects.run(command.name, command.args);
    },
  };
}

/**
 * What the loop does with a command whose adapter threw or rejected: the failure reaches `update`, which shows it.
 *
 * @param {FileTreeCommand} command - The command that failed.
 * @param {unknown} error - What the adapter threw or rejected with.
 * @returns {FileTreeMsg} The message that carries the failure to `update`.
 */
export function commandFailed(command: FileTreeCommand, error: unknown): FileTreeMsg {
  return { type: "commandFailed", command, error };
}
