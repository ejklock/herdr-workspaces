import { nextSeq } from "./target.ts";
import { baseName } from "./worktrees.ts";

export { nextSeq };

/** The shared key where a dialog records the action the person confirmed, as `{ seq, action }`. */
export const CONFIRMED_KEY = "editor-changes.confirmed";

/** Deletes a local branch of the repository at `root` on machine `on`; `force` drops it even when unmerged. */
export type BranchDelete = { kind: "branch-delete"; root: string; on: string | null; name: string; force: boolean };
/** Pushes `branch` of the repository at `root` on machine `on` to `remote` and tracks it. */
export type BranchPublish = { kind: "publish"; root: string; on: string | null; branch: string; remote: string };
/** Removes the worktree at `path` of the repository at `root` on machine `on`; `force` drops one that has changes. */
export type WorktreeRemove = { kind: "worktree-remove"; root: string; on: string | null; path: string; force: boolean };
/** Drops the stash at `ref` of the repository at `root` on machine `on`, only while it still has commit `sha`. */
export type StashDrop = { kind: "stash-drop"; root: string; on: string | null; ref: string; sha: string };
/** Applies, or with `pop` pops, the stash at `ref` of the repository at `root` on machine `on` without restoring its staged state, only while it still has commit `sha`. */
export type StashRestore = { kind: "stash-restore"; root: string; on: string | null; ref: string; sha: string; pop: boolean };
export type Action = BranchDelete | BranchPublish | WorktreeRemove | StashDrop | StashRestore;
/** How the confirm button looks: "danger" for what loses work, "solid" otherwise. */
export type Tone = "danger" | "solid";
export type Request = { seq: number; action: Action };
export type ConfirmProps<A extends Action = Action> = { role: "confirm"; title: string; body: string; confirm: string; tone: Tone; action: A };
export type BranchTarget = { root: string; on: string | null; name: string };

const record = (value: unknown): Record<string, unknown> | undefined =>
  typeof value === "object" && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : undefined;

type Fields = Record<string, unknown>;
type Target = { root: string; on: string | null };

const KINDS: Record<string, (f: Fields, at: Target) => Action | undefined> = {
  "branch-delete": ({ name, force }, at) =>
    typeof name === "string" && typeof force === "boolean" ? { kind: "branch-delete", ...at, name, force } : undefined,
  publish: ({ branch, remote }, at) =>
    typeof branch === "string" && typeof remote === "string" ? { kind: "publish", ...at, branch, remote } : undefined,
  "worktree-remove": ({ path, force }, at) =>
    typeof path === "string" && typeof force === "boolean" ? { kind: "worktree-remove", ...at, path, force } : undefined,
  "stash-drop": ({ ref, sha }, at) =>
    typeof ref === "string" && typeof sha === "string" ? { kind: "stash-drop", ...at, ref, sha } : undefined,
  "stash-restore": ({ ref, sha, pop }, at) =>
    typeof ref === "string" && typeof sha === "string" && typeof pop === "boolean" ? { kind: "stash-restore", ...at, ref, sha, pop } : undefined,
};

function parseAction(value: unknown): Action | undefined {
  const a = record(value);
  const { root, on, kind } = a ?? {};
  if (a === undefined || typeof root !== "string" || (on !== null && typeof on !== "string") || typeof kind !== "string") return undefined;
  return Object.hasOwn(KINDS, kind) ? KINDS[kind]?.(a, { root, on }) : undefined;
}

/** The request in the shared key when its seq is above the one already handled; a missing or malformed value is none. */
export function pendingRequest(stored: unknown, handled: number): Request | undefined {
  const r = record(stored), action = parseAction(r?.["action"]);
  const seq = r?.["seq"];
  return action !== undefined && typeof seq === "number" && Number.isFinite(seq) && seq > handled ? { seq, action } : undefined;
}

/** The dialog that asks before `git branch -d`. */
export function deleteProps({ root, on, name }: BranchTarget): ConfirmProps<BranchDelete> {
  return {
    role: "confirm",
    title: `Delete branch ${name}?`,
    body: "The branch is deleted if it is merged into its upstream or HEAD.",
    confirm: "Delete",
    tone: "danger",
    action: { kind: "branch-delete", root, on, name, force: false },
  };
}

/** The dialog that asks before `git branch -D`, naming the commits it would lose; `current` is the checked-out branch, else HEAD. */
export function forceDeleteProps({ root, on, name }: BranchTarget, commits: number, current: string | undefined): ConfirmProps<BranchDelete> {
  const lost = commits === 1 ? "1 commit" : `${commits} commits`;
  return {
    role: "confirm",
    title: `Force delete ${name}?`,
    body: `${lost} on ${name} ${commits === 1 ? "is" : "are"} not in ${current ?? "HEAD"} and will be lost.`,
    confirm: "Force delete",
    tone: "danger",
    action: { kind: "branch-delete", root, on, name, force: true },
  };
}

/** The dialog that asks before pushing a branch with no upstream to `remote`. */
export function publishProps({ root, on, branch, remote }: Omit<BranchPublish, "kind">): ConfirmProps<BranchPublish> {
  return {
    role: "confirm",
    title: `Publish ${branch}?`,
    body: `Push ${branch} to ${remote}/${branch} and track it.`,
    confirm: "Publish",
    tone: "solid",
    action: { kind: "publish", root, on, branch, remote },
  };
}

export type WorktreeTarget = { root: string; on: string | null; path: string; branch?: string };

/** The dialog that asks before `git worktree remove`; the branch, when there is one, is kept. */
export function removeWorktreeProps({ root, on, path, branch }: WorktreeTarget): ConfirmProps<WorktreeRemove> {
  return {
    role: "confirm",
    title: `Remove worktree ${baseName(path)}?`,
    body: branch === undefined ? `The folder ${path} is deleted.` : `The folder ${path} is deleted; its branch ${branch} stays.`,
    confirm: "Remove",
    tone: "danger",
    action: { kind: "worktree-remove", root, on, path, force: false },
  };
}

/** The dialog that asks before `git worktree remove --force`, naming how many changed files it would lose. */
export function forceRemoveWorktreeProps({ root, on, path }: WorktreeTarget, files: number): ConfirmProps<WorktreeRemove> {
  return {
    role: "confirm",
    title: `Force remove ${baseName(path)}?`,
    body: `${files === 1 ? "1 changed file" : `${files} changed files`} in ${path} will be lost.`,
    confirm: "Force remove",
    tone: "danger",
    action: { kind: "worktree-remove", root, on, path, force: true },
  };
}

export type StashTarget = { root: string; on: string | null; ref: string; sha: string; message: string };

/** The dialog that asks before `git stash drop`, naming the stash and, when known, how many files it holds. */
export function stashDropProps({ root, on, ref, sha, message }: StashTarget, files: number | undefined): ConfirmProps<StashDrop> {
  const held = files === undefined ? "" : ` (${files === 1 ? "1 changed file" : `${files} changed files`})`;
  return {
    role: "confirm",
    title: "Drop stash?",
    body: `${message}${held} is deleted and cannot be restored.`,
    confirm: "Drop",
    tone: "danger",
    action: { kind: "stash-drop", root, on, ref, sha },
  };
}

/** The dialog that asks before retrying an apply or pop without `--index`, after git refused to restore the staged state. */
export function stashRestoreProps({ root, on, ref, sha, message }: StashTarget, pop: boolean): ConfirmProps<StashRestore> {
  return {
    role: "confirm",
    title: "Apply without restoring the staged state?",
    body: `${message}: its staged and unstaged changes are applied as unstaged changes.`,
    confirm: "Apply",
    tone: "solid",
    action: { kind: "stash-restore", root, on, ref, sha, pop },
  };
}

/** The props a dialog opened with, when they are a complete confirm dialog. */
export function parseConfirmProps(value: unknown): ConfirmProps | undefined {
  const p = record(value), action = parseAction(p?.["action"]);
  if (p?.["role"] !== "confirm" || action === undefined) return undefined;
  const { title, body, confirm, tone } = p;
  if (typeof title !== "string" || typeof body !== "string" || typeof confirm !== "string") return undefined;
  return tone === "danger" || tone === "solid" ? { role: "confirm", title, body, confirm, tone, action } : undefined;
}
