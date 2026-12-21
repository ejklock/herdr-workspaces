// Workspace store logic shared by the mods. Pure: no import from "herdr", so it runs under Node.
// A store is { version: 1, workspaces: [{ id, name, icon, color, machine? }], assign: { [spaceId]: workspaceId } }.
// `machine` names the herdr-core machine a workspace owns; no two workspaces name the same one.
// Groups add `groups: [{ id, name, workspace? }]` in display order (no `workspace` means Default) and
// `grouped: { [spaceId]: groupId }`; both keys are absent while empty.

/** Icon names are the shipped mods/workspace-chrome/<name>.svg files; "layers" stands for Default. */
export const WORKSPACE_ICONS = [
  "folder",
  "server",
  "monitor",
  "terminal",
  "git-branch",
  "archive",
  "clock",
  "file-text",
  "files",
  "circle-check",
];
export const DEFAULT_ICON = "layers";

/** Color names are theme names; each shows as the same strong hue as the spaces mod's avatars. */
export const WORKSPACE_COLORS = {
  ansi6: "#22a99a",
  ansi3: "#e3814f",
  ansi4: "#5b8def",
  ansi5: "#8b7cf6",
  ansi2: "#3fae6a",
  ansi1: "#d9649a",
};

const FALLBACK_WORKSPACE_ICON = WORKSPACE_ICONS[0];
const DEFAULT_COLOR = "ansi6";

/**
 * The app home whose workspace store this window uses: `workspaces.home` from the window's shared state
 * when it is an absolute path, else the window's own app home. Trailing slashes are dropped.
 */
export function storeHome(sharedHome, appHome) {
  if (typeof sharedHome !== "string" || !sharedHome.startsWith("/")) return appHome;
  const home = sharedHome.replace(/\/+$/, "");
  return home === "" ? appHome : home;
}

/** Where the store lives under an app home, and the folder to watch. */
export function storePaths(appHome) {
  const dir = `${appHome}/workspaces`;
  return { dir, file: `${dir}/workspaces.json` };
}

const emptyStore = () => ({ version: 1, workspaces: [], assign: {} });
const isText = (value) => typeof value === "string" && value.length > 0;
const isRecord = (value) => typeof value === "object" && value !== null && !Array.isArray(value);
const sameName = (a, b) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** The workspace with `machine` set when it is a text no earlier workspace (in `cores`) already owns. */
function claimMachine(workspace, machine, cores) {
  if (!isText(machine) || cores.has(machine)) return workspace;
  cores.add(machine);
  return { ...workspace, machine };
}

function parseWorkspaces(list) {
  const seen = new Set();
  const cores = new Set();
  const kept = [];
  for (const entry of Array.isArray(list) ? list : []) {
    if (!isRecord(entry) || !isText(entry.id) || !isText(entry.name) || seen.has(entry.id)) continue;
    seen.add(entry.id);
    const workspace = {
      id: entry.id,
      name: entry.name,
      icon: isText(entry.icon) ? entry.icon : FALLBACK_WORKSPACE_ICON,
      color: isText(entry.color) ? entry.color : DEFAULT_COLOR,
    };
    kept.push(claimMachine(workspace, entry.machine, cores));
  }
  return kept;
}

function parseAssign(assign, workspaces) {
  const known = new Set(workspaces.map((w) => w.id));
  const kept = {};
  for (const [spaceId, workspaceId] of Object.entries(isRecord(assign) ? assign : {})) {
    if (known.has(workspaceId)) kept[spaceId] = workspaceId;
  }
  return kept;
}

const groupsOf = (store) => store.groups ?? [];
const membersOf = (store) => store.grouped ?? {};

/** The store with these groups and members; the keys are left out when empty, so a store with no groups is as it was before groups. */
const withGroups = ({ groups: _groups, grouped: _grouped, ...rest }, groups, grouped) => ({
  ...rest,
  ...(groups.length > 0 ? { groups } : {}),
  ...(Object.keys(grouped).length > 0 ? { grouped } : {}),
});

/** The store without the groups in `gone` and their members. */
function dropGroups(store, gone) {
  const members = Object.entries(membersOf(store)).filter(([, groupId]) => !gone.has(groupId));
  return withGroups(
    store,
    groupsOf(store).filter((g) => !gone.has(g.id)),
    Object.fromEntries(members),
  );
}

/** Groups with a text id and name that no earlier group uses; one naming a workspace must name one the store holds. */
function parseGroups(list, workspaces) {
  const known = new Set(workspaces.map((w) => w.id));
  const seen = new Set();
  const kept = [];
  for (const entry of Array.isArray(list) ? list : []) {
    if (!isRecord(entry) || !isText(entry.id) || !isText(entry.name) || seen.has(entry.id)) continue;
    if (entry.workspace !== undefined && !known.has(entry.workspace)) continue;
    seen.add(entry.id);
    kept.push({
      id: entry.id,
      name: entry.name,
      ...(entry.workspace === undefined ? {} : { workspace: entry.workspace }),
    });
  }
  return kept;
}

function parseGrouped(grouped, groups) {
  const known = new Set(groups.map((g) => g.id));
  return Object.fromEntries(
    Object.entries(isRecord(grouped) ? grouped : {}).filter(([, groupId]) => known.has(groupId)),
  );
}

/** Reads the file's text. Bad input never throws: it gives an empty store and the reason. */
export function parseStore(text) {
  if (typeof text !== "string" || text.trim() === "") return { store: emptyStore(), error: undefined };
  let data;
  try {
    data = JSON.parse(text);
  } catch (e) {
    return { store: emptyStore(), error: `Invalid JSON: ${e.message}` };
  }
  if (!isRecord(data) || data.version !== 1) {
    return { store: emptyStore(), error: `Unsupported store version: ${isRecord(data) ? data.version : "none"}` };
  }
  const workspaces = parseWorkspaces(data.workspaces);
  const groups = parseGroups(data.groups, workspaces);
  const store = withGroups(
    { version: 1, workspaces, assign: parseAssign(data.assign, workspaces) },
    groups,
    parseGrouped(data.grouped, groups),
  );
  return { store, error: undefined };
}

/** A store from a value held in the app's shared state: cleaned like file text, empty for anything but an object. */
export function storeFromShared(value) {
  return parseStore(isRecord(value) ? JSON.stringify(value) : undefined).store;
}

const WRITE_ATTEMPTS = 3;

/** Reads and parses the store file through the given `read(path)` (null or undefined when absent). */
export async function loadStore(read, path) {
  return parseStore((await read(path)) ?? undefined);
}

/**
 * Applies `change(store)` (gives { store } or { error }) to the file and writes it back only if
 * nobody changed it meanwhile; a lost race is retried on the fresh content. Gives { store } or { error }.
 * `io` carries the app's `read(path)` and `write(path, text, expected)`.
 */
export async function updateStore(io, path, change) {
  let failure = "The workspaces file kept changing; try again.";
  for (let attempt = 0; attempt < WRITE_ATTEMPTS; attempt += 1) {
    let text;
    try {
      text = (await io.read(path)) ?? null;
    } catch (e) {
      return { error: `The workspaces file could not be read: ${e.message ?? e}` };
    }
    const changed = change(parseStore(text ?? undefined).store);
    if (changed.error) return { error: changed.error };
    try {
      await io.write(path, serializeStore(changed.store), text);
      return { store: changed.store };
    } catch (e) {
      failure = `${failure} (${e.message ?? e})`;
    }
  }
  return { error: failure };
}

export function serializeStore(store) {
  return `${JSON.stringify(store, null, 2)}\n`;
}

/** The trimmed name, or the reason it is refused. `ownId` lets a workspace keep its own name. */
function checkName(store, name, ownId) {
  const trimmed = name.trim();
  if (trimmed === "") return { error: "Enter a name." };
  if (store.workspaces.some((w) => w.id !== ownId && sameName(w.name, trimmed))) {
    return { error: `A workspace named "${trimmed}" already exists.` };
  }
  return { name: trimmed };
}

/** An id for a new workspace: the name as a dashed slug, numbered when the store already holds it. */
export function newWorkspaceId(store, name) {
  const slug =
    name
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || "workspace";
  const taken = new Set(store.workspaces.map((w) => w.id));
  let id = slug;
  for (let n = 2; taken.has(id); n += 1) id = `${slug}-${n}`;
  return id;
}

/** `{}` for no core, `{ machine }` for a free core, else the reason it is refused. Machine names are case-sensitive, like hc's. */
function checkMachine(store, machine, ownId) {
  if (machine === undefined) return {};
  if (!isText(machine)) return { error: "A core must be a machine name." };
  const owner = store.workspaces.find((w) => w.id !== ownId && w.machine === machine);
  if (owner) return { error: `The core "${machine}" already belongs to ${owner.name}.` };
  return { machine };
}

const withoutMachine = ({ machine: _machine, ...rest }) => rest;

/** Adds a workspace under the given id; `machine` binds its core. Gives { store } or { error }. */
export function createWorkspace(store, { name, icon, color, machine }, id) {
  const checked = checkName(store, name, undefined);
  if (checked.error) return { error: checked.error };
  const core = checkMachine(store, machine, undefined);
  if (core.error) return { error: core.error };
  return { store: { ...store, workspaces: [...store.workspaces, { id, name: checked.name, icon, color, ...core }] } };
}

/**
 * Changes a workspace's name, icon and color. A `machine` key binds its core; the key present with
 * no value unbinds it (assignments stay); the key absent leaves the core as it is. Gives { store } or { error }.
 */
export function renameWorkspace(store, id, fields) {
  const checked = checkName(store, fields.name, id);
  if (checked.error) return { error: checked.error };
  const core = "machine" in fields ? checkMachine(store, fields.machine, id) : undefined;
  if (core?.error) return { error: core.error };
  const edit = (w) => ({
    ...(core ? withoutMachine(w) : w),
    name: checked.name,
    icon: fields.icon,
    color: fields.color,
    ...core,
  });
  return { store: { ...store, workspaces: store.workspaces.map((w) => (w.id === id ? edit(w) : w)) } };
}

/** Removes a workspace with its assignments, its groups and their members. */
export function deleteWorkspace(store, id) {
  const assign = Object.fromEntries(Object.entries(store.assign).filter(([, workspaceId]) => workspaceId !== id));
  const gone = new Set(
    groupsOf(store)
      .filter((g) => g.workspace === id)
      .map((g) => g.id),
  );
  return dropGroups({ ...store, workspaces: store.workspaces.filter((w) => w.id !== id), assign }, gone);
}

/** Puts a space in a workspace; an absent workspace id takes it out. An unknown workspace changes nothing. */
export function assignSpace(store, spaceId, workspaceId) {
  const { [spaceId]: _removed, ...rest } = store.assign;
  if (workspaceId === undefined) return { ...store, assign: rest };
  if (!store.workspaces.some((w) => w.id === workspaceId)) return store;
  return { ...store, assign: { ...rest, [spaceId]: workspaceId } };
}

/** The active workspace, or undefined for Default, including an id the store no longer holds. */
export function activeWorkspace(store, activeId) {
  return store.workspaces.find((w) => w.id === activeId);
}

const isLocal = (space) => (space.machine ?? null) === null;
const coreNames = (store) => new Set(store.workspaces.map((w) => w.machine).filter(Boolean));

/**
 * The spaces the sidebar lists. A workspace lists every space of its core, plus the spaces of other
 * machines (ones no workspace names) assigned to it; Default lists only the local core's spaces.
 */
export function visibleSpaces(store, activeId, spaces) {
  const active = activeWorkspace(store, activeId);
  if (!active) return spaces.filter(isLocal);
  const cores = coreNames(store);
  return spaces.filter((s) => {
    if (active.machine && s.machine === active.machine) return true;
    return !isLocal(s) && !cores.has(s.machine) && store.assign[s.id] === active.id;
  });
}

/** The agents of the spaces `visibleSpaces` lists; an agent whose space is not among `spaces` is dropped. */
export function visibleAgents(store, activeId, agents, spaces) {
  const shown = new Set(visibleSpaces(store, activeId, spaces).map((s) => s.id));
  return agents.filter((a) => shown.has(a.space));
}

/** The shared key where the agents plugin's chat toggle lists its chat panes, as [chat pane, terminal] pairs. */
export const CHAT_PANES_SHARED = "chat.panes";
const CHAT_MOD = "chat-view";
const AGENT_STATUSES = new Set(["working", "blocked", "done", "idle"]);

/** The [chat pane, terminal] pairs read from what the chat toggle shared; none for anything else. */
function chatPairs(shared) {
  if (!Array.isArray(shared)) return [];
  return shared.filter(
    (pair) => Array.isArray(pair) && pair.length === 2 && typeof pair[0] === "string" && typeof pair[1] === "string",
  );
}

/**
 * The agent a chat pane stands in for, as agents() would list it, with the chat pane as its pane and `chat` set; undefined when
 * the chat pane is gone, its terminal has ended or reports no agent status, or no listed space holds the chat pane's tab.
 */
function chatAgent([paneId, address], terminals, panes, spaces) {
  const pane = panes.find((p) => p.pane === paneId && p.mod === CHAT_MOD);
  const terminal = terminals.find((t) => t.address === address);
  if (pane === undefined || terminal === undefined || terminal.state !== "live" || !AGENT_STATUSES.has(terminal.status))
    return undefined;
  const space = spaces.find((s) => s.tabs.some((tab) => tab.id === pane.tab));
  if (space === undefined) return undefined;
  const tab = space.tabs.find((t) => t.id === pane.tab);
  return {
    address,
    pane: paneId,
    space: space.id,
    space_name: space.name,
    tab: tab.id,
    tab_index: tab.index,
    tab_name: tab.name,
    status: terminal.status,
    since: null,
    app: terminal.report?.app ?? null,
    program: terminal.program,
    title: terminal.title ?? "",
    pane_name: pane.name ?? null,
    seq: 0,
    pinned: false,
    focused: Boolean(pane.focused),
    chat: true,
  };
}

/**
 * The agents with those parked behind a chat pane added. Turning an agent's pane into its chat parks its terminal, and
 * agents() lists no parked terminal; the chat toggle shares which chat pane stands in for which terminal, and
 * terminals() still reports the parked terminal's status. An added agent takes the chat pane as its pane, so a click
 * focuses the chat the person sees, and its place among its space's agents by tab, as agents() orders them.
 *
 * @param {object[]} agents - What agents() lists.
 * @param {object[]} terminals - What terminals() lists.
 * @param {object[]} panes - What panes() lists.
 * @param {object[]} spaces - What spaces() lists.
 * @param {unknown} shared - What the chat toggle shared under CHAT_PANES_SHARED; anything but a list of pairs adds nothing.
 * @returns {object[]} The agents, with each parked one added once.
 */
export function withChatAgents(agents, terminals, panes, spaces, shared) {
  const listed = new Set(agents.map((a) => a.address));
  const added = chatPairs(shared)
    .filter(([, address]) => !listed.has(address))
    .map((pair) => chatAgent(pair, terminals, panes, spaces))
    .filter((a) => a !== undefined);
  if (added.length === 0) return agents;
  const order = new Map(spaces.map((s, i) => [s.id, i]));
  const key = (a) => [order.get(a.space) ?? spaces.length, a.tab_index ?? 0];
  return [...agents, ...added]
    .map((a, i) => ({ a, i, k: key(a) }))
    .sort((x, y) => x.k[0] - y.k[0] || x.k[1] - y.k[1] || x.i - y.i)
    .map(({ a }) => a);
}

/** The machine an address belongs to: the part before "/", or null for this computer. */
export const machineOf = (address) => (address.includes("/") ? address.slice(0, address.indexOf("/")) : null);
const ownId = (machine, label) => (machine === null ? label : `${machine}/${label}`);
const spaceLabel = (terminal) => {
  const label = terminal.labels?.["herdr.space"];
  return typeof label === "string" ? label : undefined;
};

/** Whether no listed space holds the terminal: it has no space label, or one naming no space of its own machine, which is stale once that machine's layout is ready. */
function isUnheld(terminal, spaces, machines) {
  const machine = machineOf(terminal.address);
  const label = spaceLabel(terminal);
  if (label === undefined) return true;
  const ids = spaces.map((s) => s.id);
  if (ids.includes(ownId(machine, label))) return false;
  return machines.some((m) => (m.name ?? null) === machine && m.layout === "ready");
}

/**
 * The live terminals no space holds, in `terminals` order: Default covers every core, a workspace its own
 * core only (none when it names no core). A label naming no listed space counts only once its machine's layout is ready.
 */
export function unplacedTerminals(store, activeId, terminals, spaces, machines) {
  const active = activeWorkspace(store, activeId);
  return terminals.filter((t) => {
    if (t.state !== "live") return false;
    if (active && (!active.machine || machineOf(t.address) !== active.machine)) return false;
    return isUnheld(t, spaces, machines);
  });
}

/** The `hc` arguments that place a terminal in a space by label, or undefined when the space is on another machine. */
export function placeLabelArgs(terminal, space) {
  const machine = machineOf(terminal.address);
  if ((space.machine ?? null) !== machine) return undefined;
  const prefix = machine === null ? "" : `${machine}/`;
  return ["label", terminal.address, `herdr.space=${space.id.slice(prefix.length)}`];
}

/** The shown space a terminal can be added to: undefined when none is shown or it is on another machine. */
export function addTarget(terminal, spaces) {
  const shown = spaces.find((s) => s.active);
  return shown && placeLabelArgs(terminal, shown) ? shown : undefined;
}

/** The `hc` arguments that remove a terminal's space label. */
export function unplaceLabelArgs(terminal) {
  return ["label", terminal.address, "herdr.space="];
}

/** The machine headers the sidebar draws: other machines that hold a listed space, sorted; never a core. */
export function sidebarMachines(store, visible) {
  const cores = coreNames(store);
  const names = visible.map((s) => s.machine ?? null).filter((m) => m !== null && !cores.has(m));
  return [...new Set(names)].sort();
}

/** The machine a new space is made on: the active workspace's core; undefined (the local core) otherwise. */
export function newSpaceMachine(store, activeId) {
  return activeWorkspace(store, activeId)?.machine;
}

/** The `space.new` arguments for a new space: `{ machine }` when the active workspace names a core, else `{}`. */
export function newSpaceArgs(store, activeId) {
  const machine = newSpaceMachine(store, activeId);
  return machine ? { machine } : {};
}

/**
 * What a new space does: `{ edit: workspace }` when the active workspace names no core (a space made
 * on the local core would be listed only under Default), else `{ create: args }` for `space.new`.
 */
export function newSpaceStep(store, activeId) {
  if (showsCoreRow(store, activeId)) return { edit: activeWorkspace(store, activeId) };
  return { create: newSpaceArgs(store, activeId) };
}

/**
 * Whether the core a new space would be made on is this computer: Default, or a workspace whose core `machines`
 * (the parsed `hc machine ls` list) shows reached by `sh -c`. False for any other target, an unlisted core,
 * a workspace with no core, and while `machines` is not a loaded list.
 */
export function newSpaceIsLocal(store, activeId, machines) {
  const step = newSpaceStep(store, activeId);
  if (step.edit) return false;
  const name = step.create.machine;
  if (!name) return true;
  return Array.isArray(machines) && machines.some((m) => m?.name === name && m.target === "sh -c");
}

/** The height of the "+" menu's popup for `rows` items: the menu draws each row 31px tall inside 5px of padding on each side. */
export function newSpacePopupHeight(rows) {
  return 10 + 31 * rows;
}

/** Whether the "+" menu offers "New space from folder…": for any core of the active workspace, this computer or a remote machine, and not for a workspace that names none (that opens Edit). */
export function newSpaceOffersFolder(store, activeId) {
  return newSpaceStep(store, activeId).edit === undefined;
}

/**
 * The shell script that lists one folder on a machine, run as `sh -c SCRIPT sh <folder> <hidden>`: the folder
 * is `$1`, never part of the script. It expands a leading `~`, enters the folder, and writes NUL-separated
 * records: the resolved folder, then `g<name>` for each child folder holding `.git` and `-<name>` for the rest.
 * It exits 3 when the path is not a folder.
 */
export const FOLDER_LIST_SCRIPT = [
  "p=$1; h=$2",
  'case $p in "~") p=$HOME;; "~/"*) p=$HOME/${p#"~/"};; esac',
  'cd -- "$p" 2>/dev/null || { printf \'not a folder: %s\\n\' "$1" >&2; exit 3; }',
  "printf '%s\\0' \"$PWD\"",
  'if [ "$h" = 1 ]; then set -- * .[!.]* ..?*; else set -- *; fi',
  "for d do",
  '  [ -d "$d" ] || continue',
  '  if [ -e "$d/.git" ]; then m=g; else m=-; fi',
  '  printf \'%s%s\\0\' "$m" "$d"',
  "done",
  "",
].join("\n");

/** The most child folders a listing shows. */
export const FOLDER_LIST_LIMIT = 2000;

/** The arguments of `exec("sh", …)` that list `folder` (`~` or a path) on a machine, with dot folders when `hidden`. */
export function folderListArgs(folder, hidden) {
  return ["-c", FOLDER_LIST_SCRIPT, "sh", folder, hidden ? "1" : "0"];
}

const compareFolderNames = (a, b) => {
  const [x, y] = [a.toLowerCase(), b.toLowerCase()];
  if (x !== y) return x < y ? -1 : 1;
  return a < b ? -1 : a > b ? 1 : 0;
};

/**
 * Parses what `FOLDER_LIST_SCRIPT` wrote to stdout: `{ folder, rows, more }`, the resolved folder, its child
 * folders `{ name, git }` sorted by name ignoring case (at most `FOLDER_LIST_LIMIT`), and how many more there are.
 * `undefined` when stdout holds no folder.
 */
export function parseFolderList(stdout) {
  const records = String(stdout).split("\0");
  if (records.at(-1) === "") records.pop();
  const [folder, ...children] = records;
  if (!folder) return undefined;
  const all = children
    .map((r) => ({ name: r.slice(1), git: r[0] === "g" }))
    .sort((a, b) => compareFolderNames(a.name, b.name));
  return { folder, rows: all.slice(0, FOLDER_LIST_LIMIT), more: Math.max(0, all.length - FOLDER_LIST_LIMIT) };
}

/** The line under a capped listing that says how many child folders it leaves out. */
export function folderMoreLine(more) {
  return `and ${more} more; type a path to narrow`;
}

/**
 * The message for a listing that failed, or `undefined` when it succeeded. `outcome` is what `exec` resolved
 * (`{ code }`) or the error it rejected with (a timeout or an unreachable machine).
 */
export function folderListMessage(outcome, machine, path) {
  if (typeof outcome?.code !== "number") return `${machine} did not answer`;
  if (outcome.code === 0) return undefined;
  if (outcome.code === 3) return `Not a folder on ${machine}: ${path}`;
  return `Could not list ${path} on ${machine}`;
}

/** The folder above an absolute `folder`, or `undefined` at the root. */
export function folderParent(folder) {
  if (folder === "/") return undefined;
  return folder.slice(0, folder.lastIndexOf("/")) || "/";
}

/** The absolute path of the child folder `name` of the absolute `folder`. */
export function folderChild(folder, name) {
  return folder === "/" ? `/${name}` : `${folder}/${name}`;
}

/**
 * The folder "Create space" makes the space in, or `undefined` when it must not create. `folder` is the
 * folder the last successful listing resolved and `typed` the text in the path field: text that differs from
 * it was never listed, so nothing is created. A `selected` row is `{ name }` (a child of `folder`) or
 * `{ up: true }` (the folder above); with none selected it is `folder` itself. A pending or failed listing gives none.
 */
export function folderToCreate({ typed, folder, selected, pending, failed }) {
  if (folder === undefined || pending || failed) return undefined;
  if (typed.trim() !== folder) return undefined;
  if (selected === undefined) return folder;
  return selected.up ? folderParent(folder) : folderChild(folder, selected.name);
}

// The confirm button text of the folder picker opened for a new space.
export const FOLDER_PICKER_BUTTON = "Create space";

/** The shared key the "New space from folder…" menu item writes (`{ seq }`), so the Spaces block, which outlives the popup, opens the folder picker. */
export const FOLDER_SPACE_REQUEST_KEY = "workspaces.folder-space-request";

/** What the sidebar's list shows: "loading" while the core is still being read and nothing is listed, "empty" once it is read and nothing is listed, else "rows". */
export function spaceListState(coreLoading, rowCount) {
  if (rowCount > 0) return "rows";
  return coreLoading ? "loading" : "empty";
}

/**
 * The store to make a new space from: the one already followed when it holds workspaces, else what
 * the file holds, so a space made before the first read still lands on the active workspace's core.
 */
export async function settledStore(store, read, path) {
  if (store.workspaces.length > 0) return store;
  return (await loadStore(read, path)).store;
}

const isAttached = (m) => isRecord(m) && isText(m.name) && !m.temporary;

/**
 * The cores the dialog offers, from the `machines` of `hc machine ls --json`: attached machines of any
 * target, SSH ones included, that no other workspace names (the edited one, `ownId`, keeps its own),
 * sorted by name, each with its connection state ("unknown" when the list gives no text one). The edited workspace's
 * own core comes first as "not attached" when the list does not offer it, so the binding stays visible.
 * Anything malformed gives an empty list.
 */
export function dialogCores(store, machines, ownId) {
  const taken = new Set(store.workspaces.filter((w) => w.id !== ownId).map((w) => w.machine));
  const cores = (Array.isArray(machines) ? machines : [])
    .filter((m) => isAttached(m) && !taken.has(m.name))
    .map((m) => ({ name: m.name, state: isText(m.state) ? m.state : "unknown" }))
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  const own = store.workspaces.find((w) => w.id === ownId)?.machine;
  if (!own || cores.some((c) => c.name === own)) return cores;
  return [{ name: own, state: "not attached" }, ...cores];
}

/** True for a space on another machine: not this computer and named by no workspace. */
export function canMoveSpace(store, space) {
  return space !== undefined && !isLocal(space) && !coreNames(store).has(space.machine);
}

/** True when the sidebar should ask the active workspace to choose its core: it exists and names none. */
export function showsCoreRow(store, activeId) {
  const active = activeWorkspace(store, activeId);
  return active !== undefined && !active.machine;
}

/** The shared key a freshly opened workspace window sets so its sidebar focuses the first listed space once. */
export const FOCUS_KEY = "workspaces.focus-first";

const WINDOWS_FOLDER = ".config/herdr-app-windows";
// An underscore is outside the `[a-z0-9-]` workspace ids, so Default's folder never collides with a workspace's.
const DEFAULT_WINDOW_FOLDER = "_default";
const WORKSPACE_ID = /^[a-z0-9-]+$/;

/**
 * The app home of the Herdr window that shows one workspace: one folder per workspace under the user's home,
 * reused. An absent id (Default) has its own folder. An id that is not a lowercase slug gives undefined.
 */
export function windowHome(userHome, id) {
  const folder =
    id === undefined || id === null
      ? DEFAULT_WINDOW_FOLDER
      : typeof id === "string" && WORKSPACE_ID.test(id)
        ? id
        : undefined;
  if (folder === undefined) return undefined;
  return `${userHome.replace(/\/+$/, "")}/${WINDOWS_FOLDER}/${folder}`;
}

const WELCOMED_KEY = "frame.welcomed";

/** A copy of the JSON object in `text`; text that is absent, unreadable or not an object gives an empty one. */
function parseRecord(text) {
  try {
    const data = JSON.parse(text ?? "");
    return isRecord(data) ? { ...data } : {};
  } catch {
    return {};
  }
}

/**
 * The shared state of a workspace window: the text of its existing shared.json with `layout`, the active
 * workspace (null for Default), the main home that holds the store and the one-shot focus flag set.
 * Every other key is kept; text that is absent or not a JSON object counts as no keys. The one key taken from
 * the main home's shared.json text (`mainText`) is `frame.welcomed`, when it holds a value, so a window opens
 * without the welcome the owner already finished.
 */
export function windowShared(text, id, mainHome, mainText) {
  const kept = parseRecord(text);
  const welcomed = parseRecord(mainText)[WELCOMED_KEY];
  if (welcomed !== undefined && welcomed !== null) kept[WELCOMED_KEY] = welcomed;
  return {
    ...kept,
    layout: "Workspaces",
    "workspaces.active": id ?? null,
    "workspaces.home": mainHome,
    [FOCUS_KEY]: true,
  };
}

const WINDOW_SOURCES = [
  { path: "mods/workspaces", dir: true },
  { path: "mods/editor", dir: true, optional: true },
  { path: "mods/editor-files", dir: true, optional: true },
  { path: "mods/editor-changes", dir: true, optional: true },
  { path: "mods/editor-diff", dir: true, optional: true },
  { path: "mods/editor-search", dir: true, optional: true },
  { path: "mods/chat", dir: true, optional: true },
  { path: "mods/chat-view", dir: true, optional: true },
  { path: "mods/usage", dir: true, optional: true },
  { path: "mods/pane-header", dir: true, optional: true },
  { path: "mods/auto-tabs", dir: true, optional: true },
  { path: "layouts/Workspaces.json", dir: false },
  { path: "layouts/.state", dir: true, optional: true },
  { path: "keys.json", dir: false, optional: true },
  { path: "settings.json", dir: false, optional: true },
  { path: "themes", dir: true, optional: true },
];

/** The optional sources of the main home the open plan mirrors when they exist, as paths relative to it. */
export const OPTIONAL_WINDOW_SOURCES = WINDOW_SOURCES.filter((s) => s.optional).map((s) => s.path);

/** The folder names the editor mods had before they were renamed; a window home may still hold copies. */
const EARLIER_MODS = ["my-files", "my-changes", "my-diff"];

/**
 * What opening a workspace in a new Herdr window does, in order: check the window is not already running,
 * make its folders, remove the earlier editor mod folders, remove the layout file an earlier version named in lower case (the volume ignores case, so
 * copying over it would keep the old spelling in the folder), mirror each source of the main home that `present` lists (the optional ones that exist),
 * write its shared state, launch it. Writes only under the window's home. Gives undefined when the id has no
 * window home or the window home is this window's own (`appHome`). `mainHome` is where the store lives.
 */
export function openPlan({ userHome, mainHome, id, appHome, present }) {
  const home = windowHome(userHome, id);
  if (home === undefined || home === appHome) return undefined;
  const mirrors = WINDOW_SOURCES.filter((s) => !s.optional || present.includes(s.path)).map((s) => ({
    kind: "mirror",
    from: `${mainHome}/${s.path}`,
    to: `${home}/${s.path}`,
    dir: s.dir,
  }));
  return [
    { kind: "running", socket: `${home}/herdr-app.sock` },
    { kind: "folders", paths: [home, `${home}/mods`, `${home}/layouts`] },
    { kind: "removeFolders", paths: EARLIER_MODS.map((name) => `${home}/mods/${name}`) },
    { kind: "remove", path: `${home}/layouts/workspaces.json` },
    ...mirrors,
    { kind: "shared", path: `${home}/shared.json`, id, mainHome },
    {
      kind: "launch",
      command: "/usr/bin/open",
      args: ["-n", "-b", "dev.herdr.app", "--env", `HERDR_APP_HOME=${home}`],
    },
  ];
}

/** The groups of the active workspace, or of Default, in creation order; an id the store no longer holds counts as Default. */
export function workspaceGroups(store, activeId) {
  const key = activeWorkspace(store, activeId)?.id;
  return groupsOf(store).filter((g) => g.workspace === key);
}

/** The group a space is listed in, or undefined: an entry whose group belongs to another workspace is ignored, never removed. */
export function spaceGroup(store, activeId, spaceId) {
  const id = membersOf(store)[spaceId];
  return workspaceGroups(store, activeId).some((g) => g.id === id) ? id : undefined;
}

/**
 * The sidebar's sections for the listed `rows` ({ w: space, tree }, in Herdr's order): first the rows in no group,
 * then one section per group of the active workspace in group order, an empty group included.
 * A worktree row (`tree` set) goes with the main checkout above it.
 */
export function sidebarSections(store, activeId, rows) {
  const groups = workspaceGroups(store, activeId);
  const loose = { group: undefined, rows: [] };
  const sections = [loose, ...groups.map((group) => ({ group, rows: [] }))];
  const byGroup = new Map(sections.map((s) => [s.group?.id, s]));
  let current = loose;
  for (const row of rows) {
    if (!row.tree) current = byGroup.get(spaceGroup(store, activeId, row.w.id)) ?? loose;
    current.rows.push(row);
  }
  return sections;
}

/**
 * Orders the listed spaces `list` ({ w: space, i, g: git or null }) for the sidebar: each linked worktree goes under the
 * main checkout of its repo (under the first main one when a repo has several), marked with its tree glyph. Every row
 * gets `groupSpace`, the id of the space whose group entry it acts on: its main checkout for a nested worktree, itself otherwise.
 */
export function arrangeRows(list) {
  const mains = new Map();
  for (const r of list) if (r.g && !r.g.linked && !mains.has(r.g.repo)) mains.set(r.g.repo, r.w.id);
  const nested = (r) => r.g?.linked && mains.has(r.g.repo);
  const out = [];
  for (const r of list) {
    if (nested(r)) continue;
    out.push({ ...r, tree: null, groupSpace: r.w.id });
    if (!r.g || r.g.linked || mains.get(r.g.repo) !== r.w.id) continue;
    const kids = list.filter((k) => nested(k) && k.g.repo === r.g.repo);
    kids.forEach((k, n) => out.push({ ...k, tree: n === kids.length - 1 ? "└─" : "├─", groupSpace: r.w.id }));
  }
  return out;
}

/** The id of the first space the sidebar draws for `rows` (from `arrangeRows`): the rows in no group, then each group; in a section the local rows precede the other machines'. */
export function firstListedSpace(store, activeId, rows) {
  for (const { rows: section } of sidebarSections(store, activeId, rows)) {
    const machines = sidebarMachines(
      store,
      section.map((r) => r.w),
    );
    const first =
      section.find((r) => !machines.includes(r.w.machine)) ?? section.find((r) => r.w.machine === machines[0]);
    if (first) return first.w.id;
  }
  return undefined;
}

/** Starts an open of the window home `key` in the set of homes being opened; false (nothing changed) when that home is already being opened. */
export function beginOpen(opening, key) {
  if (opening.has(key)) return false;
  opening.add(key);
  return true;
}

/** Frees the window home `key` once its open has ended, whether it succeeded or failed. */
export function endOpen(opening, key) {
  opening.delete(key);
}

/**
 * One read of the store file through `read(path)`. Settles to the store to show and whether the file counts as read:
 * a file found (valid or not) or absent counts; a read that rejects keeps `previous` and does not count.
 */
export async function readStoreOnce(read, path, previous) {
  try {
    return { store: (await loadStore(read, path)).store, read: true };
  } catch {
    return { store: previous, read: false };
  }
}

/** Makes the store folder through the app's `exec` (a window's own file API cannot write in another home). Gives {} or { error } naming mkdir and why. */
export async function ensureStoreDir(exec, dir) {
  const result = await exec("/bin/mkdir", ["-p", dir]);
  if (result.code === 0) return {};
  return { error: `mkdir ${dir} failed: ${String(result.stderr ?? "").trim() || `exit code ${result.code}`}` };
}

/** How long a new window's home stays held for its socket to answer, and the pause between two probes. */
export const OPEN_DEADLINE_MS = 15000;
export const OPEN_PROBE_INTERVAL_MS = 1000;

/**
 * Runs an open of the window home `key` and holds the home in `opening` until the new window answers on its socket
 * or the deadline passes. `start()` runs the steps and gives { error } (a failure, home freed at once), { launched: true }
 * (the window was started; wait for it) or {} (nothing was started). Gives { refused: true } when the home is already held.
 * `probe()` tells whether the socket answers; `sleep(ms)` and `now()` are the clock.
 */
export async function runOpen({ opening, key, start, probe, sleep, now }) {
  if (key !== undefined && !beginOpen(opening, key)) return { refused: true };
  try {
    const started = await start();
    if (started.error !== undefined) return { error: started.error };
    if (!started.launched) return {};
    const since = now();
    while (!(await probe()) && now() - since < OPEN_DEADLINE_MS) await sleep(OPEN_PROBE_INTERVAL_MS);
    return {};
  } finally {
    if (key !== undefined) endOpen(opening, key);
  }
}

/**
 * Whether a window opened with the focus flag may select its first space: the flag is set and the store has been
 * read from disk; a workspace window also needs `active`, the workspace found in that store.
 */
export function focusReady({ flag, storeRead, id, active }) {
  return Boolean(flag) && storeRead === true && (id === undefined || Boolean(active));
}

/** The fold key of a machine header in a section: `groupId` is undefined for the rows in no group. */
export const machineFoldKey = (groupId, machine) => `${groupId ?? ""}/${machine}`;

/** True when the section a space is listed in holds its machine's header folded, so its row is hidden (`folded` is the set of fold keys). */
export function foldedAway(store, activeId, folded, space) {
  return folded.has(machineFoldKey(spaceGroup(store, activeId, space.id), space.machine));
}

/** An id for a new group: the name as a dashed slug, numbered when the store already holds it. */
export function newGroupId(store, name) {
  const slug =
    name
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || "group";
  const taken = new Set(groupsOf(store).map((g) => g.id));
  let id = slug;
  for (let n = 2; taken.has(id); n += 1) id = `${slug}-${n}`;
  return id;
}

/** The trimmed name, or the reason it is refused; names are unique among the groups of one workspace (`workspaceId` undefined is Default). */
function checkGroupName(store, workspaceId, name, ownId) {
  const trimmed = name.trim();
  if (trimmed === "") return { error: "Enter a name." };
  if (groupsOf(store).some((g) => g.id !== ownId && g.workspace === workspaceId && sameName(g.name, trimmed))) {
    return { error: `A group named "${trimmed}" already exists.` };
  }
  return { name: trimmed };
}

/** Adds a group under `id` at the end of a workspace's groups (`workspaceId` undefined is Default). Gives { store } or { error }. */
export function createGroup(store, workspaceId, name, id) {
  if (workspaceId !== undefined && !store.workspaces.some((w) => w.id === workspaceId))
    return { error: "This workspace no longer exists." };
  const checked = checkGroupName(store, workspaceId, name, undefined);
  if (checked.error) return { error: checked.error };
  const group = { id, name: checked.name, ...(workspaceId === undefined ? {} : { workspace: workspaceId }) };
  return { store: withGroups(store, [...groupsOf(store), group], membersOf(store)) };
}

/** Renames a group; it may keep its own name in another case. Gives { store } or { error }. */
export function renameGroup(store, id, name) {
  const group = groupsOf(store).find((g) => g.id === id);
  if (!group) return { error: "This group no longer exists." };
  const checked = checkGroupName(store, group.workspace, name, id);
  if (checked.error) return { error: checked.error };
  return {
    store: withGroups(
      store,
      groupsOf(store).map((g) => (g.id === id ? { ...g, name: checked.name } : g)),
      membersOf(store),
    ),
  };
}

/** Removes a group and its members' entries: its spaces are listed in no group. */
export function deleteGroup(store, id) {
  return { store: dropGroups(store, new Set([id])) };
}

/**
 * Puts a space in a group of the active workspace, or in none when `groupId` is undefined. The space must be one
 * `spaces` lists in that workspace and the group must belong to it, else { error } and nothing changes. Gives { store } or { error }.
 */
export function moveToGroup(store, activeId, spaces, spaceId, groupId) {
  const { [spaceId]: _removed, ...rest } = membersOf(store);
  if (groupId === undefined) {
    const held = groupsOf(store).find((g) => g.id === membersOf(store)[spaceId]);
    if (held && held.workspace !== activeWorkspace(store, activeId)?.id) return { store };
    return { store: withGroups(store, groupsOf(store), rest) };
  }
  const group = groupsOf(store).find((g) => g.id === groupId);
  if (!group) return { error: "This group no longer exists." };
  if (group.workspace !== activeWorkspace(store, activeId)?.id)
    return { error: "That group belongs to another workspace." };
  if (!visibleSpaces(store, activeId, spaces).some((s) => s.id === spaceId))
    return { error: "That space is not listed in this workspace." };
  return { store: withGroups(store, groupsOf(store), { ...rest, [spaceId]: groupId }) };
}

/** The views stacked in the left sidebar, in the order the rail lists them; icons are the shipped mods/workspaces/<icon>.svg files. */
export const SIDEBAR_VIEWS = [
  { id: "sidebar-spaces", label: "Spaces", icon: "layers" },
  { id: "files", label: "Files", icon: "files" },
  { id: "changes", label: "Changes", icon: "git-compare" },
];

/** The Search view, which the editor plugin's layout adds after Changes; the rail lists it only when the layout's stack holds its block. */
const SEARCH_VIEW = { id: "search", label: "Search", icon: "search-view" };

/**
 * The views the rail shows for the sidebar's views stack: the shipped ones, then Search when the stack has a block with its id.
 *
 * @param {{ children?: { id?: string }[] } | undefined} stack - The `sidebar-views` node of the shown layout.
 * @returns {{ id: string, label: string, icon: string }[]} The views in rail order.
 */
export function sidebarViews(stack) {
  const hasSearch = (stack?.children ?? []).some((child) => child?.id === SEARCH_VIEW.id);
  return hasSearch ? [...SIDEBAR_VIEWS, SEARCH_VIEW] : SIDEBAR_VIEWS;
}

/** The view the rail treats as shown: `active` when it is one of `views`, else the first, so an id the layout no longer has leaves an icon to switch from. */
export function shownSidebarView(active, views = SIDEBAR_VIEWS) {
  return views.some((view) => view.id === active) ? active : views[0].id;
}

/** The view after `active` among `views`, wrapping at the end; an unknown or missing id gives the first. */
export function nextSidebarView(active, views = SIDEBAR_VIEWS) {
  const index = views.findIndex((view) => view.id === active);
  return views[(index + 1) % views.length].id;
}

/** Whether the shared tab-panels list still shows the tab bar's Files and Changes buttons, so the header must empty it. */
export const tabPanelsNeedReset = (value) => !(Array.isArray(value) && value.length === 0);

/** Whether a shared request (`{ seq }`, such as "open in new window" with its `id`, `null` for Default, or "new space from folder") came after the one its handler already handled. */
export const isNewWindowRequest = (value, handledSeq) => Number.isFinite(value?.seq) && value.seq > handledSeq;

/** The seq for the next shared request (such as "open in new window"): one above the stored request's, 1 when none is stored. Counting up, not a timestamp, keeps it above what a header already handled even if the clock is set back. */
export const nextWindowRequestSeq = (stored) => (Number.isFinite(stored?.seq) ? stored.seq + 1 : 1);

/** Switcher popup height: 5 px padding twice, the 9 px separator, a row per workspace plus Default, "New workspace…" and "Open in new window", within what a window can show. */
export const switcherPopupHeight = (workspaces, rowHeight = 32) => Math.min(480, 10 + 9 + (workspaces + 3) * rowHeight);

/** The time since `since` (ms) as "12s", "4m", "1h" or "1h 5m"; "" when `since` is missing or not before `now`. */
export function elapsedText(since, now) {
  if (!(since > 0) || now < since) return "";
  const seconds = Math.floor((now - since) / 1000);
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  return minutes % 60 === 0 ? `${hours}h` : `${hours}h ${minutes % 60}m`;
}

// One visible character: a flag (two regional indicators), or a character with its combining marks, variation selector and
// skin tone, and the characters joined to it by a zero-width joiner (a family emoji).
const MODIFIERS = "\\p{M}\\u{1F3FB}-\\u{1F3FF}";
const FIRST_CHARACTER = new RegExp(
  `^(?:\\p{Regional_Indicator}{2}|[\\s\\S][${MODIFIERS}]*(?:\\u200d[\\s\\S][${MODIFIERS}]*)*)`,
  "u",
);

/**
 * A name's badge letters: the first letters of its first two words (the first letter of one), each word taken after
 * its leading symbols or emoji, a word with no letter or digit not counting. A name with no word that counts shows its
 * first visible character, one whole character (an emoji with its joiners and modifiers stays whole); "?" for an empty
 * name or one of only spaces.
 *
 * @param {string | null | undefined} name - The space's name.
 * @returns {string} The badge text.
 */
export function monogram(name) {
  const text = name ?? "";
  const words = text
    .split(/\s+/)
    .map((word) => word.replace(/^[^\p{L}\p{N}]+/u, ""))
    .filter(Boolean);
  if (words.length > 0)
    return words
      .slice(0, 2)
      .map((word) => [...word][0].toUpperCase())
      .join("");
  return FIRST_CHARACTER.exec(text.trim())?.[0] ?? "?";
}

const STATUS_LOOKS = {
  blocked: { icon: "circle-alert", color: "blocked", label: "Needs you" },
  working: { icon: "loader-circle", color: "accent", label: "Working" },
  done: { icon: "circle-check", color: "done", label: "Done" },
  idle: { icon: "circle", color: "muted", label: "Idle" },
};

/** How an agent's status shows: its Lucide icon name, the theme color key and the label; an unknown status looks idle. */
export const statusLook = (status) => STATUS_LOOKS[status] ?? STATUS_LOOKS.idle;

/**
 * Whether a text only names the agent's program: its whole name or the name's first word ("Claude Code", "claude"), in
 * any case and with leading symbols aside. The card's logo already says that, so such a text is never shown as words.
 *
 * @param {string} text - A title or live line.
 * @param {string | null | undefined} programName - The program's name, as the app's program table gives it.
 * @returns {boolean} True when the text says nothing but the program's name.
 */
function namesProgram(text, programName) {
  const name = (programName ?? "").trim().toLowerCase();
  if (name === "") return false;
  const said = withoutLeadingSymbols(text).toLowerCase();
  return said === name || said === name.split(/\s+/)[0];
}

/**
 * A card's task title: the tab's detail, else the agent's own title without leading symbols; a text that only names the
 * agent's program is skipped.
 *
 * @param {string | null | undefined} detail - The tab's detail.
 * @param {string | null | undefined} agentTitle - The title the agent's terminal carries.
 * @param {string | null | undefined} [programName] - The agent's program name.
 * @returns {string} The title, "" when none is left.
 */
export function cardTitle(detail, agentTitle, programName) {
  return (
    [detail, withoutLeadingSymbols(agentTitle ?? "")].find(
      (text) => Boolean(text) && !namesProgram(text, programName),
    ) ?? ""
  );
}

/**
 * A title cut to fit two lines of about `perLine` characters: a title that fits stays whole; a longer one ends at the
 * last word that fits, with an ellipsis, or mid-word when one word is longer than both lines. The UI kit wraps text but
 * cannot end its second line with an ellipsis, so the cut happens before.
 *
 * @param {string} text - The card's title.
 * @param {number} perLine - About how many characters one line holds; 0 or less keeps the title whole.
 * @returns {string} The title as the card shows it.
 */
export function clampTitle(text, perLine) {
  const max = perLine * 2;
  if (!(perLine > 0) || text.length <= max) return text;
  const cut = text.lastIndexOf(" ", max - 1);
  return `${(cut > 0 ? text.slice(0, cut) : text.slice(0, max - 1)).trimEnd()}…`;
}

/** The two looks of an agent card, in the order Settings > Look lists them; the first is the default. */
export const CARD_STYLES = [
  { id: "task", label: "Task and live line" },
  { id: "activity", label: "Activity cards" },
];

/**
 * The card style a shared value names: "task" or "activity"; a missing, null or unknown value, the retired "orb"
 * included, is "task".
 */
export const cardStyleOf = (value) => CARD_STYLES.find((style) => style.id === value)?.id ?? CARD_STYLES[0].id;

/**
 * The card style the Workspaces layout's "Agent cards" option (`agent_cards`) names in Settings > Look.
 * A Herdr older than 0.1.21 has no layout options, and one that fails to read them gives the default too.
 * @param {(() => Record<string, unknown> | undefined) | undefined} readOptions - Herdr's `layoutOptions`, when it has one.
 * @returns {string} "task" or "activity".
 */
export function cardStyleFromLayout(readOptions) {
  if (typeof readOptions !== "function") return cardStyleOf(undefined);
  try {
    return cardStyleOf(readOptions()?.agent_cards);
  } catch {
    return cardStyleOf(undefined);
  }
}
const present = (text) => (typeof text === "string" && text.trim() !== "" ? text.trim() : null);

const withoutLeadingSymbols = (text) => text.replace(/^[^\p{L}\p{N}]+/u, "").trim();

/**
 * What the card's live line says: the agent's own title, else the tab's detail, else the status word. Text of only spaces
 * counts as missing, so the line is never empty; text equal to `shownTitle` (the card's title line, leading symbols aside)
 * is skipped too, so the card never says the same thing on two lines, and so is text that only names the agent's program.
 *
 * @param {string | null | undefined} agentTitle - The title the agent's terminal carries.
 * @param {string | null | undefined} detail - The tab's detail.
 * @param {string} status - The agent's status.
 * @param {string} [shownTitle] - The card's title line.
 * @param {string | null | undefined} [programName] - The agent's program name.
 * @returns {string} The live line.
 */
export function liveLine(agentTitle, detail, status, shownTitle = "", programName = undefined) {
  const shown = withoutLeadingSymbols(shownTitle);
  const fresh = [present(agentTitle), present(detail)].find(
    (text) =>
      text !== null && (shown === "" || withoutLeadingSymbols(text) !== shown) && !namesProgram(text, programName),
  );
  return fresh ?? statusLook(status).label;
}

/** The card footer's parts: the machine with its icon (`monitor` and "default" for this computer, `server` and its name for another) and the git branch, null when there is none. */
export function cardFooter(address, branch) {
  const machine = machineOf(address);
  return {
    machine: machine === null ? { icon: "monitor", name: "default" } : { icon: "server", name: machine },
    branch: present(branch),
  };
}

/**
 * Whether a terminal under an agent is an agent itself: its program reports what it is (`report.app`, from the
 * terminal's status report). Such a terminal gets a card like its parent's; any other one keeps the slim row.
 *
 * @param {{ report?: { app?: string } }} terminal - The terminal from Herdr's list.
 * @returns {boolean} True when the terminal's program reported itself.
 */
export function isAgentTerminal(terminal) {
  return Boolean(terminal.report?.app);
}

/**
 * What a click on an agent card reaches: the agent's pane when it has one, else its terminal, which a peek shows. Only a
 * card that reaches a pane offers the hover actions (Chat, Terminal, Pin), which all act on that pane.
 *
 * @param {{ address: string, pane: string | null }} agent - The agent the card shows.
 * @returns {{ kind: "pane", pane: string } | { kind: "peek", terminal: string }} The pane to focus, or the terminal to peek.
 */
export function cardTarget(agent) {
  return agent.pane === null ? { kind: "peek", terminal: agent.address } : { kind: "pane", pane: agent.pane };
}

/**
 * A terminal started with `hc run` under an agent, read as an agent card of the parent's space and tab. It is a terminal
 * of its own, so its card bears its own name; it has no pane, so `pane` is null.
 *
 * @param {{ address: string, name?: string, template?: string, title?: string, program?: object, report?: { app?: string } }} kid - The terminal from Herdr's list.
 * @param {{ space: string, tab: string }} parent - The agent it runs under.
 * @param {string} status - The kid's status as the sidebar shows it.
 * @param {string | undefined} focusedAddress - The terminal focused now.
 * @returns {{ address: string, pane: null, space: string, space_name: string, tab: string, status: string, app: string | null, program: object | undefined, title: string, seq: number, focused: boolean }} The fields an agent card reads.
 */
export function kidAsAgent(kid, parent, status, focusedAddress) {
  return {
    address: kid.address,
    pane: null,
    space: parent.space,
    space_name: kid.name || kid.template || kid.program?.name || kid.address,
    tab: parent.tab,
    status,
    app: kid.report?.app ?? null,
    program: kid.program,
    title: kid.title ?? "",
    seq: 0,
    focused: kid.address === focusedAddress,
  };
}

/**
 * Where a space runs: this computer, a core run on it by `sh -c`, or another machine.
 *
 * @param {string | null | undefined} name - The machine's name, none for this computer.
 * @param {{ name: string, target: string }[] | undefined} machines - The parsed `hc machine ls` list.
 * @returns {{ label: string, icon: "monitor" | "server", here: boolean }} The name to show, the icon beside it, and
 *   whether it is this computer itself (not a core on it).
 */
function spaceMachine(name, machines) {
  if (!name) return { label: "This computer", icon: "monitor", here: true };
  const local = (machines ?? []).some((m) => m?.name === name && m.target === "sh -c");
  return { label: name, icon: local ? "monitor" : "server", here: false };
}

/**
 * The words of a space's card in the Spaces list besides its name and status: its badge letters, its machine, and the
 * second line's folder, branch and commit counts.
 *
 * @param {{ name: string, machine?: string | null }} space - The space as `spaces()` lists it.
 * @param {{ git?: { branch: string | null, ahead: number, behind: number } | null, machines?: { name: string, target: string }[], folder?: string }} [where] -
 *   The git the list read for the space's place (null: not a repo, undefined: not read yet), the parsed `hc machine ls`
 *   list, and the space's place (its first terminal's folder, else where it was made).
 * @returns {{ badge: string, machine: { label: string, icon: "monitor" | "server", here: boolean }, folder: string | undefined, branch: string | undefined, ahead: number, behind: number, place: string }}
 *   The badge letters (the agent cards' `monogram`); the machine; the folder's base name, undefined with no folder or at
 *   the root; the branch, "detached" on a detached head, undefined outside a repo; the commits ahead of and behind its
 *   upstream, 0 outside a repo; and the folder and branch joined with " · " in one text, so a long pair cuts the branch first.
 */
export function spaceCardFooter(space, { git, machines, folder } = {}) {
  const name = (folder ?? "").replace(/\/+$/, "").split("/").pop() || undefined;
  // `git status --porcelain=v2` writes "(detached)" for the head's branch.
  const branch = git ? (!git.branch || git.branch === "(detached)" ? "detached" : git.branch) : undefined;
  return {
    badge: monogram(space.name),
    machine: spaceMachine(space.machine, machines),
    folder: name,
    branch,
    ahead: git?.ahead ?? 0,
    behind: git?.behind ?? 0,
    place: [name, branch].filter(Boolean).join(" · "),
  };
}

/** The fill of a space's badge, as the Spaces list draws its avatar: the stored color (a hex, one of the strong hues, or a theme key), else the default hue. */
export function badgeFill(stored, theme) {
  const fallback = WORKSPACE_COLORS[DEFAULT_COLOR];
  if (!stored) return fallback;
  return stored.startsWith("#") ? stored : (WORKSPACE_COLORS[stored] ?? theme[stored] ?? fallback);
}
