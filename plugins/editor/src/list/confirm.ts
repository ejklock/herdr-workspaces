import { nextSeq } from "./target.ts";

export { nextSeq };

/** The shared key where a dialog records the action the person confirmed, as `{ seq, action }`. */
export const CONFIRMED_KEY = "editor-changes.confirmed";

/** Deletes a local branch of the repository at `root` on machine `on`; `force` drops it even when unmerged. */
export type BranchDelete = { kind: "branch-delete"; root: string; on: string | null; name: string; force: boolean };
/** Pushes `branch` of the repository at `root` on machine `on` to `remote` and tracks it. */
export type BranchPublish = { kind: "publish"; root: string; on: string | null; branch: string; remote: string };
export type Action = BranchDelete | BranchPublish;
/** How the confirm button looks: "danger" for what loses work, "solid" otherwise. */
export type Tone = "danger" | "solid";
export type Request = { seq: number; action: Action };
export type ConfirmProps<A extends Action = Action> = { role: "confirm"; title: string; body: string; confirm: string; tone: Tone; action: A };
export type BranchTarget = { root: string; on: string | null; name: string };

const record = (value: unknown): Record<string, unknown> | undefined =>
  typeof value === "object" && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : undefined;

function parseAction(value: unknown): Action | undefined {
  const a = record(value);
  const { root, on } = a ?? {};
  if (typeof root !== "string" || (on !== null && typeof on !== "string")) return undefined;
  if (a?.["kind"] === "branch-delete") {
    const { name, force } = a;
    return typeof name === "string" && typeof force === "boolean" ? { kind: "branch-delete", root, on, name, force } : undefined;
  }
  if (a?.["kind"] === "publish") {
    const { branch, remote } = a;
    return typeof branch === "string" && typeof remote === "string" ? { kind: "publish", root, on, branch, remote } : undefined;
  }
  return undefined;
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

/** The props a dialog opened with, when they are a complete confirm dialog. */
export function parseConfirmProps(value: unknown): ConfirmProps | undefined {
  const p = record(value), action = parseAction(p?.["action"]);
  if (p?.["role"] !== "confirm" || action === undefined) return undefined;
  const { title, body, confirm, tone } = p;
  if (typeof title !== "string" || typeof body !== "string" || typeof confirm !== "string") return undefined;
  return tone === "danger" || tone === "solid" ? { role: "confirm", title, body, confirm, tone, action } : undefined;
}
