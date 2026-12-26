// Opening a workspace in its own Herdr window, and the shared requests and the rail views the sidebar's windows share.
// Pure: it imports no Herdr, so it runs under Node.
import { CHAT_PANES_SHARED, LAST_FILES_SHARED, joinedLastFiles, parseChatPanePairs } from "@herdr-ade/kernel";

/** The shared key a freshly opened workspace window sets so its sidebar focuses the first listed space once. */
export const FOCUS_KEY = "workspaces.focus-first";

/** The shared key a window opened for one space starts with: the space to put in focus once Herdr lists it, null after that. */
export const WINDOW_SPACE_KEY = "workspaces.window-space";

const WINDOWS_FOLDER = ".config/herdr-app-windows";
// An underscore is outside the `[a-z0-9-]` workspace ids, so Default's folder never collides with a workspace's.
const DEFAULT_WINDOW_FOLDER = "_default";
const WORKSPACE_ID = /^[a-z0-9-]+$/;
// The id Herdr gives a space, with no machine before it. Its folder starts with an underscore too, and "sp" keeps it from Default's.
const SPACE_ID = /^sp[a-z0-9]+$/;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * The folder of a space's window. The machine is left out: Herdr makes a space's id of 32 random hexadecimal digits, so no two
 * cores give the same one, and macOS takes a socket's path of 103 bytes at most.
 */
function spaceFolder(space: string): string | undefined {
  const id = space.slice(space.lastIndexOf("/") + 1);
  return SPACE_ID.test(id) ? `_${id}` : undefined;
}

/** The folder of a workspace's window. */
function workspaceFolder(id: unknown): string | undefined {
  if (id === undefined || id === null) return DEFAULT_WINDOW_FOLDER;
  return typeof id === "string" && WORKSPACE_ID.test(id) ? id : undefined;
}

/**
 * The app home of the Herdr window that shows one workspace, or one space: one folder for each under the user's home, reused.
 * An absent id (Default) has its own folder.
 *
 * @param {string} userHome - The user's home folder.
 * @param {string | null | undefined} id - The workspace's id; none or null for Default.
 * @param {string} [space] - The space the window is for; none for a window of the whole workspace.
 * @returns {string | undefined} The window's app home; undefined for an id that is not a lowercase slug, or is no space's.
 */
export function windowHome(userHome: string, id: string | null | undefined, space?: string): string | undefined {
  const folder = space === undefined ? workspaceFolder(id) : spaceFolder(space);
  if (folder === undefined) return undefined;
  return `${userHome.replace(/\/+$/, "")}/${WINDOWS_FOLDER}/${folder}`;
}

const WELCOMED_KEY = "frame.welcomed";

/** A copy of the JSON object in `text`; text that is absent, unreadable or not an object gives an empty one. */
function parseRecord(text: string | null | undefined): Record<string, unknown> {
  try {
    const data: unknown = JSON.parse(text ?? "");
    return isRecord(data) ? { ...data } : {};
  } catch {
    return {};
  }
}

/** What the window that opens another knows and the new one cannot find out by itself: the values of its shared keys. */
export type KnownHere = {
  /** Which chat pane stands in for which terminal. Herdr tells a mod only its own pane's terminal. */
  readonly chats: unknown;
  /** The file each space last opened. */
  readonly files: unknown;
  /** The ids of the panes open now, which every window shares. */
  readonly panes: readonly string[];
};

/** The shared values of what both windows know, where the opening one's come before the other's; a key neither has a value for is left out. */
function joined(kept: Record<string, unknown>, known: KnownHere | undefined): Record<string, unknown> {
  if (known === undefined) return {};
  const chats = new Map([...parseChatPanePairs(kept[CHAT_PANES_SHARED]), ...parseChatPanePairs(known.chats)]);
  const open = new Set(known.panes);
  const files = joinedLastFiles(kept[LAST_FILES_SHARED], known.files, (pane) => open.has(pane));
  return {
    ...(chats.size === 0 ? {} : { [CHAT_PANES_SHARED]: [...chats] }),
    ...(Object.keys(files).length === 0 ? {} : { [LAST_FILES_SHARED]: files }),
  };
}

/**
 * The shared state of a window opened for a workspace or a space: the text of its existing shared.json with `layout`, the active
 * workspace (null for Default), the main home that holds the store and one of two one-shot asks set: the space to put in
 * focus, or else the flag to show the workspace's first space. Every other key is kept; text
 * that is absent or not a JSON object counts as no keys. The one key taken from the main home's shared.json text
 * (`mainText`) is `frame.welcomed`, when it holds a value, so a window opens without the welcome the owner already
 * finished.
 *
 * @param {string | null | undefined} text - The window's existing shared.json text.
 * @param {string | null | undefined} id - The workspace the window shows; none or null for Default.
 * @param {string} mainHome - The app home that holds the store.
 * @param {string | null | undefined} mainText - The main home's shared.json text.
 * @param {{ space?: string | undefined, known?: KnownHere | undefined }} [opening] - The space the window is for, and what the window that opens it knows.
 * @returns {Record<string, unknown>} The window's shared state.
 */
export function windowShared(
  text: string | null | undefined,
  id: string | null | undefined,
  mainHome: string,
  mainText: string | null | undefined,
  { space, known }: { readonly space?: string | undefined; readonly known?: KnownHere | undefined } = {},
): Record<string, unknown> {
  const kept = parseRecord(text);
  const welcomed = parseRecord(mainText)[WELCOMED_KEY];
  if (welcomed !== undefined && welcomed !== null) kept[WELCOMED_KEY] = welcomed;
  return {
    ...kept,
    ...joined(kept, known),
    layout: "Workspaces",
    "workspaces.active": id ?? null,
    "workspaces.home": mainHome,
    ...(space === undefined && !(WINDOW_SPACE_KEY in kept) ? {} : { [WINDOW_SPACE_KEY]: space ?? null }),
    [FOCUS_KEY]: space === undefined ? true : null,
  };
}

type WindowSource = { path: string; dir: boolean; optional?: true; spare?: string };

const OWN_MOD = "mods/workspaces";

/** Where a plugin's installer puts the programs its mods run; the mods look for them under their own app home. */
const HELPER = "helpers/reader-helper";

/** What a window needs of the main home beside its mods. */
const WINDOW_SOURCES: readonly WindowSource[] = [
  { path: HELPER, dir: true, optional: true, spare: "the chat's helper" },
  { path: "layouts/Workspaces.json", dir: false },
  { path: "layouts/.state", dir: true, optional: true },
  { path: "keys.json", dir: false, optional: true },
  { path: "settings.json", dir: false, optional: true },
  { path: "themes", dir: true, optional: true },
];

/** The optional sources of the main home, beside its mods, the open plan mirrors when they exist, as paths relative to it. */
export const OPTIONAL_WINDOW_SOURCES: readonly string[] = WINDOW_SOURCES.filter((s) => s.optional).map((s) => s.path);

/** The folder names the editor mods had before they were renamed; a window home may still hold copies. */
const EARLIER_MODS = ["my-files", "my-changes", "my-diff"];

/**
 * The sources an open mirrors: this mod, every other mod folder in `present` the open does not remove, and the rest. A
 * folder's name is compared in lower case, since the volume may ignore case.
 */
function sourcesOf(present: readonly string[]): WindowSource[] {
  const leftOut = new Set([OWN_MOD, ...EARLIER_MODS.map((name) => `mods/${name}`)]);
  const mods = present.filter((path) => path.startsWith("mods/") && !leftOut.has(path.toLowerCase()));
  return [
    { path: OWN_MOD, dir: true },
    ...mods.map((path) => ({ path, dir: true, spare: `the mod ${path.slice("mods/".length)}` })),
    ...WINDOW_SOURCES.filter((s) => !s.optional || present.includes(s.path)),
  ];
}

/** One step of the plan that opens a workspace, or a space, in a new window. */
export type OpenStep =
  | { kind: "running"; socket: string }
  | { kind: "folders"; paths: string[] }
  | { kind: "removeFolders"; paths: string[] }
  | { kind: "remove"; path: string }
  /** `spare` names, for the person, a source the window can open without. */
  | { kind: "mirror"; from: string; to: string; dir: boolean; spare?: string }
  | { kind: "shared"; path: string; id: string | null | undefined; space?: string; mainHome: string }
  | { kind: "launch"; command: string; args: string[] };

/**
 * What opening a workspace in a new Herdr window does, in order: check the window is not already running, make its
 * folders, remove the earlier editor mod folders, remove the layout file an earlier version named in lower case (the
 * volume ignores case, so copying over it would keep the old spelling in the folder), mirror each source of the main
 * home that `present` lists (its mod folders and the optional sources that exist), write its shared state, launch it.
 * Writes only under the window's home.
 *
 * @param {{ userHome: string, mainHome: string, id: string | null | undefined, space?: string, appHome: string, present: string[] }} request -
 *   The user's home, the home where the store lives (`mainHome`), the workspace to open (none for Default), the one space
 *   of it the window is for (none for all), this window's own app home, and the mod folders and optional sources found in the main home.
 * @returns {OpenStep[] | undefined} The steps; undefined when the id has no window home or the window home is this window's own.
 */
export function openPlan({
  userHome,
  mainHome,
  id,
  space,
  appHome,
  present,
}: {
  userHome: string;
  mainHome: string;
  id: string | null | undefined;
  space?: string | undefined;
  appHome: string;
  present: readonly string[];
}): OpenStep[] | undefined {
  const home = windowHome(userHome, id, space);
  if (home === undefined || home === appHome) return undefined;
  const mirrors = sourcesOf(present).map((s): OpenStep => ({
    kind: "mirror",
    from: `${mainHome}/${s.path}`,
    to: `${home}/${s.path}`,
    dir: s.dir,
    ...(s.spare === undefined ? {} : { spare: s.spare }),
  }));
  return [
    { kind: "running", socket: `${home}/herdr-app.sock` },
    {
      kind: "folders",
      paths: [home, `${home}/mods`, `${home}/layouts`, ...(present.includes(HELPER) ? [`${home}/helpers`] : [])],
    },
    { kind: "removeFolders", paths: EARLIER_MODS.map((name) => `${home}/mods/${name}`) },
    { kind: "remove", path: `${home}/layouts/workspaces.json` },
    ...mirrors,
    { kind: "shared", path: `${home}/shared.json`, id, ...(space === undefined ? {} : { space }), mainHome },
    {
      kind: "launch",
      command: "/usr/bin/open",
      args: ["-n", "-b", "dev.herdr.app", "--env", `HERDR_APP_HOME=${home}`],
    },
  ];
}

/**
 * Starts an open of a window home in the set of homes being opened.
 *
 * @param {Set<string>} opening - The window homes being opened.
 * @param {string} key - The window home.
 * @returns {boolean} False (nothing changed) when that home is already being opened.
 */
export function beginOpen(opening: Set<string>, key: string): boolean {
  if (opening.has(key)) return false;
  opening.add(key);
  return true;
}

/**
 * Frees the window home once its open has ended, whether it succeeded or failed.
 *
 * @param {Set<string>} opening - The window homes being opened.
 * @param {string} key - The window home.
 * @returns {void}
 */
export function endOpen(opening: Set<string>, key: string): void {
  opening.delete(key);
}

/** How long a new window's home stays held for its socket to answer, and the pause between two probes. */
const OPEN_DEADLINE_MS = 15000;
const OPEN_PROBE_INTERVAL_MS = 1000;

/** What an open's `start` reports: a failure, a window launched (wait for it), or nothing started. */
export type OpenStart = { error?: string | undefined; launched?: boolean };

/**
 * Runs an open of the window home `key` and holds the home in `opening` until the new window answers on its socket or
 * the deadline passes. `start()` runs the steps and gives { error } (a failure, home freed at once), { launched: true }
 * (the window was started; wait for it) or {} (nothing was started). `probe()` tells whether the socket answers;
 * `sleep(ms)` and `now()` are the clock.
 *
 * @param {{ opening: Set<string>, key: string | undefined, start: () => Promise<OpenStart>, probe: () => Promise<boolean>, sleep: (ms: number) => Promise<unknown>, now: () => number }} run -
 *   The homes being opened, the home to open (none when the id names no window home), the open's steps, the socket
 *   probe and the clock.
 * @returns {Promise<{ refused?: true, error?: string }>} { refused: true } when the home is already held, { error } when a step failed, else {}.
 */
export async function runOpen({
  opening,
  key,
  start,
  probe,
  sleep,
  now,
}: {
  opening: Set<string>;
  key: string | undefined;
  start: () => Promise<OpenStart>;
  probe: () => Promise<boolean>;
  sleep: (ms: number) => Promise<unknown>;
  now: () => number;
}): Promise<{ refused?: true; error?: string }> {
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
 * Whether a window opened with the focus flag may select its first space: the flag is set and the store has been read
 * from disk; a workspace window also needs `active`, the workspace found in that store.
 *
 * @param {{ flag: unknown, storeRead: boolean, id: string | undefined, active: unknown }} state - The focus flag, whether the store was read, the window's workspace id and the workspace found in the store.
 * @returns {boolean} True when the first space may be selected.
 */
export function focusReady({
  flag,
  storeRead,
  id,
  active,
}: {
  flag: unknown;
  storeRead: boolean;
  id: string | undefined;
  active: unknown;
}): boolean {
  return Boolean(flag) && storeRead === true && (id === undefined || Boolean(active));
}

/** A view of the rail: its id in the layout's stack, its label and its icon. */
export type SidebarView = { id: string; label: string; icon: string };

/** The views of the rail, with at least one. */
export type SidebarViews = readonly [SidebarView, ...SidebarView[]];

/** The view that lists the spaces and every agent: the one a window shows when no project is in focus. */
export const SPACES_VIEW = "sidebar-spaces";

/** The views stacked in the left sidebar, in the order the rail lists them; icons are the shipped mods/workspaces/<icon>.svg files. */
export const SIDEBAR_VIEWS: SidebarViews = [
  { id: SPACES_VIEW, label: "Spaces", icon: "layers" },
  { id: "files", label: "Files", icon: "files" },
  { id: "changes", label: "Changes", icon: "git-compare" },
];

/** The Search view, which the editor plugin's layout adds after Changes; the rail lists it only when the layout's stack holds its block. */
const SEARCH_VIEW: SidebarView = { id: "search", label: "Search", icon: "search-view" };

/**
 * The views the rail shows for the sidebar's views stack: the shipped ones, then Search when the stack has a block with its id.
 *
 * @param {{ children?: { id?: string }[] } | undefined} stack - The `sidebar-views` node of the shown layout.
 * @returns {SidebarViews} The views in rail order.
 */
export function sidebarViews(
  stack: { children?: readonly ({ id?: string } | null | undefined)[] } | undefined,
): SidebarViews {
  const hasSearch = (stack?.children ?? []).some((child) => child?.id === SEARCH_VIEW.id);
  return hasSearch ? [...SIDEBAR_VIEWS, SEARCH_VIEW] : SIDEBAR_VIEWS;
}

/**
 * The view the rail treats as shown: `active` when it is one of `views`, else the first, so an id the layout no longer
 * has leaves an icon to switch from.
 *
 * @param {unknown} active - The active view's id.
 * @param {SidebarViews} [views] - The views the rail lists.
 * @returns {string} The shown view's id.
 */
export function shownSidebarView(active: unknown, views: SidebarViews = SIDEBAR_VIEWS): string {
  return (views.find((view) => view.id === active) ?? views[0]).id;
}

/**
 * The view after `active` among `views`, wrapping at the end.
 *
 * @param {unknown} active - The active view's id.
 * @param {SidebarViews} [views] - The views the rail lists.
 * @returns {string} The next view's id; an unknown or missing id gives the first.
 */
export function nextSidebarView(active: unknown, views: SidebarViews = SIDEBAR_VIEWS): string {
  const index = views.findIndex((view) => view.id === active);
  return (views[(index + 1) % views.length] ?? views[0]).id;
}

/**
 * Whether the shared tab-panels list still shows the tab bar's Files and Changes buttons, so the header must empty it.
 *
 * @param {unknown} value - What the shared state holds for the tab panels.
 * @returns {boolean} False only for an empty list.
 */
export const tabPanelsNeedReset = (value: unknown): boolean => !(Array.isArray(value) && value.length === 0);

/** The `seq` of a shared request (`{ seq }`), when it holds a finite one. */
function requestSeq(value: unknown): number | undefined {
  const seq = typeof value === "object" && value !== null && "seq" in value ? value.seq : undefined;
  return typeof seq === "number" && Number.isFinite(seq) ? seq : undefined;
}

/**
 * Whether a shared request (`{ seq }`, such as "open in new window" with its `id`, `null` for Default, or "new space
 * from folder") came after the one its handler already handled.
 *
 * @param {unknown} value - The shared request.
 * @param {number} handledSeq - The seq of the last request its handler handled.
 * @returns {boolean} True for a request with a finite seq above `handledSeq`.
 */
export function isNewWindowRequest(value: unknown, handledSeq: number): boolean {
  const seq = requestSeq(value);
  return seq !== undefined && seq > handledSeq;
}

/**
 * The seq for the next shared request (such as "open in new window"): one above the stored request's, 1 when none is
 * stored. Counting up, not a timestamp, keeps it above what a header already handled even if the clock is set back.
 *
 * @param {unknown} stored - The request stored now.
 * @returns {number} The next seq.
 */
export function nextWindowRequestSeq(stored: unknown): number {
  const seq = requestSeq(stored);
  return seq === undefined ? 1 : seq + 1;
}

/**
 * The switcher popup's height: 5 px padding twice, the 9 px separator, a row per workspace plus Default, "New
 * workspace…" and "Open in new window", within what a window can show.
 *
 * @param {number} workspaces - Workspaces listed besides Default.
 * @param {number} [rowHeight=32] - Height of one row, in pixels.
 * @returns {number} Popup height in pixels, at most 480.
 */
export const switcherPopupHeight = (workspaces: number, rowHeight = 32): number =>
  Math.min(480, 10 + 9 + (workspaces + 3) * rowHeight);
