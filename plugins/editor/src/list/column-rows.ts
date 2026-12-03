import { groupBranches, type Branch, type Labeled } from "./branches.ts";
import { moreNotShown, type BranchCommit } from "./commits.ts";
import { hasMore, type Commit, type Row } from "./graph.ts";
import { branchMenu, commitMenu, stashMenu, worktreeMenu, type MenuItem, type MenuTarget, type Section } from "./menus.ts";
import type { BranchCommits } from "./ops.ts";
import type { Stash } from "./stashes.ts";
import type { FileChange } from "./status.ts";
import type { Worktree } from "./worktrees.ts";

export type { Section };

/** One file row of the changes list: the selection key (the same path in two sections is two rows), its section and path. */
export type Entry = { key: string; section: Section; path: string };

/** One row of the files column: a section header, a file, or the text of an open Changes section with no files. */
export type ColumnRow =
  | { kind: "header"; key: string; section: Section; count: number; folded: boolean }
  | { kind: "file"; key: string; section: Section; path: string; file: FileChange }
  | { kind: "empty"; key: string };

/** A drawn section: its files and whether it is folded. */
export type SectionFiles = { section: Section; files: readonly FileChange[]; folded: boolean };

/** What a click on a row does: fold or unfold its section, or show its file. */
export type Click = { kind: "toggle"; section: Section } | { kind: "show"; entry: Entry };

/** The popup menu a right-click on a row opens: the row it names and its items. */
export type RowMenu = { target: MenuTarget; items: MenuItem[] };

/** The selection key of a file row: the same path in two sections is two rows. */
export const selectionKey = (section: Section, path: string): string => `${section}:${path}`;

const headerKey = (section: Section): string => `header:${section}`;

const EMPTY_KEY = "empty:changes";

/**
 * The rows of the files column, in order.
 *
 * Each section gives its header, then one row per file unless it is folded; an open Changes section
 * with no files gives one empty-text row after its header. Every key is unique and the same for
 * the same row across builds.
 *
 * @param sections - The drawn sections in order, with their files and fold state.
 * @returns The column rows.
 */
export function filesColumnRows(sections: readonly SectionFiles[]): ColumnRow[] {
  const rows: ColumnRow[] = [];
  for (const { section, files, folded } of sections) {
    rows.push({ kind: "header", key: headerKey(section), section, count: files.length, folded });
    if (folded) continue;
    for (const file of files) rows.push({ kind: "file", key: selectionKey(section, file.path), section, path: file.path, file });
    if (section === "changes" && files.length === 0) rows.push({ kind: "empty", key: EMPTY_KEY });
  }
  return rows;
}

/**
 * One row of the sections column: a fold header (of a section or folder, by its fold id), a branch, a commit,
 * the dim "<n> more not shown" line, a graph row, a stash, a worktree, or a "Load more" row of the commits or the graph.
 * `indent` is the left padding in px; a branch row's `onBranch` tells whether the branch list holds a current branch.
 */
export type SectionRow =
  | { kind: "header"; key: string; id: string; title: string; count: number; indent: number; folded: boolean }
  | { kind: "branch"; key: string; label: string; branch: Branch; indent: number; onBranch: boolean }
  | { kind: "commit"; key: string; commit: BranchCommit; indent: number }
  | { kind: "notShown"; key: string; text: string }
  | { kind: "graph"; key: string; row: Row; width: number }
  | { kind: "stash"; key: string; stash: Stash }
  | { kind: "worktree"; key: string; worktree: Worktree }
  | { kind: "more"; key: string; list: "commits" | "graph" };

/** What the sections column is built from: the lists as read, how many graph pages were asked for, and the fold state by fold id. */
export type SectionsData = {
  branches: readonly Branch[];
  commits: BranchCommits;
  stashes: readonly Stash[];
  worktrees: readonly Worktree[];
  graph: { commits: readonly Commit[]; rows: readonly Row[]; width: number; pages: number };
  isFolded: (id: string) => boolean;
};

/** What a click on a sections row does: fold or unfold a header, switch to a branch, open a worktree, or ask for one more page. */
export type SectionClick =
  | { kind: "toggle"; id: string }
  | { kind: "pick"; branch: Branch }
  | { kind: "open-worktree"; worktree: Worktree }
  | { kind: "load-more"; list: "commits" | "graph" };

const HEADER_MENUS: Record<string, { id: "branches" | "stashes" | "worktrees"; item: MenuItem }> = {
  branches: { id: "branches", item: { id: "new-branch", label: "New branch…" } },
  stashes: { id: "stashes", item: { id: "stash", label: "Stash changes…" } },
  worktrees: { id: "worktrees", item: { id: "new-worktree", label: "New worktree…" } },
};

/** The key of a branch row: a local and a remote branch of one name are two rows; git ref names hold no colon, so the parts cannot run together. */
const branchKey = (b: Branch): string => (b.remote === undefined ? `branch:local:${b.name}` : `branch:remote:${b.remote}:${b.name}`);

/**
 * The rows of the sections column, in draw order.
 *
 * Branches (plain names, then folders, then the remotes), Commits (Outgoing and Incoming subgroups only
 * when they hold commits, then the history and "Load more" while the last page was full), Stashes,
 * Worktrees and Graph (rows and "Load more" while the last page held a full 200). A folded header gives
 * no rows below it. Every key is unique and depends on the row's value, never its position.
 *
 * @param data - The lists, graph layout and fold state.
 * @returns The column rows.
 */
export function sectionsColumnRows(data: SectionsData): SectionRow[] {
  const { branches, commits, stashes, worktrees, graph, isFolded } = data;
  return [
    ...branchRows(branches, isFolded),
    ...commitRows(commits, branches.find(b => b.current), isFolded),
    ...listRows(isFolded, "stashes", "Stashes", stashes.map((stash): SectionRow => ({ kind: "stash", key: `stash:${stash.sha}`, stash }))),
    ...listRows(isFolded, "worktrees", "Worktrees", worktrees.map((worktree): SectionRow => ({ kind: "worktree", key: `worktree:${worktree.path}`, worktree }))),
    ...graphRows(graph, isFolded),
  ];
}

type Fold = (id: string) => boolean;
type HeaderRow = Extract<SectionRow, { kind: "header" }>;

const headerOf = (isFolded: Fold, id: string, title: string, count: number, indent: number): HeaderRow =>
  ({ kind: "header", key: `header:${id}`, id, title, count, indent, folded: isFolded(id) });

/** A header with the rows under it, which a folded header hides. */
const under = (head: HeaderRow, rows: () => SectionRow[]): SectionRow[] => (head.folded ? [head] : [head, ...rows()]);

/** A header of a flat list with its rows. */
const listRows = (isFolded: Fold, id: string, title: string, rows: SectionRow[]): SectionRow[] =>
  under(headerOf(isFolded, id, title, rows.length, 8), () => rows);

function branchRows(branches: readonly Branch[], isFolded: Fold): SectionRow[] {
  const onBranch = branches.some(b => b.current);
  const row = (label: string, branch: Branch, indent: number): SectionRow => ({ kind: "branch", key: branchKey(branch), label, branch, indent, onBranch });
  const folder = (id: string, name: string, entries: readonly Labeled[], indent: number): SectionRow[] =>
    under(headerOf(isFolded, id, `${name}/`, entries.length, indent), () => entries.map(e => row(e.label, e.branch, indent + 18)));
  const { top, folders, remotes } = groupBranches(branches);
  const remoteCount = remotes.reduce((n, r) => n + r.branches.length, 0);
  return under(headerOf(isFolded, "branches", "Branches", branches.length, 8), () => [
    ...top.map(b => row(b.name, b, 26)),
    ...folders.flatMap(f => folder(`branches/${f.name}`, f.name, f.branches, 26)),
    ...remotes.length === 0 ? [] : under(headerOf(isFolded, "branches/remote:", "Remotes", remoteCount, 26), () => remotes.flatMap(r => folder(`branches/remote:${r.name}`, r.name, r.branches, 44))),
  ]);
}

function commitRows({ outgoing, incoming, history, more }: BranchCommits, current: Branch | undefined, isFolded: Fold): SectionRow[] {
  const row = (group: string, commit: BranchCommit, indent: number): SectionRow => ({ kind: "commit", key: `commit:${group}:${commit.sha}`, commit, indent });
  const subgroup = (group: string, title: string, count: number, list: readonly BranchCommit[]): SectionRow[] => {
    if (list.length === 0) return [];
    const text = moreNotShown(count, list.length);
    const notShown: SectionRow[] = text === undefined ? [] : [{ kind: "notShown", key: `not-shown:${group}`, text }];
    return under(headerOf(isFolded, `commits-${group}`, title, count, 18), () => [...list.map(c => row(group, c, 44)), ...notShown]);
  };
  const count = isFolded("commits") ? 0 : history.length;
  return under(headerOf(isFolded, "commits", "Commits", count, 8), () => [
    ...subgroup("outgoing", "Outgoing", current?.ahead ?? 0, outgoing),
    ...subgroup("incoming", "Incoming", current?.behind ?? 0, incoming),
    ...history.map(c => row("history", c, 26)),
    ...more ? [{ kind: "more" as const, key: "more:commits", list: "commits" as const }] : [],
  ]);
}

function graphRows({ commits, rows, width, pages }: SectionsData["graph"], isFolded: Fold): SectionRow[] {
  const count = isFolded("graph") ? 0 : commits.length;
  return under(headerOf(isFolded, "graph", "Graph", count, 8), () => [
    ...rows.map((row): SectionRow => ({ kind: "graph", key: `graph:${row.commit.sha}`, row, width })),
    ...hasMore(commits.length, pages) ? [{ kind: "more" as const, key: "more:graph", list: "graph" as const }] : [],
  ]);
}

/**
 * What a click on the sections row with `key` does.
 *
 * @param rows - The sections rows as drawn.
 * @param key - The key the list reported.
 * @returns The fold of a header, the branch to switch to, the worktree to open, the list to load more of, or none for a commit, graph or stash row, the not-shown line or a key no longer listed.
 */
export function sectionClickOf(rows: readonly SectionRow[], key: string): SectionClick | undefined {
  const row = rows.find(r => r.key === key);
  if (row?.kind === "header") return { kind: "toggle", id: row.id };
  if (row?.kind === "branch") return { kind: "pick", branch: row.branch };
  if (row?.kind === "worktree") return { kind: "open-worktree", worktree: row.worktree };
  if (row?.kind === "more") return { kind: "load-more", list: row.list };
  return undefined;
}

/**
 * The menu a right-click on the sections row with `key` opens.
 *
 * A branch, commit, graph, stash or worktree row opens that row's menu; the Branches, Stashes and
 * Worktrees headers open their one item: "New branch…", "Stash changes…" or "New worktree…".
 *
 * @param rows - The sections rows as drawn.
 * @param key - The key the list reported.
 * @returns The target and items, or none for any other header, a Load more row, the not-shown line or a key no longer listed.
 */
export function sectionMenuOf(rows: readonly SectionRow[], key: string): RowMenu | undefined {
  const row = rows.find(r => r.key === key);
  if (row?.kind === "header") return headerMenu(row.id);
  if (row?.kind === "branch") return { target: { kind: "branch", name: row.branch.name, ...row.branch.remote === undefined ? {} : { remote: row.branch.remote } }, items: branchMenu(row.branch, row.onBranch) };
  if (row?.kind === "worktree") return { target: { kind: "worktree", path: row.worktree.path }, items: worktreeMenu(row.worktree) };
  if (row?.kind === "stash") return { target: { kind: "stash", sha: row.stash.sha }, items: stashMenu() };
  const sha = row?.kind === "commit" ? row.commit.sha : row?.kind === "graph" ? row.row.commit.sha : undefined;
  return sha === undefined ? undefined : { target: { kind: "commit", sha }, items: commitMenu(sha) };
}

const headerMenu = (id: string): RowMenu | undefined => {
  const action = Object.hasOwn(HEADER_MENUS, id) ? HEADER_MENUS[id] : undefined;
  return action === undefined ? undefined : { target: { kind: "header", id: action.id }, items: [action.item] };
};

/**
 * What a click on a files row does.
/**
 * What a click on the row with `key` does.
 *
 * @param rows - The column rows as drawn.
 * @param key - The key the list reported.
 * @returns A fold of the header's section, the file to show, or none for the empty-text row or a key no longer listed.
 */
export function clickOf(rows: readonly ColumnRow[], key: string): Click | undefined {
  const row = rows.find(r => r.key === key);
  if (row?.kind === "header") return { kind: "toggle", section: row.section };
  if (row?.kind === "file") return { kind: "show", entry: { key: row.key, section: row.section, path: row.path } };
  return undefined;
}

/**
 * The menu a right-click on the row with `key` opens.
 *
 * A Changes file offers "Stage changes", a Staged Changes file "Unstage changes"; the Changes header
 * offers "Stage all changes" while it has files, the Staged Changes header "Unstage all changes".
 *
 * @param rows - The column rows as drawn.
 * @param key - The key the list reported.
 * @returns The target and items, or none for a Merge Changes row, the empty-text row or a key no longer listed.
 */
export function menuOf(rows: readonly ColumnRow[], key: string): RowMenu | undefined {
  const row = rows.find(r => r.key === key);
  if (row?.kind === "file") {
    if (row.section === "changes") return { target: { kind: "file", section: row.section, path: row.path }, items: [{ id: "stage", label: "Stage changes" }] };
    if (row.section === "staged") return { target: { kind: "file", section: row.section, path: row.path }, items: [{ id: "unstage", label: "Unstage changes" }] };
  }
  if (row?.kind === "header") {
    if (row.section === "changes" && row.count > 0) return { target: { kind: "section", section: row.section }, items: [{ id: "stage-all", label: "Stage all changes" }] };
    if (row.section === "staged") return { target: { kind: "section", section: row.section }, items: [{ id: "unstage-all", label: "Unstage all changes" }] };
  }
  return undefined;
}
