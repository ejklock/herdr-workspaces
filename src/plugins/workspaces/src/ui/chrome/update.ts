// What a message does to the window chrome's model, and the commands it asks for. Pure: no Herdr, no kit.
import { isNewWindowRequest, nextSidebarView, tabPanelsNeedReset } from "#kernel/window.ts";
import { storeHome } from "#kernel/store.ts";
import { followStore, isStoreFollowMsg } from "#ui/switcher/store-follow.ts";
import { switcherHeight } from "#ui/switcher/workspace-look.ts";
import { PANELS_KEY, SIDEBAR_COLLAPSED_KEY, SIDEBAR_WIDTH_KEY } from "./keys.ts";
import type { ChromeCommand, ChromeModel, ChromeMsg } from "./model.ts";
import { isRail } from "./rail.ts";

/** The width the sidebar returns to when it widens and the shared state kept none. */
const DEFAULT_SIDEBAR_WIDTH = 268;

/** The width of the rail: room for the traffic lights on macOS, else for the icons. */
const railWidth = (platform: string | null): number => (platform === "macos" ? 76 : 44);

/** The `seq` of a shared request, 0 when it holds no finite one. */
function seqOf(request: unknown): number {
  const seq = typeof request === "object" && request !== null && "seq" in request ? request.seq : undefined;
  return typeof seq === "number" && Number.isFinite(seq) ? seq : 0;
}

/** Turns the sidebar into the rail, or back to the width it had: what `toggleSidebar` of the sidebar's rail does. */
function toggleSidebar(model: ChromeModel): readonly ChromeCommand[] {
  const narrow = isRail(model.sidebarPx);
  return [
    ...(narrow ? [] : [{ type: "setShared", key: SIDEBAR_WIDTH_KEY, value: model.sidebarPx } as const]),
    // Mods edited before the rail went by width still read the flag.
    { type: "setShared", key: SIDEBAR_COLLAPSED_KEY, value: !narrow },
    {
      type: "run",
      name: "layout.resize",
      args: { id: "sidebar", px: narrow ? (model.sidebarWidth ?? DEFAULT_SIDEBAR_WIDTH) : railWidth(model.platform) },
    },
  ];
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
    type: "themeRead" | "platformRead" | "layoutRead" | "sidebarWidthRead" | "updateReadyRead" | "activeRead";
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
    case "sidebarWidthRead":
      return { ...model, sidebarWidth: msg.width };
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
      | "nextViewSelected";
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
]);

/** Whether a message is one a click sends. */
const isClick = (msg: { readonly type: string }): msg is ClickMsg => CLICK_TYPES.has(msg.type);

/** What a click asks of Herdr. */
function clickCommands(model: ChromeModel, msg: ClickMsg): readonly ChromeCommand[] {
  switch (msg.type) {
    case "sidebarToggled":
      return toggleSidebar(model);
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
    case "viewSelected":
      return [{ type: "run", name: "layout.select", args: { stack: "sidebar-views", child: msg.child } }];
    case "nextViewSelected":
      // The wide sidebar draws every view icon; the narrow rail draws only the shown view's, which moves on to the next view.
      return [
        {
          type: "run",
          name: "layout.select",
          args: { stack: "sidebar-views", child: nextSidebarView(model.rail.shown, model.rail.views) },
        },
      ];
  }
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
    default:
      return isClick(msg) ? [model, clickCommands(model, msg)] : [readValue(model, msg), []];
  }
}
