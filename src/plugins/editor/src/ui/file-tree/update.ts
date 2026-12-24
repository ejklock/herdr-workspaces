// What a message does to the file tree's model, and the commands it asks for. Pure: no Herdr, no kit.
import { limitEntries, openTarget, PER_FOLDER, treeLocation, type Entry } from "#files/tree.ts";
import type { FailedListing, FileTreeCommand, FileTreeModel, FileTreeMsg, Placement } from "./model.ts";

type Step = readonly [FileTreeModel, readonly FileTreeCommand[]];
type Msg<T extends FileTreeMsg["type"]> = Extract<FileTreeMsg, { type: T }>;

/** The step that changes nothing: the same model object asks for no redraw. */
const stay = (model: FileTreeModel): Step => [model, []];

/** The set without `value`; the same set when it did not hold it. */
function without(set: ReadonlySet<string>, value: string): ReadonlySet<string> {
  if (!set.has(value)) return set;
  const rest = new Set(set);
  rest.delete(value);
  return rest;
}

/** How many entries the listed folders other than `path` hold: what is already counted against the tree's total. */
function usedBy(entries: ReadonlyMap<string, readonly Entry[]>, path: string): number {
  let used = 0;
  for (const [folder, inFolder] of entries) if (folder !== path) used += inFolder.length;
  return used;
}

/**
 * Asks for the root and every open folder to be listed again, unless one refresh is running already or there is no folder.
 *
 * @param {FileTreeModel} model - The tree's model.
 * @returns {Step} The model waiting for the answer, and the command that asks for it.
 */
function refresh(model: FileTreeModel): Step {
  const { context, root } = model;
  if (model.loading || context === undefined || root === undefined) return stay(model);
  return [
    { ...model, loading: true, changedMeanwhile: false, owed: false, limited: false },
    [{ type: "refresh", context, root, on: model.on, folders: [...model.folders] }],
  ];
}

/** What the tick or a change of the folder does: a refresh, or, while nobody sees the window, only the note that one is owed. */
function refreshAsked(model: FileTreeModel, { shown, changed }: Msg<"refreshAsked">): Step {
  if (!shown) return stay(model.owed ? model : { ...model, owed: true });
  if (model.loading) return stay(changed && !model.changedMeanwhile ? { ...model, changedMeanwhile: true } : model);
  return refresh(model);
}

/** The window came on screen or left it: the refresh owed since it left runs at once when it is back. */
const shownRead = (model: FileTreeModel, { shown }: Msg<"shownRead">): Step =>
  shown && model.owed ? refreshAsked(model, { type: "refreshAsked", shown, changed: true }) : stay(model);

/** The step once a refresh ended, whatever it came to: one more runs when the folder changed meanwhile. */
const refreshEnded = (model: FileTreeModel): Step =>
  model.changedMeanwhile ? refresh({ ...model, loading: false }) : stay({ ...model, loading: false });

/**
 * The folder Herdr's focus gives: a different folder or machine starts afresh and asks for its listing; the same one, or an
 * editor pane that leaves the tree where it was, changes nothing.
 *
 * @param {FileTreeModel} model - The tree's model.
 * @param {Extract<FileTreeMsg, { type: "whereRead" }>["where"]} where - What Herdr holds about the focus and the spaces.
 * @returns {Step} The model and the listing asked for the new folder.
 */
function whereRead(model: FileTreeModel, where: Extract<FileTreeMsg, { type: "whereRead" }>["where"]): Step {
  const space = where.space?.id;
  const previous = model.root === undefined || model.space !== space ? undefined : { cwd: model.root, on: model.on };
  const location = treeLocation({ ...where, previous });
  const context = JSON.stringify(location);
  if (context === model.context) return stay(model.space === space ? model : { ...model, space });
  return refresh({
    ...model,
    context,
    space,
    root: location.cwd,
    on: location.on,
    entries: new Map(),
    folders: new Set(),
    pending: new Set(),
    marks: {},
    loading: false,
    changedMeanwhile: false,
    owed: false,
    gitInside: false,
    limited: false,
    error: undefined,
    lostWatch: undefined,
  });
}

/** Folds the folder at `path` and every folder inside it, and drops what was listed for them. */
function collapse(model: FileTreeModel, path: string): FileTreeModel {
  const inside = (folder: string): boolean => folder === path || folder.startsWith(`${path}/`);
  const folders = new Set([...model.folders].filter((folder) => !inside(folder)));
  const entries = new Map([...model.entries].filter(([folder]) => !inside(folder)));
  return { ...model, folders, entries };
}

/** Opens the folder at `path`, asking for its listing unless it is listed or being listed already. */
function expand(model: FileTreeModel, path: string): Step {
  const folders = new Set(model.folders).add(path);
  const { context, root } = model;
  if (model.entries.has(path) || model.pending.has(path) || context === undefined || root === undefined) {
    return stay({ ...model, folders });
  }
  return [
    { ...model, folders, pending: new Set(model.pending).add(path) },
    [{ type: "listFolder", context, root, on: model.on, path }],
  ];
}

/** Keeps a folder's listing within the limits, unless the folder was folded while it was listed. */
function listed(model: FileTreeModel, msg: Extract<FileTreeMsg, { type: "listed" }>): Step {
  if (msg.context !== model.context) return stay(model);
  const pending = without(model.pending, msg.path);
  if (!model.folders.has(msg.path)) return stay({ ...model, pending });
  const kept = limitEntries(msg.entries, usedBy(model.entries, msg.path));
  return stay({
    ...model,
    pending,
    entries: new Map(model.entries).set(msg.path, kept.entries),
    limited: model.limited || kept.limited,
  });
}

/**
 * Whether the folder at `path` is gone: the same refresh listed its parent and the parent no longer holds it as a folder. A
 * parent that was not listed, or whose listing was cut at one entry past the limit, cannot say.
 */
function isGone(path: string, lists: ReadonlyMap<string, readonly Entry[]>): boolean {
  const slash = path.lastIndexOf("/");
  const parent = lists.get(slash < 0 ? "" : path.slice(0, slash));
  if (parent === undefined || parent.length > PER_FOLDER) return false;
  const name = path.slice(slash + 1);
  return !parent.some((entry) => entry.dir && entry.name === name);
}

/**
 * Applies what the refresh answered: the rows of the root and of the folders still open that listed, the marks, and the folding of
 * a folder that is gone. A folder that failed and is not gone keeps its rows, and the first such failure is shown.
 */
function refreshed(model: FileTreeModel, msg: Extract<FileTreeMsg, { type: "refreshed" }>): Step {
  if (msg.context !== model.context) return stay(model);
  const lists = new Map<string, readonly Entry[]>();
  const failures: FailedListing[] = [];
  for (const listing of msg.listings) {
    if ("error" in listing) failures.push(listing);
    else lists.set(listing.path, listing.entries);
  }
  let open = model;
  for (const { path } of failures) if (isGone(path, lists)) open = collapse(open, path);
  const entries = new Map(open.entries);
  let limited = open.limited;
  for (const [path, listing] of lists) {
    if (path !== "" && !open.folders.has(path)) continue;
    const kept = limitEntries(listing, usedBy(entries, path));
    entries.set(path, kept.entries);
    limited ||= kept.limited;
  }
  const error = failures.find(({ path }) => open.folders.has(path))?.error;
  return refreshEnded({
    ...open,
    entries,
    marks: msg.marks,
    gitInside: msg.gitInside,
    limited,
    error,
    lostWatch: undefined,
  });
}

/**
 * What a command that failed leaves: a refresh that failed shows the error and stops loading, a folder that failed to list is
 * folded with nothing listed, and any other failure is shown. A failure for a folder that is no longer shown is dropped.
 */
function failed(model: FileTreeModel, command: FileTreeCommand, error: unknown): Step {
  const reason = String(error);
  if (command.type === "refresh") {
    return command.context === model.context ? refreshEnded({ ...model, error: reason }) : stay(model);
  }
  if (command.type === "listFolder") {
    if (command.context !== model.context) return stay(model);
    return stay({ ...collapse(model, command.path), pending: without(model.pending, command.path), error: reason });
  }
  return stay({ ...model, error: reason });
}

/** Where a click on a file opens it: in the editor pane that shows it, else in a new pane right of the focused one. */
function openFile(model: FileTreeModel, path: string, placement: Placement): Step {
  const { root } = model;
  if (placement.focused === undefined || root === undefined) return stay(model);
  const full = `${root}/${path}`;
  const target = openTarget({
    panes: placement.panes,
    claims: placement.claims,
    focused: placement.focused,
    path: full,
    on: model.on,
  });
  const props = { path: full, on: model.on };
  if (target.kind === "focus") return [model, [{ type: "run", name: "pane.focus", args: { pane: target.pane } }]];
  if (target.kind === "split") {
    const args = { direction: "right", pane: target.pane, mod: "editor", props };
    return [model, [{ type: "run", name: "pane.split", args }]];
  }
  return [model, [{ type: "run", name: "tab.new", args: { mod: "editor", props } }]];
}

/** What each kind of message does: one handler for each, so a message the tree gains cannot be left unhandled. */
const HANDLERS: { readonly [T in FileTreeMsg["type"]]: (model: FileTreeModel, msg: Msg<T>) => Step } = {
  whereRead: (model, msg) => whereRead(model, msg.where),
  lookRead: (model, msg) => stay({ ...model, theme: msg.theme, dark: msg.dark }),
  refreshAsked,
  shownRead,
  watchLost: (model, msg) => (msg.root === model.root ? stay({ ...model, lostWatch: msg.root }) : stay(model)),
  folderToggled: (model, msg) =>
    model.folders.has(msg.path) ? stay(collapse(model, msg.path)) : expand(model, msg.path),
  fileOpened: (model, msg) =>
    model.root === undefined ? stay(model) : [model, [{ type: "readPlacement", path: msg.path }]],
  refreshed,
  listed,
  placementRead: (model, msg) => openFile(model, msg.path, msg),
  commandFailed: (model, msg) => failed(model, msg.command, msg.error),
};

/**
 * What a message does to the tree.
 *
 * @param {FileTreeModel} model - The tree's model.
 * @param {FileTreeMsg} msg - What Herdr holds, what a command answered, or what the person did.
 * @returns {Step} The model after the message, the same object when nothing changed, and the commands to run.
 */
export function update(model: FileTreeModel, msg: FileTreeMsg): Step {
  // The table pairs each kind of message with its own handler; the lookup by a union of kinds cannot show TypeScript that pairing.
  const handler = HANDLERS[msg.type] as (model: FileTreeModel, msg: FileTreeMsg) => Step;
  return handler(model, msg);
}
