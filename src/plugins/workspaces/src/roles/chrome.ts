// The chrome role: the brand row, the workspace header and the footer, as one program on the shared view loop. This is where
// the program meets Herdr: its readings read from Herdr's functions and its commands run through the host interpreter.
import { appHome, home, layout, shared, spaces, theme, updates, window } from "herdr";
import { programDelegate, startProgram } from "@herdr-ade/view-program";
import { find } from "#adapters/sidebar.ts";
import { PROJECT_FOCUS_KEY, focusedSpace } from "#kernel/focus.ts";
import { spaceColors } from "#adapters/space-colors.ts";
import {
  PANELS_KEY,
  chromeProgram,
  railOf,
  type ChromeReads,
  type FocusFacts,
  type ViewsStack,
} from "#ui/chrome/index.ts";
import { roleWarning, runHost, startWarningLog } from "#adapters/host.ts";
import { failTheTask, hostAdapters, toggleSidebarAdapter } from "#adapters/host-adapters.ts";
import { ACTIVE_KEY, OPEN_REQUEST_KEY, STORE_CACHE_KEY } from "#ui/switcher/keys.ts";
import { followStoreFile } from "#adapters/store-source.ts";
import type { Theme } from "#ui/switcher/workspace-look.ts";
import { openWorkspaceWindow } from "#adapters/open-window.ts";

/** A block of the shown layout, as far as the chrome reads it. */
type Block = ViewsStack & { readonly size?: { readonly px?: number } };

/** The block of the shown layout with the id, or undefined when the layout has none. */
const block = (id: string): Block | undefined =>
  (find(layout() as object | undefined, id) as Block | null) ?? undefined;

/** The project in focus and the height of the blocks that follow it. */
function readFocus(): FocusFacts {
  const space = focusedSpace(shared(PROJECT_FOCUS_KEY), spaces());
  return {
    project: space && { id: space.id, name: space.name, color: spaceColors()[space.id] },
    headerPx: block("sidebar-header")?.size?.px,
    agentsPx: block("focus-agents")?.size?.px,
  };
}

const reads: ChromeReads = {
  theme: () => theme() as Theme,
  platform: () => window()?.platform ?? null,
  layout: () => ({
    sidebarPx: block("sidebar")?.size?.px,
    // The shown layout says whether the search block is installed.
    rail: railOf(block("sidebar-views")),
  }),
  focus: readFocus,
  updateReady: () => Boolean(updates().app.ready),
  activeId: () => shared(ACTIVE_KEY),
  openRequest: () => shared(OPEN_REQUEST_KEY),
  panels: () => shared(PANELS_KEY),
  storeCache: () => shared(STORE_CACHE_KEY),
  homes: () => ({ userHome: home(), appHome: appHome(), sharedHome: shared("workspaces.home") }),
};

/** The sleep of the chrome view that started last (brand, header or footer, which open and close together): the window open waits on it. */
let chromeSleep: ((ms: number) => Promise<void>) | undefined;

const program = chromeProgram(reads, followStoreFile);

export default programDelegate("the chrome", (props, cx) =>
  startProgram(
    program,
    {
      adapters: {
        ...hostAdapters,
        toggleSidebar: toggleSidebarAdapter,
        openWindow: (command) => openWorkspaceWindow(command, runHost, chromeSleep),
      },
      commandFailed: failTheTask,
      warn: roleWarning("chrome"),
      started: (startedCx) => {
        chromeSleep = (ms) => startedCx.sleep(ms);
        startWarningLog(startedCx);
      },
    },
    props,
    cx,
  ),
);
