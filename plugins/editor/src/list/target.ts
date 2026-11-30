import type { Exec } from "../kernel/exec.ts";

/** What the changes list hands the diff pane: the file to show and a counter that grows with each click, so a click on the same file still reloads it. Declared here and in the diff mod, because a mod cannot import from another mod's folder. */
export type DiffTarget = { root: string; path: string; on: string | null; seq: number };

/** The shared key of the diff pane's target map, which the list writes. */
export const TARGETS_KEY = "editor-diff.targets";

/** The keys the same values were stored under before the rename; read only while the new key holds nothing, never written. */
export const EARLIER_TARGETS_KEY = "my-diff.targets";

/** What a reader uses for a value stored under a renamed key: the new key's value, even when it is false, else the earlier key's. */
export function renamedKey<T>(current: T | null | undefined, earlier: T | undefined): T | undefined {
  return current ?? earlier;
}

/** The seq for the next click: one above the last target in the shared slot, so it grows even across a reloaded list. */
export function nextSeq(previous: unknown): number {
  const seq = typeof previous === "object" && previous !== null && "seq" in previous ? previous.seq : undefined;
  return typeof seq === "number" && Number.isFinite(seq) ? seq + 1 : 1;
}

function asEntry(value: unknown): DiffTarget | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const { root, path, on, seq } = value as Record<string, unknown>;
  if (typeof root !== "string" || typeof path !== "string" || typeof seq !== "number" || !Number.isFinite(seq)) return undefined;
  return { root, path, on: typeof on === "string" ? on : null, seq };
}

/**
 * The shared map after a click in one space: that space's entry holds the file with a seq one above its previous entry, other open spaces keep theirs, and entries of spaces no longer open are dropped.
 * A previous value that is not a map of targets counts as empty, entry by entry.
 */
export function nextTargets(
  previous: unknown,
  space: string,
  file: { root: string; path: string; on: string | null },
  open: readonly string[],
): Record<string, DiffTarget> {
  const old = typeof previous === "object" && previous !== null && !Array.isArray(previous) ? Object.entries(previous) : [];
  const next: Record<string, DiffTarget> = {};
  for (const [id, value] of old) {
    const entry = asEntry(value);
    if (entry && id !== space && open.includes(id)) next[id] = entry;
  }
  const own = old.find(([id]) => id === space)?.[1];
  next[space] = { ...file, seq: nextSeq(asEntry(own)) };
  return next;
}

/** The props of a diff pane the list opens: its space, so the pane follows that space's entry, and the target it starts on. */
export function paneProps(space: string, target: DiffTarget): Record<string, unknown> {
  return { space, ...target };
}

export type DiffAction = { kind: "focus"; pane: string } | { kind: "split"; pane: string } | { kind: "tab" };

/**
 * What a click on a changed file does, so every click lands in one diff pane: a diff pane of the focused tab gets focus (the first, in panes() order),
 * else one in another tab of the focused space (`tabs`, its tab ids); otherwise a new diff pane opens right of the focused pane.
 * Focus on a layout block has no model pane to split, so with no diff pane the diff opens in a new tab. With nothing focused nothing happens.
 */
export function diffTarget({ panes, focused, tabs = [] }: {
  panes: readonly { pane: string; mod?: string; tab: string }[];
  focused: { tab: string; pane: string | null } | null;
  tabs?: readonly string[];
}): DiffAction | undefined {
  if (!focused) return undefined;
  const diffs = panes.filter(p => p.mod === "editor-diff");
  const shown = diffs.find(p => p.tab === focused.tab) ?? diffs.find(p => tabs.includes(p.tab));
  if (shown) return { kind: "focus", pane: shown.pane };
  return focused.pane === null ? { kind: "tab" } : { kind: "split", pane: focused.pane };
}

/** The direction of a plain up or down keystroke; a chord such as shift-down or cmd-alt-down gives nothing, so it reaches its own binding. */
export function arrowDirection(keystroke: string): "up" | "down" | undefined {
  return keystroke === "down" || keystroke === "up" ? keystroke : undefined;
}

/**
 * The row key an arrow key selects over the visible rows in order: down gives the next and up the previous, staying at the ends.
 * A key names a row, so the same path in two sections is two keys. With nothing selected, or a selected key no longer visible, down gives the first and up the last. No rows give nothing.
 *
 * @param keys - The keys of the visible rows, in display order.
 * @param selected - The key of the selected row, if any.
 * @param direction - The arrow pressed.
 * @returns The key to select.
 */
export function nextSelection(keys: readonly string[], selected: string | undefined, direction: "up" | "down"): string | undefined {
  if (keys.length === 0) return undefined;
  const at = selected === undefined ? -1 : keys.indexOf(selected);
  if (at < 0) return direction === "down" ? keys[0] : keys[keys.length - 1];
  return keys[Math.min(keys.length - 1, Math.max(0, at + (direction === "down" ? 1 : -1)))];
}

/** What Space does on the selected row: stage in Changes, unstage in Staged Changes, nothing on a conflict, an unknown section or no selection. The key is "section:path"; the path may hold colons. */
export function toggleOf(selectedKey: string | undefined): { kind: "stage" | "unstage"; path: string } | undefined {
  if (selectedKey === undefined) return undefined;
  const at = selectedKey.indexOf(":");
  if (at < 0) return undefined;
  const section = selectedKey.slice(0, at), path = selectedKey.slice(at + 1);
  return section === "changes" ? { kind: "stage", path } : section === "staged" ? { kind: "unstage", path } : undefined;
}

export type StageAllPlan = { kind: "everything" } | { kind: "paths"; paths: string[]; note?: string };

/**
 * What the Changes header's stage-all does. The list keeps only its first entries, so when it is cut off and no entry of the whole status is conflicted every change is staged (`add -A`);
 * with a conflict anywhere, even past the listed entries, `add -A` would mark it resolved, so only the listed Changes paths are staged and the note says more files remain.
 *
 * @param lists - The Changes entries, whether any status entry is conflicted, and whether the Changes list was cut off.
 * @returns Everything, or the paths to stage (empty when there is nothing to do) with an optional note.
 */
export function stageAllPlan({ changes, conflicted, limited }: { changes: readonly { path: string }[]; conflicted: boolean; limited: boolean }): StageAllPlan {
  const paths = changes.map(f => f.path);
  if (!limited) return { kind: "paths", paths };
  if (!conflicted) return { kind: "everything" };
  return { kind: "paths", paths, note: "Staged the listed files; more changed files are not shown" };
}

export type CommitPlan = "index" | "ask" | "stage-all" | "nothing";

/**
 * What Commit does: with a staged file it commits the index alone; with nothing staged but changed files it asks before staging all, or stages all at once when the person chose Always.
 * With only conflicted files it still commits the index, so git's refusal names the unmerged files; with every list empty there is nothing to commit,
 * unless a merge, cherry-pick or revert is in progress: a merge resolved to "ours" lists no change yet git still concludes it with a commit.
 *
 * @param lists - The Staged Changes, Changes and Merge Changes entries, whether Always was chosen, and whether a merge, cherry-pick or revert is in progress.
 * @returns "index", "ask", "stage-all" or "nothing".
 */
export function commitPlan({ staged, changes, conflicts, always, inProgress }: { staged: readonly unknown[]; changes: readonly unknown[]; conflicts: readonly unknown[]; always: boolean; inProgress: boolean }): CommitPlan {
  if (staged.length > 0) return "index";
  if (changes.length > 0) return always ? "stage-all" : "ask";
  return conflicts.length > 0 || inProgress ? "index" : "nothing";
}

/**
 * Which empty text the Changes section shows: "all" (the full empty message) when no section holds a file, "unstaged" when only Changes is empty,
 * and nothing while Changes lists a file.
 *
 * @param lists - The Staged Changes, Changes and Merge Changes entries.
 * @returns The choice, or undefined when Changes is not empty.
 */
export function emptyChangesText({ staged, changes, conflicts }: { staged: readonly unknown[]; changes: readonly unknown[]; conflicts: readonly unknown[] }): "all" | "unstaged" | undefined {
  if (changes.length > 0) return undefined;
  return staged.length === 0 && conflicts.length === 0 ? "all" : "unstaged";
}

/** How many different files the lists hold, a path in several lists counted once. */
export function distinctFiles(lists: readonly (readonly { path: string }[])[]): number {
  return new Set(lists.flat().map(f => f.path)).size;
}

/**
 * The folder the changes panel reads (`at`) and the terminal folder to remember (`last`): what the focus gives, except while a mod
 * (such as the diff pane) has focus, which has no folder of its own; then the last terminal's folder in the same space stays,
 * so a click in the diff pane does not empty the list. A focused terminal becomes the remembered one for its space.
 */
export function panelLocation<L>(
  focus: { space: string; terminal: string | null } | null,
  read: L,
  last: { space: string; at: L } | undefined,
): { at: L; last: { space: string; at: L } | undefined } {
  if (focus && focus.terminal !== null) return { at: read, last: { space: focus.space, at: read } };
  return { at: focus && last?.space === focus.space ? last.at : read, last };
}

/**
 * The added count of each untracked file, by path, from one grep run in the repository root on the panel's machine: the lines of each file, a binary file counting 0 and no file's text reaching the panel.
 * Grep prints one `<path>:<count>\n` record per file in the order given, none for a binary or unreadable file (some greps print `<path>:0` for a binary). So the paths are walked in order with a cursor into the output: a path takes the count only when the output continues with exactly its record, else it counts 0 and the cursor stays. A failed run (no grep, an unreachable machine) counts every path 0.
 */
export async function untrackedAdds(
  run: Exec,
  root: string,
  paths: readonly string[],
  on: string | null,
): Promise<Record<string, number>> {
  if (paths.length === 0) return {};
  const stdout = await run("env", ["LC_ALL=C", "grep", "-c", "-I", "-H", "-e", "", "--", ...paths], { cwd: root, on })
    .then(result => result.stdout, () => "");
  const counts: Record<string, number> = {};
  let cursor = 0;
  for (const path of paths) {
    counts[path] = 0;
    const head = `${path}:`;
    if (!stdout.startsWith(head, cursor)) continue;
    const end = stdout.indexOf("\n", cursor + head.length);
    const digits = end < 0 ? "" : stdout.slice(cursor + head.length, end);
    if (!/^\d+$/.test(digits)) continue;
    counts[path] = Number(digits);
    cursor = end + 1;
  }
  return counts;
}

/** The header's added and removed totals over every listed file. */
export function totals(files: readonly { add: number; del: number }[]): { add: number; del: number } {
  return { add: files.reduce((n, f) => n + f.add, 0), del: files.reduce((n, f) => n + f.del, 0) };
}
