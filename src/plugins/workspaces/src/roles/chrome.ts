// The chrome role: the brand row, the workspace header and the footer, as one program on the shared view loop. This is where
// the program meets Herdr: its readings read from Herdr's functions and its commands run through the host interpreter.
import { agents, appHome, home, layout, panes, shared, spaces, terminals, theme, updates, window } from "herdr";
import { CHAT_PANES_SHARED } from "@herdr-ade/kernel";
import { programDelegate, startProgram } from "@herdr-ade/view-program";
import { find } from "#adapters/sidebar.ts";
import { withChatAgents } from "#kernel/rows.ts";
import { PROJECT_FOCUS_KEY, focusedSpace, needsElsewhere, type NeedsElsewhere } from "#kernel/focus.ts";
import { WINDOW_SPACE_KEY } from "#kernel/window.ts";
import { spaceColors } from "#adapters/space-colors.ts";
import { listedSpaces } from "#adapters/space-list.ts";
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
import { focusSpaceAdapter } from "#adapters/project-focus.ts";
import { settleStore } from "#adapters/settle-store.ts";
import { followStoreFile } from "#adapters/store-source.ts";
import type { Theme } from "#ui/switcher/workspace-look.ts";
import { SPACE_REPOS_KEY, projectPlaces, projectSpaces, type Place } from "#kernel/project-spaces.ts";
import { lookAtRepoAdapter } from "#adapters/repo.ts";
import { openWorkspaceWindow } from "#adapters/open-window.ts";

/** A block of the shown layout, as far as the chrome reads it. */
type Block = ViewsStack & { readonly size?: { readonly px?: number } };

/** The block of the shown layout with the id, or undefined when the layout has none. */
const block = (id: string): Block | undefined =>
  (find(layout() as object | undefined, id) as Block | null) ?? undefined;

/** The project in focus and the height of the blocks that follow it. */
function readFocus(): FocusFacts {
  const space = focusedSpace(shared(PROJECT_FOCUS_KEY), listedSpaces());
  return {
    project: space && { id: space.id, name: space.name, color: spaceColors()[space.id] },
    headerPx: block("sidebar-header")?.size?.px,
    agentsPx: block("focus-agents")?.size?.px,
  };
}

/** Where the project in focus and the spaces with agents are; none out of focus, so the header then follows no pane. */
function readPlaces(): readonly Place[] {
  const all = spaces();
  const project = focusedSpace(shared(PROJECT_FOCUS_KEY), all);
  if (project === undefined) return [];
  const work = { panes: panes(), chatPanes: shared(CHAT_PANES_SHARED) };
  return projectPlaces(project.id, all, work, agents(), shared(SPACE_REPOS_KEY));
}

/** The agents of other projects that need the person while one is in focus. */
function readNeeds(): NeedsElsewhere | undefined {
  const all = listedSpaces();
  const project = focusedSpace(shared(PROJECT_FOCUS_KEY), all);
  if (project === undefined) return undefined;
  // `terminals()` lists plain records, each with the address and the state the rule reads.
  const live = terminals() as unknown as Parameters<typeof withChatAgents>[1];
  const every = withChatAgents(agents(), live, panes(), all, shared(CHAT_PANES_SHARED));
  return needsElsewhere(every, projectSpaces(project.id, shared(SPACE_REPOS_KEY)));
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
  places: readPlaces,
  needs: readNeeds,
  updateReady: () => Boolean(updates().app.ready),
  activeId: () => shared(ACTIVE_KEY),
  openRequest: () => shared(OPEN_REQUEST_KEY),
  windowSpace: () => {
    const asked = shared(WINDOW_SPACE_KEY);
    return typeof asked === "string" ? spaces().find((space) => space.id === asked)?.id : undefined;
  },
  panels: () => shared(PANELS_KEY),
  nextCommand: () => runHost({ verb: "nextCommand" }),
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
        focusSpace: focusSpaceAdapter,
        lookAtRepo: lookAtRepoAdapter,
        settleStore: async ({ store, path }) => ({
          type: "storeSettled" as const,
          store: await settleStore(store, path),
        }),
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
