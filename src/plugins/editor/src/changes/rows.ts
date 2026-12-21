import { foldRows, parseDiff, type Cell, type Row } from "./diff.ts";
import type { Exec } from "../kernel/exec.ts";
import { applyReplacements, ReplacePattern, resolveReplacement, type Replacement } from "../kernel/replace.ts";
import {
  isCommitId,
  parseViewTarget,
  type AtTarget,
  type DiffTarget,
  type MatchRange,
  type ReplaceTarget,
  type ViewTarget,
} from "../kernel/view-targets.ts";
export { TARGETS_KEY, EARLIER_TARGETS_KEY } from "../kernel/view-targets.ts";

export type { AtTarget, DiffTarget, ReplaceTarget, ViewTarget };

/** The shared key of the wrap choice the diff pane writes; the target map's keys live in the kernel, beside the target schema. */
export const WRAP_KEY = "editor-diff.wrap";

/** The key the wrap choice was stored under before the rename; read only while the new key holds nothing, never written. */
export const EARLIER_WRAP_KEY = "my-diff.wrap";

/** What a reader uses for a value stored under a renamed key: the new key's value, even when it is false, else the earlier key's. Same rule as in the list mod, declared in both because a mod cannot import from another mod's folder. */
export function renamedKey<T>(current: T | null | undefined, earlier: T | undefined): T | undefined {
  return current ?? earlier;
}

/** The target in a shared slot or in props, or undefined when the value is not one. */
export const asTarget = parseViewTarget;

/** Whether a pane has to load again: the target it should show is not the one it shows. */
export function differsFrom(next: ViewTarget, shown: ViewTarget | undefined): boolean {
  if (!shown || next.root !== shown.root || next.path !== shown.path || next.on !== shown.on || next.seq !== shown.seq)
    return true;
  if (next.kind === "at" && shown.kind === "at") return rangeDiffers(next, shown);
  if (next.kind === "replace" && shown.kind === "replace") return replaceDiffers(next, shown);
  return next.kind !== shown.kind;
}

const replaceDiffers = (a: ReplaceTarget, b: ReplaceTarget): boolean =>
  a.replace !== b.replace ||
  a.preserveCase !== b.preserveCase ||
  a.focus !== b.focus ||
  a.query.pattern !== b.query.pattern ||
  a.query.isRegExp !== b.query.isRegExp ||
  a.query.isCaseSensitive !== b.query.isCaseSensitive ||
  a.query.isWordMatch !== b.query.isWordMatch ||
  a.matches.length !== b.matches.length ||
  a.matches.some((range, i) => {
    const other = b.matches[i];
    return (
      !other ||
      a.texts[i] !== b.texts[i] ||
      range.startLine !== other.startLine ||
      range.startColumn !== other.startColumn ||
      range.endLine !== other.endLine ||
      range.endColumn !== other.endColumn
    );
  });

const rangeDiffers = (a: AtTarget, b: AtTarget): boolean =>
  a.line !== b.line || a.column !== b.column || a.endLine !== b.endLine || a.endColumn !== b.endColumn;

/** Whether a 10 s tick reloads: only a file on another machine, which no folder watch sees, and never over a load still running. */
export function reloadsOnTick(target: ViewTarget | undefined, loading: boolean): boolean {
  return target?.on != null && !loading;
}

/** The target a pane shows: the entry of the space named in its props, else of the focused space when the props name none; failing both, the target in its props. */
export function targetToShow(shared: unknown, props: unknown, focusedSpace?: unknown): ViewTarget | undefined {
  const named = typeof props === "object" && props !== null ? (props as Record<string, unknown>)["space"] : undefined;
  const space = typeof named === "string" ? named : typeof focusedSpace === "string" ? focusedSpace : undefined;
  if (typeof space === "string" && typeof shared === "object" && shared !== null && !Array.isArray(shared)) {
    const entry = asTarget(Object.entries(shared).find(([id]) => id === space)?.[1]);
    if (entry) return entry;
  }
  return asTarget(props);
}

/**
 * The index in the displayed rows of a row of `rows`: the row itself, or the hidden-lines row that holds it
 * when its run is folded. A file shown at a line draws its rows unfolded, so the index is the same.
 *
 * @param {ViewTarget} target - Target shown by the diff pane.
 * @param {readonly Row[]} rows - Unfolded rows of the view.
 * @param {number} context - Unchanged context rows kept around each change block.
 * @param {ReadonlySet<number>} expanded - Hidden-run ids the viewer expanded.
 * @param {number} index - Zero-based row index in `rows`.
 * @returns {number} Zero-based index in the displayed rows.
 */
export function shownIndexOf(
  target: ViewTarget,
  rows: readonly Row[],
  context: number,
  expanded: ReadonlySet<number>,
  index: number,
): number {
  if (target.kind === "at") return index;
  if (index < 0) return 0;
  let covered = 0;
  let shown = 0;
  for (const segment of foldRows(rows, context, expanded)) {
    const hidden = segment.kind === "hidden";
    const size = hidden ? segment.count : segment.rows.length;
    if (index < covered + size) return hidden ? shown : shown + index - covered;
    covered += size;
    shown += hidden ? 1 : size;
  }
  return Math.max(shown - 1, 0);
}

/** A range to highlight on one row: UTF-16 columns of the row's text, the end exclusive. */
export type RowMark = { row: number; start: number; end: number };

/**
 * What the pane draws: rows, or one message in their place; `deleted` is set when the file no longer exists in
 * the working tree. A file shown at a line also reports the row to centre (none for a file with no rows) and the
 * ranges to highlight.
 */
export type View =
  | { kind: "rows"; rows: Row[]; deleted?: true; center?: number; marks?: RowMark[] }
  | { kind: "message"; text: string; deleted?: true };

export type DisplayRow =
  | { kind: "same"; left: Cell; right: Cell }
  | { kind: "change"; block: number; left?: Cell; right?: Cell }
  | { kind: "hidden"; id: number; label: string };

/** The Herdr calls the loader needs, so a test can stand in for them. */
export type Loader = {
  exec: Exec;
  readTextFile: (path: string, options?: { on?: string | null }) => Promise<string | null>;
  /**
   * The repositories (a folder on a machine) known to have a HEAD, kept by the caller across loads so the
   * check runs once per repository. A repository with no HEAD is never added, since its first commit creates
   * one; a failed diff removes the entry. Without it every load checks.
   */
  heads?: Set<string>;
};

/**
 * Reads write nothing under .git (no index refresh or lock, no fsmonitor cookie): the folder watch would see it, and every refresh would start the next one.
 * A path after `--` names exactly that file: `*`, `?` and `[` in a name are not patterns.
 */
export const DIFF_FLAGS = [
  "--literal-pathspecs",
  "--no-optional-locks",
  "-c",
  "core.fsmonitor=false",
  "-c",
  "diff.autoRefreshIndex=false",
  "-c",
  "diff.suppressBlankEmpty=false",
];

const message = (text: string): View => ({ kind: "message", text });

export const hiddenLabel = (count: number): string => `${count} hidden ${count === 1 ? "line" : "lines"}`;

/** Every line of a file git does not track as an added row, numbered from 1. */
export function untrackedRows(text: string): Row[] {
  const lines = text.split("\n");
  if (lines.at(-1) === "") lines.pop();
  return lines.map((line, i): Row => ({ kind: "change", block: 0, right: { line: i + 1, text: line } }));
}

/** Rows to draw: unchanged runs far from a change folded into one hidden row, unless their id is expanded. */
export function displayRows(rows: readonly Row[], context: number, expanded: ReadonlySet<number>): DisplayRow[] {
  return foldRows(rows, context, expanded).flatMap((segment): DisplayRow[] => {
    if (segment.kind === "hidden") return [{ kind: "hidden", id: segment.id, label: hiddenLabel(segment.count) }];
    return segment.rows.map((row): DisplayRow =>
      row.kind === "same"
        ? row
        : {
            kind: "change",
            block: row.block,
            ...(row.left && { left: row.left }),
            ...(row.right && { right: row.right }),
          },
    );
  });
}

/** The ranges of a match on the rows it covers: the first row from its column, the last up to its end column, those between whole; a range with no width on a row is left out. */
function marksOf(lines: readonly string[], target: AtTarget): RowMark[] {
  const marks: RowMark[] = [];
  for (let row = target.line; row <= target.endLine && row < lines.length; row++) {
    const length = lines[row]?.length ?? 0;
    const start = row === target.line ? target.column : 0;
    const end = Math.min(row === target.endLine ? target.endColumn : length, length);
    if (start < end) marks.push({ row, start, end });
  }
  return marks;
}

function splitLines(text: string): string[] {
  const lines = text.split(/\r?\n/);
  if (lines.at(-1) === "") lines.pop();
  return lines;
}

/** The file whole as unchanged rows, with the row to centre and the match marked; no git command runs. */
async function atView(deps: Loader, target: AtTarget): Promise<View> {
  const { root, path, on } = target;
  try {
    const text = await deps.readTextFile(`${root}/${path}`, { on });
    if (text === null) return message(`Cannot read ${path} (too large or unreadable)`);
    if (text.includes("\0")) return message("Binary file");
    const lines = splitLines(text);
    const rows = lines.map((line, i): Row => ({
      kind: "same",
      left: { line: i + 1, text: line },
      right: { line: i + 1, text: line },
    }));
    const marks = marksOf(lines, target);
    return rows.length === 0
      ? { kind: "rows", rows, marks }
      : { kind: "rows", rows, center: Math.min(target.line, rows.length - 1), marks };
  } catch (e) {
    return message(String(e));
  }
}

const FILE_CHANGED = "The file changed since the search";

/**
 * A maximal run of lines the ranges touch: its first and last line, the line the last range ends on (past
 * `last` when that range ends at the start of a line, which nothing on that line changes), and the replacements inside it.
 */
type Run = { first: number; last: number; endLine: number; replacements: Replacement[] };

/** The last line a range changes: a range that ends at the start of a later line leaves that line out. */
const lastTouched = ({ startLine, endLine, endColumn }: MatchRange): number =>
  endColumn === 0 && endLine > startLine ? endLine - 1 : endLine;

/** The runs of the replacements, in file order: ranges on the same or on adjacent touched lines join one run. */
function runsOf(replacements: readonly Replacement[]): Run[] {
  const runs: Run[] = [];
  const ordered = [...replacements].sort(
    (a, b) => a.range.startLine - b.range.startLine || a.range.startColumn - b.range.startColumn,
  );
  for (const replacement of ordered) {
    const { range } = replacement;
    const run = runs.at(-1);
    if (run && range.startLine <= run.last + 1) {
      run.last = Math.max(run.last, lastTouched(range));
      run.endLine = Math.max(run.endLine, range.endLine);
      run.replacements.push(replacement);
    } else {
      runs.push({
        first: range.startLine,
        last: lastTouched(range),
        endLine: range.endLine,
        replacements: [replacement],
      });
    }
  }
  return runs;
}

type FileEnd = "break" | "eof";

/** Appends one change block's side-by-side rows for `old` on the left and `fresh` on the right. */
function appendChangeBlock(
  rows: Row[],
  block: number,
  firstLine: number,
  shift: number,
  old: readonly string[],
  fresh: readonly string[],
): void {
  for (let i = 0; i < Math.max(old.length, fresh.length); i++) {
    const left = old[i];
    const right = fresh[i];
    rows.push({
      kind: "change",
      block,
      ...(left !== undefined && { left: { line: firstLine + 1 + i, text: left } }),
      ...(right !== undefined && { right: { line: firstLine + 1 + shift + i, text: right } }),
    });
  }
}

/** The rows of a file with the replacements applied: unchanged lines as same rows, each run of touched lines as one change block, and the row the block of the focused match starts at. */
function previewRows({
  lines,
  replacements,
  focusLine,
  fileEnd,
}: {
  lines: readonly string[];
  replacements: readonly Replacement[];
  focusLine: number;
  fileEnd: FileEnd;
}): { rows: Row[]; center: number | undefined } | undefined {
  const rows: Row[] = [];
  let center: number | undefined;
  let shift = 0;
  let next = 0;
  let block = 0;
  const copyUntil = (end: number): void => {
    for (; next < end; next++)
      rows.push({
        kind: "same",
        left: { line: next + 1, text: lines[next] ?? "" },
        right: { line: next + 1 + shift, text: lines[next] ?? "" },
      });
  };
  for (const run of runsOf(replacements)) {
    const changed = changedLines(lines, run, fileEnd);
    if (!changed) return undefined;
    const { old, fresh } = changed;
    if (old.length === 0 && fresh.length === 0) continue;
    copyUntil(run.first);
    if (focusLine >= run.first && focusLine <= run.last) center = rows.length;
    appendChangeBlock(rows, block, run.first, shift, old, fresh);
    block++;
    shift += fresh.length - old.length;
    next = run.first + old.length;
  }
  copyUntil(lines.length);
  return { rows, center };
}

/** The old and new lines of one run, or undefined when its replacements do not fit the lines. */
function changedLines(
  lines: readonly string[],
  run: Run,
  fileEnd: FileEnd,
): { old: string[]; fresh: string[] } | undefined {
  const last = Math.min(run.last, lines.length - 1);
  const old = lines.slice(run.first, last + 1);
  // A range ending at the start of the next line is applied with that line in the text; the line is left out of the block unless the replacement took the line break before it.
  const tail = run.endLine > last ? run.endLine : undefined;
  const source =
    tail === undefined ? old : [...old, ...lines.slice(last + 1, tail + 1), ...(tail >= lines.length ? [""] : [])];
  const shifted = run.replacements.map(({ range, expected, replacement }): Replacement => ({
    range: {
      startLine: range.startLine - run.first,
      startColumn: range.startColumn,
      endLine: range.endLine - run.first,
      endColumn: range.endColumn,
    },
    expected,
    replacement,
  }));
  const applied = applyReplacements(source.join("\n"), shifted);
  if (!applied.ok) return undefined;
  if (tail === undefined) {
    // At the end of a file with no final line break, applied.text is the true file suffix, so a trailing empty line from split(/\r?\n/) does not exist in the written file.
    const fresh =
      last === lines.length - 1 && fileEnd === "eof" ? splitLines(applied.text) : applied.text.split(/\r?\n/);
    return { old, fresh };
  }
  const fresh = applied.text.split(/\r?\n/);
  if (fresh.at(-1) === (lines[tail] ?? "")) fresh.pop();
  else if (tail < lines.length) old.push(...lines.slice(last + 1, tail + 1));
  return { old, fresh };
}

/** The file against itself with each match replaced as the replace engine resolves it, read without git; a file that no longer holds the ranges shows a message. */
async function replaceView(deps: Loader, target: ReplaceTarget): Promise<View> {
  const { root, path, on } = target;
  try {
    const text = await deps.readTextFile(`${root}/${path}`, { on });
    if (text === null) return message(`Cannot read ${path} (too large or unreadable)`);
    if (text.includes("\0")) return message("Binary file");
    const lines = splitLines(text);
    const pattern = new ReplacePattern(target.replace, target.query);
    const replacements = target.matches.map((range, i): Replacement => {
      const expected = target.texts[i] ?? "";
      const context = lines.slice(range.startLine, range.endLine + 1).join("\n");
      return {
        range,
        expected,
        replacement: resolveReplacement(pattern, target.preserveCase, expected, context),
      };
    });
    const applied = applyReplacements(text, replacements);
    const preview = applied.ok
      ? previewRows({
          lines,
          replacements,
          focusLine: target.matches[target.focus]?.startLine ?? 0,
          fileEnd: text.endsWith("\n") ? "break" : "eof",
        })
      : undefined;
    if (!preview) return message(FILE_CHANGED);
    return preview.center === undefined
      ? { kind: "rows", rows: preview.rows }
      : { kind: "rows", rows: preview.rows, center: preview.center };
  } catch (e) {
    return message(String(e));
  }
}

async function untrackedView(deps: Loader, { root, path, on }: DiffTarget): Promise<View> {
  const status = await deps.exec(
    "git",
    [...DIFF_FLAGS, "status", "--porcelain=v1", "-z", "--untracked-files=all", "--", path],
    { cwd: root, on },
  );
  if (status.code !== 0 || !status.stdout.startsWith("??")) return message("No changes");
  const text = await deps.readTextFile(`${root}/${path}`, { on });
  if (text === null) return message("Cannot read this file (too large or unreadable)");
  if (text.includes("\0")) return message("Binary file");
  return { kind: "rows", rows: untrackedRows(text) };
}

/** Git's empty tree: what a repository with no commits has in place of HEAD. */
export const EMPTY_TREE = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";

/** The id of the empty blob in the repository, as git hashes it (40 hex characters in a SHA-1 repository, 64 in a SHA-256 one); absent when git cannot say. */
async function emptyBlobId(deps: Loader, { root, on }: DiffTarget): Promise<string | undefined> {
  const hashed = await deps.exec("git", [...DIFF_FLAGS, "hash-object", "-t", "blob", "--no-filters", "/dev/null"], {
    cwd: root,
    on,
  });
  const id = hashed.stdout.trim();
  return hashed.code === 0 && /^[0-9a-f]+$/.test(id) ? id : undefined;
}

/** What to show for a non-empty diff that holds no rows, from the header lines git wrote. */
async function noRowsView(deps: Loader, target: DiffTarget, output: string): Promise<View> {
  if (/^Binary files .* differ$|^GIT binary patch$/m.test(output)) return message("Binary file changed");
  if (/^old mode \d+$/m.test(output) && /^new mode \d+$/m.test(output)) return message("Mode changed");
  return renamedView(output) ?? (await emptyFileView(deps, target, output)) ?? message("The diff has no lines");
}

/** The message for a rename with no content change, naming the old path. */
function renamedView(output: string): View | undefined {
  const from = /^similarity index 100%$/m.test(output) ? /^rename from (.+)$/m.exec(output)?.[1] : undefined;
  return from === undefined ? undefined : message(`Renamed from ${from}`);
}

/** The view of a diff whose blob ids say a file became or stopped being empty. Git prints blob ids abbreviated to a length that varies with the repository, so an id is the empty blob when it is a prefix of the full id git gives for it. */
async function emptyFileView(deps: Loader, target: DiffTarget, output: string): Promise<View | undefined> {
  const ids = /^index (?<from>[0-9a-f]+)\.\.(?<to>[0-9a-f]+)/m.exec(output)?.groups;
  if (ids?.from === undefined || ids.to === undefined) return undefined;
  const empty = await emptyBlobId(deps, target);
  if (empty === undefined) return undefined;
  const isEmpty = (id: string): boolean => id.length >= 4 && empty.startsWith(id);
  if (/^0+$/.test(ids.to) && isEmpty(ids.from)) return message("Empty file deleted");
  return isEmpty(ids.to) ? { kind: "rows", rows: [] } : undefined;
}

const headKey = ({ root, on }: DiffTarget): string => JSON.stringify([on ?? null, root]);

/** HEAD when the repository has one, else the empty tree; a HEAD found is remembered in `deps.heads`, so the next load skips the check. */
async function diffBase(deps: Loader, target: DiffTarget): Promise<string> {
  const key = headKey(target);
  if (deps.heads?.has(key)) return "HEAD";
  const head = await deps.exec("git", [...DIFF_FLAGS, "rev-parse", "--verify", "HEAD"], {
    cwd: target.root,
    on: target.on,
  });
  if (head.code !== 0) return EMPTY_TREE;
  deps.heads?.add(key);
  return "HEAD";
}

/** The view of a target: a diff target as `diffView` gives it, a file-at-line target as the file whole, unchanged. Every failure becomes a message. */
export function loadView(deps: Loader, target: ViewTarget): Promise<View> {
  if (target.kind === "at") return atView(deps, target);
  return target.kind === "replace" ? replaceView(deps, target) : diffView(deps, target);
}

/** The git arguments for a file's change in a commit, with renames, the old path named beside the new one: `git diff` of the parent against the commit, or `git diff-tree --root` for the root commit, which needs no empty-tree id and so reads a SHA-256 repository too. */
function commitDiffArgs({ commit, parent, path, oldPath }: DiffTarget & { commit: string }): string[] {
  const paths = oldPath === undefined || oldPath === path ? [path] : [oldPath, path];
  const flags = ["-U1000000", "-M", "--no-ext-diff", "--no-textconv", "--no-color"];
  if (parent === undefined)
    return [...DIFF_FLAGS, "diff-tree", "-p", "--root", "--no-commit-id", ...flags, commit, "--", ...paths];
  return [...DIFF_FLAGS, "diff", parent, commit, ...flags, "--", ...paths];
}

/** The view of one file's change in a commit, read with a single git diff; a commit or parent that is not an id is refused before anything runs. */
async function commitDiffView(deps: Loader, target: DiffTarget & { commit: string }): Promise<View> {
  if (!isCommitId(target.commit) || (target.parent !== undefined && !isCommitId(target.parent)))
    return message("Not a commit id");
  try {
    const diff = await deps.exec("git", commitDiffArgs(target), { cwd: target.root, on: target.on });
    if (diff.code !== 0) return message(diff.stderr.trim() || "git diff failed");
    return diff.stdout.trim() === "" ? message("No changes") : await viewOfDiff(deps, target, diff.stdout);
  } catch (e) {
    return message(String(e));
  }
}

/**
 * The path a `diff --git` header names when both sides name the same one, as git prints it: bare, or between double quotes with C-style escapes when git quotes it (a non-ASCII or control character, a quote or a backslash, which core.quotePath decides).
 * Two quoted sides are the same path exactly when their escaped text is the same, so nothing is unescaped.
 */
const HEADER = /^diff --git (?:a\/(?<bare>.+) b\/\k<bare>|"a\/(?<quoted>(?:[^"\\]|\\.)*)" "b\/\k<quoted>")$/gm;

/** Whether git's output is a type change (a file replaced by a symlink or the reverse), which it prints as two patches for one path: the file deleted, then the new one added. */
function isTypeChange(output: string): boolean {
  const paths = [...output.matchAll(HEADER)].map((m) => m.groups?.["bare"] ?? m.groups?.["quoted"]);
  return (
    paths.length === 2 &&
    paths[0] === paths[1] &&
    /^deleted file mode /m.test(output) &&
    /^new file mode /m.test(output)
  );
}

/** The view of git's non-empty unified diff of one file: its rows, or a message for a diff that does not parse or holds no rows; marked deleted when the file is gone. */
async function viewOfDiff(deps: Loader, target: DiffTarget, stdout: string): Promise<View> {
  if (isTypeChange(stdout)) return message("Type changed");
  const parsed = parseDiff(stdout);
  if (!parsed.ok) return message(parsed.reason);
  const view: View =
    parsed.rows.length === 0 ? await noRowsView(deps, target, stdout) : { kind: "rows", rows: parsed.rows };
  return /^deleted file mode /m.test(stdout) ? { ...view, deleted: true } : view;
}

/** The view of one file: HEAD (or the empty tree before the first commit) against the working tree, or an untracked file whole; a target that names a commit shows that commit's change to the file instead. */
async function diffView(deps: Loader, target: DiffTarget): Promise<View> {
  if (target.commit !== undefined) return commitDiffView(deps, { ...target, commit: target.commit });
  const { root, path, on } = target;
  const runDiff = async (): ReturnType<Loader["exec"]> => {
    const base = await diffBase(deps, target);
    return deps.exec(
      "git",
      [...DIFF_FLAGS, "diff", base, "-U1000000", "--no-ext-diff", "--no-textconv", "--no-color", "--", path],
      { cwd: root, on },
    );
  };
  try {
    let diff = await runDiff();
    // A remembered HEAD can vanish (a checkout of an orphan branch): forget it and run the check and the diff once more.
    if (diff.code !== 0 && deps.heads?.delete(headKey(target))) diff = await runDiff();
    if (diff.code !== 0) {
      deps.heads?.delete(headKey(target));
      return message(diff.stderr.trim() || "git diff failed");
    }
    return diff.stdout.trim() === "" ? await untrackedView(deps, target) : await viewOfDiff(deps, target, diff.stdout);
  } catch (e) {
    return message(String(e));
  }
}
