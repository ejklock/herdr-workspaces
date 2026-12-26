/** The entries of a shared value that are a pair of two texts, in order; none when it is missing or is not a list. */
function textPairs(value: unknown): [string, string][] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry: unknown): [string, string][] =>
    Array.isArray(entry) && entry.length === 2 && typeof entry[0] === "string" && typeof entry[1] === "string"
      ? [[entry[0], entry[1]]]
      : [],
  );
}

/** The shared key that lists the chat panes the chat toggle opened as [chat pane, terminal] pairs; the workspaces sidebar and the chat view read it. */
export const CHAT_PANES_SHARED = "chat.panes";

/** A chat pane and the terminal it stands in for. */
export type ChatPanePair = readonly [chatPane: string, terminal: string];

/**
 * The [chat pane, terminal] pairs a read of `CHAT_PANES_SHARED` holds.
 *
 * @param {unknown} value - What `shared(CHAT_PANES_SHARED)` returned.
 * @returns {ChatPanePair[]} Each entry that is a pair of two texts, in order; none when the value is missing or is not a list.
 */
export const parseChatPanePairs = (value: unknown): ChatPanePair[] => textPairs(value);

/**
 * The shared key that lists where the agent behind each chat works, as [terminal, folder] pairs; the chat view writes it and the editor's
 * sidebar views read it. Herdr's own `cwd` of a terminal is the folder it was opened in and never moves; only `hc get` tells the running
 * program's, in `foreground.cwd` (hc 0.1.23), and the chat asks for it already.
 */
export const CHAT_FOLDERS_SHARED = "chat.folders";

/**
 * The folder each terminal's agent works in, as a read of `CHAT_FOLDERS_SHARED` holds it.
 *
 * @param {unknown} value - What `shared(CHAT_FOLDERS_SHARED)` returned.
 * @returns {Map<string, string>} The folder by terminal; empty when the value is missing or is not a list.
 */
export const parseChatFolders = (value: unknown): Map<string, string> => new Map(textPairs(value));

/**
 * The shared value after a chat learned where its terminal's agent works.
 *
 * @param {unknown} value - What `shared(CHAT_FOLDERS_SHARED)` returned.
 * @param {string} terminal - The terminal's address.
 * @param {string} folder - The folder its agent works in.
 * @param {(terminal: string) => boolean} isOpen - Whether another terminal still exists; one that does not is forgotten.
 * @returns {[string, string][] | undefined} The value to share; undefined when it holds that folder already.
 */
export function withChatFolder(
  value: unknown,
  terminal: string,
  folder: string,
  isOpen: (terminal: string) => boolean,
): [string, string][] | undefined {
  const folders = parseChatFolders(value);
  if (folders.get(terminal) === folder) return undefined;
  folders.delete(terminal);
  return [...[...folders].filter(([other]) => isOpen(other)), [terminal, folder]];
}

/** The shared key that holds the file each space last opened in the editor; the editor writes it and the workspaces sidebar reads it. */
export const LAST_FILES_SHARED = "editor.last-files";

/** A file opened in the editor: its path, the machine it is on (null for this computer) and the pane it opened in, which may be gone since. */
export type LastFile = { readonly path: string; readonly on: string | null; readonly pane: string };

/** How many spaces the shared value remembers; the ones that opened a file longest ago are forgotten first. */
const MOST_LAST_FILES = 100;

/** The entries of a read of `LAST_FILES_SHARED` that are a file, by space. */
function lastFiles(value: unknown): [string, LastFile][] {
  if (typeof value !== "object" || value === null) return [];
  return Object.entries(value).flatMap(([space, entry]: [string, unknown]): [string, LastFile][] => {
    const { path, on, pane } = (entry ?? {}) as Partial<Record<keyof LastFile, unknown>>;
    if (typeof path !== "string" || typeof pane !== "string") return [];
    return [[space, { path, on: typeof on === "string" ? on : null, pane }]];
  });
}

/**
 * The file a space last opened in the editor.
 *
 * @param {unknown} value - What `shared(LAST_FILES_SHARED)` returned.
 * @param {string} space - The space's id.
 * @returns {LastFile | undefined} The file; undefined when the space opened none or the value holds none for it.
 */
export function lastFileOf(value: unknown, space: string): LastFile | undefined {
  return lastFiles(value).find(([id]) => id === space)?.[1];
}

/**
 * The shared value after a space opened a file.
 *
 * @param {unknown} value - What `shared(LAST_FILES_SHARED)` returned.
 * @param {string} space - The space's id.
 * @param {LastFile} file - The file it opened.
 * @returns {Record<string, LastFile>} The value to share, with the spaces that opened a file longest ago left out past the limit.
 */
export function withLastFile(value: unknown, space: string, file: LastFile): Record<string, LastFile> {
  const others = lastFiles(value).filter(([id]) => id !== space);
  return Object.fromEntries([...others, [space, file] as const].slice(-MOST_LAST_FILES));
}

/**
 * What two windows hold of the files the spaces last opened, as one value. The second window's file takes the first one's
 * place, unless its pane is gone and the first one's is still open.
 *
 * @param {unknown} first - What the shared key holds in the first window.
 * @param {unknown} second - What the shared key holds in the second window.
 * @param {(pane: string) => boolean} isOpen - Whether a pane is open.
 * @returns {Record<string, LastFile>} The value to share, with the first window's spaces left out first past the limit.
 */
export function joinedLastFiles(
  first: unknown,
  second: unknown,
  isOpen: (pane: string) => boolean,
): Record<string, LastFile> {
  const files = new Map(lastFiles(first));
  for (const [space, file] of lastFiles(second)) {
    const held = files.get(space);
    const kept = held !== undefined && isOpen(held.pane) && !isOpen(file.pane) ? held : file;
    files.delete(space);
    files.set(space, kept);
  }
  return Object.fromEntries([...files].slice(-MOST_LAST_FILES));
}

/**
 * The shared value once a file could not be opened, so that no space brings it back.
 *
 * @param {unknown} value - What `shared(LAST_FILES_SHARED)` returned.
 * @param {Pick<LastFile, "path" | "on">} file - The file that did not open.
 * @returns {Record<string, LastFile> | undefined} The value to share; undefined when no space holds the file.
 */
export function withoutLastFile(
  value: unknown,
  file: Pick<LastFile, "path" | "on">,
): Record<string, LastFile> | undefined {
  const held = lastFiles(value);
  const kept = held.filter(([, entry]) => entry.path !== file.path || entry.on !== file.on);
  return kept.length === held.length ? undefined : Object.fromEntries(kept);
}
