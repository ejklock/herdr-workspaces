// Test design: the workspace header and the footer while one project is in focus, driven through the chrome's public entry.
//
// | Case                    | Level                  | Scenario                                               | Asserts                                             |
// | layout follows focus    | unit (update)          | focus on and off, sizes right, wrong and missing       | only a size that is wrong is asked for              |
// | a size a person set     | unit (update)          | the agents block taller than the default               | it stays                                            |
// | Spaces hidden in focus  | unit (update)          | the Spaces view shown, another view shown              | Files is selected, another view is left alone       |
// | leaving                 | unit (update)          | the exit of the header and the footer; the switch off  | switch cleared; the header alone selects Spaces     |
// | the key command         | mounted                | the key out of focus, then in it, and another command  | on, then off, then nothing; the next one is awaited |
// | changing project        | mounted                | a click on the project's name, wide and rail           | the popup that lists the projects                   |
// | next view on the rail   | unit (update)          | the last view in focus                                 | wraps to Files, never to Spaces                     |
// | drawn                   | mounted, scripted host | wide and rail                                          | the project, the exit and the views without Spaces  |
// | its own window          | mounted, unit (update) | the window button; a window opened for a space         | the request for the project; that space in focus once |
// | footer                  | mounted                | no agent waiting, one, several, the rail               | All spaces; the notice in place of Settings         |
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { THEME } from "../switcher/rig.ts";
import { byId, callArgs, click, ids, texts } from "../switcher/tree.ts";
import { WINDOW_SPACE_KEY } from "#kernel/window.ts";
import { HOMES, RAIL, commandsOf, hostState, mountChrome } from "./rig.ts";

const PROJECT = { id: "s1", name: "Herdr workspaces", color: "ansi4" };
const NEXT_PROJECT = { id: "s2", name: "Other", color: undefined };

const rail = (shown: string) => ({ ...RAIL, shown });
const layoutRead = (shown = "files", sidebarPx = 268) => ({ type: "layoutRead", sidebarPx, rail: rail(shown) });
const focusRead = (project: object | undefined, headerPx?: number, agentsPx?: number) => ({
  type: "focusRead",
  focus: { project, headerPx, agentsPx },
});
const resize = (id: string, px: number) => ({ type: "run", name: "layout.resize", args: { id, px } });
const select = (child: string) => ({
  type: "run",
  name: "layout.select",
  args: { stack: "sidebar-views", child },
});

const asked = (...msgs: object[]) => commandsOf({ header: true }, msgs);

describe("the sidebar's layout follows the focus", () => {
  it("opens the agents block and makes room for two rows when a project comes into focus", () => {
    assert.deepEqual(asked(layoutRead(), focusRead(PROJECT, 64, 0)), [
      resize("sidebar-header", 88),
      resize("focus-agents", 240),
    ]);
  });

  it("closes them when no project is in focus", () => {
    assert.deepEqual(asked(layoutRead(), focusRead(undefined, 88, 240)), [
      resize("sidebar-header", 64),
      resize("focus-agents", 0),
    ]);
  });

  it("asks for nothing when the sizes are right, or when the layout has no such blocks", () => {
    assert.deepEqual(asked(layoutRead(), focusRead(PROJECT, 88, 240)), []);
    assert.deepEqual(asked(layoutRead("sidebar-spaces"), focusRead(undefined, 64, 0)), []);
    assert.deepEqual(asked(layoutRead(), focusRead(PROJECT)), []);
  });

  it("keeps the height a person gave the agents block", () => {
    assert.deepEqual(asked(layoutRead(), focusRead(PROJECT, 88, 361)), []);
  });

  it("asks for nothing before it knows whether a project is in focus", () => {
    assert.deepEqual(asked(layoutRead("sidebar-spaces")), []);
  });

  it("shows Files in place of the Spaces view, and leaves another view as it is", () => {
    assert.deepEqual(asked(layoutRead("sidebar-spaces"), focusRead(PROJECT, 88, 240)), [select("files")]);
    assert.deepEqual(asked(layoutRead("files"), focusRead(PROJECT, 88, 240), layoutRead("sidebar-spaces")), [
      select("files"),
    ]);
    assert.deepEqual(asked(layoutRead("changes"), focusRead(PROJECT, 88, 240)), []);
  });

  it("does not choose a view when the shown project changes", () => {
    assert.deepEqual(asked(layoutRead("changes"), focusRead(PROJECT, 88, 240), focusRead(NEXT_PROJECT, 88, 240)), []);
  });
});

describe("leaving the focus", () => {
  it("only clears the switch, from the header and from the footer alike", () => {
    for (const props of [{ header: true }, { footer: true }]) {
      const commands = commandsOf(props, [layoutRead("files"), focusRead(PROJECT, 88, 240), { type: "focusLeft" }]);
      const [cleared, ...others] = commands as [{ type: string; value: unknown }, ...object[]];
      assert.deepEqual([cleared.type, cleared.value, others], ["setShared", null, []]);
    }
  });

  it("shows Spaces once the header reads that the focus ended, whoever ended it, and never goes back to Files", () => {
    const read = [layoutRead("changes"), focusRead(PROJECT, 88, 240), focusRead(undefined, 88, 240)];
    const shown = [select("sidebar-spaces"), resize("sidebar-header", 64), resize("focus-agents", 0)];
    assert.deepEqual(asked(...read), shown);
    assert.deepEqual(
      asked(...read, layoutRead("sidebar-spaces")).filter((one) => "args" in one && "child" in (one.args as object)),
      [select("sidebar-spaces")],
    );
  });

  it("leaves the view to the header", () => {
    const read = [layoutRead("files"), focusRead(PROJECT, 88, 240), focusRead(undefined, 88, 240)];
    assert.deepEqual(commandsOf({ footer: true }, read), []);
  });
});

describe("the rail's one view icon in focus", () => {
  it("wraps from the last view to Files, never to Spaces", () => {
    assert.deepEqual(asked(layoutRead("changes", 44), focusRead(PROJECT, 88, 240), { type: "nextViewSelected" }), [
      select("files"),
    ]);
  });
});

describe("the header drawn in focus", () => {
  const inFocus = (sidebarPx = 268) => {
    const state = hostState();
    state.layout = { sidebarPx, rail: rail("files") };
    state.focus = { project: PROJECT, headerPx: 88, agentsPx: 240 };
    return state;
  };

  it("shows the project's badge and name, the window button, the exit, and the views by name without Spaces", () => {
    const { host } = mountChrome({ header: true }, inFocus());
    assert.deepEqual(ids(host.drawn!), ["focus-project", "focus-window", "focus-leave", "view-files", "view-changes"]);
    assert.deepEqual(texts(host.drawn!), ["HW", "Herdr workspaces", "Files", "Changes"]);
    assert.deepEqual(callArgs(byId(host.drawn!, "view-files"), "bg"), [THEME.selected]);
    assert.equal(callArgs(byId(host.drawn!, "view-changes"), "bg"), undefined);
  });

  it("stacks the badge, the exit and the shown view on the rail", () => {
    const { host } = mountChrome({ header: true }, inFocus(44));
    assert.deepEqual(ids(host.drawn!), ["focus-project", "focus-leave", "view-files"]);
    assert.deepEqual(texts(host.drawn!), ["HW"]);
  });

  it("leaves with the exit and changes view with a name", () => {
    const { host, seen } = mountChrome({ header: true }, inFocus());
    click(byId(host.drawn!, "view-changes"));
    host.settle();
    assert.deepEqual(seen, [select("changes")]);
    click(byId(host.drawn!, "focus-leave"));
    host.settle();
    assert.equal((seen.at(-1) as { type: string }).type, "setShared");
  });

  it("opens the list of projects from the project's name, and from its badge on the rail", () => {
    for (const px of [268, 44]) {
      const { host, seen } = mountChrome({ header: true }, inFocus(px));
      click(byId(host.drawn!, "focus-project"));
      host.settle();
      const [{ type, spec }] = seen as [{ type: string; spec: { mod: string; kind: string; props: object } }];
      assert.deepEqual([type, spec.mod, spec.kind], ["openOverlay", "workspaces", "popup"]);
      assert.deepEqual(spec.props, { role: "menu", tab: "projects", target: { id: "s1" } });
    }
  });

  it("goes back to the workspace header when the focus ends", () => {
    const state = inFocus();
    const { host } = mountChrome({ header: true }, state);
    state.focus = { project: undefined, headerPx: 64, agentsPx: 0 };
    host.invalidate();
    host.settle();
    assert.equal(ids(host.drawn!)[0], "workspace-switcher");
  });
});

describe("the key command of the focus", () => {
  const press = async (over: ReturnType<typeof mountChrome>, name: string) => {
    over.state.press!(name);
    await over.host.idle();
    over.host.settle();
  };
  const types = (seen: unknown[]) => seen.map((command) => (command as { type: string }).type);

  it("turns the focus on for the shown space, and off for the project in focus, each time it is pressed", async () => {
    const over = mountChrome({ header: true });
    await press(over, "focus-space");
    assert.deepEqual(over.seen, [{ type: "focusSpace" }]);
    over.state.focus = { project: PROJECT, headerPx: 88, agentsPx: 240 };
    over.host.invalidate();
    over.host.settle();
    await press(over, "something-else");
    await press(over, "focus-space");
    assert.deepEqual(types(over.seen), ["focusSpace", "setShared"]);
    assert.equal((over.seen.at(-1) as { value: unknown }).value, null);
  });
});

describe("the footer while a project is in focus", () => {
  const footer = (needs?: { count: number; place: string; space: string; pane: string | null }, sidebarPx = 268) => {
    const state = hostState();
    state.layout = { sidebarPx, rail: rail("sidebar-spaces") };
    state.focus = { project: PROJECT, headerPx: 64, agentsPx: 0 };
    state.needs = needs;
    return mountChrome({ footer: true }, state);
  };
  const ONE = { count: 1, place: "se-gates", space: "s9", pane: "p9" };

  it("offers every space again and Settings, and leaves the layout to the header", () => {
    const { host, seen } = footer();
    assert.deepEqual(texts(host.drawn!), ["All spaces", "Settings"]);
    assert.deepEqual(seen, []);
    click(byId(host.drawn!, "all-spaces"));
    host.settle();
    assert.deepEqual(
      seen.map((command) => (command as { type: string }).type),
      ["setShared"],
    );
  });

  it("tells of the agents of other spaces that need the person, in the blocked color, in place of Settings", () => {
    assert.deepEqual(texts(footer(ONE).host.drawn!), ["All spaces", "1 agent needs you", "in se-gates"]);
    const several = footer({ count: 3, place: "2 spaces", space: "s9", pane: "p9" }).host.drawn!;
    assert.deepEqual(texts(several), ["All spaces", "3 agents need you", "in 2 spaces"]);
    assert.deepEqual(callArgs(byId(several, "focus-needs"), "text_color"), [THEME.blocked]);
  });

  it("goes to the first of them with a click", () => {
    const { host, seen } = footer(ONE);
    click(byId(host.drawn!, "focus-needs"));
    host.settle();
    assert.deepEqual(seen, [{ type: "run", name: "pane.focus", args: { pane: "p9" } }]);
  });

  it("goes to the space of an agent that has no pane", () => {
    const { host, seen } = footer({ ...ONE, pane: null });
    click(byId(host.drawn!, "focus-needs"));
    host.settle();
    assert.deepEqual(seen, [{ type: "run", name: "space.select", args: { id: "s9" } }]);
  });

  it("shows only the icons on the rail", () => {
    const { host } = footer(ONE, 44);
    assert.deepEqual(texts(host.drawn!), []);
    assert.deepEqual(ids(host.drawn!), ["all-spaces", "focus-needs"]);
  });
});

describe("a project in a window of its own", () => {
  it("opens from the button beside the exit, with the workspace the window shows", () => {
    const state = hostState();
    state.focus = { project: PROJECT, headerPx: 88, agentsPx: 240 };
    state.activeId = "a";
    const { host, seen } = mountChrome({ header: true }, state);
    click(byId(host.drawn!, "focus-window"));
    host.settle();
    assert.deepEqual(seen.slice(-1), [
      {
        type: "openWindow",
        id: "a",
        space: "s1",
        userHome: HOMES.userHome,
        appHome: HOMES.appHome,
        mainHome: HOMES.appHome,
      },
    ]);
  });

  it("comes into focus as soon as the new window lists it, and the ask for it goes", () => {
    const windowSpaceRead = (space: string | undefined) => ({ type: "windowSpaceRead", space });
    assert.deepEqual(asked(windowSpaceRead(undefined)), []);
    assert.deepEqual(asked(windowSpaceRead("s1")), [
      { type: "setShared", key: WINDOW_SPACE_KEY, value: null },
      { type: "focusSpace", space: "s1" },
    ]);
  });
});
