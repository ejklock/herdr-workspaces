// The agents role: the agents list (and the popup menu of its sort and card style) as a program on the shared loop. This is
// where the program meets Herdr: the readings the list subscribes to read Herdr's own functions here, and its commands run
// through the sidebar's host interpreter, the sidebar's own toggle and the person's storage.

import { View, type AsyncContext, type Context, type Element, type Entity } from "gpui-kit";
// `layoutOptions` came in Herdr 0.1.21; a named import of it would stop the mod loading on an older Herdr.
import * as herdr from "herdr";
import { agents, focused, layout, panes, props, settings, shared, spaces, terminals, theme, window } from "herdr";
import { CHAT_PANES_SHARED } from "@herdr-ade/kernel";
import { mount, type MountedView } from "@herdr-ade/view-program";
import { runHost } from "#adapters/host.ts";
import { cardStyleFromLayout } from "#kernel/card.ts";
import type { Store } from "#kernel/store.ts";
import { agentsAdapters } from "#ui/agents/adapters.ts";
import type { Fleet, Layout, Look, Msg, Stored, TerminalFact, Theme } from "#ui/agents/model.ts";
import { agentsProgram, type AgentsHost } from "#ui/agents/program.ts";
import { find, narrow, toggleSidebar } from "#sidebar/sidebar.js";
import { followWorkspaceStore } from "#sidebar/switcher.js";

/** The sidebar's width when the window shares none, as a number when the shared value is one. */
const asWidth = (value: unknown): number | undefined => (typeof value === "number" ? value : undefined);

const isRecord = (value: unknown): value is Record<string, string> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

function readLook(): Look {
  // The app names the theme's colors, each a #rrggbb.
  return { theme: theme() as Theme, fontFamily: String(settings()?.["font_family"] ?? "") };
}

function readLayout(): Layout {
  const colors = shared("space.colors");
  return {
    collapsed: narrow(),
    // The chat toggle's block is in the layout only where the agents plugin is installed.
    chat: Boolean(find(layout() as object | undefined, "chat-toggle")),
    sidebarWidth: asWidth(shared("sidebar.width")),
    // The style is chosen in Settings > Look; the cards' 1 s tick draws a new choice within a second.
    cardStyle: cardStyleFromLayout(herdr.layoutOptions),
    spaceColors: isRecord(colors) ? colors : {},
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
    parent: terminal["parent"],
    name: terminal["name"],
    template: terminal["template"],
    title: terminal["title"],
    program: terminal["program"],
    report: terminal["report"],
  };
}

function readFleet(): Fleet {
  const active = shared("workspaces.active");
  return {
    agents: agents(),
    terminals: terminals().map(toTerminal),
    panes: panes(),
    spaces: spaces(),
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

/** What the list reads, with the workspace store as one copy of the role follows it. */
function hostOf(follower: { store: Store }): AgentsHost {
  return {
    now: () => Date.now(),
    look: readLook,
    layout: readLayout,
    sort: () => shared("agents.sort"),
    fleet: readFleet,
    store: () => follower.store,
    stored: readStored,
    cardsDrawn: () => window()?.visible !== false && !narrow(),
  };
}

const adapters = agentsAdapters({ runHost, toggleSidebar, storage: localStorage });

/** One mounted program per copy of the role: it follows the workspace store of its own (the popup menu needs none). */
export default class Agents extends View {
  #mounted: InstanceType<MountedView> | undefined;

  override init(_props: Record<string, unknown> | undefined, cx: AsyncContext): void {
    const given: Record<string, unknown> = props() ?? {};
    const follower: { store: Store } = { store: { version: 1, workspaces: [], assign: {} } };
    if (!given["sortMenu"]) followWorkspaceStore(follower, cx);
    const Mounted = mount(View, agentsProgram(hostOf(follower)), {
      adapters,
      commandFailed: (cmd, error): Msg => {
        console.warn(`agents: the command "${cmd.type}" failed: ${String(error)}`);
        return { type: "commandFailed", command: cmd.type, why: String(error) };
      },
      warn: (message) => console.warn(`agents: ${message}`),
    });
    this.#mounted = new Mounted();
    this.#mounted.init(given, cx);
  }

  render(cx: Context): Element | Entity | string {
    if (this.#mounted === undefined) throw new Error("the agents list was drawn before the host started it");
    return this.#mounted.render(cx);
  }

  override close(cx: AsyncContext): void {
    this.#mounted?.close(cx);
  }
}
