import type { Row } from "./diff.ts";
import type { DisplayRow } from "./rows.ts";

/** Which editor pane shows which file, as the editor mod records it in `shared("editor.claims")`. Declared here and in the Files panel, because a mod cannot import from another mod's folder. */
export type EditorClaims = Record<string, { token: string; path: string }>;
export type EditorTarget = { kind: "focus"; pane: string } | { kind: "split"; pane: string } | { kind: "tab" };

/** The open button's label: a Markdown file opens in the editor's Preview, its default view, so it says so; any other file opens to edit. Kept here because a mod cannot import the editor's `isMarkdown`. */
export const openLabel = (path: string): string =>
  /[^/\\]\.(md|markdown)$/i.test(path) ? "Open preview" : "Open in editor";

/** The open button's tooltip and accessible name: the button opens the file as it is on disk now, so a diff of a commit says "the current file" (a commit's version is not what opens); any other diff uses `openLabel`. */
export const openButtonLabel = (path: string, inCommit: boolean): string =>
  inCommit ? "Open the current file" : openLabel(path);

/** Shown-row indexes where a change block begins: a change row whose previous shown row is not a change row of the same block. */
export function stops(shown: readonly DisplayRow[]): number[] {
  const starts: number[] = [];
  shown.forEach((row, i) => {
    if (row.kind !== "change") return;
    const before = shown[i - 1];
    if (before?.kind !== "change" || before.block !== row.block) starts.push(i);
  });
  return starts;
}

/** Whether the rows are a whole new file: at least one row, and every row an added line with nothing on the left. */
export function isNewFile(rows: readonly Row[]): boolean {
  return (
    rows.length > 0 && rows.every((row) => row.kind === "change" && row.right !== undefined && row.left === undefined)
  );
}

/** The block of the change row at the cursor's stop; absent before the first step and when the cursor points at no stop. */
export function currentBlock(shown: readonly DisplayRow[], cursor: number | undefined): number | undefined {
  const start = cursor === undefined ? undefined : stops(shown)[cursor];
  const row = start === undefined ? undefined : shown[start];
  return row?.kind === "change" ? row.block : undefined;
}

export type RulerMark = { top: number; size: number; kind: "added" | "removed" | "changed"; stop: number };

/** One mark per change block, placed by where the block starts among the shown rows and sized by its rows, within `height` pixels (a mark never runs past the end); `stop` indexes `stops(shown)`. */
export function rulerMarks(shown: readonly DisplayRow[], height: number): RulerMark[] {
  if (shown.length === 0 || height <= 0) return [];
  return stops(shown).map((start, stop): RulerMark => {
    const first = shown[start];
    const id = first?.kind === "change" ? first.block : undefined;
    let rows = 0;
    let hasLeft = false;
    let hasRight = false;
    for (let row = shown[start]; row?.kind === "change" && row.block === id; row = shown[start + rows]) {
      rows++;
      hasLeft ||= row.left !== undefined;
      hasRight ||= row.right !== undefined;
    }
    const size = Math.max(3, Math.round((rows / shown.length) * height));
    return {
      top: Math.max(0, Math.min(Math.floor((start / shown.length) * height), Math.floor(height - size))),
      size,
      kind: !hasLeft ? "added" : !hasRight ? "removed" : "changed",
      stop,
    };
  });
}

/** The cursor after a step over `count` stops, without wrapping; from no cursor, both directions go to the first stop. */
export function step(cursor: number | undefined, count: number, direction: "previous" | "next"): number | undefined {
  if (count === 0) return undefined;
  if (cursor === undefined) return 0;
  return Math.min(count - 1, Math.max(0, cursor + (direction === "next" ? 1 : -1)));
}

/** Which of the two buttons can still move the cursor. */
export function stepsOf(cursor: number | undefined, count: number): { previous: boolean; next: boolean } {
  if (cursor === undefined) return { previous: count > 0, next: count > 0 };
  return { previous: cursor > 0, next: cursor < count - 1 };
}

/** A cursor kept inside the stops that exist after a reload. */
export function clampCursor(cursor: number | undefined, count: number): number | undefined {
  if (cursor === undefined || count === 0) return undefined;
  return Math.min(cursor, count - 1);
}

/**
 * Where a file opens in an editor: the pane of the focused tab that already claims it, else right of the focused pane;
 * a focused layout block has no model pane to split, so it opens a new tab. A file on another machine never matches a claim, which carries no machine.
 */
export function editorTarget({
  panes,
  claims,
  focused,
  path,
  on,
}: {
  panes: readonly { pane: string; mod?: string; tab: string }[];
  claims: EditorClaims;
  focused: { tab: string; pane: string | null } | null;
  path: string;
  on: string | null;
}): EditorTarget | undefined {
  if (!focused) return undefined;
  if (focused.pane === null) return { kind: "tab" };
  if (!on) {
    const shown = panes.find((p) => p.mod === "editor" && p.tab === focused.tab && claims[p.pane]?.path === path);
    if (shown) return { kind: "focus", pane: shown.pane };
  }
  return { kind: "split", pane: focused.pane };
}

/** The stored wrap setting read as the toggle state: on unless the owner turned it off, stored as the boolean false. */
export function wrapsLines(value: unknown): boolean {
  return value !== false;
}
