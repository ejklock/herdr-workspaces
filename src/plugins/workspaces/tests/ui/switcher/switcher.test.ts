// Test design: the workspace switcher popup program, driven through its public entry (`#ui/switcher/index.ts`).
// The old switcher has no filter field and no cancel control (Esc closes a popup in the host), so none is tested.
//
// | Case                        | Level                  | Scenario                                       | Asserts                                              |
// | rows                        | mounted, scripted host | no workspace, two workspaces                   | Default, each workspace with its edit, New, Window   |
// | check mark                  | mounted                | Default, a workspace, an id the store lost     | the check shows on one row only                      |
// | choose a workspace          | mounted                | click a row, click Default                     | the active key is set (null for Default); popup closes|
// | edit a workspace            | mounted                | click its edit control; click New workspace    | the press stops; the dialog opens; the popup closes  |
// | open in a new window        | mounted                | Default, a workspace, a request stored already | a request with the next seq; the popup closes        |
// | the store                   | mounted                | a shared copy; the file follower sends a store | rows follow the store; the follower stops on close   |
// | draws from the theme        | mounted                | the popup's frame and its rows                 | tokens used                                          |
// | hover                       | mounted                | each row, the edit control, an action row      | what the pointer over it lights, from the theme      |
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mountOnScriptedHost } from "@herdr-ade/view-program/testing";
import { THEME, noFailureExpected, recordingAdapters } from "./rig.ts";
import { byId, callArgs, click, clickContext, hoverStyle, ids, texts } from "./tree.ts";

const { switcherProgram } = await import("#ui/switcher/index.ts");

const workspace = (id: string, name: string, color = "ansi2") => ({ id, name, icon: "folder", color });
const storeOf = (...workspaces: object[]) => ({ version: 1, workspaces, assign: {} });
const HOMES = { userHome: "/users/me", appHome: "/users/me/.config/herdr-app", sharedHome: undefined };

function mountSwitcher(setup: (state: ReturnType<typeof hostState>) => void = () => {}) {
  const state = hostState();
  setup(state);
  const followed: { onStore: (store: unknown) => void }[] = [];
  const stopped: number[] = [];
  const program = switcherProgram(
    {
      theme: () => state.theme,
      activeId: () => state.activeId,
      openRequest: () => state.openRequest,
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
  const seen: unknown[] = [];
  const host = mountOnScriptedHost(
    program,
    { adapters: recordingAdapters(seen), commandFailed: noFailureExpected },
    {},
    { role: "switcher", overlay: "ov1" },
  );
  host.settle();
  return { host, seen, state, followed, stopped };
}

function hostState() {
  return {
    theme: THEME as Record<string, string>,
    activeId: undefined as unknown,
    openRequest: undefined as unknown,
    storeCache: storeOf(workspace("a", "Alpha"), workspace("b", "Beta", "ansi4")) as unknown,
  };
}

/** The opacity the row's check mark was drawn with: its third child, after the icon and the name. */
function checkOpacity(tree: Parameters<typeof byId>[0], rowId: string) {
  const row = byId(tree, rowId)!;
  const check = typeof row === "string" ? undefined : row.children[2];
  return callArgs(check, "opacity");
}

describe("the switcher's rows", () => {
  it("lists Default, each workspace with its edit control, then New workspace and Open in new window", () => {
    const { host } = mountSwitcher();
    assert.deepEqual(ids(host.drawn!), [
      "switcher",
      "ws-all",
      "ws-a",
      "ws-edit-a",
      "ws-b",
      "ws-edit-b",
      "ws-new",
      "ws-window",
    ]);
    assert.deepEqual(texts(host.drawn!), ["Default", "Alpha", "Beta", "New workspace…", "Open in new window"]);
  });

  it("lists only the actions when the store holds no workspace", () => {
    const { host } = mountSwitcher((state) => {
      state.storeCache = undefined;
    });
    assert.deepEqual(ids(host.drawn!), ["switcher", "ws-all", "ws-new", "ws-window"]);
  });

  it("checks Default when no workspace is active, and an id the store lost counts as none", () => {
    for (const active of [undefined, null, "gone"]) {
      const { host } = mountSwitcher((state) => {
        state.activeId = active;
      });
      assert.deepEqual(checkOpacity(host.drawn!, "ws-all"), [1]);
      assert.deepEqual(checkOpacity(host.drawn!, "ws-a"), [0]);
    }
  });

  it("checks the active workspace and no other row", () => {
    const { host } = mountSwitcher((state) => {
      state.activeId = "b";
    });
    assert.deepEqual(
      ["ws-all", "ws-a", "ws-b"].map((id) => checkOpacity(host.drawn!, id)),
      [[0], [0], [1]],
    );
  });

  it("draws the popup and its rows from the theme", () => {
    const { host } = mountSwitcher();
    assert.deepEqual(callArgs(host.drawn!, "bg"), [THEME.popover]);
    assert.deepEqual(callArgs(host.drawn!, "text_size"), [12.8]);
    assert.deepEqual(callArgs(byId(host.drawn!, "ws-a"), "text_color"), [THEME.foreground]);
    assert.deepEqual(callArgs(byId(host.drawn!, "ws-edit-a"), "text_color"), [THEME.dim]);
    assert.deepEqual(callArgs(byId(host.drawn!, "ws-window"), "tooltip"), [
      "Open this workspace in a new Herdr window",
    ]);
  });

  it("draws a workspace's icon in the strong hue of a named color, or the theme's color", () => {
    const { host } = mountSwitcher((state) => {
      state.storeCache = storeOf(workspace("a", "Alpha", "ansi4"), workspace("b", "Beta", "accent"));
    });
    const iconOf = (id: string) => {
      const row = byId(host.drawn!, id)!;
      return callArgs(typeof row === "string" ? undefined : row.children[0], "text_color");
    };
    assert.deepEqual(iconOf("ws-a"), ["#5b8def"]);
    assert.deepEqual(iconOf("ws-b"), [THEME.accent]);
    assert.deepEqual(iconOf("ws-all"), [THEME.muted]);
  });
});

describe("what the pointer over the switcher lights", () => {
  const lit = (id: string, tree: Parameters<typeof byId>[0]) =>
    hoverStyle(byId(tree, id))?.map((call) => [call.name, ...call.args]);

  it("gives a workspace row, Default and each action the hover background and nothing else", () => {
    const { host } = mountSwitcher();
    for (const id of ["ws-all", "ws-a", "ws-b", "ws-new", "ws-window"]) {
      assert.deepEqual(lit(id, host.drawn!), [["bg", THEME.hover]], id);
    }
  });

  it("gives the edit control the selected background and the foreground text", () => {
    const { host } = mountSwitcher();
    assert.deepEqual(lit("ws-edit-a", host.drawn!), [
      ["bg", THEME.selected],
      ["text_color", THEME.foreground],
    ]);
  });

  it("takes the colours of the theme the host reads, not fixed ones", () => {
    const { host } = mountSwitcher((state) => {
      state.theme = { ...THEME, hover: "#abcdef", selected: "#fedcba" };
    });
    assert.deepEqual(lit("ws-a", host.drawn!), [["bg", "#abcdef"]]);
    assert.deepEqual(lit("ws-edit-a", host.drawn!)?.[0], ["bg", "#fedcba"]);
  });
});

describe("choosing in the switcher", () => {
  it("sets the clicked workspace active for this window and closes the popup", () => {
    const { host, seen } = mountSwitcher();
    click(byId(host.drawn!, "ws-b"));
    host.settle();
    assert.deepEqual(seen, [
      { type: "setShared", key: "workspaces.active", value: "b" },
      { type: "closeOverlay", id: "ov1" },
    ]);
  });

  it("clears the active workspace when Default is clicked", () => {
    const { host, seen } = mountSwitcher((state) => {
      state.activeId = "a";
    });
    click(byId(host.drawn!, "ws-all"));
    host.settle();
    assert.deepEqual(seen, [
      { type: "setShared", key: "workspaces.active", value: null },
      { type: "closeOverlay", id: "ov1" },
    ]);
  });

  it("opens the dialog for the workspace whose edit control was clicked, then closes the popup", () => {
    const { host, seen } = mountSwitcher();
    const { cx, seen: pressed } = clickContext();
    click(byId(host.drawn!, "ws-edit-b"), cx);
    host.settle();
    assert.equal(pressed.stops, 1, "the click does not also choose the row");
    assert.deepEqual(seen, [
      {
        type: "openOverlay",
        spec: {
          mod: "workspaces",
          kind: "dialog",
          width: 420,
          height: 500,
          props: { role: "dialog", id: "b", name: "Beta", icon: "folder", color: "ansi4" },
        },
      },
      { type: "closeOverlay", id: "ov1" },
    ]);
  });

  it("opens an empty dialog for New workspace, then closes the popup", () => {
    const { host, seen } = mountSwitcher();
    click(byId(host.drawn!, "ws-new"));
    host.settle();
    assert.deepEqual(seen, [
      {
        type: "openOverlay",
        spec: { mod: "workspaces", kind: "dialog", width: 420, height: 500, props: { role: "dialog" } },
      },
      { type: "closeOverlay", id: "ov1" },
    ]);
  });
});

describe("opening the active workspace in a new window", () => {
  const requestAfter = (setup: Parameters<typeof mountSwitcher>[0]) => {
    const { host, seen } = mountSwitcher(setup);
    click(byId(host.drawn!, "ws-window"));
    host.settle();
    return seen;
  };

  it("asks the header for the first window request, naming the active workspace, and closes the popup", () => {
    assert.deepEqual(
      requestAfter((state) => {
        state.activeId = "a";
      }),
      [
        { type: "setShared", key: "workspaces.open-request", value: { id: "a", seq: 1 } },
        { type: "closeOverlay", id: "ov1" },
      ],
    );
  });

  it("counts up from the request stored, and names Default with null", () => {
    assert.deepEqual(
      requestAfter((state) => {
        state.openRequest = { id: "a", seq: 4 };
      }),
      [
        { type: "setShared", key: "workspaces.open-request", value: { id: null, seq: 5 } },
        { type: "closeOverlay", id: "ov1" },
      ],
    );
  });
});

describe("the switcher's store", () => {
  it("draws the rows of the store the file follower sends, and stops following on close", () => {
    const { host, followed, stopped } = mountSwitcher();
    assert.equal(followed.length, 1);
    followed[0]?.onStore(storeOf(workspace("z", "Zeta")));
    host.settle();
    assert.deepEqual(texts(host.drawn!), ["Default", "Zeta", "New workspace…", "Open in new window"]);
    host.close();
    assert.deepEqual(stopped, [1]);
  });
});
