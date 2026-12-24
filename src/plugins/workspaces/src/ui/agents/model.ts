// The agents list as a program's data: what the model holds, the messages that change it and the commands it asks for.
// Pure: it imports no Herdr and no kit, so it runs under Node.

import type { Color } from "@herdr-ade/look";
import type { Agent, PaneRef, SpaceWithTabs, TerminalRef } from "#kernel/rows.ts";
import type { Store } from "#kernel/store.ts";

/** The app's named theme colors; the app always names the ones listed, and may name others. */
export type Theme = Readonly<
  Record<
    | "foreground"
    | "popover"
    | "border"
    | "dim"
    | "muted"
    | "hover"
    | "selected"
    | "raised"
    | "chrome"
    | "input"
    | "working"
    | "blocked"
    | "done"
    | "accent",
    Color
  >
> &
  Readonly<Record<string, Color>>;

/** How a program shows, from the app's program table: a one-color glyph when `tint`, else a picture. */
export type ProgramFact = {
  key?: string;
  name?: string;
  icon?: string | null;
  tint?: boolean;
  agent?: boolean;
  /** Whether it is a shell, so its terminal waits at a prompt. */
  shell?: boolean;
};

/** An agent as the list reads it, or a sub-agent or chat pane standing in for one. */
export type AgentFact = Agent & { program?: ProgramFact | undefined };

/** A terminal as the list reads it. */
export type TerminalFact = TerminalRef & {
  parent?: string | null;
  name?: string;
  template?: string;
  program?: ProgramFact;
};

/** A pane as the list reads it. */
export type PaneFact = PaneRef & {
  terminal?: string | null;
  title?: string;
  branch?: string | null;
  program?: ProgramFact;
};

/** A space as the list reads it. */
export type SpaceFact = SpaceWithTabs;

/** The colors and the font the cards draw with. */
export type Look = { theme: Theme; fontFamily: string };

/** What the sidebar's layout says about the list: the rail, the chat toggle, the width, the card style and the space colors. */
export type Layout = {
  collapsed: boolean;
  chat: boolean;
  sidebarWidth: number | undefined;
  cardStyle: string;
  spaceColors: Readonly<Record<string, string>>;
};

/** What Herdr lists about the agents: the lists the rows are made of, the active workspace and the agent shown. */
export type Fleet = {
  agents: readonly AgentFact[];
  terminals: readonly TerminalFact[];
  panes: readonly PaneFact[];
  spaces: readonly SpaceFact[];
  chatPanes: unknown;
  active: string | null | undefined;
  shown: string | null | undefined;
};

/** When an agent's state last changed: the state (done counts as idle) and the time in milliseconds. */
export type Mark = { s: string; at: number };

/** The pins and the stamps kept across restarts. */
export type Stored = { pins: readonly string[]; changed: Readonly<Record<string, Mark>> };

/** The agent a person is looking at, as it was when they arrived: its rank is kept while it turns from done to idle. */
export type Held = { address: string; rank: number };

/** A sub-agent under an agent: its terminal, and the tree lines in front of it. */
export type Sub = { t: TerminalFact; lines: readonly string[] };

/** A group of the list: the pinned agents, a priority section, or a space's agents. */
export type Group = {
  id: string;
  label: string;
  status: string | undefined;
  members: AgentFact[];
};

/** A terminal of the project as its row draws it. */
export type TerminalRow = {
  readonly pane: string;
  readonly title: string;
  readonly program: ProgramFact | undefined;
  /** Whether it runs something, or waits at its shell's prompt. */
  readonly running: boolean;
  readonly focused: boolean;
};

/** What the list shows, worked out from what Herdr lists: the order, the groups and each card's wording. */
export type Derived = {
  list: readonly AgentFact[];
  groups: readonly Group[];
  /** The terminals of the project in focus that no agent runs in; none in the list of every space. */
  terminals: readonly TerminalRow[];
  /** What each agent's tab says, never an automatic tab number unless two rows would otherwise read the same. */
  detail: ReadonlyMap<string, string | null>;
  /** The git branch of each pane. */
  branches: ReadonlyMap<string, string | null | undefined>;
  /** Each listed agent's live sub-agents, depth first. */
  subs: ReadonlyMap<string, readonly Sub[]>;
  /** The status of every agent Herdr lists, and of those a chat pane stands in for. */
  listed: ReadonlyMap<string, string>;
};

/** The sorts the agents section offers; the first is the default. */
export const SORTS = [
  { id: "priority", label: "Priority", icon: "clock" },
  { id: "grouped", label: "Grouped by space", icon: "layers" },
] as const;

export type SortId = (typeof SORTS)[number]["id"];

/** How urgent each status is, for the sort and for a group's most urgent member. */
export const RANK: Readonly<Record<string, number>> = { blocked: 4, done: 3, working: 2, idle: 1 };

/** The program's data: what Herdr and the person's storage hold, what was worked out from it, and what the person did. */
export type Model = {
  /** The list, or the menu of its sort and card style that opens beside it. */
  mode: "list" | "menu";
  /** The overlay this copy runs in, which the menu closes. */
  overlay: string | undefined;
  /** Whether this copy lists one project's agents, under its files, or the ones of every listed space. */
  scope: "project" | "all";
  /** The id of the space in focus; none while the window shows every space. */
  project: string | undefined;
  /** Whether the pins and stamps have been read from the person's storage. */
  loaded: boolean;
  /** The time of the last reading or tick, in milliseconds. */
  now: number;
  look: Look | undefined;
  layout: Layout | undefined;
  sort: SortId;
  fleet: Fleet | undefined;
  store: Store | undefined;
  pins: readonly string[];
  changed: Readonly<Record<string, Mark>>;
  held: Held | undefined;
  /** The keys of the folded agents and groups. */
  folded: ReadonlySet<string>;
  /** The card the pointer is over. */
  hovered: string | undefined;
  derived: Derived | undefined;
  /** The order last sent to Herdr for navigating the agents. */
  order: readonly string[] | undefined;
};

/** What the list's popup menu opens as. */
export type OverlaySpec = {
  mod: string;
  kind: "popup";
  width: number;
  height: number;
  props: Record<string, unknown>;
};

/** What the program asks the host to do. */
export type Command =
  | { type: "focusPane"; pane: string }
  | { type: "peekTerminal"; terminal: string }
  | { type: "toggleChat" }
  | { type: "setShared"; key: string; value: unknown }
  | { type: "closeOverlay"; id: string }
  | { type: "openSettings"; section: string }
  | { type: "openOverlay"; spec: OverlaySpec }
  | { type: "newTab"; space: string }
  | { type: "toggleSidebar" }
  | { type: "savePins"; pins: readonly string[] }
  | { type: "saveChanged"; changed: Readonly<Record<string, Mark>> }
  | { type: "setAgentOrder"; addresses: readonly string[] };

/** What reaches `update`: what the host holds, what the person did, and a command that failed. */
export type Msg =
  | { type: "storedLoaded"; stored: Stored; at: number }
  | { type: "projectRead"; project: string | undefined }
  | { type: "lookRead"; look: Look }
  | { type: "layoutRead"; layout: Layout }
  | { type: "sortRead"; id: unknown }
  | { type: "fleetRead"; fleet: Fleet; at: number }
  | { type: "storeRead"; store: Store }
  | { type: "tick"; at: number; drawn: boolean }
  | { type: "hover"; address: string; on: boolean }
  | { type: "toggleFold"; key: string }
  | { type: "togglePin"; address: string }
  | { type: "focusAgent"; pane: string }
  | { type: "focusPane"; pane: string }
  | { type: "peek"; terminal: string }
  | { type: "showChat"; pane: string; inChat: boolean }
  | { type: "showTerminal"; pane: string; inChat: boolean }
  | { type: "openSortMenu" }
  | { type: "newAgent" }
  | { type: "newTerminal" }
  | { type: "toggleSidebar" }
  | { type: "pickSort"; id: SortId }
  | { type: "openLookSettings" }
  | { type: "commandFailed"; command: string; why: string };

/**
 * The model before any reading.
 *
 * @param {unknown} props - What the host gave the view: `sortMenu` makes the menu, `overlay` names the overlay it closes, and
 *   `focus` makes the list of the project in focus.
 * @returns {Model} The model of the list, or of the menu when `sortMenu` is set.
 */
export function initialModel(props: unknown): Model {
  const given = typeof props === "object" && props !== null ? (props as Record<string, unknown>) : {};
  return {
    mode: given["sortMenu"] ? "menu" : "list",
    overlay: typeof given["overlay"] === "string" ? given["overlay"] : undefined,
    scope: given["focus"] ? "project" : "all",
    project: undefined,
    loaded: false,
    now: 0,
    look: undefined,
    layout: undefined,
    sort: SORTS[0].id,
    fleet: undefined,
    store: undefined,
    pins: [],
    changed: {},
    held: undefined,
    folded: new Set(),
    hovered: undefined,
    derived: undefined,
    order: undefined,
  };
}

/**
 * Whether this copy of the list is the one in use. The layout holds two copies, one for every space and one for the project in
 * focus, and both keep the pins, the stamps and the order Herdr navigates the agents in: only the one shown reads and writes them.
 *
 * @param {Pick<Model, "mode" | "scope" | "project">} model - The model.
 * @returns {boolean} True for the menu, for the list of a project while one is in focus, and for the other list while none is.
 */
export const inUse = ({ mode, scope, project }: Pick<Model, "mode" | "scope" | "project">): boolean =>
  mode === "menu" || (scope === "project") === (project !== undefined);
