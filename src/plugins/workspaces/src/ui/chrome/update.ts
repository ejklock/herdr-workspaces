// What a message does to the window chrome's model, and the commands it asks for. Pure: no Herdr, no kit.
import { FOCUS_COMMAND, PROJECTS_MENU, PROJECT_FOCUS_KEY, type NeedsElsewhere } from "#kernel/focus.ts";
import { SPACES_VIEW, isNewWindowRequest, nextSidebarView, tabPanelsNeedReset } from "#kernel/window.ts";
import { NEW_SPACE_COMMAND } from "#kernel/new-space.ts";
import { storeHome, storePaths } from "#kernel/store.ts";
import { newSpaceCommand } from "#ui/switcher/new-space.ts";
import { followStore, isStoreFollowMsg } from "#ui/switcher/store-follow.ts";
import { switcherHeight } from "#ui/switcher/workspace-look.ts";
import { layoutFor, selectView, viewsOf } from "./focus.ts";
import { PANELS_KEY } from "./keys.ts";
import type { ChromeCommand, ChromeModel, ChromeMsg } from "./model.ts";

/** The `seq` of a shared request, 0 when it holds no finite one. */
function seqOf(request: unknown): number {
  const seq = typeof request === "object" && request !== null && "seq" in request ? request.seq : undefined;
  return typeof seq === "number" && Number.isFinite(seq) ? seq : 0;
}

/**
 * What a request left in shared state asks of the header: nothing for the first one it sees (an earlier run left it, and it is
 * not this header's to open), and a window for a request that came after the last it handled.
 */
function openRequested(model: ChromeModel, request: unknown): readonly [ChromeModel, readonly ChromeCommand[]] {
  if (model.handledSeq === null) return [{ ...model, handledSeq: seqOf(request) }, []];
  if (!isNewWindowRequest(request, model.handledSeq) || model.homes === null) return [model, []];
  const { userHome, appHome, sharedHome } = model.homes;
  // `isNewWindowRequest` holds only for an object with a finite seq; its id is a workspace id, or null for Default.
  const id = ((request as { id?: unknown }).id ?? undefined) as string | undefined;
  return [
    { ...model, handledSeq: seqOf(request) },
    [{ type: "openWindow", id, userHome, appHome, mainHome: storeHome(sharedHome, appHome) }],
  ];
}

/** The messages that carry a value Herdr holds into the model, and nothing else. */
type ValueMsg = Extract<
  ChromeMsg,
  {
    type: "themeRead" | "platformRead" | "layoutRead" | "focusRead" | "needsRead" | "updateReadyRead" | "activeRead";
  }
>;

/** The model after a value Herdr holds was read. */
function readValue(model: ChromeModel, msg: ValueMsg): ChromeModel {
  switch (msg.type) {
    case "themeRead":
      return { ...model, theme: msg.theme };
    case "platformRead":
      return { ...model, platform: msg.platform };
    case "layoutRead":
      return { ...model, sidebarPx: msg.sidebarPx, rail: msg.rail };
    case "focusRead":
      return { ...model, focus: msg.focus };
    case "needsRead":
      return { ...model, needs: msg.needs };
    case "updateReadyRead":
      return { ...model, updateReady: msg.ready };
    case "activeRead":
      return { ...model, activeId: typeof msg.id === "string" ? msg.id : null };
  }
}

/** The messages a click sends. */
type ClickMsg = Extract<
  ChromeMsg,
  {
    type:
      | "sidebarToggled"
      | "searchOpened"
      | "settingsOpened"
      | "machineAddOpened"
      | "switcherOpened"
      | "viewSelected"
      | "nextViewSelected"
      | "needsOpened"
      | "projectsOpened";
  }
>;

const CLICK_TYPES: ReadonlySet<string> = new Set([
  "sidebarToggled",
  "searchOpened",
  "settingsOpened",
  "machineAddOpened",
  "switcherOpened",
  "viewSelected",
  "nextViewSelected",
  "needsOpened",
  "projectsOpened",
]);

/** Whether a message is one a click sends. */
const isClick = (msg: { readonly type: string }): msg is ClickMsg => CLICK_TYPES.has(msg.type);

/** Shows the first agent that waits: its pane, or its space when it has none. The window shows that space, so the focus moves to it. */
const goTo = ({ space, pane }: NeedsElsewhere): ChromeCommand =>
  pane === null
    ? { type: "run", name: "space.select", args: { id: space } }
    : { type: "run", name: "pane.focus", args: { pane } };

/** What a click asks of Herdr. */
function clickCommands(model: ChromeModel, msg: ClickMsg): readonly ChromeCommand[] {
  switch (msg.type) {
    case "sidebarToggled":
      // The sidebar's own toggle reads the layout and the shared width when it runs, so the command carries nothing.
      return [{ type: "toggleSidebar" }];
    case "searchOpened":
      return [{ type: "run", name: "mod.open", args: { name: "picker" } }];
    case "settingsOpened":
      return [{ type: "run", name: "app.settings" }];
    case "machineAddOpened":
      return [{ type: "run", name: "mod.open", args: { name: "machine-add" } }];
    case "switcherOpened":
      return [
        {
          type: "openOverlay",
          spec: {
            mod: "workspaces",
            kind: "popup",
            width: 260,
            height: switcherHeight(model.store),
            props: { role: "switcher" },
          },
        },
      ];
    case "projectsOpened":
      return [
        {
          type: "openOverlay",
          spec: {
            mod: "workspaces",
            kind: "popup",
            width: 240,
            height: 360,
            props: { role: "menu", tab: PROJECTS_MENU, target: { id: msg.id } },
          },
        },
      ];
    case "needsOpened":
      return [goTo(msg.needs)];
    case "viewSelected":
      return [selectView(msg.child)];
    case "nextViewSelected":
      // The wide sidebar draws every view icon; the narrow rail draws only the shown view's, which moves on to the next view.
      return [selectView(nextSidebarView(model.rail.shown, viewsOf(model.rail, model.focus?.project !== undefined)))];
  }
}

/** Turns the focus off; the header then shows every space again. */
const LEAVE_FOCUS: ChromeCommand = { type: "setShared", key: PROJECT_FOCUS_KEY, value: null };

/** The command that settles the store a new space is made against; none before the header knows where the store lives. */
function settleStore({ homes, store }: ChromeModel): readonly ChromeCommand[] {
  if (homes === null) return [];
  return [{ type: "settleStore", store, path: storePaths(storeHome(homes.sharedHome, homes.appHome)).file }];
}

/**
 * What a key command asks for: a new space, made once the store is settled; the focus on the shown space, or its end when a
 * project is in focus; nothing for another command.
 */
function keyCommands(model: ChromeModel, name: string): readonly ChromeCommand[] {
  switch (name) {
    case NEW_SPACE_COMMAND:
      return settleStore(model);
    case FOCUS_COMMAND:
      return [model.focus?.project === undefined ? { type: "focusSpace" } : LEAVE_FOCUS];
    default:
      return [];
  }
}

/**
 * The model after a value was read, with what the layout still needs when the value is about the layout or the focus. The header
 * alone puts the layout right: the other blocks read the same values. It also goes back to Spaces when it reads that the focus
 * ended, so whoever ends it only clears the switch: a Spaces view chosen before the header read that would be put back to Files.
 */
function observed(model: ChromeModel, msg: ValueMsg): readonly [ChromeModel, readonly ChromeCommand[]] {
  const next = readValue(model, msg);
  const aboutLayout = model.variant === "header" && (msg.type === "layoutRead" || msg.type === "focusRead");
  if (!aboutLayout) return [next, []];
  const ended = model.focus?.project !== undefined && next.focus?.project === undefined;
  return [next, [...(ended ? [selectView(SPACES_VIEW)] : []), ...layoutFor(next.focus, next.rail)]];
}

/**
 * The model after one message and the commands it asks for.
 *
 * @param {ChromeModel} model - The chrome's model.
 * @param {ChromeMsg} msg - The message.
 * @returns {readonly [ChromeModel, readonly ChromeCommand[]]} The model, the same object when nothing changed, and the commands.
 */
export function update(model: ChromeModel, msg: ChromeMsg): readonly [ChromeModel, readonly ChromeCommand[]] {
  if (isStoreFollowMsg(msg)) return followStore(model, msg);
  switch (msg.type) {
    case "openRequestRead":
      return openRequested(model, msg.request);
    case "panelsRead":
      // The sidebar's views replace the tab bar's Files and Changes buttons, which read this shared list.
      return [model, tabPanelsNeedReset(msg.value) ? [{ type: "setShared", key: PANELS_KEY, value: [] }] : []];
    case "focusLeft":
      return [model, [LEAVE_FOCUS]];
    case "keyCommand":
      return [model, keyCommands(model, msg.name)];
    case "storeSettled":
      return [model, [newSpaceCommand(msg.store, model.activeId)]];
    default:
      return isClick(msg) ? [model, clickCommands(model, msg)] : observed(model, msg);
  }
}
