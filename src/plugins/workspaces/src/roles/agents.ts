// The agents role: the agents list (and the popup menu of its sort and card style) as a program on the shared loop. This is
// where the program meets Herdr: the readings the list subscribes to read Herdr's own functions here, its workspace store
// follows the file through a source, and its commands run through the sidebar's host interpreter, the sidebar's own toggle
// and the person's storage.

// `layoutOptions` came in Herdr 0.1.21; a named import of it would stop the mod loading on an older Herdr.
import * as herdr from "herdr";
import { agents, focused, layout, panes, props, settings, shared, spaces, terminals, theme, window } from "herdr";
import { CHAT_PANES_SHARED } from "@herdr-ade/kernel";
import { programDelegate, startProgram } from "@herdr-ade/view-program";
import { agentsAdapters } from "#adapters/agents.ts";
import { roleWarning, runHost, startWarningLog } from "#adapters/host.ts";
import { spaceColors } from "#adapters/space-colors.ts";
import { listedSpaces } from "#adapters/space-list.ts";
import { followWorkspaceStore } from "#adapters/store-source.ts";
import { PROJECT_FOCUS_KEY, focusedSpace } from "#kernel/focus.ts";
import { SPACE_REPOS_KEY, projectSpaces } from "#kernel/project-spaces.ts";
import { cardStyleFromLayout } from "#kernel/card.ts";
import { STORE_CACHE_KEY } from "#ui/switcher/keys.ts";
import { storeFromShared } from "#kernel/store.ts";
import type { Fleet, Layout, Look, Msg, Stored, TerminalFact, Theme } from "#ui/agents/model.ts";
import { agentsProgram, type AgentsHost } from "#ui/agents/program.ts";
import { find, narrow, toggleSidebar } from "#adapters/sidebar.ts";

/** The sidebar's width when the window shares none, as a number when the shared value is one. */
const asWidth = (value: unknown): number | undefined => (typeof value === "number" ? value : undefined);

function readLook(): Look {
  // The app names the theme's colors, each a #rrggbb.
  return { theme: theme() as Theme, fontFamily: String(settings()?.["font_family"] ?? "") };
}

function readLayout(): Layout {
  return {
    collapsed: narrow(),
    // The chat toggle's block is in the layout only where the agents plugin is installed.
    chat: Boolean(find(layout() as object | undefined, "chat-toggle")),
    sidebarWidth: asWidth(shared("sidebar.width")),
    // The style is chosen in Settings > Look; the cards' 1 s tick draws a new choice within a second.
    cardStyle: cardStyleFromLayout(herdr.layoutOptions),
    spaceColors: spaceColors(),
  };
}

/**
 * The fields of a terminal the list reads. Herdr types a terminal as a loose record of what `hc ls` gives; a selection that
 * moves is left out, so it does not make the list work its rows out again.
 *
 * @param {ReturnType<typeof terminals>[number]} terminal - A terminal as Herdr lists it.
 * @returns {TerminalFact} The fields the list reads.
 */
function toTerminal(terminal: ReturnType<typeof terminals>[number]): TerminalFact {
  return {
    address: String(terminal["address"]),
    state: String(terminal["state"]),
    status: terminal["status"],
    turn: terminal["turn"],
    parent: terminal["parent"],
    name: terminal["name"],
    template: terminal["template"],
    title: terminal["title"],
    program: terminal["program"],
    report: terminal["report"],
    labels: terminal["labels"],
  };
}

function readFleet(): Fleet {
  const active = shared("workspaces.active");
  return {
    agents: agents(),
    terminals: terminals().map(toTerminal),
    panes: panes(),
    spaces: listedSpaces(),
    // An agent whose pane turned into its chat is parked behind the chat pane, which agents() leaves out.
    chatPanes: shared(CHAT_PANES_SHARED),
    active: typeof active === "string" ? active : undefined,
    shown: focused()?.agent,
  };
}

/** The pins and the stamps of when each agent's state changed, kept across restarts. */
function readStored(): Stored {
  return {
    pins: JSON.parse(localStorage.getItem("pins") ?? "[]") as string[],
    changed: JSON.parse(localStorage.getItem("changed") ?? "{}") as Stored["changed"],
  };
}

/** The spaces of the project in focus, the shown one first. */
function readProject(): readonly string[] | undefined {
  const shown = focusedSpace(shared(PROJECT_FOCUS_KEY), spaces());
  return shown && projectSpaces(shown.id, shared(SPACE_REPOS_KEY));
}

/** What the list reads, and what follows the workspace store's file. */
const host: AgentsHost = {
  now: () => Date.now(),
  look: readLook,
  layout: readLayout,
  project: readProject,
  sort: () => shared("agents.sort"),
  fleet: readFleet,
  store: () => storeFromShared(shared(STORE_CACHE_KEY)),
  followStore: followWorkspaceStore,
  stored: readStored,
  cardsDrawn: () => window()?.visible !== false && !narrow(),
};

const adapters = agentsAdapters({ runHost, toggleSidebar, storage: localStorage });

const warn = roleWarning("agents");

/** One mounted program per copy of the role: its list follows the workspace store of its own (the popup menu needs none). */
export default programDelegate("the agents list", (_props, cx) =>
  startProgram(
    agentsProgram(host),
    {
      adapters,
      commandFailed: (cmd, error): Msg => {
        warn(`the command "${cmd.type}" failed: ${String(error)}`);
        return { type: "commandFailed", command: cmd.type, why: String(error) };
      },
      warn,
      started: startWarningLog,
    },
    props() ?? {},
    cx,
  ),
);
