// Test design: the context menu program, driven through its public entry (`#ui/menu/index.ts`) on the scripted host.
//
// | Case                    | Level                  | Scenario                                          | Asserts                                                       |
// | space items             | mounted, scripted host | remote space, local space, a core's, an unlisted  | Move to workspace… only for a space on an unnamed machine     |
// | separators              | mounted                | the space menu                                    | a rule above Close only                                       |
// | focus                   | mounted                | click Focus on this space                         | one command closes the menu and puts the space in focus        |
// | projects                | mounted                | the active workspace's spaces; click one           | only they, the one in focus checked; the click shows it       |
// | checkout                | mounted                | a folder read; main, linked, refused, unreachable | one look at git; worktree items follow its answer             |
// | group of the space      | mounted                | a worktree drawn in its main space's group        | Move to group… names the space the group is drawn on         |
// | move list               | mounted                | two workspaces, one assigned                      | icon, color and name per row; the current one checked         |
// | moving a space          | mounted                | click a workspace, Default, a group, No group     | the store change is asked for; the menu closes after it settles |
// | a failed write          | mounted                | the write answers an error                        | a toast with the title and the reason, then the close         |
// | new space               | mounted                | a core's workspace, one with no core              | settles the store; space.new or the workspace dialog; closes  |
// | new space from folder   | mounted                | a stored request                                  | the request counts up; the menu closes                        |
// | unplace                 | mounted                | a placed terminal; gone; the hc answers an error  | hc label asked; toast on failure; closes after it settles     |
// | commands and overlays   | mounted                | each item that runs a command or opens an overlay | one command closes the menu, then runs the command or opens the overlay |
// | keyboard                | mounted                | down, up, wrap, enter, escape                     | the selection moves and wraps; enter chooses; escape closes   |
// | store follow            | mounted                | the follower sends a store; the view closes       | the rows redraw; the follower stops                           |
// | shortcuts               | mounted                | global bindings                                   | the hint of a command, with and without an argument           |
// | reads                   | mounted                | each tab                                          | a tab asks the host only for what it draws                    |
// | focus                   | handles                | the loop's start                                  | a focus handle is made, focused and tracked by the root       |
// | theme                   | mounted                | the frame and the rows                            | tokens used; the list scrolls only for the move lists         |
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mountOnScriptedHost } from "@herdr-ade/view-program/testing";
import { THEME, noFailureExpected } from "../switcher/rig.ts";
import { byId, callArgs, click, hoverStyle, ids, texts, type ElementNode } from "../switcher/tree.ts";
import { core, groupedStore, grp, space, storeOf, term, workspace } from "../../kernel/fixtures.ts";
import { PROJECTS_MENU } from "#kernel/focus.ts";
import { OPEN_REQUEST_KEY } from "#ui/switcher/keys.ts";
import { FOLDER_SPACE_REQUEST_KEY } from "#kernel/new-space.ts";

const { menuProgram } = await import("#ui/menu/index.ts");

const HOMES = { userHome: "/users/me", appHome: "/users/me/.config/herdr-app", sharedHome: undefined };

type Props = { tab?: string; target?: Record<string, unknown> };
type Place = { folder: string; machine: string | null };

function hostState() {
  return {
    theme: THEME as Record<string, string>,
    activeId: "base" as unknown,
    spaces: [space("s1", "abby-stg")] as { id: string; name?: string; machine: string | null }[],
    terminals: [] as object[],
    shortcuts: [] as { action: string; keys: string }[],
    folderRequest: undefined as unknown,
    openRequest: undefined as unknown,
    place: undefined as Place | undefined,
    inTab: true,
    storeCache: core as unknown,
  };
}

/** Adapters that record each command and answer the ones a test scripts. */
function answeringAdapters(seen: unknown[], answers: Record<string, (command: never) => unknown>): never {
  return new Proxy(
    {},
    {
      get: (_target, type) => (command: never) => {
        seen.push(command);
        return answers[String(type)]?.(command);
      },
    },
  ) as never;
}

function mountMenu(
  props: Props,
  setup: (state: ReturnType<typeof hostState>) => void = () => {},
  answers: Record<string, (command: never) => unknown> = {},
) {
  const state = hostState();
  setup(state);
  const followed: { onStore: (store: unknown) => void }[] = [];
  const stopped: number[] = [];
  const asked = { terminals: 0, place: 0 };
  const program = menuProgram(
    {
      theme: () => state.theme,
      activeId: () => state.activeId,
      spaces: () => state.spaces,
      terminals: () => {
        asked.terminals += 1;
        return state.terminals;
      },
      inTab: () => state.inTab,
      shortcuts: () => state.shortcuts,
      folderRequest: () => state.folderRequest,
      openRequest: () => state.openRequest,
      placeOf: () => {
        asked.place += 1;
        return state.place;
      },
      storeCache: () => state.storeCache,
      homes: () => HOMES,
    } as never,
    ((_paths: unknown, _previous: unknown, onStore: (store: unknown) => void) => {
      followed.push({ onStore });
      return () => {
        stopped.push(followed.length);
      };
    }) as never,
  );
  const focus = { focus: () => {}, is_focused: () => true, release: () => true };
  const seen: unknown[] = [];
  const host = mountOnScriptedHost(
    { ...program, handles: () => ({ focus }) },
    { adapters: answeringAdapters(seen, answers), commandFailed: noFailureExpected },
    {},
    { role: "menu", overlay: "ov1", ...props },
  );
  host.settle();
  return { host, seen, state, followed, stopped, focus, asked, program };
}

const spaceMenu: Props = { tab: "space", target: { id: "s1" } };

/** What the menu drew for each item: its label, whether a rule sits above it, its icon, and its right-hand end. */
function rowsOf(tree: ElementNode | string) {
  const root = tree as ElementNode;
  return root.children.map((wrapper) => {
    const parts = (wrapper as ElementNode).children as ElementNode[];
    const [icon, label, trailing] = (parts.at(-1) as ElementNode).children as ElementNode[];
    return {
      label: texts(label!).join(""),
      ruled: parts.length === 2,
      icon: icon!.args?.[0],
      iconColor: callArgs(icon, "text_color")?.[0],
      checked: trailing!.tag === "svg",
      hint: trailing!.tag === "svg" ? undefined : texts(trailing!).join(""),
    };
  });
}

const labelsOf = (tree: ElementNode | string) => rowsOf(tree).map((row) => row.label);

const rowOf = (host: ReturnType<typeof mountMenu>["host"], label: string) =>
  byId(host.drawn!, `mi-${labelsOf(host.drawn!).indexOf(label)}`);

/** Presses a key as the host does: the handler on the menu's root gets the event. */
function press(host: ReturnType<typeof mountMenu>["host"], key: string) {
  const handler = callArgs(host.drawn!, "on_key_down")?.[0] as (event: object, cx: object) => void;
  handler({ key, keystroke: key }, {});
  host.settle();
}

const closeOv1 = { type: "closeOverlay", id: "ov1" };

/** The one command that closes the menu's overlay and then does `action`, in one step of the host. */
const closeThen = (action: object) => ({ type: "closeThen", id: "ov1", action });

/** The command that opens the list of groups to move the space to. */
const groupMovePopup = (id: string) => ({
  type: "openOverlay",
  spec: {
    mod: "workspaces",
    kind: "popup",
    width: 220,
    height: 300,
    props: { role: "menu", tab: "group-move", target: { id } },
  },
});

/** A space menu whose space is in a folder, with git answering as given. */
const checkedWith = (answer: unknown) =>
  mountMenu(
    spaceMenu,
    (state) => {
      state.place = { folder: "/work/app", machine: "abby-stg" };
    },
    { lookAtCheckout: () => ({ type: "checkoutLooked", answer }) },
  );

const moveSetup = (state: ReturnType<typeof hostState>) => {
  state.storeCache = storeOf([workspace("a", "Alpha"), { ...workspace("b", "Beta"), icon: "folder", color: "ansi4" }], {
    s1: "b",
  });
};

/** A "+" menu with the store and active workspace given, after a click on New space whose store settles at once. */
const newSpaceFrom = (activeId: unknown, store: unknown) => {
  const { host, seen } = mountMenu(
    { tab: "spaces-new" },
    (state) => {
      state.activeId = activeId;
      state.storeCache = store;
    },
    { settleStore: (command: { store: unknown }) => ({ type: "storeSettled", store: command.store }) },
  );
  click(rowOf(host, "New space"));
  host.settle();
  return { host, seen };
};

const placed = (state: ReturnType<typeof hostState>) => {
  state.terminals = [term("t4m", { "herdr.space": "sp1" })];
};

describe("the items of a space's menu", () => {
  it("offers Move to workspace… for a space on a machine no workspace names", () => {
    const { host } = mountMenu(spaceMenu);
    assert.deepEqual(labelsOf(host.drawn!), [
      "Focus on this space",
      "Open in new window",
      "Rename",
      "Move to workspace…",
      "Move to group…",
      "Close",
    ]);
  });

  it("leaves Move to workspace… out for a local space, a core's space, and a space Herdr does not list", () => {
    for (const listed of [[space("s1")], [space("s1", "base-digital")], []]) {
      const { host } = mountMenu(spaceMenu, (state) => {
        state.spaces = listed;
      });
      assert.deepEqual(labelsOf(host.drawn!), [
        "Focus on this space",
        "Open in new window",
        "Rename",
        "Move to group…",
        "Close",
      ]);
    }
  });

  it("puts a rule above Close and above no other item", () => {
    const { host } = mountMenu(spaceMenu);
    assert.deepEqual(
      rowsOf(host.drawn!).map((row) => row.ruled),
      [false, false, false, false, false, true],
    );
  });

  it("draws the icon of each command: the group icon for the moves, the pen for Rename, the cross for Close", () => {
    const { host } = mountMenu(spaceMenu);
    assert.deepEqual(
      rowsOf(host.drawn!).map((row) => row.icon),
      [
        "mods/workspaces/focus.svg",
        "mods/workspaces/window.svg",
        "mods/workspace-chrome/square-pen.svg",
        "mods/workspace-chrome/layers.svg",
        "mods/workspace-chrome/layers.svg",
        "mods/workspace-chrome/x.svg",
      ],
    );
  });

  it("names the space a worktree is drawn under when Move to group… is chosen, or the space itself when it is in no group", () => {
    const store = groupedStore([grp("g1", "Alpha", "base")], { main: "g1" });
    const asked = (target: Record<string, unknown>) => {
      const { host, seen } = mountMenu({ tab: "space", target }, (state) => {
        state.storeCache = store;
      });
      click(rowOf(host, "Move to group…"));
      host.settle();
      return seen;
    };
    assert.deepEqual(asked({ id: "wt", groupSpace: "main" }), [closeThen(groupMovePopup("main"))]);
    assert.deepEqual(asked({ id: "s1" }), [closeThen(groupMovePopup("s1"))]);
  });
});

describe("focusing on a space", () => {
  it("closes the menu and puts the space in focus in one command", () => {
    const { host, seen } = mountMenu(spaceMenu);
    click(rowOf(host, "Focus on this space"));
    host.settle();
    assert.deepEqual(seen, [closeThen({ type: "focusSpace", space: "s1" })]);
  });

  it("leaves the header the request for a window of the space's own, then closes", () => {
    const { host, seen } = mountMenu(spaceMenu, (state) => {
      state.activeId = "base";
      state.openRequest = { id: "base", seq: 2 };
    });
    click(rowOf(host, "Open in new window"));
    host.settle();
    assert.deepEqual(seen, [
      { type: "setShared", key: OPEN_REQUEST_KEY, value: { id: "base", space: "s1", seq: 3 } },
      closeOv1,
    ]);
  });

  it("lists the active workspace's spaces by name with the shown one checked, and a click shows another", () => {
    const { host, seen } = mountMenu({ tab: PROJECTS_MENU, target: { id: "a" } }, (state) => {
      state.spaces = [
        { id: "a", name: "Alpha", machine: "base-digital" },
        { id: "local", name: "Local", machine: null },
        { id: "b", name: "Beta", machine: "base-digital" },
      ];
    });
    assert.deepEqual(labelsOf(host.drawn!), ["Alpha", "Beta"]);
    assert.ok(callArgs(host.drawn!, "overflow_y_scroll"), "the list scrolls when it outgrows the popup");
    assert.deepEqual(
      rowsOf(host.drawn!).map((row) => row.checked),
      [true, false],
    );
    click(rowOf(host, "Beta"));
    host.settle();
    assert.deepEqual(seen, [closeThen({ type: "run", name: "space.select", args: { id: "b" } })]);
  });
});

describe("the checkout of a space", () => {
  it("looks once at the folder the space is in, on the space's machine", async () => {
    const { host, seen, state } = checkedWith({ kind: "refused" });
    await host.idle();
    state.place = { folder: "/elsewhere", machine: "abby-stg" };
    host.invalidate();
    await host.idle();
    assert.deepEqual(seen, [{ type: "lookAtCheckout", folder: "/work/app", on: "abby-stg" }]);
  });

  it("waits for a folder before it looks", async () => {
    const { host, seen, state } = mountMenu(spaceMenu);
    await host.idle();
    assert.deepEqual(seen, []);
    state.place = { folder: "/work/app", machine: null };
    host.invalidate();
    await host.idle();
    assert.deepEqual(seen, [{ type: "lookAtCheckout", folder: "/work/app", on: null }]);
  });

  it("offers New worktree and Open worktree for a repo's main checkout", async () => {
    const { host } = checkedWith({ kind: "read", top: "/work/app\n", common: "/work/app/.git\n" });
    await host.idle();
    assert.deepEqual(labelsOf(host.drawn!), [
      "Focus on this space",
      "Open in new window",
      "Rename",
      "Move to workspace…",
      "Move to group…",
      "New worktree",
      "Open worktree",
      "Close",
    ]);
  });

  it("also offers Remove worktree for a linked worktree", async () => {
    const { host } = checkedWith({ kind: "read", top: "/work/app-wt", common: "/work/app/.git" });
    await host.idle();
    assert.deepEqual(labelsOf(host.drawn!).slice(5, 8), ["New worktree", "Open worktree", "Remove worktree"]);
  });

  it("offers no worktree item when git refuses or cannot be reached", async () => {
    const mounts = [{ kind: "refused" }, { kind: "unreachable" }].map(checkedWith);
    await Promise.all(mounts.map(({ host }) => host.idle()));
    for (const { host } of mounts)
      assert.deepEqual(labelsOf(host.drawn!), [
        "Focus on this space",
        "Open in new window",
        "Rename",
        "Move to workspace…",
        "Move to group…",
        "Close",
      ]);
  });

  it("asks nothing of git for a menu that is not a space's", async () => {
    const { host, seen, asked } = mountMenu({ tab: "tab", target: { id: "t1", space: "s1" } });
    await host.idle();
    assert.deepEqual(seen, []);
    assert.equal(asked.place, 0);
  });

  it("opens the worktree dialog of the item chosen, sized for its action", async () => {
    const { host, seen } = checkedWith({ kind: "read", top: "/work/app-wt", common: "/work/app/.git" });
    await host.idle();
    seen.length = 0;
    for (const [label, action, width, height] of [
      ["New worktree", "new", 440, 260],
      ["Open worktree", "open", 560, 480],
      ["Remove worktree", "remove", 440, 260],
    ] as const) {
      click(rowOf(host, label));
      host.settle();
      assert.deepEqual(seen.splice(0), [
        closeThen({
          type: "openOverlay",
          spec: { mod: "worktree", kind: "dialog", width, height, props: { space: "s1", action } },
        }),
      ]);
    }
  });
});

describe("the list of workspaces to move a space to", () => {
  const moveMenu: Props = { tab: "workspace-move", target: { id: "s1" } };
  it("lists Default and each workspace, and checks the one the space is in", () => {
    const { host } = mountMenu(moveMenu, moveSetup);
    assert.deepEqual(
      rowsOf(host.drawn!).map((row) => [row.label, row.checked]),
      [
        ["Default", false],
        ["Alpha", false],
        ["Beta", true],
      ],
    );
  });

  it("checks Default for a space no workspace holds", () => {
    const { host } = mountMenu(moveMenu, (state) => {
      state.storeCache = storeOf([workspace("a", "Alpha")], { s1: "gone" });
    });
    assert.deepEqual(
      rowsOf(host.drawn!).map((row) => row.checked),
      [true, false],
    );
  });

  it("draws each workspace's icon in its color, the shipped icon or the layers icon, and Default muted", () => {
    const { host } = mountMenu(moveMenu, (state) => {
      state.storeCache = storeOf(
        [
          { ...workspace("a", "Alpha"), icon: "folder", color: "ansi4" },
          { ...workspace("b", "Beta"), icon: "no-such-icon", color: "accent" },
        ],
        {},
      );
    });
    const rows = rowsOf(host.drawn!);
    assert.deepEqual(
      rows.map((row) => [row.icon, row.iconColor]),
      [
        ["mods/workspaces/layers.svg", THEME.muted],
        ["mods/workspaces/folder.svg", "#5b8def"],
        ["mods/workspaces/layers.svg", THEME.accent],
      ],
    );
  });

  it("scrolls, and no other menu does", () => {
    assert.ok(callArgs(mountMenu(moveMenu, moveSetup).host.drawn!, "overflow_y_scroll"));
    assert.ok(callArgs(mountMenu({ tab: "group-move", target: { id: "s1" } }).host.drawn!, "overflow_y_scroll"));
    assert.equal(callArgs(mountMenu(spaceMenu).host.drawn!, "overflow_y_scroll"), undefined);
  });
});

describe("moving a space", () => {
  it("asks for the store change that assigns the space to the workspace, and closes only once it is written", async () => {
    const { host, seen } = mountMenu({ tab: "workspace-move", target: { id: "s1" } }, () => {}, {
      writeStore: (command: { title: string }) => ({ type: "storeWritten", title: command.title }),
    });
    click(rowOf(host, "BASE"));
    host.settle();
    assert.deepEqual(seen, [
      {
        type: "writeStore",
        change: { kind: "assign", space: "s1", workspace: "base" },
        title: "Could not move the space",
      },
    ]);
    await host.idle();
    assert.deepEqual(seen.slice(1), [closeOv1]);
  });

  it("assigns a space to no workspace when Default is chosen", async () => {
    const { host, seen } = mountMenu({ tab: "workspace-move", target: { id: "s1" } });
    click(rowOf(host, "Default"));
    host.settle();
    assert.deepEqual(seen, [
      {
        type: "writeStore",
        change: { kind: "assign", space: "s1", workspace: undefined },
        title: "Could not move the space",
      },
    ]);
  });

  it("asks for the group change with the active workspace and the spaces Herdr lists", () => {
    const store = groupedStore([grp("g1", "Alpha", "base")]);
    const { host, seen } = mountMenu({ tab: "group-move", target: { id: "s1" } }, (state) => {
      state.storeCache = store;
      state.spaces = [space("s1"), space("s2", "abby-stg")];
    });
    assert.deepEqual(labelsOf(host.drawn!), ["Alpha", "No group", "New group…"]);
    click(rowOf(host, "Alpha"));
    click(rowOf(host, "No group"));
    host.settle();
    const spaces = [space("s1"), space("s2", "abby-stg")];
    assert.deepEqual(seen, [
      {
        type: "writeStore",
        change: { kind: "group", space: "s1", group: "g1", active: "base", spaces },
        title: "Could not move the space",
      },
      {
        type: "writeStore",
        change: { kind: "group", space: "s1", group: undefined, active: "base", spaces },
        title: "Could not move the space",
      },
    ]);
  });

  it("asks for the group's deletion with its own title", () => {
    const { host, seen } = mountMenu({ tab: "group", target: { id: "g1" } });
    click(rowOf(host, "Delete"));
    host.settle();
    assert.deepEqual(seen, [
      { type: "writeStore", change: { kind: "deleteGroup", group: "g1" }, title: "Could not delete the group" },
    ]);
  });

  it("opens the dialog that names a new group, and the one that renames a group with its name", () => {
    const store = groupedStore([grp("g1", "Alpha", "base")]);
    const named = mountMenu({ tab: "group-move", target: { id: "s1" } }, (state) => {
      state.storeCache = store;
    });
    click(rowOf(named.host, "New group…"));
    named.host.settle();
    assert.deepEqual(named.seen, [
      closeThen({
        type: "openOverlay",
        spec: {
          mod: "workspaces",
          kind: "dialog",
          width: 380,
          height: 190,
          props: { role: "group-dialog", space: "s1" },
        },
      }),
    ]);
    const renamed = mountMenu({ tab: "group", target: { id: "g1" } }, (state) => {
      state.storeCache = store;
    });
    click(rowOf(renamed.host, "Rename"));
    renamed.host.settle();
    assert.deepEqual(renamed.seen, [
      closeThen({
        type: "openOverlay",
        spec: {
          mod: "workspaces",
          kind: "dialog",
          width: 380,
          height: 190,
          props: { role: "group-dialog", group: "g1", name: "Alpha" },
        },
      }),
    ]);
  });

  it("shows a refused or failed write as a toast with the move's title, then closes", async () => {
    const { host, seen } = mountMenu({ tab: "workspace-move", target: { id: "s1" } }, () => {}, {
      writeStore: (command: { title: string }) => ({ type: "storeWritten", title: command.title, error: "refused" }),
    });
    click(rowOf(host, "BASE"));
    host.settle();
    await host.idle();
    assert.deepEqual(seen.slice(1), [
      { type: "notifyError", title: "Could not move the space", body: "refused" },
      closeOv1,
    ]);
  });

  it("uses the group deletion's own title for its failure", async () => {
    const { host, seen } = mountMenu({ tab: "group", target: { id: "g1" } }, () => {}, {
      writeStore: (command: { title: string }) => ({ type: "storeWritten", title: command.title, error: "no" }),
    });
    click(rowOf(host, "Delete"));
    host.settle();
    await host.idle();
    assert.deepEqual(seen.slice(1), [
      { type: "notifyError", title: "Could not delete the group", body: "no" },
      closeOv1,
    ]);
  });
});

describe("a new space", () => {
  it("settles the store first, so the overlay is not closed with the read unfinished", async () => {
    const { host, seen } = newSpaceFrom("base", core);
    assert.deepEqual(seen, [{ type: "settleStore", store: core }]);
    await host.idle();
    assert.deepEqual(seen.slice(1), [closeThen({ type: "run", name: "space.new", args: { machine: "base-digital" } })]);
  });

  it("makes the space on the active workspace's core, or on none under Default", async () => {
    const { host, seen } = newSpaceFrom(undefined, core);
    await host.idle();
    assert.deepEqual(seen.slice(1), [closeThen({ type: "run", name: "space.new", args: {} })]);
  });

  it("opens the workspace's dialog when the active workspace names no core", async () => {
    const { host, seen } = newSpaceFrom("free", storeOf([workspace("free", "Free")]));
    await host.idle();
    assert.deepEqual(seen.slice(1), [
      closeThen({
        type: "openOverlay",
        spec: {
          mod: "workspaces",
          kind: "dialog",
          width: 420,
          height: 500,
          props: { role: "dialog", id: "free", name: "Free", icon: "layers", color: "accent" },
        },
      }),
    ]);
  });

  it("uses the store the settle gave, which is the file's when the follower had read none", async () => {
    const mounted = mountMenu(
      { tab: "spaces-new" },
      (state) => {
        state.storeCache = undefined;
      },
      { settleStore: () => ({ type: "storeSettled", store: core }) },
    );
    click(rowOf(mounted.host, "New space"));
    mounted.host.settle();
    await mounted.host.idle();
    assert.deepEqual(mounted.seen.slice(1), [
      closeThen({ type: "run", name: "space.new", args: { machine: "base-digital" } }),
    ]);
  });

  it("asks the Spaces block for the folder picker with the next request, then closes", () => {
    for (const [stored, next] of [
      [undefined, 1],
      [{ seq: 4 }, 5],
    ] as const) {
      const { host, seen } = mountMenu({ tab: "spaces-new" }, (state) => {
        state.folderRequest = stored;
      });
      assert.deepEqual(labelsOf(host.drawn!), ["New space", "New space from folder…"]);
      click(rowOf(host, "New space from folder…"));
      host.settle();
      assert.deepEqual(seen, [{ type: "setShared", key: FOLDER_SPACE_REQUEST_KEY, value: { seq: next } }, closeOv1]);
    }
  });

  it("draws the folder-plus icon for New space from folder…", () => {
    const { host } = mountMenu({ tab: "spaces-new" });
    assert.equal(rowsOf(host.drawn!)[1]?.icon, "mods/workspaces/folder-plus.svg");
  });
});

describe("removing a terminal from its space", () => {
  const paneMenu: Props = { tab: "pane", target: { pane: "p1", terminal: "t4m" } };
  it("asks for the removal of the terminal's space label, and once it settles closes and takes its pane away", async () => {
    const { host, seen } = mountMenu(paneMenu, placed, {
      unplaceTerminal: () => ({ type: "terminalUnplaced", terminal: "t4m" }),
    });
    click(rowOf(host, "Remove from space"));
    host.settle();
    assert.deepEqual(seen, [{ type: "unplaceTerminal", terminal: "t4m" }]);
    await host.idle();
    assert.deepEqual(seen.slice(1), [closeThen({ type: "run", name: "terminal.park", args: { terminal: "t4m" } })]);
  });

  it("shows the reason as a toast when hc fails, then closes", async () => {
    const { host, seen } = mountMenu(paneMenu, placed, {
      unplaceTerminal: () => ({ type: "terminalUnplaced", terminal: "t4m", error: "hc exited 2" }),
    });
    click(rowOf(host, "Remove from space"));
    host.settle();
    await host.idle();
    assert.deepEqual(seen.slice(1), [
      { type: "notifyError", title: "Could not remove the terminal from its space", body: "hc exited 2" },
      closeOv1,
    ]);
  });

  it("stops offering the removal once the host no longer lists the terminal as placed", () => {
    const { host, state } = mountMenu(paneMenu, placed);
    state.terminals = [term("t4m", { "herdr.space": "" })];
    host.invalidate();
    host.settle();
    assert.ok(!labelsOf(host.drawn!).includes("Remove from space"));
  });

  it("lists a placed terminal's pane items with Remove from space before Close pane, which has a rule above it", () => {
    const { host } = mountMenu(paneMenu, placed);
    assert.deepEqual(
      rowsOf(host.drawn!).map((row) => [row.label, row.ruled]),
      [
        ["Rename", false],
        ["Split right", false],
        ["Split down", false],
        ["Zoom", false],
        ["Send right-clicks to pane", false],
        ["Remove from space", false],
        ["Close pane", true],
      ],
    );
  });
});

describe("the menu of a terminal shown outside a tab", () => {
  it("offers no item that acts on a pane", () => {
    const { host } = mountMenu({ tab: "pane", target: { pane: "block", terminal: "t4m" } }, (state) => {
      placed(state);
      state.inTab = false;
    });
    assert.deepEqual(labelsOf(host.drawn!), ["Send right-clicks to pane", "Remove from space"]);
  });
});

describe("the items that run a command", () => {
  it("closes the menu and runs the command with its arguments in one command", () => {
    const { host, seen } = mountMenu(spaceMenu);
    click(rowOf(host, "Rename"));
    click(rowOf(host, "Close"));
    host.settle();
    assert.deepEqual(seen, [
      closeThen({ type: "run", name: "space.rename", args: { id: "s1" } }),
      closeThen({ type: "run", name: "space.close", args: { id: "s1" } }),
    ]);
  });

  it("opens the list of workspaces to move the space to", () => {
    const { host, seen } = mountMenu(spaceMenu);
    click(rowOf(host, "Move to workspace…"));
    host.settle();
    assert.deepEqual(seen, [
      closeThen({
        type: "openOverlay",
        spec: {
          mod: "workspaces",
          kind: "popup",
          width: 220,
          height: 300,
          props: { role: "menu", tab: "workspace-move", target: { id: "s1" } },
        },
      }),
    ]);
  });

  it("runs a global item such as a theme, a pane item and a tab item", () => {
    const global = mountMenu({});
    click(rowOf(global.host, "Theme: moss"));
    global.host.settle();
    assert.deepEqual(global.seen, [closeThen({ type: "run", name: "app.theme", args: { name: "moss" } })]);
    const tab = mountMenu({ tab: "tab", target: { id: "t1", space: "s1" } });
    click(rowOf(tab.host, "New tab"));
    tab.host.settle();
    assert.deepEqual(tab.seen, [closeThen({ type: "run", name: "tab.new", args: { space: "s1" } })]);
  });
});

describe("the keyboard", () => {
  it("moves the selection down and up, wrapping at both ends", () => {
    const { host } = mountMenu(spaceMenu);
    const selected = () =>
      ids(host.drawn!)
        .filter((id) => id.startsWith("mi-"))
        .findIndex((id) => callArgs(byId(host.drawn!, id), "bg")?.[0] === THEME.selected);
    assert.equal(selected(), 0);
    press(host, "down");
    assert.equal(selected(), 1);
    press(host, "up");
    press(host, "up");
    assert.equal(selected(), 5);
    press(host, "down");
    assert.equal(selected(), 0);
  });

  it("chooses the selected item on Enter", () => {
    const { host, seen } = mountMenu(spaceMenu);
    press(host, "down");
    press(host, "down");
    press(host, "down");
    press(host, "enter");
    assert.equal(seen.length, 1);
    const [chosen] = seen as { type: string; action: { spec: { props: { tab: string } } } }[];
    assert.equal(chosen?.type, "closeThen");
    assert.equal(chosen?.action.spec.props.tab, "workspace-move");
  });

  it("closes the menu on Escape and ignores any other key", () => {
    const { host, seen } = mountMenu(spaceMenu);
    press(host, "a");
    press(host, "tab");
    assert.deepEqual(seen, []);
    press(host, "escape");
    assert.deepEqual(seen, [closeOv1]);
  });

  it("chooses the item whose row was clicked, whatever the selection", () => {
    const { host, seen } = mountMenu(spaceMenu);
    press(host, "down");
    click(byId(host.drawn!, "mi-2"));
    host.settle();
    assert.deepEqual(seen, [closeThen({ type: "run", name: "space.rename", args: { id: "s1" } })]);
  });
});

describe("following the store", () => {
  it("redraws the items from each store the follower reads, and stops following on close", () => {
    const { host, followed, stopped } = mountMenu({ tab: "workspace-move", target: { id: "s1" } });
    assert.equal(followed.length, 1);
    followed[0]?.onStore(storeOf([workspace("z", "Zeta")], {}));
    host.settle();
    assert.deepEqual(labelsOf(host.drawn!), ["Default", "Zeta"]);
    host.close();
    assert.deepEqual(stopped, [1]);
  });

  it("draws the first frame from the shared copy of the store", () => {
    const { host } = mountMenu({ tab: "workspace-move", target: { id: "s1" } });
    assert.deepEqual(labelsOf(host.drawn!), ["Default", "BASE", "Planet Argon", "Loose"]);
  });
});

describe("what the menu reads from the host", () => {
  it("follows the active workspace for the items that depend on it", () => {
    const { host, state } = mountMenu({ tab: "spaces-new" });
    assert.deepEqual(labelsOf(host.drawn!), ["New space", "New space from folder…"]);
    state.activeId = "loose";
    host.invalidate();
    host.settle();
    assert.deepEqual(labelsOf(host.drawn!), ["New space"]);
  });

  it("follows the spaces Herdr lists for whether the space can move", () => {
    const { host, state } = mountMenu(spaceMenu);
    state.spaces = [space("s1")];
    host.invalidate();
    host.settle();
    assert.ok(!labelsOf(host.drawn!).includes("Move to workspace…"));
  });

  it("reads the terminals for a pane's menu only", () => {
    assert.equal(mountMenu({ tab: "pane", target: { pane: "p1", terminal: "t4m" } }).asked.terminals > 0, true);
    for (const props of [spaceMenu, { tab: "tab", target: { id: "t1" } }, {}]) {
      assert.equal(mountMenu(props).asked.terminals, 0);
    }
  });

  it("offers the parent's name to send a kept sub-agent back to", () => {
    const { host } = mountMenu({ tab: "pane", target: { pane: "p1", terminal: "t4m" } }, (state) => {
      state.terminals = [term("t4m", {}, { parent: "t1m" }), term("t1m", {}, { name: "Lead" })];
    });
    assert.ok(labelsOf(host.drawn!).includes("Send back to Lead"));
  });
});

describe("the shortcut hints", () => {
  it("shows the key bound to a command, and the one bound to it with its first argument", () => {
    const { host } = mountMenu({}, (state) => {
      state.shortcuts = [
        { action: "app.help", keys: "cmd-/" },
        { action: "app.theme:moss", keys: "cmd-m" },
      ];
    });
    const hints = new Map(rowsOf(host.drawn!).map((row) => [row.label, row.hint]));
    assert.equal(hints.get("Keybinds"), "cmd-/");
    assert.equal(hints.get("Theme: moss"), "cmd-m");
    assert.equal(hints.get("Theme: ink"), "");
    assert.equal(hints.get("New space"), "");
  });

  it("shows a check, not a hint, on the checked item", () => {
    const { host } = mountMenu({ tab: "group-move", target: { id: "s1" } });
    assert.deepEqual(
      rowsOf(host.drawn!).map((row) => row.checked),
      [true, false],
    );
  });
});

describe("the global menu's rules", () => {
  it("puts a rule above Keybinds and above the first theme", () => {
    const { host } = mountMenu({});
    assert.deepEqual(
      rowsOf(host.drawn!).map((row) => [row.label, row.ruled]),
      [
        ["New space", false],
        ["Keybinds", true],
        ["Theme: graphite", true],
        ["Theme: ink", false],
        ["Theme: moss", false],
        ["Theme: atom one dark", false],
      ],
    );
  });

  it("puts a rule above No group when groups come before it, and none when it is the first item", () => {
    const grouped = mountMenu({ tab: "group-move", target: { id: "s1" } }, (state) => {
      state.storeCache = groupedStore([grp("g1", "Alpha", "base")]);
    });
    assert.deepEqual(
      rowsOf(grouped.host.drawn!).map((row) => [row.label, row.ruled]),
      [
        ["Alpha", false],
        ["No group", true],
        ["New group…", false],
      ],
    );
    const bare = mountMenu({ tab: "group-move", target: { id: "s1" } });
    assert.deepEqual(
      rowsOf(bare.host.drawn!).map((row) => [row.label, row.ruled]),
      [
        ["No group", false],
        ["New group…", false],
      ],
    );
  });
});

describe("the menu drawn", () => {
  it("draws the frame and rows from the theme, and lights the selected row and the one under the pointer", () => {
    const { host } = mountMenu(spaceMenu);
    assert.deepEqual(callArgs(host.drawn!, "bg"), [THEME.popover]);
    assert.deepEqual(callArgs(host.drawn!, "text_size"), [12.8]);
    assert.deepEqual(callArgs(byId(host.drawn!, "mi-1"), "text_color"), [THEME.foreground]);
    assert.deepEqual(callArgs(byId(host.drawn!, "mi-0"), "bg"), [THEME.selected]);
    assert.equal(callArgs(byId(host.drawn!, "mi-1"), "bg"), undefined);
    assert.deepEqual(
      hoverStyle(byId(host.drawn!, "mi-1"))?.map((call) => [call.name, ...call.args]),
      [["bg", THEME.hover]],
    );
  });

  it("takes the colors of the theme the host reads", () => {
    const { host } = mountMenu(spaceMenu, (state) => {
      state.theme = { ...THEME, popover: "#123456" };
    });
    assert.deepEqual(callArgs(host.drawn!, "bg"), ["#123456"]);
  });
});

describe("the keyboard focus", () => {
  it("makes a focus handle, takes the keyboard with it, and tracks it on the menu's root", () => {
    const { program, host, focus } = mountMenu(spaceMenu);
    assert.equal(callArgs(host.drawn!, "track_focus")?.[0], focus);
    const calls: string[] = [];
    const made = { focus: () => calls.push("focus") };
    const handles = program.handles?.({ focus_handle: () => made } as never);
    assert.equal((handles as { focus: unknown }).focus, made);
    assert.deepEqual(calls, ["focus"]);
  });
});

describe("the overlay the menu closes", () => {
  it("is the one the host named in the props, so another overlay's id is never closed", () => {
    const { host, seen } = mountMenu({ ...spaceMenu, overlay: "ov7" });
    press(host, "escape");
    assert.deepEqual(seen, [{ type: "closeOverlay", id: "ov7" }]);
  });
});
