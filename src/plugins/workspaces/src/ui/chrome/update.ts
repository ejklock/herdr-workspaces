// What a message does to the window chrome's model, and the commands it asks for. Pure: no Herdr, no kit.
import { FOCUS_COMMAND, PROJECT_FOCUS_KEY, type NeedsElsewhere } from "#kernel/focus.ts";
import {
  SPACES_VIEW,
  WINDOW_SPACE_KEY,
  isNewWindowRequest,
  nextSidebarView,
  tabPanelsNeedReset,
} from "#kernel/window.ts";
import { NEW_SPACE_COMMAND } from "#kernel/new-space.ts";
import { storeHome, storePaths } from "#kernel/store.ts";
import { newSpaceCommand } from "#ui/switcher/new-space.ts";
import { followStore, isStoreFollowMsg } from "#ui/switcher/store-follow.ts";
import { switcherHeight } from "#ui/switcher/workspace-look.ts";
import { layoutFor, selectView, viewsOf } from "./focus.ts";
import { PANELS_KEY } from "./keys.ts";
import type { ChromeCommand, ChromeModel, ChromeMsg } from "./model.ts";
import { lookAgain, takePlaces, takeRepo, type RepoLooks } from "./repos.ts";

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
  // `isNewWindowRequest` holds only for an object with a finite seq; its id is a workspace id, or null for Default.
  const { id, space } = request as { id?: string | null; space?: string };
  return [{ ...model, handledSeq: seqOf(request) }, openWindow(model, id ?? undefined, space)];
}

/** Opens the workspace, or one space of it, in a window of its own; nothing before the header knows the homes. */
function openWindow({ homes }: ChromeModel, id: string | undefined, space?: string): readonly ChromeCommand[] {
  if (homes === null) return [];
  const { userHome, appHome, sharedHome } = homes;
  const mainHome = storeHome(sharedHome, appHome);
  return [{ type: "openWindow", id, ...(space === undefined ? {} : { space }), userHome, appHome, mainHome }];
}

/** Puts the space this window was opened for in focus, once: the ask goes first, so a restart of the window keeps what it showed. */
const comeIntoFocus = (space: string | undefined): readonly ChromeCommand[] =>
  space === undefined
    ? []
    : [
        { type: "setShared", key: WINDOW_SPACE_KEY, value: null },
        { type: "focusSpace", space, newWindow: true },
      ];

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

/** The messages about the repositories the spaces are at. */
type LookMsg = Extract<ChromeMsg, { type: "placesRead" | "repoLooked" | "looksDue" }>;

const isLook = (msg: { readonly type: string }): msg is LookMsg =>
  msg.type === "placesRead" || msg.type === "repoLooked" || msg.type === "looksDue";

/** What is known of the repositories after a message about them, with the looks to make and what to share. */
function look(looks: RepoLooks, msg: LookMsg): ReturnType<typeof takePlaces> {
  switch (msg.type) {
    case "placesRead":
      return takePlaces(looks, msg.places);
    case "repoLooked":
      return takeRepo(looks, msg);
    case "looksDue":
      return lookAgain(looks);
  }
}

/** The model after a message about the repositories. */
function lookedAt(model: ChromeModel, msg: LookMsg): readonly [ChromeModel, readonly ChromeCommand[]] {
  const [repos, commands] = look(model.repos, msg);
  return [{ ...model, repos }, commands];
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
      | "windowAsked"
      | "focusLeft"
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
  "windowAsked",
  "focusLeft",
  "projectsOpened",
]);

/** Whether a message is one a click sends. */
const isClick = (msg: { readonly type: string }): msg is ClickMsg => CLICK_TYPES.has(msg.type);

/** Shows the first agent that waits: its pane, or its space when it has none. The window shows that space, so the focus moves to it. */
const goTo = ({ space, pane }: NeedsElsewhere): ChromeCommand =>
  pane === null
    ? { type: "run", name: "space.select", args: { id: space } }
    : { type: "run", name: "pane.focus", args: { pane } };

/** Turns the focus off; the header then shows every space again. */
const LEAVE_FOCUS: ChromeCommand = { type: "setShared", key: PROJECT_FOCUS_KEY, value: null };

/** What the clicks that say nothing more ask for, whatever the model holds. */
const PLAIN_CLICKS = {
  // The sidebar's own toggle reads the layout and the shared width when it runs, so the command carries nothing.
  sidebarToggled: { type: "toggleSidebar" },
  searchOpened: { type: "run", name: "mod.open", args: { name: "picker" } },
  settingsOpened: { type: "run", name: "app.settings" },
  machineAddOpened: { type: "run", name: "mod.open", args: { name: "machine-add" } },
  focusLeft: LEAVE_FOCUS,
  projectsOpened: {
    type: "openOverlay",
    spec: { mod: "workspaces", kind: "popup", width: 300, height: 400, props: { role: "projects" } },
  },
} satisfies Record<string, ChromeCommand>;

/** What a click asks of Herdr. */
function clickCommands(model: ChromeModel, msg: ClickMsg): readonly ChromeCommand[] {
  switch (msg.type) {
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
    case "needsOpened":
      return [goTo(msg.needs)];
    case "windowAsked":
      return openWindow(model, model.activeId ?? undefined, msg.space);
    case "viewSelected":
      return [selectView(msg.child)];
    case "nextViewSelected":
      // The wide sidebar draws every view icon; the narrow rail draws only the shown view's, which moves on to the next view.
      return [selectView(nextSidebarView(model.rail.shown, viewsOf(model.rail, model.focus?.project !== undefined)))];
    default:
      return [PLAIN_CLICKS[msg.type]];
  }
}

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

/** What the messages that come in groups do: the clicks, the looks at repositories and the values Herdr holds. */
function otherwise(
  model: ChromeModel,
  msg: ClickMsg | LookMsg | ValueMsg,
): readonly [ChromeModel, readonly ChromeCommand[]] {
  if (isClick(msg)) return [model, clickCommands(model, msg)];
  return isLook(msg) ? lookedAt(model, msg) : observed(model, msg);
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
    case "windowSpaceRead":
      return [model, comeIntoFocus(msg.space)];
    case "panelsRead":
      // The sidebar's views replace the tab bar's Files and Changes buttons, which read this shared list.
      return [model, tabPanelsNeedReset(msg.value) ? [{ type: "setShared", key: PANELS_KEY, value: [] }] : []];
    case "keyCommand":
      return [model, keyCommands(model, msg.name)];
    case "storeSettled":
      return [model, [newSpaceCommand(msg.store, model.activeId)]];
    default:
      return otherwise(model, msg);
  }
}
