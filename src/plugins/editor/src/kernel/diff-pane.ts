import { parseViewTarget, type ViewTarget } from "./view-targets.ts";

/** What a click on a file does about the diff pane: focus one that shows, split to open one, or open a new tab. */
export type DiffAction = { kind: "focus"; pane: string } | { kind: "split"; pane: string } | { kind: "tab" };

/** A file to show, before its seq is set: either kind of view target without the counter. */
export type FileToShow = ViewTarget extends infer T ? (T extends ViewTarget ? Omit<T, "seq"> : never) : never;

/** What a reader uses for a value stored under a renamed key: the new key's value, even when it is false, else the earlier key's. */
export function renamedKey<T>(current: T | null | undefined, earlier: T | undefined): T | undefined {
  return current ?? earlier;
}

/** The seq for the next click: one above the last target in the shared slot, so it grows even across a reloaded list. */
export function nextSeq(previous: unknown): number {
  const seq = typeof previous === "object" && previous !== null && "seq" in previous ? previous.seq : undefined;
  return typeof seq === "number" && Number.isFinite(seq) ? seq + 1 : 1;
}

/**
 * The shared map after a click in one space: that space's entry holds the file with a seq one above its previous entry (of either kind), other open spaces keep theirs, and entries of spaces no longer open are dropped.
 * A previous value that is not a map of targets counts as empty, entry by entry.
 *
 * @param {unknown} previous - The map as read from the shared slot.
 * @param {string} space - The space the click came from.
 * @param {FileToShow} file - The file to show, with the range to mark when it is a file-at-line target.
 * @param {readonly string[]} open - The ids of the open spaces.
 * @returns {Record<string, ViewTarget>} The map to write back.
 */
export function nextTargets(
  previous: unknown,
  space: string,
  file: FileToShow,
  open: readonly string[],
): Record<string, ViewTarget> {
  const old =
    typeof previous === "object" && previous !== null && !Array.isArray(previous) ? Object.entries(previous) : [];
  const next: Record<string, ViewTarget> = {};
  for (const [id, value] of old) {
    const entry = parseViewTarget(value);
    if (entry && id !== space && open.includes(id)) next[id] = entry;
  }
  const own = old.find(([id]) => id === space)?.[1];
  next[space] = { ...file, seq: nextSeq(parseViewTarget(own)) };
  return next;
}

/** The props of a diff pane that is opened: its space, so the pane follows that space's entry, and the target it starts on. */
export function paneProps(space: string, target: ViewTarget): Record<string, unknown> {
  return { space, ...target };
}

/**
 * What a click on a file does, so every click lands in one diff pane: a diff pane of the focused tab gets focus (the first, in panes() order),
 * else one in another tab of the focused space (`tabs`, its tab ids); otherwise a new diff pane opens right of the focused pane.
 * Focus on a layout block has no model pane to split, so with no diff pane the diff opens in a new tab. With nothing focused nothing happens.
 *
 * @param {object} input - The panes, the focus and the focused space's tab ids.
 * @returns {DiffAction | undefined} The action, or undefined with nothing focused.
 */
export function diffTarget({
  panes,
  focused,
  tabs = [],
}: {
  panes: readonly { pane: string; mod?: string; tab: string }[];
  focused: { tab: string; pane: string | null } | null;
  tabs?: readonly string[];
}): DiffAction | undefined {
  if (!focused) return undefined;
  const diffs = panes.filter((p) => p.mod === "editor-diff");
  const shown = diffs.find((p) => p.tab === focused.tab) ?? diffs.find((p) => tabs.includes(p.tab));
  if (shown) return { kind: "focus", pane: shown.pane };
  return focused.pane === null ? { kind: "tab" } : { kind: "split", pane: focused.pane };
}
