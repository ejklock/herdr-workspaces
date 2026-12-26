// The folder the search looks in, told from where the focus is.
import { treeLocation } from "#files/tree.ts";
import type { FocusedPlace } from "#kernel/focused-place.ts";

/** A folder and the machine it is on; null for this one. */
type SearchedPlace = { readonly root: string; readonly on: string | null };

/**
 * Follows the focus as the sidebar's file tree does, so the search looks in the folder the tree shows: the one a terminal or a chat
 * works in, kept while a file has the focus in the same space. The folder Herdr keeps for a space is where its new terminals start,
 * which is often the one above several projects.
 *
 * @param {() => FocusedPlace} read - Reads where the focus is.
 * @returns {() => SearchedPlace | undefined} Reads the folder to search; none when neither the focus nor the space has one.
 */
export function followPlace(read: () => FocusedPlace): () => SearchedPlace | undefined {
  let last: { readonly space: string | undefined; readonly at: SearchedPlace } | undefined;
  return () => {
    const { focus, pane, space } = read();
    const previous = last !== undefined && last.space === space?.id ? { cwd: last.at.root, on: last.at.on } : undefined;
    const { cwd, on } = treeLocation({ pane, focused: focus, space, previous });
    last = cwd === undefined ? undefined : { space: space?.id, at: { root: cwd, on } };
    return last?.at;
  };
}
