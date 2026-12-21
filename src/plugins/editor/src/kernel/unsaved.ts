/** The shared key in which each editor pane publishes whether its file has unsaved changes. */
export const UNSAVED_KEY = "editor.unsaved";

/** A file open in an editor pane with unsaved changes: its path as the pane holds it and its machine (null for this one). */
export type UnsavedEntry = { path: string; on: string | null };

/** The unsaved files by editor pane id. */
export type UnsavedMap = Record<string, UnsavedEntry>;

/** The entry in a shared value, or undefined when the value is not one; a missing machine is refused, not defaulted. */
function entryOf(value: unknown): UnsavedEntry | undefined {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return undefined;
  const { path, on } = value as Record<string, unknown>;
  if (typeof path !== "string" || (on !== null && typeof on !== "string")) return undefined;
  return { path, on };
}

/** The unsaved files in a shared value: the valid entries, none when the value is not a map. */
export function parseUnsaved(value: unknown): UnsavedMap {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return {};
  return Object.fromEntries(
    Object.entries(value).flatMap(([pane, entry]) => {
      const parsed = entryOf(entry);
      return parsed ? [[pane, parsed]] : [];
    }),
  );
}

const same = (x: UnsavedEntry | undefined, y: UnsavedEntry | undefined): boolean =>
  x?.path === y?.path && x?.on === y?.on;

/**
 * The map to write after a pane's state is known: the previous map without panes that are no longer open, with the pane's entry set (or removed when it has none).
 * Undefined when that equals the previous map, so the caller skips the write.
 */
export function nextUnsaved(
  previous: unknown,
  pane: string,
  entry: UnsavedEntry | undefined,
  open: readonly string[],
): UnsavedMap | undefined {
  const before = parseUnsaved(previous);
  const live = new Set(open);
  const next: UnsavedMap = Object.fromEntries(Object.entries(before).filter(([id]) => live.has(id) && id !== pane));
  if (entry) next[pane] = { path: entry.path, on: entry.on };
  const ids = Object.keys(next);
  const unchanged = ids.length === Object.keys(before).length && ids.every((id) => same(next[id], before[id]));
  return unchanged ? undefined : next;
}
