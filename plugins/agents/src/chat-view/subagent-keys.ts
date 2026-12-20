// The list under the input card from the keyboard, and the card's count of running sub-agents. While the card's field
// is empty and the completion menu is closed, ↑ highlights the last sub-agent, ↑ and ↓ move the highlight, Enter opens
// the highlighted entry and Esc clears it; with text in the field the arrows stay the field's. The list holds `main` at
// index 0 and the sub-agents after it. Pure: the view keeps the highlight and draws it.

/** A key the list takes while it takes the arrows. */
export type ListKey = "up" | "down" | "enter" | "escape";

/** The highlight, by index into the list (`main` is 0), and how many entries the list holds. */
export type ListState = { highlight: number | undefined; entries: number };

/** What a key does: nothing for the list, a new highlight (none for undefined), or the opening of an entry. */
export type ListPress = { kind: "unhandled" } | { kind: "highlight"; index: number | undefined } | { kind: "open"; index: number };

/**
 * Whether the list takes the arrows, Enter and Esc now: only while the field is empty, the completion menu is closed
 * and the list holds a sub-agent besides `main`.
 *
 * @param {{ fieldText: string; menuOpen: boolean; entries: number }} now - The field's text, whether the menu is open, and the list's size.
 * @returns {boolean} True when the list takes them.
 */
export function listKeysLive(now: { fieldText: string; menuOpen: boolean; entries: number }): boolean {
  return now.fieldText === "" && !now.menuOpen && now.entries > 1;
}

/**
 * What a key does to the list. A highlight past the list's end (the list shrank) counts as its last entry.
 *
 * @param {ListState} state - The highlight and the list's size.
 * @param {ListKey} key - The key pressed.
 * @returns {ListPress} The new highlight, the entry to open, or unhandled when the key is left to the field or the view.
 */
export function pressListKey(state: ListState, key: ListKey): ListPress {
  const last = state.entries - 1;
  const at = state.highlight === undefined ? undefined : Math.min(state.highlight, last);
  switch (key) {
    case "up":
      return { kind: "highlight", index: at === undefined ? last : Math.max(0, at - 1) };
    case "down":
      return at === undefined ? { kind: "unhandled" } : { kind: "highlight", index: Math.min(last, at + 1) };
    case "enter":
      return at === undefined ? { kind: "unhandled" } : { kind: "open", index: at };
    case "escape":
      return at === undefined ? { kind: "unhandled" } : { kind: "highlight", index: undefined };
  }
}

/**
 * What the card's status line says of the running sub-agents.
 *
 * @param {number} running - How many sub-agents run now.
 * @returns {string | undefined} "1 sub-agent running", "N sub-agents running"; undefined while none runs.
 */
export function runningLabel(running: number): string | undefined {
  if (running <= 0) return undefined;
  return running === 1 ? "1 sub-agent running" : `${running} sub-agents running`;
}
