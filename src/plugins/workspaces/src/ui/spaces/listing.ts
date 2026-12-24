// What the spaces list shows, worked out from the model: where each space is, the rows in the order they are drawn, whether a
// machine is still loading, and the terminals no space holds. Pure: it imports no Herdr and no kit.

import { arrangeRows, unplacedTerminals, type ArrangedRow } from "#kernel/rows.ts";
import { visibleSpaces } from "#kernel/store.ts";
import type { GitInfo, Model, PaneFacts, SpaceFacts, TerminalFacts } from "#ui/spaces/model.ts";

/** A space of the list with what its card needs, arranged under its checkout when it is a worktree. */
export type ListedRow = ArrangedRow<{ w: SpaceFacts; i: number; g: GitInfo | null; folder: string }>;

/**
 * Where a space is now: its first terminal's live folder, else where it was made.
 *
 * @param {SpaceFacts} space - The space.
 * @param {readonly PaneFacts[]} panes - The panes the host lists.
 * @returns {string} The folder.
 */
export function placeOf(space: SpaceFacts, panes: readonly PaneFacts[]): string {
  const tabs = new Set(space.tabs.map((tab) => tab.id));
  return panes.find((pane) => tabs.has(pane.tab) && pane.cwd)?.cwd || space.folder;
}

/**
 * The key git's answers are kept under for a space: its machine and where it is now.
 *
 * @param {SpaceFacts} space - The space.
 * @param {readonly PaneFacts[]} panes - The panes the host lists.
 * @returns {string} `JSON.stringify([machine, folder])`.
 */
export const placeKey = (space: SpaceFacts, panes: readonly PaneFacts[]): string =>
  JSON.stringify([space.machine ?? null, placeOf(space, panes)]);

/**
 * The spaces of the active workspace in the order they are drawn, each worktree space under its main checkout's; a space that
 * still waits for its git is left out.
 *
 * @param {Model} model - The model.
 * @returns {ListedRow[]} The rows.
 */
export function listedRows(model: Model): ListedRow[] {
  const visible = visibleSpaces(model.store, model.active, model.spaces);
  const list = visible
    .map((w) => ({
      w,
      i: model.spaces.findIndex((s) => s.id === w.id),
      g: model.git[placeKey(w, model.panes)] ?? null,
      folder: placeOf(w, model.panes),
    }))
    .filter((row) => model.shown.has(row.w.id));
  return arrangeRows(list);
}

/**
 * The space whose group entry a drag of a space changes: a nested worktree's main checkout, else the space itself.
 *
 * @param {Model} model - The model.
 * @param {string} spaceId - The dragged space.
 * @returns {string} The space whose group is changed.
 */
export function groupSpaceOf(model: Model, spaceId: string): string {
  return listedRows(model).find((row) => row.w.id === spaceId)?.groupSpace ?? spaceId;
}

/**
 * Whether a machine's layout is still being read or one of its spaces waits for its git.
 *
 * @param {Model} model - The model.
 * @param {string | null} machine - The machine's name; null for this computer.
 * @returns {boolean} True while the list has nothing sure to show for the machine.
 */
export function isLoading(model: Model, machine: string | null): boolean {
  const layout = model.layouts.find((l) => l.name === machine)?.layout;
  return (
    layout === "loading" ||
    (!layout && model.machines.some((m) => m.name === machine && m.state === "connected")) ||
    model.spaces.some((s) => s.machine === machine && !model.shown.has(s.id))
  );
}

/**
 * The live terminals no listed space holds, leaving out those behind a chat pane (see `unplacedTerminals`).
 *
 * @param {Model} model - The model.
 * @returns {TerminalFacts[]} The terminals the "Unplaced" rows show.
 */
export function unplacedOf(model: Model): TerminalFacts[] {
  return unplacedTerminals(
    model.store,
    model.active,
    model.terminals,
    model.spaces,
    model.layouts,
    model.chatPanes,
    model.panes,
  );
}
