// The context menus' item lists, pure so Node can test them. An item is [label, command, args, checked, workspace]; `terms`
// is the live terminal list, `git` the space's checkout kind.
import { FOCUS_COMMAND, PROJECTS_MENU } from "#kernel/focus.ts";
import { newSpaceArgs, newSpaceOffersFolder } from "#kernel/new-space.ts";
import {
  canMoveSpace,
  spaceGroup,
  visibleSpaces,
  workspaceGroups,
  type SpaceRef,
  type Store,
  type Workspace,
} from "#kernel/store.ts";

/** What a space's checkout is: a repo's own ("main"), a linked worktree ("linked"), or neither (null). */
export type Checkout = "main" | "linked" | null;

/** The arguments an item's command runs with. */
export type ItemArgs = Readonly<Record<string, unknown>>;

/** One item: its label, the command it runs, that command's arguments, whether it is checked, and the workspace it names. */
export type MenuItem = readonly [
  label: string,
  command: string,
  args: ItemArgs,
  checked?: boolean,
  workspace?: Workspace,
];

/** What the menu's target names: a space, a tab, a pane, a terminal or a group, by the field its kind uses. */
export type MenuTarget = {
  readonly id?: string | undefined;
  readonly space?: string | undefined;
  readonly groupSpace?: string | undefined;
  readonly pane?: string | undefined;
  readonly terminal?: string | undefined;
  /** False for a terminal shown outside a tab, whose `pane` is a block of the layout: it cannot be renamed, split, zoomed or closed. */
  readonly inTab?: boolean | undefined;
};

/** Which menu to list and what it is about. */
export type MenuKind = { readonly tab?: string | undefined; readonly target?: MenuTarget | undefined };

/** A terminal as the pane menu reads it. */
export type MenuTerminal = {
  readonly address: string;
  readonly parent?: string | undefined;
  readonly name?: string | undefined;
  readonly labels?: unknown;
};

/** A space as the menu reads it: its name too, which the list of projects draws. */
export type NamedSpace = SpaceRef & { readonly name?: string | undefined };

/** The key bound to one of Herdr's actions, as a person reads it. */
export type Shortcut = { readonly action: string; readonly keys: string };

/** The command of the "Focus on this space" item; the menu handles it itself. */
export const FOCUS_SPACE = `workspaces.${FOCUS_COMMAND}`;

/** The command of the "Open in new window" item; the menu handles it itself. */
export const OPEN_WINDOW = "workspaces.open-window";

/** The command of the "New space from folder…" item; the menu handles it itself. */
export const NEW_SPACE_FROM_FOLDER = "workspaces.new-space-from-folder";

function workspaceMoveItems(tg: MenuTarget, store: Store): MenuItem[] {
  const space = tg.id ?? "";
  const current = store.assign[space];
  return [
    ["Default", "workspaces.assign", { space: tg.id }, !store.workspaces.some((w) => w.id === current)],
    ...store.workspaces.map((w): MenuItem => [
      w.name,
      "workspaces.assign",
      { space: tg.id, workspace: w.id },
      current === w.id,
      w,
    ]),
  ];
}

// The groups of the workspace listing the space, with the space's current one checked, then "No group" and "New group…".
function groupMoveItems(tg: MenuTarget, store: Store, activeId: string | null | undefined): MenuItem[] {
  const current = spaceGroup(store, activeId, tg.id ?? "");
  return [
    ...workspaceGroups(store, activeId).map((g): MenuItem => [
      g.name,
      "workspaces.group",
      { space: tg.id, group: g.id },
      current === g.id,
    ]),
    ["No group", "workspaces.group", { space: tg.id }, current === undefined],
    ["New group…", "workspaces.group-new", { space: tg.id }, false],
  ];
}

function groupItems(tg: MenuTarget): MenuItem[] {
  return [
    ["Rename", "workspaces.group-rename", { group: tg.id }],
    ["Delete", "workspaces.group-delete", { group: tg.id }],
  ];
}

/** The text a terminal's label holds under `key`, or undefined when the terminal has no such text label. */
function labelOf(term: MenuTerminal | undefined, key: string): string | undefined {
  const labels = term?.labels;
  if (typeof labels !== "object" || labels === null) return undefined;
  const value: unknown = Reflect.get(labels, key);
  return typeof value === "string" ? value : undefined;
}

/** What a pane's menu offers on its terminal: where right-clicks go, the way back to its parent, and out of its space. */
function terminalItems(term: MenuTerminal, terms: readonly MenuTerminal[]): MenuItem[] {
  const terminal = term.address;
  // A kept sub-agent can go back under its parent, still running.
  const parent = term.parent === undefined ? undefined : terms.find((t) => t.address === term.parent);
  // Once they go to the program, Shift+right-click still opens this menu.
  const toProgram = labelOf(term, "herdr.right-click") === "program";
  const items: MenuItem[] = [
    toProgram
      ? ["Use Herdr right-click menu", "terminal.right_click", { terminal, to: "menu" }]
      : ["Send right-clicks to pane", "terminal.right_click", { terminal, to: "program" }],
  ];
  if (parent !== undefined)
    items.push([`Send back to ${parent.name || parent.address}`, "terminal.park", { terminal }]);
  if (labelOf(term, "herdr.space")) items.push(["Remove from space", "workspaces.unplace", { terminal }]);
  return items;
}

function paneItems({ pane, terminal, inTab }: MenuTarget, terms: readonly MenuTerminal[]): MenuItem[] {
  const term = terms.find((t) => t.address === terminal);
  const onTerminal = term === undefined ? [] : terminalItems(term, terms);
  if (inTab === false) return onTerminal;
  return [
    ["Rename", "pane.rename", { pane }],
    ["Split right", "pane.split", { direction: "right", pane }],
    ["Split down", "pane.split", { direction: "down", pane }],
    ["Zoom", "pane.zoom", { pane }],
    ...onTerminal,
    ["Close pane", "pane.close", { pane }],
  ];
}

function tabItems(tg: MenuTarget): MenuItem[] {
  return [
    ["Rename", "tab.rename", { id: tg.id }],
    ["New tab", "tab.new", { space: tg.space }],
    ["Close", "tab.close", { id: tg.id }],
  ];
}

/** The spaces of the active workspace, the one in focus checked: choosing one shows it, and the focus goes with it. */
const projectItems = (
  tg: MenuTarget,
  store: Store,
  activeId: string | null | undefined,
  spaces: readonly NamedSpace[],
) =>
  visibleSpaces(store, activeId, spaces).map((space): MenuItem => [
    space.name ?? space.id,
    "space.select",
    { id: space.id },
    space.id === tg.id,
  ]);

function spaceItems(tg: MenuTarget, git: Checkout, movable: boolean): MenuItem[] {
  return [
    ["Focus on this space", FOCUS_SPACE, { space: tg.id }],
    ["Open in new window", OPEN_WINDOW, { space: tg.id }],
    ["Rename", "space.rename", { id: tg.id }],
    ...(movable ? [["Move to workspace…", "workspaces.move", { space: tg.id }] as MenuItem] : []),
    ["Move to group…", "workspaces.group-move", { space: tg.groupSpace ?? tg.id }],
    ...(git
      ? ([
          ["New worktree", "worktree", { space: tg.id, action: "new" }],
          ["Open worktree", "worktree", { space: tg.id, action: "open" }],
        ] as MenuItem[])
      : []),
    ...(git === "linked" ? [["Remove worktree", "worktree", { space: tg.id, action: "remove" }] as MenuItem] : []),
    ["Close", "space.close", { id: tg.id }],
  ];
}

function globalItems(store: Store, activeId: string | null | undefined): MenuItem[] {
  return [
    ["New space", "space.new", newSpaceArgs(store, activeId)],
    ["Keybinds", "app.help", {}],
    ["Theme: graphite", "app.theme", { name: "graphite" }],
    ["Theme: ink", "app.theme", { name: "ink" }],
    ["Theme: moss", "app.theme", { name: "moss" }],
    ["Theme: atom one dark", "app.theme", { name: "atom-one-dark" }],
  ];
}

function newSpaceMenuItems(store: Store, activeId: string | null | undefined): MenuItem[] {
  return [
    ["New space", "space.new", newSpaceArgs(store, activeId)],
    ...(newSpaceOffersFolder(store, activeId)
      ? [["New space from folder…", NEW_SPACE_FROM_FOLDER, {}] as MenuItem]
      : []),
  ];
}

const COMMAND_ICONS: Readonly<Record<string, string>> = {
  "workspaces.group": "layers",
  "workspaces.group-move": "layers",
  "workspaces.group-new": "plus",
  "workspaces.group-rename": "square-pen",
  "workspaces.group-delete": "x",
  worktree: "git-branch",
  "workspaces.move": "layers",
  "app.help": "terminal",
  "app.theme": "settings",
  "pane.split": "panel-right",
  "pane.zoom": "square",
};
const SUFFIX_ICONS: readonly (readonly [string, string])[] = [
  [".close", "x"],
  [".rename", "square-pen"],
  [".new", "plus"],
];

/**
 * The icon file of a menu item's command.
 *
 * @param {string} command - The item's command.
 * @param {ItemArgs} [args] - Its arguments, which tell a split down from a split right.
 * @returns {string} The icon's path under the mods.
 */
export function menuIcon(command: string, args: ItemArgs = {}): string {
  if (command === "pane.split" && args["direction"] === "down") return "mods/workspace-chrome/panel-bottom.svg";
  if (command === NEW_SPACE_FROM_FOLDER) return "mods/workspaces/folder-plus.svg";
  if (command === FOCUS_SPACE) return "mods/workspaces/focus.svg";
  if (command === OPEN_WINDOW) return "mods/workspaces/window.svg";
  if (command === "space.select") return "mods/workspaces/folder.svg";
  const suffix = SUFFIX_ICONS.find(([end]) => command.endsWith(end));
  return `mods/workspace-chrome/${COMMAND_ICONS[command] ?? suffix?.[1] ?? "terminal"}.svg`;
}

/**
 * The items of the menu `p.tab` names; "New space" carries the core of the workspace `activeId` names.
 *
 * @param {MenuKind | undefined} p - The menu's tab and target.
 * @param {Checkout} git - The space's checkout kind.
 * @param {Store} store - The store the menu lists.
 * @param {string | null | undefined} activeId - The active workspace's id.
 * @param {readonly MenuTerminal[]} terms - The live terminals, for the pane menu.
 * @param {readonly NamedSpace[]} [spaces] - The live space list, which decides whether a space can move and is the list of projects.
 * @returns {MenuItem[]} The items, in the order they are drawn.
 */
export function menuItems(
  p: MenuKind | undefined,
  git: Checkout,
  store: Store,
  activeId: string | null | undefined,
  terms: readonly MenuTerminal[],
  spaces: readonly NamedSpace[] = [],
): MenuItem[] {
  const tg = p?.target ?? {};
  switch (p?.tab) {
    case "workspace-move":
      return workspaceMoveItems(tg, store);
    case "group-move":
      return groupMoveItems(tg, store, activeId);
    case PROJECTS_MENU:
      return projectItems(tg, store, activeId, spaces);
    case "group":
      return groupItems(tg);
    case "pane":
      return paneItems(tg, terms);
    case "tab":
      return tabItems(tg);
    case "spaces-new":
      return newSpaceMenuItems(store, activeId);
    case "space":
      return spaceItems(
        tg,
        git,
        canMoveSpace(
          store,
          spaces.find((s) => s.id === tg.id),
        ),
      );
    default:
      return globalItems(store, activeId);
  }
}

/**
 * Whether a rule is drawn above the item at `index`: where the group of items changes, never above the first.
 *
 * @param {readonly MenuItem[]} list - The menu's items.
 * @param {number} index - The item's position.
 * @returns {boolean} True when a rule goes above it.
 */
export function ruledAbove(list: readonly MenuItem[], index: number): boolean {
  const item = list[index];
  if (item === undefined || index === 0) return false;
  const [, command, args] = item;
  return (
    command.endsWith(".close") ||
    (command === "workspaces.assign" && !args["workspace"]) ||
    (command === "workspaces.group" && !args["group"]) ||
    command === "app.help" ||
    (command === "app.theme" && list[index - 1]?.[1] !== "app.theme")
  );
}

/**
 * The key bound to a command, for the hint on the right.
 *
 * @param {readonly Shortcut[]} shortcuts - The global key bindings.
 * @param {string} command - The item's command.
 * @param {ItemArgs} args - Its arguments; the first one's value names a binding such as `pane.split:right`.
 * @returns {string} The keys, or an empty text when none is bound.
 */
export function shortcutOf(shortcuts: readonly Shortcut[], command: string, args: ItemArgs): string {
  const value = Object.values(args)[0];
  const found = shortcuts.find(
    (b) => b.action === command || (value !== undefined && b.action === `${command}:${value}`),
  );
  return found?.keys ?? "";
}
