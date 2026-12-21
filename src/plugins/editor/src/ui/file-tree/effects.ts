// What the tree's commands do against the machine and Herdr: list a folder, read the git marks, read where the focus is, and run
// Herdr's commands. The host's calls are handed in, so nothing here imports Herdr or the kit: the entry gives `exec` and the rest.
import type { Exec } from "@herdr-ade/kernel";
import { gitMarks, parseDirectory, type Entry } from "#files/tree.ts";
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

const SHELL_LISTING =
  'n=0; for p in "$1"/* "$1"/.[!.]* "$1"/..?*; do [ -e "$p" ] || [ -L "$p" ] || continue; name=${p##*/}; [ "$name" = .git ] && continue; if [ -d "$p" ] && [ ! -L "$p" ]; then kind=d; else kind=f; fi; printf "%s\\0%s\\0" "$kind" "$name"; n=$((n+1)); [ "$n" -gt 500 ] && break; done; test -d "$1"';

/** The absolute path of the folder at `path` under `root`; the root itself for an empty path. */
const at = (root: string, path: string): string => (path === "" ? root : `${root}/${path}`);

/**
 * The entries of one folder: its files and folders, `.git` left out, at most one more than the tree shows.
 *
 * @param {FileTreeEffects} effects - The calls of Herdr and of the machine.
 * @param {string} path - The folder, as an absolute path.
 * @param {string | null} on - The machine it is on, null for this computer.
 * @returns {Promise<Entry[]>} The folder's entries, in no particular order.
 * @throws {Error} When the folder cannot be listed.
 */
async function directory(effects: FileTreeEffects, path: string, on: string | null): Promise<Entry[]> {
  if (!on && effects.isWindows()) {
    const r = await effects.exec("powershell", ["-NoProfile", "-Command", WINDOWS_LISTING, path]);
    if (r.code !== 0) throw new Error(r.stderr || "Cannot list this folder");
    const result: Entry | Entry[] = JSON.parse(r.stdout || "[]");
    return Array.isArray(result) ? result : [result];
  }
  const r = await effects.exec("sh", ["-c", SHELL_LISTING, "files", path], { on });
  if (r.code !== 0) throw new Error(r.stderr || "Cannot list this folder");
  return parseDirectory(r.stdout);
}

/**
 * The git marks of the files under `cwd`, by absolute path.
 *
 * @param {Exec} exec - Runs a program on this machine or another.
 * @param {string} cwd - The folder the tree shows.
 * @param {string | null} on - The machine it is on, null for this computer.
 * @returns {Promise<Record<string, string>>} The marks; empty when `cwd` is in no repository or git failed.
 */
async function readMarks(exec: Exec, cwd: string, on: string | null): Promise<Record<string, string>> {
  const top = await exec("git", ["rev-parse", "--show-toplevel"], { cwd, on }).catch(() => null);
  if (top?.code !== 0) return {};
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
  return status?.code === 0 ? gitMarks(top.stdout, status.stdout) : {};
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
     * Lists the root and then each open folder one after the other, then reads the marks. A root that cannot be listed fails the
     * refresh; an open folder that cannot be listed is answered with its error, and the others are listed all the same.
     */
    refresh: async (command: RefreshCommand): Promise<FileTreeMsg> => {
      const listings: (Listing | FailedListing)[] = [
        { path: "", entries: await directory(effects, command.root, command.on) },
      ];
      for (const path of command.folders) {
        try {
          // oxlint-disable-next-line eslint/no-await-in-loop -- one folder at a time keeps the load on a remote machine small
          listings.push({ path, entries: await directory(effects, at(command.root, path), command.on) });
        } catch (error) {
          listings.push({ path, error: String(error) });
        }
      }
      const marks = await readMarks(effects.exec, command.root, command.on);
      return { type: "refreshed", context: command.context, listings, marks };
    },
    listFolder: async (command: ListFolderCommand): Promise<FileTreeMsg> => ({
      type: "listed",
      context: command.context,
      path: command.path,
      entries: await directory(effects, at(command.root, command.path), command.on),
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
