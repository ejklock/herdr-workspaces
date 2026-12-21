// The list under the input card from the keyboard, and the card's count of running sub-agents. While the card's field
// is empty and the completion menu is closed, ↑ highlights the last sub-agent, ↑ and ↓ move the highlight, Enter opens
// the highlighted entry and Esc clears it; with text in the field the arrows stay the field's. The list holds `main` at
// index 0 and the sub-agents after it. Pure: the view keeps the highlight and draws it.

/** A key the list takes while it takes the arrows. */
export type ListKey = "up" | "down" | "enter" | "escape";

/** The highlight, by index into the list (`main` is 0), and how many entries the list holds. */
export type ListState = { highlight: number | undefined; entries: number };

/** What a key does: nothing for the list, a new highlight (none for undefined), or the opening of an entry. */
export type ListPress =
  | { kind: "unhandled" }
  | { kind: "highlight"; index: number | undefined }
  | { kind: "open"; index: number };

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

/** The key of the list's `main` entry; each sub-agent's entry is keyed by its call id. */
export const MAIN_ENTRY = "main";

/** What a key does, by the entries' keys: nothing for the list, a new highlight (none for undefined), or an entry to open. */
export type KeyedPress =
  | { kind: "unhandled" }
  | { kind: "highlight"; key: string | undefined }
  | { kind: "open"; key: string };

/**
 * What a key does to the list when the highlight is kept by the entry's key, so it stays on the same sub-agent while the
 * list changes. A highlighted key no longer listed counts as none.
 *
 * @param {readonly string[]} keys - The list's entries in order: `MAIN_ENTRY`, then each sub-agent's call id.
 * @param {string | undefined} highlighted - The highlighted entry's key; undefined while none is.
 * @param {ListKey} key - The key pressed.
 * @returns {KeyedPress} The new highlight, the entry to open, or unhandled when the key is left to the field or the view.
 */
export function pressKeyedList(keys: readonly string[], highlighted: string | undefined, key: ListKey): KeyedPress {
  const at = highlighted === undefined ? -1 : keys.indexOf(highlighted);
  const press = pressListKey({ highlight: at < 0 ? undefined : at, entries: keys.length }, key);
  if (press.kind === "unhandled") return press;
  if (press.kind === "open") return { kind: "open", key: keys[press.index] ?? MAIN_ENTRY };
  return { kind: "highlight", key: press.index === undefined ? undefined : keys[press.index] };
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
