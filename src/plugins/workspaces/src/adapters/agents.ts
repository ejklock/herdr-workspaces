// What runs the agents list's commands: each command type is one function that reaches the host through `runHost`, the
// sidebar's own toggle or the person's storage, all handed in by the role.

import type { Adapters } from "@herdr-ade/view-program";
import type { HostCommand } from "#adapters/host.ts";
import type { Command } from "#ui/agents/model.ts";

/** The key the pins are kept under in the person's storage. */
export const PINS_KEY = "pins";

/** The key the stamps of when each agent's state changed are kept under. */
export const CHANGED_KEY = "changed";

/** What the adapters reach. */
export type AgentsIo = {
  runHost: (command: HostCommand) => unknown;
  /** Turns the sidebar into the rail or back to the width it had. */
  toggleSidebar: () => void;
  storage: { setItem(key: string, value: string): void };
};

/**
 * The adapters of the agents list. Each is a call that waits for nothing and answers no message, whatever the function it
 * calls gives back.
 *
 * @param {AgentsIo} io - What the commands reach.
 * @returns {Adapters<Command, never>} One function per command type.
 */
export function agentsAdapters(io: AgentsIo): Adapters<Command, never> {
  const run = (name: string, args?: Record<string, unknown>): void => {
    io.runHost(args === undefined ? { verb: "run", name } : { verb: "run", name, args });
  };
  return {
    focusPane: (c) => run("pane.focus", { pane: c.pane }),
    peekTerminal: (c) => run("terminal.peek", { terminal: c.terminal }),
    toggleChat: () => run("chat.toggle"),
    setShared: (c) => void io.runHost({ verb: "setShared", key: c.key, value: c.value }),
    closeOverlay: (c) => void io.runHost({ verb: "closeOverlay", id: c.id }),
    openSettings: (c) => run("app.settings", { section: c.section }),
    openOverlay: (c) => void io.runHost({ verb: "openOverlay", spec: c.spec }),
    newTab: (c) => run("tab.new", { space: c.space }),
    toggleSidebar: () => void io.toggleSidebar(),
    savePins: (c) => void io.storage.setItem(PINS_KEY, JSON.stringify(c.pins)),
    saveChanged: (c) => void io.storage.setItem(CHANGED_KEY, JSON.stringify(c.changed)),
    setAgentOrder: (c) => void io.runHost({ verb: "setAgentOrder", addresses: [...c.addresses] }),
  };
}
