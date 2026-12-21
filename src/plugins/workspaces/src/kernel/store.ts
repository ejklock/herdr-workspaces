// The workspace store: its file format, its parsing, the changes made to it, and which spaces and groups it lists.
// Pure: it imports no Herdr, so it runs under Node.
// A store is { version: 1, workspaces: [{ id, name, icon, color, machine? }], assign: { [spaceId]: workspaceId } }.
// `machine` names the herdr-core machine a workspace owns; no two workspaces name the same one.
// Groups add `groups: [{ id, name, workspace? }]` in display order (no `workspace` means Default) and
// `grouped: { [spaceId]: groupId }`; both keys are absent while empty.

/** A workspace of the store. */
export type Workspace = { id: string; name: string; icon: string; color: string; machine?: string };

/** A group of spaces inside a workspace, or inside Default when it names none. */
export type Group = { id: string; name: string; workspace?: string };

/** The store as the file holds it. */
export type Store = {
  version: 1;
  workspaces: Workspace[];
  assign: Record<string, string>;
  groups?: Group[];
  grouped?: Record<string, string>;
};

/** What a change to the store gives: the changed store, or the reason it was refused. */
export type Outcome = { store: Store } | { error: string };

/** The app's file access: a read that gives null or undefined for an absent file, and a write refused on a stale snapshot. */
export type StoreIo = {
  read: (path: string) => Promise<string | null | undefined>;
  write: (path: string, text: string, expected: string | null) => Promise<unknown>;
};

/** A space as the sidebar lists it: its id, and the machine it runs on (none or null for this computer). */
export type SpaceRef = { id: string; machine?: string | null };

const FALLBACK_WORKSPACE_ICON = "folder";

/** Icon names are the shipped mods/workspace-chrome/<name>.svg files; "layers" stands for Default. */
export const WORKSPACE_ICONS: readonly string[] = [
  FALLBACK_WORKSPACE_ICON,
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

/** The icon that stands for Default. */
export const DEFAULT_ICON = "layers";

/** The color a workspace takes when its stored color is not a text; the default the badge fill falls back to. */
const DEFAULT_COLOR = "ansi6";

/**
 * The app home whose workspace store this window uses: `workspaces.home` from the window's shared state when it is an
 * absolute path, else the window's own app home. Trailing slashes are dropped.
 *
 * @param {unknown} sharedHome - What the window's shared state holds under `workspaces.home`.
 * @param {string} appHome - The window's own app home.
 * @returns {string} The app home that holds the store.
 */
export function storeHome(sharedHome: unknown, appHome: string): string {
  if (typeof sharedHome !== "string" || !sharedHome.startsWith("/")) return appHome;
  const home = sharedHome.replace(/\/+$/, "");
  return home === "" ? appHome : home;
}

/**
 * Where the store lives under an app home, and the folder to watch.
 *
 * @param {string} appHome - The app home that holds the store.
 * @returns {{ dir: string, file: string }} The store's folder and its file.
 */
export function storePaths(appHome: string): { dir: string; file: string } {
  const dir = `${appHome}/workspaces`;
  return { dir, file: `${dir}/workspaces.json` };
}

const emptyStore = (): Store => ({ version: 1, workspaces: [], assign: {} });
const isText = (value: unknown): value is string => typeof value === "string" && value.length > 0;
const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const sameName = (a: string, b: string): boolean => a.trim().toLowerCase() === b.trim().toLowerCase();

/** The text a failure carries: an error's message, else the failure itself. */
function reasonOf(failure: unknown): string {
  return String((isRecord(failure) ? failure["message"] : undefined) ?? failure);
}

/** The workspace with `machine` set when it is a text no earlier workspace (in `cores`) already owns. */
function claimMachine(workspace: Workspace, machine: unknown, cores: Set<string>): Workspace {
  if (!isText(machine) || cores.has(machine)) return workspace;
  cores.add(machine);
  return { ...workspace, machine };
}

function parseWorkspaces(list: unknown): Workspace[] {
  const seen = new Set<string>();
  const cores = new Set<string>();
  const kept: Workspace[] = [];
  for (const entry of Array.isArray(list) ? list : []) {
    if (!isRecord(entry)) continue;
    const { id, name, icon, color, machine } = entry;
    if (!isText(id) || !isText(name) || seen.has(id)) continue;
    seen.add(id);
    const workspace: Workspace = {
      id,
      name,
      icon: isText(icon) ? icon : FALLBACK_WORKSPACE_ICON,
      color: isText(color) ? color : DEFAULT_COLOR,
    };
    kept.push(claimMachine(workspace, machine, cores));
  }
  return kept;
}

function parseAssign(assign: unknown, workspaces: readonly Workspace[]): Record<string, string> {
  const known = new Set(workspaces.map((w) => w.id));
  const kept: Record<string, string> = {};
  for (const [spaceId, workspaceId] of Object.entries(isRecord(assign) ? assign : {})) {
    if (typeof workspaceId === "string" && known.has(workspaceId)) kept[spaceId] = workspaceId;
  }
  return kept;
}

const groupsOf = (store: Store): Group[] => store.groups ?? [];
const membersOf = (store: Store): Record<string, string> => store.grouped ?? {};

/** The store with these groups and members; the keys are left out when empty, so a store with no groups is as it was before groups. */
const withGroups = (
  { groups: _groups, grouped: _grouped, ...rest }: Store,
  groups: Group[],
  grouped: Record<string, string>,
): Store => ({
  ...rest,
  ...(groups.length > 0 ? { groups } : {}),
  ...(Object.keys(grouped).length > 0 ? { grouped } : {}),
});

/** The store without the groups in `gone` and their members. */
function dropGroups(store: Store, gone: ReadonlySet<string>): Store {
  const members = Object.entries(membersOf(store)).filter(([, groupId]) => !gone.has(groupId));
  return withGroups(
    store,
    groupsOf(store).filter((g) => !gone.has(g.id)),
    Object.fromEntries(members),
  );
}

/** Groups with a text id and name that no earlier group uses; one naming a workspace must name one the store holds. */
function parseGroups(list: unknown, workspaces: readonly Workspace[]): Group[] {
  const known = new Set(workspaces.map((w) => w.id));
  const seen = new Set<string>();
  const kept: Group[] = [];
  for (const entry of Array.isArray(list) ? list : []) {
    const group = parseGroup(entry, known);
    if (group === undefined || seen.has(group.id)) continue;
    seen.add(group.id);
    kept.push(group);
  }
  return kept;
}

/** The group an entry describes when it has a text id and name and names no workspace or one in `known`. */
function parseGroup(entry: unknown, known: ReadonlySet<string>): Group | undefined {
  if (!isRecord(entry)) return undefined;
  const { id, name, workspace } = entry;
  if (!isText(id) || !isText(name)) return undefined;
  if (workspace === undefined) return { id, name };
  return typeof workspace === "string" && known.has(workspace) ? { id, name, workspace } : undefined;
}

function parseGrouped(grouped: unknown, groups: readonly Group[]): Record<string, string> {
  const known = new Set(groups.map((g) => g.id));
  const kept: Record<string, string> = {};
  for (const [spaceId, groupId] of Object.entries(isRecord(grouped) ? grouped : {})) {
    if (typeof groupId === "string" && known.has(groupId)) kept[spaceId] = groupId;
  }
  return kept;
}

/**
 * Reads the file's text. Bad input never throws: it gives an empty store and the reason.
 *
 * @param {string | null | undefined} text - The store file's text; none for an absent file.
 * @returns {{ store: Store, error: string | undefined }} The cleaned store (empty for bad input) and why the text was refused, if it was.
 */
export function parseStore(text: string | null | undefined): { store: Store; error: string | undefined } {
  if (typeof text !== "string" || text.trim() === "") return { store: emptyStore(), error: undefined };
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch (e) {
    return { store: emptyStore(), error: `Invalid JSON: ${reasonOf(e)}` };
  }
  if (!isRecord(data) || data["version"] !== 1) {
    return {
      store: emptyStore(),
      error: `Unsupported store version: ${isRecord(data) ? String(data["version"]) : "none"}`,
    };
  }
  const workspaces = parseWorkspaces(data["workspaces"]);
  const groups = parseGroups(data["groups"], workspaces);
  const store = withGroups(
    { version: 1, workspaces, assign: parseAssign(data["assign"], workspaces) },
    groups,
    parseGrouped(data["grouped"], groups),
  );
  return { store, error: undefined };
}

/**
 * A store from a value held in the app's shared state: cleaned like file text, empty for anything but an object.
 *
 * @param {unknown} value - What the shared state holds.
 * @returns {Store} The cleaned store.
 */
export function storeFromShared(value: unknown): Store {
  return parseStore(isRecord(value) ? JSON.stringify(value) : undefined).store;
}

const WRITE_ATTEMPTS = 3;

/**
 * Reads and parses the store file.
 *
 * @param {(path: string) => Promise<string | null | undefined>} read - The app's file read; null or undefined when the file is absent.
 * @param {string} path - The store file.
 * @returns {Promise<{ store: Store, error: string | undefined }>} What `parseStore` gives for the file's text.
 */
export async function loadStore(
  read: StoreIo["read"],
  path: string,
): Promise<{ store: Store; error: string | undefined }> {
  return parseStore((await read(path)) ?? undefined);
}

/**
 * Applies `change(store)` to the file and writes it back only if nobody changed it meanwhile; a lost race is retried
 * on the fresh content.
 *
 * @param {StoreIo} io - The app's `read(path)` and `write(path, text, expected)`.
 * @param {string} path - The store file.
 * @param {(store: Store) => Outcome} change - The change to make to the store the file holds.
 * @returns {Promise<Outcome>} The written store, or the reason the change was refused or could not be written.
 */
export async function updateStore(io: StoreIo, path: string, change: (store: Store) => Outcome): Promise<Outcome> {
  let failure = "The workspaces file kept changing; try again.";
  for (let attempt = 0; attempt < WRITE_ATTEMPTS; attempt += 1) {
    let text: string | null;
    try {
      text = (await io.read(path)) ?? null;
    } catch (e) {
      return { error: `The workspaces file could not be read: ${reasonOf(e)}` };
    }
    const changed = change(parseStore(text ?? undefined).store);
    if ("error" in changed) return { error: changed.error };
    try {
      await io.write(path, serializeStore(changed.store), text);
      return { store: changed.store };
    } catch (e) {
      failure = `${failure} (${reasonOf(e)})`;
    }
  }
  return { error: failure };
}

/**
 * The text the store file holds for a store.
 *
 * @param {Store} store - The store to write.
 * @returns {string} Its JSON, indented by two spaces and ending in a newline.
 */
export function serializeStore(store: Store): string {
  return `${JSON.stringify(store, null, 2)}\n`;
}

/** The trimmed name, or the reason it is refused. `ownId` lets a workspace keep its own name. */
function checkName(store: Store, name: string, ownId: string | undefined): { name: string } | { error: string } {
  const trimmed = name.trim();
  if (trimmed === "") return { error: "Enter a name." };
  if (store.workspaces.some((w) => w.id !== ownId && sameName(w.name, trimmed))) {
    return { error: `A workspace named "${trimmed}" already exists.` };
  }
  return { name: trimmed };
}

/** A dashed slug of a name, numbered when `taken` holds it; `fallback` when the name has no letter or digit. */
function freeId(name: string, taken: ReadonlySet<string>, fallback: string): string {
  const slug =
    name
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || fallback;
  let id = slug;
  for (let n = 2; taken.has(id); n += 1) id = `${slug}-${n}`;
  return id;
}

/**
 * An id for a new workspace: the name as a dashed slug, numbered when the store already holds it.
 *
 * @param {Store} store - The store the workspace joins.
 * @param {string} name - The new workspace's name.
 * @returns {string} The free id.
 */
export function newWorkspaceId(store: Store, name: string): string {
  return freeId(name, new Set(store.workspaces.map((w) => w.id)), "workspace");
}

/** `{}` for no core, `{ machine }` for a free core, else the reason it is refused. Machine names are case-sensitive, like hc's. */
function checkMachine(
  store: Store,
  machine: unknown,
  ownId: string | undefined,
): { machine?: string } | { error: string } {
  if (machine === undefined) return {};
  if (!isText(machine)) return { error: "A core must be a machine name." };
  const owner = store.workspaces.find((w) => w.id !== ownId && w.machine === machine);
  if (owner) return { error: `The core "${machine}" already belongs to ${owner.name}.` };
  return { machine };
}

const withoutMachine = ({ machine: _machine, ...rest }: Workspace): Workspace => rest;

/** What a workspace's dialog fills in: the name, the icon and the color; `machine` binds the core. */
export type WorkspaceFields = { name: string; icon: string; color: string; machine?: unknown };

/**
 * Adds a workspace under the given id; `machine` binds its core.
 *
 * @param {Store} store - The store to add to.
 * @param {WorkspaceFields} fields - The new workspace's name, icon, color and core.
 * @param {string} id - The new workspace's id.
 * @returns {Outcome} The store with the workspace, or why it was refused.
 */
export function createWorkspace(store: Store, { name, icon, color, machine }: WorkspaceFields, id: string): Outcome {
  const checked = checkName(store, name, undefined);
  if ("error" in checked) return checked;
  const core = checkMachine(store, machine, undefined);
  if ("error" in core) return core;
  return { store: { ...store, workspaces: [...store.workspaces, { id, name: checked.name, icon, color, ...core }] } };
}

/**
 * Changes a workspace's name, icon and color. A `machine` key binds its core; the key present with no value unbinds it
 * (assignments stay); the key absent leaves the core as it is.
 *
 * @param {Store} store - The store to change.
 * @param {string} id - The workspace to change.
 * @param {WorkspaceFields} fields - The new name, icon and color, and the core when it changes.
 * @returns {Outcome} The changed store, or why it was refused.
 */
export function renameWorkspace(store: Store, id: string, fields: WorkspaceFields): Outcome {
  const checked = checkName(store, fields.name, id);
  if ("error" in checked) return checked;
  const core = "machine" in fields ? checkMachine(store, fields.machine, id) : undefined;
  if (core !== undefined && "error" in core) return core;
  const edit = (w: Workspace): Workspace => ({
    ...(core ? withoutMachine(w) : w),
    name: checked.name,
    icon: fields.icon,
    color: fields.color,
    ...core,
  });
  return { store: { ...store, workspaces: store.workspaces.map((w) => (w.id === id ? edit(w) : w)) } };
}

/**
 * Removes a workspace with its assignments, its groups and their members.
 *
 * @param {Store} store - The store to change.
 * @param {string} id - The workspace to remove.
 * @returns {Store} The store without it.
 */
export function deleteWorkspace(store: Store, id: string): Store {
  const assign = Object.fromEntries(Object.entries(store.assign).filter(([, workspaceId]) => workspaceId !== id));
  const gone = new Set(
    groupsOf(store)
      .filter((g) => g.workspace === id)
      .map((g) => g.id),
  );
  return dropGroups({ ...store, workspaces: store.workspaces.filter((w) => w.id !== id), assign }, gone);
}

/**
 * Puts a space in a workspace; an absent workspace id takes it out. An unknown workspace changes nothing.
 *
 * @param {Store} store - The store to change.
 * @param {string} spaceId - The space to assign.
 * @param {string | undefined} workspaceId - The workspace to put it in; none takes it out of its workspace.
 * @returns {Store} The changed store.
 */
export function assignSpace(store: Store, spaceId: string, workspaceId: string | undefined): Store {
  const { [spaceId]: _removed, ...rest } = store.assign;
  if (workspaceId === undefined) return { ...store, assign: rest };
  if (!store.workspaces.some((w) => w.id === workspaceId)) return store;
  return { ...store, assign: { ...rest, [spaceId]: workspaceId } };
}

/**
 * The active workspace, or undefined for Default, including an id the store no longer holds.
 *
 * @param {Store} store - The store to look in.
 * @param {string | null | undefined} activeId - The active workspace's id; none or null for Default.
 * @returns {Workspace | undefined} The active workspace.
 */
export function activeWorkspace(store: Store, activeId: string | null | undefined): Workspace | undefined {
  return store.workspaces.find((w) => w.id === activeId);
}

const isLocal = (space: SpaceRef): boolean => (space.machine ?? null) === null;

/**
 * The machines the workspaces name as their cores.
 *
 * @param {Store} store - The store to read.
 * @returns {Set<string>} The names of the cores.
 */
export function coreNames(store: Store): Set<string> {
  return new Set(store.workspaces.flatMap((w) => (w.machine ? [w.machine] : [])));
}

/**
 * Whether the sidebar should ask the active workspace to choose its core: it exists and names none.
 *
 * @param {Store} store - The store to read.
 * @param {string | null | undefined} activeId - The active workspace's id.
 * @returns {boolean} True for an active workspace with no core.
 */
export function showsCoreRow(store: Store, activeId: string | null | undefined): boolean {
  const active = activeWorkspace(store, activeId);
  return active !== undefined && !active.machine;
}

/**
 * The spaces the sidebar lists. A workspace lists every space of its core, plus the spaces of other machines (ones no
 * workspace names) assigned to it; Default lists only the local core's spaces.
 *
 * @param {Store} store - The store that names the cores and the assignments.
 * @param {string | null | undefined} activeId - The active workspace's id; none or null for Default.
 * @param {S[]} spaces - Every space Herdr lists.
 * @returns {S[]} The spaces the active workspace lists, in order.
 */
export function visibleSpaces<S extends SpaceRef>(
  store: Store,
  activeId: string | null | undefined,
  spaces: readonly S[],
): S[] {
  const active = activeWorkspace(store, activeId);
  if (!active) return spaces.filter(isLocal);
  const cores = coreNames(store);
  return spaces.filter((s) => {
    if (active.machine && s.machine === active.machine) return true;
    return !isLocal(s) && !cores.has(s.machine ?? "") && store.assign[s.id] === active.id;
  });
}

/**
 * Whether a space can be moved to a workspace: it is on another machine, which no workspace names as its core.
 *
 * @param {Store} store - The store that names the cores.
 * @param {SpaceRef | undefined} space - The space.
 * @returns {boolean} True for a space on a machine no workspace names; false for a local one, a core's, or none.
 */
export function canMoveSpace(store: Store, space: SpaceRef | undefined): boolean {
  return space !== undefined && !isLocal(space) && !coreNames(store).has(space.machine ?? "");
}

/** The core a listed machine offers: attached (not temporary) and named by no other workspace; none otherwise. */
function offeredCore(machine: unknown, taken: ReadonlySet<string | undefined>): { name: string; state: string }[] {
  if (!isRecord(machine)) return [];
  const { name, state, temporary } = machine;
  if (!isText(name) || temporary || taken.has(name)) return [];
  return [{ name, state: isText(state) ? state : "unknown" }];
}

/**
 * The cores the dialog offers, from the `machines` of `hc machine ls --json`: attached machines of any target, SSH ones
 * included, that no other workspace names (the edited one, `ownId`, keeps its own), sorted by name, each with its
 * connection state ("unknown" when the list gives no text one). The edited workspace's own core comes first as "not
 * attached" when the list does not offer it, so the binding stays visible. Anything malformed gives an empty list.
 *
 * @param {Store} store - The store whose workspaces name cores.
 * @param {unknown} machines - The `machines` of `hc machine ls --json`.
 * @param {string | undefined} ownId - The edited workspace, none when creating.
 * @returns {{ name: string, state: string }[]} The cores on offer.
 */
export function dialogCores(
  store: Store,
  machines: unknown,
  ownId: string | undefined,
): { name: string; state: string }[] {
  const taken = new Set(store.workspaces.filter((w) => w.id !== ownId).map((w) => w.machine));
  const offered = (Array.isArray(machines) ? machines : []).flatMap((m: unknown) => offeredCore(m, taken));
  const cores = offered.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  const own = store.workspaces.find((w) => w.id === ownId)?.machine;
  if (!own || cores.some((c) => c.name === own)) return cores;
  return [{ name: own, state: "not attached" }, ...cores];
}

/**
 * One read of the store file. A file found (valid or not) or absent counts as read; a read that rejects keeps
 * `previous` and does not count.
 *
 * @param {(path: string) => Promise<string | null | undefined>} read - The app's file read.
 * @param {string} path - The store file.
 * @param {Store} previous - The store to keep when the read rejects.
 * @returns {Promise<{ store: Store, read: boolean }>} The store to show and whether the file counts as read.
 */
export async function readStoreOnce(
  read: StoreIo["read"],
  path: string,
  previous: Store,
): Promise<{ store: Store; read: boolean }> {
  try {
    return { store: (await loadStore(read, path)).store, read: true };
  } catch {
    return { store: previous, read: false };
  }
}

/**
 * The store to make a new space from: the one already followed when it holds workspaces, else what the file holds, so
 * a space made before the first read still lands on the active workspace's core.
 *
 * @param {Store} store - The store already followed.
 * @param {(path: string) => Promise<string | null | undefined>} read - The app's file read.
 * @param {string} path - The store file.
 * @returns {Promise<Store>} The store to use.
 */
export async function settledStore(store: Store, read: StoreIo["read"], path: string): Promise<Store> {
  if (store.workspaces.length > 0) return store;
  return (await loadStore(read, path)).store;
}

/**
 * Makes the store folder through the app's `exec` (a window's own file API cannot write in another home).
 *
 * @param {(command: string, args: string[]) => Promise<{ code: number, stderr?: string }>} exec - The app's `exec`.
 * @param {string} dir - The store folder.
 * @returns {Promise<{ error?: string }>} An empty object, or `error` naming mkdir and why it failed.
 */
export async function ensureStoreDir(
  exec: (command: string, args: string[]) => Promise<{ code: number; stderr?: string }>,
  dir: string,
): Promise<{ error?: string }> {
  const result = await exec("/bin/mkdir", ["-p", dir]);
  if (result.code === 0) return {};
  return { error: `mkdir ${dir} failed: ${String(result.stderr ?? "").trim() || `exit code ${result.code}`}` };
}

/**
 * The groups of the active workspace, or of Default, in creation order; an id the store no longer holds counts as Default.
 *
 * @param {Store} store - The store to read.
 * @param {string | null | undefined} activeId - The active workspace's id.
 * @returns {Group[]} The groups listed for it.
 */
export function workspaceGroups(store: Store, activeId: string | null | undefined): Group[] {
  const key = activeWorkspace(store, activeId)?.id;
  return groupsOf(store).filter((g) => g.workspace === key);
}

/**
 * The group a space is listed in: an entry whose group belongs to another workspace is ignored, never removed.
 *
 * @param {Store} store - The store to read.
 * @param {string | null | undefined} activeId - The active workspace's id.
 * @param {string} spaceId - The space.
 * @returns {string | undefined} The group's id, or undefined for a space in no group.
 */
export function spaceGroup(store: Store, activeId: string | null | undefined, spaceId: string): string | undefined {
  const id = membersOf(store)[spaceId];
  return workspaceGroups(store, activeId).some((g) => g.id === id) ? id : undefined;
}

/**
 * An id for a new group: the name as a dashed slug, numbered when the store already holds it.
 *
 * @param {Store} store - The store the group joins.
 * @param {string} name - The new group's name.
 * @returns {string} The free id.
 */
export function newGroupId(store: Store, name: string): string {
  return freeId(name, new Set(groupsOf(store).map((g) => g.id)), "group");
}

/** The trimmed name, or the reason it is refused; names are unique among the groups of one workspace (`workspaceId` undefined is Default). */
function checkGroupName(
  store: Store,
  workspaceId: string | undefined,
  name: string,
  ownId: string | undefined,
): { name: string } | { error: string } {
  const trimmed = name.trim();
  if (trimmed === "") return { error: "Enter a name." };
  if (groupsOf(store).some((g) => g.id !== ownId && g.workspace === workspaceId && sameName(g.name, trimmed))) {
    return { error: `A group named "${trimmed}" already exists.` };
  }
  return { name: trimmed };
}

/**
 * Adds a group under `id` at the end of a workspace's groups.
 *
 * @param {Store} store - The store to add to.
 * @param {string | undefined} workspaceId - The workspace the group belongs to; none is Default.
 * @param {string} name - The group's name.
 * @param {string} id - The group's id.
 * @returns {Outcome} The store with the group, or why it was refused.
 */
export function createGroup(store: Store, workspaceId: string | undefined, name: string, id: string): Outcome {
  if (workspaceId !== undefined && !store.workspaces.some((w) => w.id === workspaceId))
    return { error: "This workspace no longer exists." };
  const checked = checkGroupName(store, workspaceId, name, undefined);
  if ("error" in checked) return checked;
  const group: Group = { id, name: checked.name, ...(workspaceId === undefined ? {} : { workspace: workspaceId }) };
  return { store: withGroups(store, [...groupsOf(store), group], membersOf(store)) };
}

/**
 * Renames a group; it may keep its own name in another case.
 *
 * @param {Store} store - The store to change.
 * @param {string} id - The group to rename.
 * @param {string} name - The new name.
 * @returns {Outcome} The changed store, or why it was refused.
 */
export function renameGroup(store: Store, id: string, name: string): Outcome {
  const group = groupsOf(store).find((g) => g.id === id);
  if (!group) return { error: "This group no longer exists." };
  const checked = checkGroupName(store, group.workspace, name, id);
  if ("error" in checked) return checked;
  return {
    store: withGroups(
      store,
      groupsOf(store).map((g) => (g.id === id ? { ...g, name: checked.name } : g)),
      membersOf(store),
    ),
  };
}

/**
 * Removes a group and its members' entries: its spaces are listed in no group.
 *
 * @param {Store} store - The store to change.
 * @param {string} id - The group to remove.
 * @returns {{ store: Store }} The store without the group.
 */
export function deleteGroup(store: Store, id: string): { store: Store } {
  return { store: dropGroups(store, new Set([id])) };
}

/**
 * Puts a space in a group of the active workspace, or in none when `groupId` is undefined. The space must be one
 * `spaces` lists in that workspace and the group must belong to it, else the store is refused and nothing changes.
 *
 * @param {Store} store - The store to change.
 * @param {string | null | undefined} activeId - The active workspace's id.
 * @param {SpaceRef[]} spaces - Every space Herdr lists.
 * @param {string} spaceId - The space to move.
 * @param {string | undefined} groupId - The group to put it in; none takes it out of its group.
 * @returns {Outcome} The changed store, or why the move was refused.
 */
export function moveToGroup(
  store: Store,
  activeId: string | null | undefined,
  spaces: readonly SpaceRef[],
  spaceId: string,
  groupId: string | undefined,
): Outcome {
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
