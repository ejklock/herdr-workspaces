import { shortSha, type Branch } from "./branches.ts";
import { removable, type Worktree } from "./worktrees.ts";

const BRANCH_ITEM_IDS = ["switch", "merge", "rename", "copy-name", "delete"] as const;
const STASH_ITEM_IDS = ["apply", "pop", "drop"] as const;
const WORKTREE_ITEM_IDS = ["open", "copy-path", "remove"] as const;
const COMMIT_ITEM_IDS = [
  "show-changes",
  "copy-sha",
  "checkout",
  "branch-here",
  "cherry-pick",
  "revert",
  "reset-soft",
  "reset-mixed",
  "reset-hard",
] as const;
/** The three groups of the changes list, in the order they are drawn. */
export const SECTIONS = ["merge", "staged", "changes"] as const;

/** One group of the changes list. */
export type Section = (typeof SECTIONS)[number];

const FILE_ITEM_IDS = ["stage", "unstage"] as const;
const SECTION_ITEM_IDS = ["stage-all", "unstage-all"] as const;
/** The one item id of the menu of each header that has one, by header id. */
const HEADER_ITEM_IDS = { branches: "new-branch", stashes: "stash", worktrees: "new-worktree" } as const;
const HEADERS = ["branches", "stashes", "worktrees"] as const;

/** The item ids of a branch row's menu. */
export type BranchItemId = (typeof BRANCH_ITEM_IDS)[number];
/** The item ids of a stash row's menu. */
export type StashItemId = (typeof STASH_ITEM_IDS)[number];
/** The item ids of a worktree row's menu. */
export type WorktreeItemId = (typeof WORKTREE_ITEM_IDS)[number];
/** The item ids of a commit row's menu. */
export type CommitItemId = (typeof COMMIT_ITEM_IDS)[number];

/** The item ids of a changed file row's menu. */
export type FileItemId = (typeof FILE_ITEM_IDS)[number];
/** The item ids of a Changes or Staged Changes header's menu. */
export type SectionItemId = (typeof SECTION_ITEM_IDS)[number];
/** The headers of the sections column that have a menu. */
export type HeaderId = (typeof HEADERS)[number];
/** The item ids of a Branches, Stashes or Worktrees header's menu. */
export type HeaderItemId = (typeof HEADER_ITEM_IDS)[HeaderId];

/** One row of a right-click menu; `id` is what the Changes view dispatches on, `tone` "danger" marks an item that loses work. */
export type MenuItem<
  Id extends string =
    | BranchItemId
    | StashItemId
    | WorktreeItemId
    | CommitItemId
    | FileItemId
    | SectionItemId
    | HeaderItemId,
> = { id: Id; label: string; tone?: "danger" };

/** The row a menu was opened on, with just what finds it again in the view's lists. */
export type MenuTarget =
  | { kind: "branch"; name: string; remote?: string }
  | { kind: "stash"; sha: string }
  | { kind: "worktree"; path: string }
  | { kind: "commit"; sha: string }
  | { kind: "file"; section: Section; path: string }
  | { kind: "section"; section: Section }
  | { kind: "header"; id: HeaderId };

/** The props a menu opens with: the repository at `root` on machine `on`, the row and its items. */
export type MenuProps = { role: "menu"; root: string; on: string | null; target: MenuTarget; items: MenuItem[] };

/** The item a person chose on the menu of `target`. */
export type MenuPick = { root: string; on: string | null; target: MenuTarget; item: string };

/** The shared key where a menu records the item picked, as `{ seq, pick }`. */
export const PICKED_KEY = "editor-changes.picked";

/** The items of a branch row: Switch and Merge only when it is not current (the merge reads "Merge into HEAD" while `onBranch` is false, a detached HEAD), Rename… and Delete… only for a local branch (Delete… not the current one). */
export function branchMenu(
  { current, remote }: Pick<Branch, "current" | "remote">,
  onBranch = true,
): MenuItem<BranchItemId>[] {
  const items: MenuItem<BranchItemId>[] = [];
  if (!current)
    items.push(
      { id: "switch", label: "Switch" },
      { id: "merge", label: onBranch ? "Merge into current branch" : "Merge into HEAD" },
    );
  if (remote === undefined) items.push({ id: "rename", label: "Rename…" });
  items.push({ id: "copy-name", label: "Copy name" });
  if (!current && remote === undefined) items.push({ id: "delete", label: "Delete…", tone: "danger" });
  return items;
}

/** The items of a stash row. */
export const stashMenu = (): MenuItem<StashItemId>[] => [
  { id: "apply", label: "Apply" },
  { id: "pop", label: "Pop" },
  { id: "drop", label: "Drop…", tone: "danger" },
];

/** The items of a worktree row: Remove only for a linked worktree that is neither shown nor locked. */
export function worktreeMenu(w: Worktree): MenuItem<WorktreeItemId>[] {
  const items: MenuItem<WorktreeItemId>[] = [
    { id: "open", label: "Open" },
    { id: "copy-path", label: "Copy path" },
  ];
  if (removable(w)) items.push({ id: "remove", label: "Remove…", tone: "danger" });
  return items;
}

/** The items of a commit row: show its changed files, copy its SHA, check it out detached, branch from it and the three resets to it. */
export function commitMenu(sha: string): MenuItem<CommitItemId>[] {
  const short = shortSha(sha);
  return [
    { id: "show-changes", label: "Show changes" },
    { id: "copy-sha", label: "Copy SHA" },
    { id: "checkout", label: "Check out" },
    { id: "branch-here", label: "Create branch here…" },
    { id: "cherry-pick", label: "Cherry-pick" },
    { id: "revert", label: "Revert" },
    { id: "reset-soft", label: `Soft reset to ${short}` },
    { id: "reset-mixed", label: `Mixed reset to ${short}` },
    { id: "reset-hard", label: `Hard reset to ${short}…`, tone: "danger" },
  ];
}

/** The listed branch a branch target names: the one with its name and, for a remote branch, its remote; a local and a remote branch can share a name. */
export const findBranch = (branches: Branch[], target: { name: string; remote?: string }): Branch | undefined =>
  branches.find((b) => b.name === target.name && b.remote === target.remote);

/** The popup height for `count` menu rows: each row 32 px with 2 px between them, and 8 px of padding on both sides. */
export const menuHeight = (count: number): number => count * 32 + Math.max(count - 1, 0) * 2 + 16;

/** The props of the menu for `target`. */
export const menuProps = ({ root, on, target, items }: Omit<MenuProps, "role">): MenuProps => ({
  role: "menu",
  root,
  on,
  target,
  items,
});

type Fields = Record<string, unknown>;

const record = (value: unknown): Fields | undefined =>
  typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Fields) : undefined;

const TARGETS: Record<string, (f: Fields) => MenuTarget | undefined> = {
  branch: ({ name, remote }) =>
    typeof name !== "string" || (remote !== undefined && typeof remote !== "string")
      ? undefined
      : remote === undefined
        ? { kind: "branch", name }
        : { kind: "branch", name, remote },
  stash: ({ sha }) => (typeof sha === "string" ? { kind: "stash", sha } : undefined),
  worktree: ({ path }) => (typeof path === "string" ? { kind: "worktree", path } : undefined),
  commit: ({ sha }) => (typeof sha === "string" ? { kind: "commit", sha } : undefined),
  file: ({ section, path }) =>
    isOneOf(SECTIONS, section) && typeof path === "string" ? { kind: "file", section, path } : undefined,
  section: ({ section }) => (isOneOf(SECTIONS, section) ? { kind: "section", section } : undefined),
  header: ({ id }) => (isOneOf(HEADERS, id) ? { kind: "header", id } : undefined),
};

function parseTarget(value: unknown): MenuTarget | undefined {
  const t = record(value),
    kind = t?.["kind"];
  return t !== undefined && typeof kind === "string" && Object.hasOwn(TARGETS, kind) ? TARGETS[kind]?.(t) : undefined;
}

const ITEM_IDS: Record<Exclude<MenuTarget["kind"], "header">, readonly MenuItem["id"][]> = {
  branch: BRANCH_ITEM_IDS,
  stash: STASH_ITEM_IDS,
  worktree: WORKTREE_ITEM_IDS,
  commit: COMMIT_ITEM_IDS,
  file: FILE_ITEM_IDS,
  section: SECTION_ITEM_IDS,
};

/** The item ids the menu of `target` may hold: its kind's, and for a header only that header's one. */
const itemIdsOf = (target: MenuTarget): readonly MenuItem["id"][] =>
  target.kind === "header" ? [HEADER_ITEM_IDS[target.id]] : ITEM_IDS[target.kind];

/** Whether `value` is one of `ids`, narrowing it to their type. */
const isOneOf = <Id extends string>(ids: readonly Id[], value: unknown): value is Id =>
  typeof value === "string" && (ids as readonly string[]).includes(value);

/** The items of a menu whose ids are all ids of `kind`'s menu; one unknown id refuses them all. */
function parseItems(value: unknown, target: MenuTarget): MenuItem[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const items: MenuItem[] = [];
  for (const raw of value) {
    const item = record(raw),
      id = item?.["id"],
      label = item?.["label"];
    if (!isOneOf(itemIdsOf(target), id) || typeof label !== "string") return undefined;
    items.push(item?.["tone"] === "danger" ? { id, label, tone: "danger" } : { id, label });
  }
  return items;
}

/** The props a menu opened with, when they are a complete menu. */
export function parseMenuProps(value: unknown): MenuProps | undefined {
  const p = record(value),
    target = parseTarget(p?.["target"]),
    items = target === undefined ? undefined : parseItems(p?.["items"], target);
  const root = p?.["root"],
    on = p?.["on"];
  if (
    p?.["role"] !== "menu" ||
    typeof root !== "string" ||
    (on !== null && typeof on !== "string") ||
    target === undefined ||
    items === undefined
  )
    return undefined;
  return { role: "menu", root, on, target, items };
}

/** The pick in the shared key when its seq is above the one already handled; a missing or malformed value is none. */
export function pendingPick(stored: unknown, handled: number): { seq: number; pick: MenuPick } | undefined {
  const s = record(stored),
    p = record(s?.["pick"]),
    target = parseTarget(p?.["target"]);
  const seq = s?.["seq"],
    root = p?.["root"],
    on = p?.["on"],
    item = p?.["item"];
  if (typeof seq !== "number" || !Number.isFinite(seq) || seq <= handled) return undefined;
  if (
    typeof root !== "string" ||
    (on !== null && typeof on !== "string") ||
    target === undefined ||
    !isOneOf(itemIdsOf(target), item)
  )
    return undefined;
  return { seq, pick: { root, on, target, item } };
}
