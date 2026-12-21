// Test design: the window chrome program (the brand row, the workspace header, the footer), driven through its public
// entry (`#ui/chrome/index.ts`).
//
// | Case                          | Level                  | Scenario                                              | Asserts                                              |
// | toggle the sidebar            | unit (update)          | wide and rail widths, Linux and macOS, no width       | the sidebar's own toggle is asked for, nothing else  |
// | open the workspace popup      | unit (update)          | no workspace, two, twelve                             | popup 260 wide, 179 high, capped at 480              |
// | open in a new window          | unit (update)          | baseline, same seq, newer seq, Default, older seq     | only a newer seq asks for a window, once             |
// | tab panels                    | unit (update)          | a list, empty, none                                   | only an empty list is left alone                     |
// | choose a rail view            | unit (update)          | a view, the next after the last                       | layout.select; the next wraps to the first           |
// | follow the store              | unit (update)          | first shared copy, a file read, an equal file read    | seeded once; the shared copy refreshed only if differs|
// | header drawn                  | mounted, scripted host | wide and rail; Default and a workspace                | rows, labels, selected view, one view button on rail |
// | header actions                | mounted                | chip, a view, the rail's view                         | the popup, layout.select, the next view              |
// | header store                  | mounted                | the file follower sends a store                       | the chip shows the new workspace; stopped on close   |
// | header duties                 | mounted                | a non-empty panel list; a new window request          | panels emptied; the window opens once                |
// | footer                        | mounted                | wide, rail, update ready                              | labels, the dot, the two actions                     |
// | brand row                     | mounted                | wide/rail on Linux/macOS                              | search, toggle and the macOS left padding            |
// | hover and branches            | mounted                | buttons, the chip, footer rows, the shown view        | the hover colours; the selected view; the tooltips   |
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { driveUpdate, mountOnScriptedHost } from "@herdr-ade/view-program/testing";
import { THEME, noFailureExpected, recordingAdapters } from "../switcher/rig.ts";
import { byId, callArgs, click, clickContext, hoverStyle, ids, texts, type ElementNode } from "../switcher/tree.ts";

const { chromeProgram } = await import("#ui/chrome/index.ts");

const RAIL = {
  views: [
    { id: "sidebar-spaces", label: "Spaces", icon: "layers" },
    { id: "files", label: "Files", icon: "files" },
    { id: "changes", label: "Changes", icon: "git-compare" },
  ],
  shown: "files",
};

const workspace = (id: string, name: string, color = "ansi2") => ({ id, name, icon: "folder", color });
const storeOf = (...workspaces: object[]) => ({ version: 1, workspaces, assign: {} });

const HOMES = { userHome: "/users/me", appHome: "/users/me/.config/herdr-app", sharedHome: undefined };

/** What the host holds, as the program's readings see it. */
function hostState() {
  return {
    theme: THEME as Record<string, string>,
    platform: "linux" as string | null,
    layout: { sidebarPx: 268 as number | undefined, rail: RAIL },
    updateReady: false,
    activeId: undefined as unknown,
    openRequest: undefined as unknown,
    panels: [] as unknown,
    storeCache: undefined as unknown,
    homes: HOMES as typeof HOMES & { sharedHome: unknown },
  };
}

type Followed = { paths: { dir: string; file: string }; previous: unknown; onStore: (store: unknown) => void };

/** A chrome program over a scripted host state and a file follower that records how it was started and stopped. */
function chromeOver(state = hostState()) {
  const followed: Followed[] = [];
  const stopped: number[] = [];
  const reads = {
    theme: () => state.theme,
    platform: () => state.platform,
    layout: () => state.layout,
    updateReady: () => state.updateReady,
    activeId: () => state.activeId,
    openRequest: () => state.openRequest,
    panels: () => state.panels,
    storeCache: () => state.storeCache,
    homes: () => state.homes,
  };
  const source = (paths: Followed["paths"], previous: unknown, onStore: Followed["onStore"]) => {
    followed.push({ paths, previous, onStore });
    return () => {
      stopped.push(followed.length);
    };
  };
  return { state, followed, stopped, program: chromeProgram(reads as never, source as never) };
}

function mountChrome(props: object, state = hostState()) {
  const over = chromeOver(state);
  const seen: unknown[] = [];
  const host = mountOnScriptedHost(
    over.program,
    { adapters: recordingAdapters(seen), commandFailed: noFailureExpected },
    {},
    props,
  );
  host.settle();
  return { ...over, seen, host };
}

/** The commands a list of messages asked for, from a chrome model that read the given host state first. */
function commandsOf(props: object, msgs: object[]) {
  const { program } = chromeOver();
  const [model] = program.init(props);
  return driveUpdate(program.update as never, model, msgs).commands;
}

const widthRead = (sidebarPx: number | undefined) => ({ type: "layoutRead", sidebarPx, rail: RAIL });

describe("toggling the sidebar", () => {
  it("asks for the sidebar's own toggle, whatever the width and the platform", () => {
    const toggled = (platform: string, px: number | undefined) =>
      commandsOf({}, [{ type: "platformRead", platform }, widthRead(px), { type: "sidebarToggled" }]);
    for (const [platform, px] of [
      ["linux", 268],
      ["macos", 268],
      ["linux", 159],
      ["linux", undefined],
    ] as const) {
      assert.deepEqual(toggled(platform, px), [{ type: "toggleSidebar" }]);
    }
  });
});

describe("opening the workspace popup", () => {
  const popupFor = (workspaces: object[]) =>
    commandsOf({ header: true }, [
      { type: "storeCacheRead", value: storeOf(...workspaces) },
      { type: "switcherOpened" },
    ]);

  it("opens a 260 px popup as high as its rows: Default, each workspace, New workspace and Open in new window", () => {
    assert.deepEqual(popupFor([workspace("a", "A"), workspace("b", "B")]), [
      {
        type: "openOverlay",
        spec: { mod: "workspaces", kind: "popup", width: 260, height: 179, props: { role: "switcher" } },
      },
    ]);
  });

  it("is 115 px high with no workspace and stops growing at 480 px", () => {
    const heights = [[], Array.from({ length: 12 }, (_, i) => workspace(`w${i}`, `W${i}`))].map(
      (workspaces) => (popupFor(workspaces)[0] as { spec: { height: number } }).spec.height,
    );
    assert.deepEqual(heights, [115, 480]);
  });
});

describe("opening a workspace in a new window", () => {
  const request = (seq: number, id: unknown = "a") => ({ type: "openRequestRead", request: { id, seq } });
  const opened = (id: string | undefined, mainHome = HOMES.appHome) => ({
    type: "openWindow",
    id,
    userHome: HOMES.userHome,
    appHome: HOMES.appHome,
    mainHome,
  });

  it("leaves the request an earlier run left, opens a newer one once, and ignores an older one", () => {
    const commands = commandsOf({ header: true }, [
      { type: "homesRead", homes: HOMES },
      request(3),
      request(3),
      request(4),
      request(4),
      request(2, "b"),
    ]);
    assert.deepEqual(commands, [opened("a")]);
  });

  it("opens Default for a request with no workspace, and takes the store's home from the shared state", () => {
    const homes = { ...HOMES, sharedHome: "/main/home/" };
    const commands = commandsOf({ header: true }, [
      { type: "homesRead", homes },
      { type: "openRequestRead", request: undefined },
      request(1, null),
    ]);
    assert.deepEqual(commands, [{ ...opened(undefined, "/main/home"), appHome: homes.appHome }]);
  });
});

describe("the tab bar's panels", () => {
  const panelsRead = (value: unknown) => commandsOf({ header: true }, [{ type: "panelsRead", value }]);

  it("empties a panel list that still shows the Files and Changes buttons, and leaves an empty one", () => {
    const emptied = [{ type: "setShared", key: "workspace.panels", value: [] }];
    assert.deepEqual(panelsRead(["files", "changes"]), emptied);
    assert.deepEqual(panelsRead(undefined), emptied);
    assert.deepEqual(panelsRead([]), []);
  });
});

describe("choosing a view of the rail", () => {
  it("selects the view that was clicked in the sidebar's views", () => {
    assert.deepEqual(commandsOf({ header: true }, [{ type: "viewSelected", child: "changes" }]), [
      { type: "run", name: "layout.select", args: { stack: "sidebar-views", child: "changes" } },
    ]);
  });

  it("moves the rail's one icon on to the next view, and from the last one to the first", () => {
    const next = (shown: string) =>
      commandsOf({ header: true }, [
        { type: "layoutRead", sidebarPx: 44, rail: { ...RAIL, shown } },
        { type: "nextViewSelected" },
      ]).map((command) => (command as { args: { child: string } }).args.child)[0];
    assert.deepEqual([next("sidebar-spaces"), next("files"), next("changes")], ["files", "changes", "sidebar-spaces"]);
  });
});

describe("following the workspace store", () => {
  const popupHeight = (msgs: object[]) => {
    const { program } = chromeOver();
    const [model] = program.init({ header: true });
    const run = driveUpdate(program.update as never, model, [...msgs, { type: "switcherOpened" }]);
    return { height: (run.commands.at(-1) as { spec: { height: number } }).spec.height, commands: run.commands };
  };

  it("draws the first store from the shared copy, and takes the file's store over it afterwards", () => {
    const shared = storeOf(workspace("a", "A"));
    const file = storeOf(workspace("a", "A"), workspace("b", "B"), workspace("c", "C"));
    assert.equal(popupHeight([{ type: "storeCacheRead", value: shared }]).height, 10 + 9 + 4 * 32);
    assert.equal(
      popupHeight([
        { type: "storeCacheRead", value: shared },
        { type: "storeFileRead", store: file },
      ]).height,
      10 + 9 + 6 * 32,
    );
  });

  it("does not let a later change of the shared copy replace the store the file gave", () => {
    const file = storeOf(workspace("a", "A"), workspace("b", "B"));
    const { height } = popupHeight([
      { type: "storeCacheRead", value: storeOf() },
      { type: "storeFileRead", store: file },
      { type: "storeCacheRead", value: storeOf(workspace("x", "X")) },
    ]);
    assert.equal(height, 10 + 9 + 5 * 32);
  });

  it("refreshes the shared copy when the file's store differs from it, and only then", () => {
    const store = storeOf(workspace("a", "A"));
    const refresh = [{ type: "setShared", key: "workspaces.store", value: store }];
    const read = (cache: unknown) =>
      commandsOf({ header: true }, [
        { type: "storeCacheRead", value: cache },
        { type: "storeFileRead", store },
      ]);
    assert.deepEqual(read(storeOf()), refresh);
    assert.deepEqual(read(undefined), refresh);
    assert.deepEqual(read(JSON.parse(JSON.stringify(store))), []);
  });

  it("asks for no redraw when the file's store is the one already shown", () => {
    const { program } = chromeOver();
    const [model] = program.init({ header: true });
    const store = storeOf(workspace("a", "A"));
    const run = driveUpdate(program.update as never, model, [
      { type: "storeCacheRead", value: store },
      { type: "storeFileRead", store: JSON.parse(JSON.stringify(store)) },
    ]);
    assert.equal(run.models[1], run.models[0]);
  });
});

describe("the workspace header drawn on the scripted host", () => {
  it("shows Default with the layers icon and the three views, the shown one selected", () => {
    const { host } = mountChrome({ header: true });
    assert.deepEqual(ids(host.drawn!), ["workspace-switcher", "view-sidebar-spaces", "view-files", "view-changes"]);
    assert.deepEqual(texts(host.drawn!), ["Default"]);
    assert.deepEqual(callArgs(byId(host.drawn!, "view-files"), "bg"), [THEME.selected]);
    assert.equal(callArgs(byId(host.drawn!, "view-changes"), "bg"), undefined);
    assert.deepEqual(callArgs(host.drawn!, "bg"), [THEME.chrome]);
  });

  it("shows the active workspace's name, its icon in the strong hue of a named color or in the theme's color", () => {
    const iconColor = (color: string) => {
      const state = hostState();
      state.storeCache = storeOf(workspace("a", "Alpha", color));
      state.activeId = "a";
      const { host } = mountChrome({ header: true }, state);
      assert.deepEqual(texts(host.drawn!), ["Alpha"]);
      const chip = byId(host.drawn!, "workspace-switcher")!;
      const icon = typeof chip === "string" ? undefined : chip.children.find((child) => typeof child !== "string");
      return callArgs(icon, "text_color");
    };
    assert.deepEqual(iconColor("ansi4"), ["#5b8def"]);
    assert.deepEqual(iconColor("accent"), [THEME.accent]);
  });

  it("draws one button on the rail: the chip as an icon, and only the shown view's icon", () => {
    const state = hostState();
    state.layout = { sidebarPx: 44, rail: RAIL };
    const { host } = mountChrome({ header: true }, state);
    assert.deepEqual(ids(host.drawn!), ["workspace-switcher", "view-files"]);
    assert.deepEqual(texts(host.drawn!), []);
    assert.deepEqual(callArgs(byId(host.drawn!, "workspace-switcher"), "size"), [26]);
  });

  it("lists Search among the views when the layout has it", () => {
    const state = hostState();
    state.layout = {
      sidebarPx: 268,
      rail: { ...RAIL, views: [...RAIL.views, { id: "search", label: "Search", icon: "search-view" }] },
    };
    const { host } = mountChrome({ header: true }, state);
    assert.deepEqual(ids(host.drawn!).slice(-2), ["view-changes", "view-search"]);
  });

  it("opens the workspace popup when the chip is clicked", () => {
    const { host, seen } = mountChrome({ header: true });
    click(byId(host.drawn!, "workspace-switcher"));
    host.settle();
    assert.deepEqual(seen, [
      {
        type: "openOverlay",
        spec: { mod: "workspaces", kind: "popup", width: 260, height: 115, props: { role: "switcher" } },
      },
    ]);
  });

  it("selects a view when its icon is clicked, and stops the press from reaching what is behind it", () => {
    const { host, seen } = mountChrome({ header: true });
    const { cx, seen: pressed } = clickContext();
    const button = byId(host.drawn!, "view-changes")!;
    const [pressedButton, onPress] = callArgs(button, "on_mouse_down") ?? [];
    assert.equal(pressedButton, "left");
    (onPress as (event: unknown, cx: unknown) => void)({}, cx);
    assert.equal(pressed.stops, 1);
    click(button);
    host.settle();
    assert.deepEqual(seen, [
      { type: "run", name: "layout.select", args: { stack: "sidebar-views", child: "changes" } },
    ]);
  });

  it("moves to the next view when the rail's one icon is clicked", () => {
    const state = hostState();
    state.layout = { sidebarPx: 44, rail: RAIL };
    const { host, seen } = mountChrome({ header: true }, state);
    click(byId(host.drawn!, "view-files"));
    host.settle();
    assert.deepEqual(seen, [
      { type: "run", name: "layout.select", args: { stack: "sidebar-views", child: "changes" } },
    ]);
  });

  it("follows the store file from the home the window uses, and shows what the file holds", () => {
    const state = hostState();
    state.activeId = "b";
    const { host, followed } = mountChrome({ header: true }, state);
    assert.equal(followed.length, 1);
    assert.deepEqual(followed[0]?.paths, {
      dir: "/users/me/.config/herdr-app/workspaces",
      file: "/users/me/.config/herdr-app/workspaces/workspaces.json",
    });
    assert.deepEqual(texts(host.drawn!), ["Default"]);
    followed[0]?.onStore(storeOf(workspace("b", "Beta")));
    host.settle();
    assert.deepEqual(texts(host.drawn!), ["Beta"]);
  });

  it("follows the store file of the shared home when the window shares another home's store", () => {
    const state = hostState();
    state.homes = { ...HOMES, sharedHome: "/main/home" };
    const { followed } = mountChrome({ header: true }, state);
    assert.equal(followed[0]?.paths.file, "/main/home/workspaces/workspaces.json");
  });

  it("stops following the file when the view closes", () => {
    const { host, stopped } = mountChrome({ header: true });
    host.close();
    assert.deepEqual(stopped, [1]);
  });

  it("empties the tab bar's panel list the host still shows", () => {
    const state = hostState();
    state.panels = ["files", "changes"];
    const { seen } = mountChrome({ header: true }, state);
    assert.deepEqual(seen, [{ type: "setShared", key: "workspace.panels", value: [] }]);
  });

  it("opens the window a popup asked for, once, and not the one an earlier run left", () => {
    const state = hostState();
    state.openRequest = { id: "a", seq: 7 };
    const { host, seen } = mountChrome({ header: true }, state);
    assert.deepEqual(seen, []);
    state.openRequest = { id: "a", seq: 8 };
    host.invalidate();
    host.settle();
    host.invalidate();
    host.settle();
    assert.deepEqual(seen, [
      {
        type: "openWindow",
        id: "a",
        userHome: HOMES.userHome,
        appHome: HOMES.appHome,
        mainHome: HOMES.appHome,
      },
    ]);
  });

  it("draws only the header for the header block: no footer rows, no brand row", () => {
    const { host } = mountChrome({ header: true });
    assert.equal(byId(host.drawn!, "settings"), undefined);
    assert.equal(byId(host.drawn!, "sidebar-toggle"), undefined);
  });
});

describe("the footer drawn on the scripted host", () => {
  it("shows Settings and Add machine with their labels, and the dot only when an update is ready", () => {
    const state = hostState();
    const { host } = mountChrome({ footer: true }, state);
    assert.deepEqual(texts(host.drawn!), ["Settings", "Add machine"]);
    const dot = (tree: typeof host.drawn) =>
      (byId(tree!, "settings")! as { children: unknown[] }).children.some(
        (child) => typeof child !== "string" && (child as { tag: string }).tag === "div",
      );
    assert.equal(dot(host.drawn), false);
    state.updateReady = true;
    host.invalidate();
    host.settle();
    assert.equal(dot(host.drawn), true);
  });

  it("shows only the icons on the rail", () => {
    const state = hostState();
    state.layout = { sidebarPx: 44, rail: RAIL };
    const { host } = mountChrome({ footer: true }, state);
    assert.deepEqual(texts(host.drawn!), []);
    assert.deepEqual(ids(host.drawn!), ["settings", "machine"]);
  });

  it("opens Settings, and the Add machine mod", () => {
    const { host, seen } = mountChrome({ footer: true });
    click(byId(host.drawn!, "settings"));
    click(byId(host.drawn!, "machine"));
    host.settle();
    assert.deepEqual(seen, [
      { type: "run", name: "app.settings" },
      { type: "run", name: "mod.open", args: { name: "machine-add" } },
    ]);
  });
});

describe("the brand row drawn on the scripted host", () => {
  const padding = (tree: ElementNode) => tree.calls.filter((call) => call.name === "pl").map((call) => call.args[0]);

  it("shows the Herdr name, the search button and the sidebar toggle on a wide sidebar", () => {
    const { host } = mountChrome({});
    assert.deepEqual(ids(host.drawn!), ["search", "sidebar-toggle"]);
    assert.deepEqual(texts(host.drawn!), ["Herdr"]);
    assert.deepEqual(padding(host.drawn!), [14]);
  });

  it("leaves room for the traffic lights on a wide macOS sidebar", () => {
    const state = hostState();
    state.platform = "macos";
    const { host } = mountChrome({}, state);
    assert.deepEqual(padding(host.drawn!), [14, 76]);
  });

  it("shows only the toggle on the rail, and nothing on the macOS rail", () => {
    const state = hostState();
    state.layout = { sidebarPx: 44, rail: RAIL };
    assert.deepEqual(ids(mountChrome({}, state).host.drawn!), ["sidebar-toggle"]);
    assert.deepEqual(padding(mountChrome({}, state).host.drawn!), [6]);
    state.platform = "macos";
    assert.deepEqual(ids(mountChrome({}, state).host.drawn!), []);
  });

  it("opens the picker from the search button", () => {
    const { host, seen } = mountChrome({});
    click(byId(host.drawn!, "search"));
    host.settle();
    assert.deepEqual(seen, [{ type: "run", name: "mod.open", args: { name: "picker" } }]);
  });

  it("asks for the sidebar's own toggle from the toggle button", () => {
    const { host, seen } = mountChrome({});
    click(byId(host.drawn!, "sidebar-toggle"));
    host.settle();
    assert.deepEqual(seen, [{ type: "toggleSidebar" }]);
  });
});

describe("what the pointer over the chrome lights, and what its conditions add", () => {
  const lit = (tree: ElementNode | string | null, id: string) =>
    hoverStyle(byId(tree!, id))?.map((call) => [call.name, ...call.args]);
  const calls = (tree: ElementNode | string | null, id: string, name: string) =>
    (byId(tree!, id) as ElementNode).calls.filter((call) => call.name === name).map((call) => call.args);
  const LIGHT = [
    ["bg", THEME.hover],
    ["text_color", THEME.foreground],
  ];

  it("lights the header's chip and view buttons with the hover background and the foreground text", () => {
    const { host } = mountChrome({ header: true });
    for (const id of ["workspace-switcher", "view-sidebar-spaces", "view-files", "view-changes"]) {
      assert.deepEqual(lit(host.drawn, id), LIGHT, id);
    }
  });

  it("marks only the shown view's button as selected, and gives each button its label as the tooltip", () => {
    const { host } = mountChrome({ header: true });
    assert.deepEqual(calls(host.drawn, "view-files", "bg"), [[THEME.selected]]);
    assert.deepEqual(calls(host.drawn, "view-sidebar-spaces", "bg"), []);
    assert.deepEqual(calls(host.drawn, "view-changes", "bg"), []);
    assert.deepEqual(calls(host.drawn, "view-files", "tooltip"), [["Files"]]);
    assert.deepEqual(calls(host.drawn, "view-sidebar-spaces", "tooltip"), [["Spaces"]]);
  });

  it("moves the selected mark when the shown view changes", () => {
    const state = hostState();
    const { host } = mountChrome({ header: true }, state);
    state.layout = { sidebarPx: 268, rail: { ...RAIL, shown: "changes" } };
    host.invalidate();
    host.settle();
    assert.deepEqual(calls(host.drawn, "view-files", "bg"), []);
    assert.deepEqual(calls(host.drawn, "view-changes", "bg"), [[THEME.selected]]);
  });

  it("lights the rail's one view button and the workspace button, which carry the tooltips of their actions", () => {
    const state = hostState();
    state.layout = { sidebarPx: 44, rail: RAIL };
    const { host } = mountChrome({ header: true }, state);
    assert.deepEqual(lit(host.drawn, "view-files"), LIGHT);
    assert.deepEqual(lit(host.drawn, "workspace-switcher"), LIGHT);
    assert.deepEqual(calls(host.drawn, "workspace-switcher", "tooltip"), [["Switch workspace"]]);
    assert.deepEqual(calls(host.drawn, "view-files", "bg"), []);
  });

  it("lights the footer's rows and the brand row's buttons the same way", () => {
    const footer = mountChrome({ footer: true }).host;
    assert.deepEqual(lit(footer.drawn, "settings"), LIGHT);
    assert.deepEqual(lit(footer.drawn, "machine"), LIGHT);
    const brand = mountChrome({}).host;
    assert.deepEqual(lit(brand.drawn, "search"), LIGHT);
    assert.deepEqual(lit(brand.drawn, "sidebar-toggle"), LIGHT);
  });

  it("draws the footer's Add machine row dimmer than Settings", () => {
    const { host } = mountChrome({ footer: true });
    assert.deepEqual(calls(host.drawn, "settings", "text_color"), [[THEME.muted]]);
    assert.deepEqual(calls(host.drawn, "machine", "text_color"), [[THEME.dim]]);
  });
});
