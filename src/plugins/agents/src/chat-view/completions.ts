// The composer's completion rules, all pure: what the draft is completing at the caret, which items match and in what
// order, and what text a pick puts back. Offsets are UTF-16 units, as the text box's `selected_range()` gives them.
import type { AgentCommand } from "@herdr-ade/agent-port/conversation.ts";

/**
 * What the draft is completing at the caret. The word to replace runs from `start`, where its trigger character is,
 * to `end`, the caret; the text after the caret is not part of it.
 */
export type Trigger = {
  /** A command after a slash, or a file after an at sign. */
  kind: "command" | "file";
  /** The text between the trigger character and the caret. */
  query: string;
  start: number;
  end: number;
};

/** The most items a completion lists. */
const MAX_ITEMS = 50;

/** A quote would end a quoted path early, and a line break would end the mention. */
const UNMENTIONABLE = /["\r\n]/;

/** The characters after which a command's name starts a new word. */
const WORD_BREAKS = ":-_";

/** The lowest tier is the best match; the tiers of a command and of a file are told apart by their own functions. */
type Tier = 0 | 1 | 2 | 3;

/**
 * Finds what the draft is completing at the caret.
 *
 * A slash completes a command only when it is the first character of the draft that is not blank and the caret is in
 * that word; an at sign completes a file at the start of the draft or after whitespace, and the caret must be in that
 * word. The query always runs from the trigger character to the caret.
 *
 * @param {string} draft - The text in the composer.
 * @param {number} caret - The caret's offset in `draft`, in UTF-16 units.
 * @returns {Trigger | undefined} The trigger; undefined when the caret is in no word that starts with one.
 */
export function triggerAt(draft: string, caret: number): Trigger | undefined {
  const before = draft.slice(0, Math.max(0, caret));
  const word = /\S*$/.exec(before)?.[0] ?? "";
  if (word.startsWith("@"))
    return { kind: "file", query: word.slice(1), start: before.length - word.length, end: before.length };
  const blanks = /^\s*/.exec(before)?.[0].length ?? 0;
  if (/^\/\S*$/.test(before.slice(blanks)))
    return { kind: "command", query: before.slice(blanks + 1), start: blanks, end: before.length };
  return undefined;
}

/** Whether the query's characters all occur in the text, in order, with anything between them. */
function isSubsequence(query: string, text: string): boolean {
  let at = 0;
  for (const character of query) {
    at = text.indexOf(character, at) + 1;
    if (at === 0) return false;
  }
  return true;
}

/** Whether the lowercase name has a word, begun after a colon, dash or underscore, that starts with the lowercase query. */
function startsAWord(name: string, query: string): boolean {
  for (let at = 1; at < name.length; at++) {
    if (WORD_BREAKS.includes(name.charAt(at - 1)) && name.startsWith(query, at)) return true;
  }
  return false;
}

/** How well a command's name fits the query, both lowercase: a prefix, a word start, a substring or a subsequence; undefined when it does not. */
function commandTier(name: string, query: string): Tier | undefined {
  if (name.startsWith(query)) return 0;
  if (startsAWord(name, query)) return 1;
  if (name.includes(query)) return 2;
  return isSubsequence(query, name) ? 3 : undefined;
}

/** How well a file's path fits the query, both lowercase: its file name's prefix or substring, the path's substring or subsequence; undefined when it does not. */
function fileTier(path: string, query: string): Tier | undefined {
  const name = path.slice(path.lastIndexOf("/") + 1);
  if (name.startsWith(query)) return 0;
  if (name.includes(query)) return 1;
  if (path.includes(query)) return 2;
  return isSubsequence(query, path) ? 3 : undefined;
}

/** The items that fit the query, best tier first, then the shorter key, then the key; at most 50. */
function rank<T>(
  items: readonly T[],
  keyOf: (item: T) => string,
  tierOf: (key: string, query: string) => Tier | undefined,
  query: string,
): T[] {
  const wanted = query.toLowerCase();
  const fits: { item: T; key: string; tier: Tier }[] = [];
  for (const item of items) {
    const key = keyOf(item);
    const tier = tierOf(key.toLowerCase(), wanted);
    if (tier !== undefined) fits.push({ item, key, tier });
  }
  fits.sort((a, b) => a.tier - b.tier || a.key.length - b.key.length || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  return fits.slice(0, MAX_ITEMS).map((fit) => fit.item);
}

/**
 * Narrows and orders the agent's commands for what is typed after the slash. Case does not matter. A name that starts
 * with the query comes first, then one with a word that starts with it (after `:`, `-` or `_`), then one that holds it,
 * then one that holds its characters in order; within a kind the shorter name comes first, then the name.
 *
 * @param {readonly AgentCommand[]} commands - The agent's commands.
 * @param {string} query - What follows the slash, up to the caret; empty lists every command.
 * @returns {AgentCommand[]} The commands that fit, best first, at most 50.
 */
export function rankCommands(commands: readonly AgentCommand[], query: string): AgentCommand[] {
  return rank(commands, (command) => command.name, commandTier, query);
}

/**
 * Narrows and orders the folder's files for what is typed after the at sign. Case does not matter. A file name that
 * starts with the query comes first, then one that holds it, then a path that holds it, then one that holds its
 * characters in order; within a kind the shorter path comes first, then the path. A path with a quote or a line break
 * in it is never listed: the mention a pick writes could not name it whole.
 *
 * @param {readonly string[]} paths - The files' paths relative to the folder.
 * @param {string} query - What follows the at sign, up to the caret; empty lists every file.
 * @returns {string[]} The paths that fit, best first, at most 50.
 */
export function rankFiles(paths: readonly string[], query: string): string[] {
  return rank(
    paths.filter((path) => !UNMENTIONABLE.test(path)),
    (path) => path,
    fileTier,
    query,
  );
}

/**
 * The text a pick puts back: the trigger's word, up to the caret, becomes `/name ` or `@path ` and the text after the
 * caret stays; when that text already starts with whitespace, no space is added. A path with whitespace in it is
 * written `@"path"`, so it stays one word.
 *
 * @param {string} draft - The text in the composer.
 * @param {Trigger} trigger - What `triggerAt` found in it.
 * @param {string} item - The picked command's name, or the picked file's path.
 * @returns {{ text: string; caret: number }} The new draft and the caret's offset in it, in UTF-16 units: after the
 *   space or tab that follows the inserted word, or right after the word when a line break follows it.
 */
export function applyPick(draft: string, trigger: Trigger, item: string): { text: string; caret: number } {
  const word = trigger.kind === "command" ? `/${item}` : `@${/\s/.test(item) ? `"${item}"` : item}`;
  const after = draft.slice(trigger.end);
  const spaced = /^\s/.test(after);
  const caretStep = /^[\r\n]/.test(after) ? 0 : 1;
  return {
    text: draft.slice(0, trigger.start) + word + (spaced ? "" : " ") + after,
    caret: trigger.start + word.length + caretStep,
  };
}
