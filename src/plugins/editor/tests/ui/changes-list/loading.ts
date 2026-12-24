// What the update tables of the Changes list share: the messages that stand for a finished read of a repository, the models that stand
// for a read or a command still running, and the `after` that runs messages through `update`. No loop and no host.
import { driveUpdate } from "../diff-pane/loop.ts";
import type { Branch } from "#list/branches.ts";
import type { BranchCommits } from "#list/ops.ts";
import type { Progress } from "#list/progress.ts";
import type { Stash } from "#list/stashes.ts";
import type { FileChange } from "#list/status.ts";
import type { Worktree } from "#list/worktrees.ts";
import {
  init,
  placeKey,
  type ChangesCommand,
  type ChangesModel,
  type ChangesMsg,
  type Claim,
  type Place,
} from "#ui/changes-list/model.ts";
import { update } from "#ui/changes-list/update.ts";

/** The model before anything is read. */
export const [START] = init(undefined);

/** The folder the tests focus, and the repository a command that works in it is given. */
export const HERE: Place = { cwd: "/w", on: null };
export const AT: Claim = { root: "/w", on: null, context: placeKey(HERE) };

/** What a read finds: the lists of the repository, and where it is. `root: null` is a folder that holds no repository. */
export type Found = {
  readonly cwd?: string;
  readonly on?: string | null;
  readonly root?: string | null;
  readonly staged?: readonly FileChange[];
  readonly changes?: readonly FileChange[];
  readonly conflicts?: readonly FileChange[];
  readonly limited?: boolean;
  readonly conflicted?: boolean;
  readonly progress?: Progress;
  readonly branches?: readonly Branch[];
  readonly stashes?: readonly Stash[];
  readonly worktrees?: readonly Worktree[];
  readonly branchCommits?: BranchCommits;
};

/** The model after the messages, and what they asked; a message may stand for several (a read is two). */
export const after = (model: ChangesModel, ...msgs: readonly (ChangesMsg | readonly ChangesMsg[])[]) =>
  driveUpdate(update, model, msgs.flat());

/** The messages of a read that ends: the focus is where `found` says, and the read of it answers. */
export function read(found: Found = {}): ChangesMsg[] {
  const place: Place = { cwd: found.cwd ?? "/w", on: found.on ?? null };
  const root = found.root === undefined ? (place.cwd ?? "/w") : found.root;
  const loaded: Extract<ChangesMsg, { type: "loaded" }>["loaded"] =
    root === null
      ? { kind: "none" }
      : {
          kind: "ok",
          root,
          gitInside: true,
          staged: [...(found.staged ?? [])],
          changes: [...(found.changes ?? [])],
          conflicts: [...(found.conflicts ?? [])],
          limited: found.limited ?? false,
          conflicted: found.conflicted ?? false,
          branches: [...(found.branches ?? [])],
          head: "main",
          worktrees: [...(found.worktrees ?? [])],
          stashes: [...(found.stashes ?? [])],
          fingerprint: "fingerprint",
          commits: undefined,
          branchCommits: found.branchCommits,
          progress: found.progress,
        };
  return [
    { type: "placeRead", place },
    {
      type: "loaded",
      context: placeKey(place),
      on: place.on,
      loaded,
      graphPages: 1,
      commitPages: 1,
      current: true,
    },
  ];
}

/** A model that read the repository `found` says. */
export const reading = (found: Found = {}): ChangesModel => after(START, read(found)).model;

/** The model with a read running: the places are read again, and the answer has not come. */
export const loadingOf = (model: ChangesModel): ChangesModel =>
  after(model, { type: "refreshAsked", place: model.place ?? HERE, shown: true }).model;

/** The command that stands for any change that holds the list. */
export const HOLDER: ChangesCommand = { type: "change", op: { kind: "stage", paths: ["held.ts"] }, at: AT };

/** The model with a command running that holds the list. */
export const workingOf = (model: ChangesModel, command: ChangesCommand = HOLDER): ChangesModel => ({
  ...model,
  working: command,
});

/** The commands of one type, with their own type. */
export const commandsOf = <Type extends ChangesCommand["type"]>(commands: readonly ChangesCommand[], type: Type) =>
  commands.filter((command): command is Extract<ChangesCommand, { type: Type }> => command.type === type);
