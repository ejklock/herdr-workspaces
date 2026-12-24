import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { HostCommand } from "#adapters/host.ts";
import { agentsAdapters } from "#adapters/agents.ts";

/** The adapters over a recording host: what they ask of Herdr, of the sidebar and of the person's storage. */
function rig() {
  const host: HostCommand[] = [];
  const stored: Record<string, string> = {};
  let toggles = 0;
  // Each one answers with a value of its own, as Herdr's and the storage's functions may: an adapter must not pass it on.
  const adapters = agentsAdapters({
    runHost: (command) => host.push(command),
    toggleSidebar: () => (toggles += 1) as never,
    storage: {
      setItem: (key, value) => (stored[key] = value) as never,
    },
  });
  return { adapters, host, stored, toggles: () => toggles };
}

describe("the agents list's adapters", () => {
  it("focus a pane, peek a terminal and toggle the chat through Herdr's run", () => {
    const { adapters, host } = rig();
    adapters.focusPane({ type: "focusPane", pane: "p1" });
    adapters.peekTerminal({ type: "peekTerminal", terminal: "t2" });
    adapters.toggleChat({ type: "toggleChat" });
    assert.deepEqual(host, [
      { verb: "run", name: "pane.focus", args: { pane: "p1" } },
      { verb: "run", name: "terminal.peek", args: { terminal: "t2" } },
      { verb: "run", name: "chat.toggle" },
    ]);
  });

  it("open a tab in a space through Herdr's run", () => {
    const { adapters, host } = rig();
    adapters.newTab({ type: "newTab", space: "s1" });
    assert.deepEqual(host, [{ verb: "run", name: "tab.new", args: { space: "s1" } }]);
  });

  it("open Settings at a section, open an overlay, close one and share a value through Herdr", () => {
    const { adapters, host } = rig();
    adapters.openSettings({ type: "openSettings", section: "look" });
    const spec = { mod: "workspaces", kind: "popup", width: 200, height: 220, props: { role: "agents" } } as const;
    adapters.openOverlay({ type: "openOverlay", spec });
    adapters.closeOverlay({ type: "closeOverlay", id: "o1" });
    adapters.setShared({ type: "setShared", key: "agents.sort", value: "grouped" });
    assert.deepEqual(host, [
      { verb: "run", name: "app.settings", args: { section: "look" } },
      { verb: "openOverlay", spec },
      { verb: "closeOverlay", id: "o1" },
      { verb: "setShared", key: "agents.sort", value: "grouped" },
    ]);
  });

  it("send the agents' order to Herdr as a list of addresses", () => {
    const { adapters, host } = rig();
    adapters.setAgentOrder({ type: "setAgentOrder", addresses: ["a", "b"] });
    assert.deepEqual(host, [{ verb: "setAgentOrder", addresses: ["a", "b"] }]);
  });

  it("keep the pins and the stamps in the person's storage as text a restart reads back", () => {
    const { adapters, stored } = rig();
    adapters.savePins({ type: "savePins", pins: ["a", "far/b"] });
    adapters.saveChanged({ type: "saveChanged", changed: { a: { s: "idle", at: 5 } } });
    assert.deepEqual(JSON.parse(stored["pins"] ?? ""), ["a", "far/b"]);
    assert.deepEqual(JSON.parse(stored["changed"] ?? ""), { a: { s: "idle", at: 5 } });
  });

  it("answer no message for any command: each is a call that waits for nothing", () => {
    const { adapters } = rig();
    const spec = { mod: "workspaces", kind: "popup", width: 200, height: 220, props: {} } as const;
    const answers = [
      adapters.focusPane({ type: "focusPane", pane: "p1" }),
      adapters.peekTerminal({ type: "peekTerminal", terminal: "t2" }),
      adapters.toggleChat({ type: "toggleChat" }),
      adapters.setShared({ type: "setShared", key: "agents.sort", value: "grouped" }),
      adapters.closeOverlay({ type: "closeOverlay", id: "o1" }),
      adapters.openSettings({ type: "openSettings", section: "look" }),
      adapters.openOverlay({ type: "openOverlay", spec }),
      adapters.newTab({ type: "newTab", space: "s1" }),
      adapters.toggleSidebar({ type: "toggleSidebar" }),
      adapters.savePins({ type: "savePins", pins: [] }),
      adapters.saveChanged({ type: "saveChanged", changed: {} }),
      adapters.setAgentOrder({ type: "setAgentOrder", addresses: [] }),
    ];
    assert.deepEqual(answers, Array(12).fill(undefined));
  });

  it("turn the sidebar into the rail or back through the sidebar's own toggle, which reaches Herdr alone", () => {
    const { adapters, host, toggles } = rig();
    adapters.toggleSidebar({ type: "toggleSidebar" });
    assert.equal(toggles(), 1);
    assert.deepEqual(host, []);
  });
});
