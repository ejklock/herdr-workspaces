// Test design: the menu role mounted whole, as the mod's entry mounts it: its readings read from a stand-in for Herdr that
// holds the host's state, its commands run through the real adapters and the host interpreter, and the scripted host draws
// and clicks. This covers the wiring the program tests leave out.
//
// | Case                | Scenario                                              | Asserts                                                       |
// | first frame         | the shared store, the active workspace, the spaces    | the items drawn from what the host holds                      |
// | checkout            | a space whose first terminal is in a folder           | git is asked in that folder, on the space's machine           |
// | place               | a space with no terminal folder                       | the folder the space was made in is used                      |
// | move a space        | click a workspace                                     | the store file is written with the assignment; the overlay closes after |
// | a failed write      | the store file cannot be read                         | a toast with the reason, then the close                       |
// | group move          | click a group                                         | the file holds the space in the group                         |
// | new space           | a store only the file holds                           | the file settles the store; space.new runs with its core      |
// | unplace             | a placed terminal; one that went; hc failing          | hc label; a toast for a failure; the close                    |
// | folder request      | New space from folder…                                | the shared request counts up; the overlay closes              |
// | shortcuts           | a global binding                                      | the hint is drawn                                             |
// | focus               | a space with a last file, and one with none           | the switch, the space, then the file; the close first         |
// | closed at once      | closing the overlay ends the view inside the call     | the action, the overlay or the new space still follows the close |
import { beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { ScriptedHost } from "@herdr-ade/view-program/testing";
import { byId, click, texts } from "../switcher/tree.ts";

register("./herdr-state-hooks.mjs", import.meta.url);
const stub = await import("./herdr-state-stub.ts");
const { default: Menu } = await import("#roles/menu.ts");
const { FOLDER_SPACE_REQUEST_KEY } = await import("#kernel/new-space.ts");
const { PROJECT_FOCUS_KEY } = await import("#kernel/focus.ts");

const STORE_FILE = "/users/me/.config/herdr-app/workspaces/workspaces.json";

const workspace = (id: string, name: string, machine?: string) => ({
  id,
  name,
  icon: "folder",
  color: "accent",
  ...(machine === undefined ? {} : { machine }),
});
const storeOf = (workspaces: object[], assign: Record<string, string> = {}) => ({ version: 1, workspaces, assign });
const hostSpace = (id: string, machine: string | null, folder: string, tabs: string[] = []) => ({
  id,
  name: id,
  folder,
  machine,
  active: false,
  status: null,
  tabs: tabs.map((tab) => ({ id: tab })),
});

const mountMenu = (props: object) => {
  const host = new ScriptedHost(
    Menu as ConstructorParameters<typeof ScriptedHost>[0],
    { role: "menu", overlay: "ov1", ...props },
    {},
    [],
  );
  host.settle();
  return host;
};

const called = (verb: string) => stub.calls.filter((call) => call.verb === verb).map((call) => call.args);

const labels = (host: ScriptedHost) =>
  (host.drawn as { children: object[] }).children.map((row) => texts(row as never)[0]);

const clickLabel = (host: ScriptedHost, label: string) => {
  click(byId(host.drawn!, `mi-${labels(host).indexOf(label)}`));
  host.settle();
};

const placed = () => {
  stub.state.terminals = [{ address: "t4m", state: "live", labels: { "herdr.space": "sp1" } }];
};

beforeEach(() => {
  stub.reset();
  stub.bindings.length = 0;
});

describe("the menu role's items", () => {
  it("draws the items of the space menu from the shared store, the active workspace and the spaces Herdr lists", () => {
    stub.state.shared["workspaces.store"] = storeOf([workspace("base", "BASE", "base-digital")]);
    stub.state.shared["workspaces.active"] = "base";
    stub.state.spaces = [hostSpace("abby/1", "abby-stg", "/home/abby")];
    const host = mountMenu({ tab: "space", target: { id: "abby/1" } });
    assert.deepEqual(labels(host), [
      "Focus on this space",
      "Open in new window",
      "Rename",
      "Move to workspace…",
      "Move to group…",
      "Close",
    ]);
  });

  it("shows the key the host binds to a command, as the platform writes it", () => {
    stub.state.platform = "macos";
    stub.bindings.push({ section: "global", keys: "cmd-/", action: "app.help" });
    stub.bindings.push({ section: "terminal", keys: "cmd-k", action: "app.help" });
    const host = mountMenu({});
    const keybinds = byId(host.drawn!, "mi-1");
    assert.deepEqual(texts(keybinds!), ["Keybinds", "⌘/"]);
  });

  it("looks at git in the folder of the space's first terminal, on the space's machine", async () => {
    stub.state.spaces = [hostSpace("abby/1", "abby-stg", "/made/here", ["tab1"])];
    stub.state.panes = [{ pane: "p1", terminal: "t1", tab: "tab1", cwd: "/now/here" }];
    stub.state.execAnswer = (_command, args) => ({
      code: 0,
      stdout: args.includes("--show-toplevel") ? "/now/here\n" : "/now/here/.git\n",
      stderr: "",
    });
    const host = mountMenu({ tab: "space", target: { id: "abby/1" } });
    await host.idle();
    const gitCalls = called("exec").filter((args) => args[0] === "git");
    assert.deepEqual(gitCalls, [
      ["git", ["rev-parse", "--show-toplevel"], { cwd: "/now/here", on: "abby-stg" }],
      ["git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], { cwd: "/now/here", on: "abby-stg" }],
    ]);
    assert.ok(labels(host).includes("New worktree"));
    assert.ok(!labels(host).includes("Remove worktree"));
  });

  it("falls back to the folder the space was made in, and finds a linked worktree there", async () => {
    stub.state.spaces = [hostSpace("s1", null, "/made/here", ["tab1"])];
    stub.state.panes = [{ pane: "p1", terminal: "t1", tab: "other", cwd: "/elsewhere" }];
    stub.state.execAnswer = (_command, args) => ({
      code: 0,
      stdout: args.includes("--show-toplevel") ? "/made/here-wt" : "/made/here/.git",
      stderr: "",
    });
    const host = mountMenu({ tab: "space", target: { id: "s1" } });
    await host.idle();
    assert.deepEqual(
      called("exec").find((args) => args[0] === "git"),
      ["git", ["rev-parse", "--show-toplevel"], { cwd: "/made/here", on: null }],
    );
    assert.ok(labels(host).includes("Remove worktree"));
  });

  it("offers no worktree item when git refuses the folder", async () => {
    stub.state.spaces = [hostSpace("s1", null, "/made/here")];
    stub.state.execAnswer = () => ({ code: 128, stdout: "", stderr: "not a repo" });
    const host = mountMenu({ tab: "space", target: { id: "s1" } });
    await host.idle();
    assert.ok(!labels(host).includes("New worktree"));
  });

  it("offers no worktree item when git cannot be started", async () => {
    stub.state.spaces = [hostSpace("s1", null, "/made/here")];
    stub.state.execAnswer = () => {
      throw new Error("no git");
    };
    const host = mountMenu({ tab: "space", target: { id: "s1" } });
    await host.idle();
    assert.ok(!labels(host).includes("New worktree"));
  });
});

describe("the menu role's store writes", () => {
  const moveProps = { tab: "workspace-move", target: { id: "abby/1" } };

  it("writes the assignment into the store file over the text read, then closes the overlay", async () => {
    const before = JSON.stringify(storeOf([workspace("base", "BASE")], {}));
    stub.state.files[STORE_FILE] = before;
    stub.state.shared["workspaces.store"] = storeOf([workspace("base", "BASE")]);
    const host = mountMenu(moveProps);
    await host.idle();
    clickLabel(host, "BASE");
    await host.idle();
    const [path, text, expected] = called("writeTextFile").at(-1) as [string, string, string];
    assert.equal(path, STORE_FILE);
    assert.equal(expected, before);
    assert.deepEqual(JSON.parse(text).assign, { "abby/1": "base" });
    assert.deepEqual(called("closeOverlay"), [["ov1"]]);
    assert.deepEqual(called("notify"), []);
  });

  it("assigns a space to Default by taking its entry out", async () => {
    stub.state.files[STORE_FILE] = JSON.stringify(storeOf([workspace("base", "BASE")], { "abby/1": "base" }));
    stub.state.shared["workspaces.store"] = storeOf([workspace("base", "BASE")], { "abby/1": "base" });
    const host = mountMenu(moveProps);
    await host.idle();
    clickLabel(host, "Default");
    await host.idle();
    const [, text] = called("writeTextFile").at(-1) as [string, string];
    assert.deepEqual(JSON.parse(text).assign, {});
  });

  it("shows the reason as a toast when the store file cannot be read, and closes after it", async () => {
    stub.state.files[STORE_FILE] = JSON.stringify(storeOf([workspace("base", "BASE")]));
    stub.state.shared["workspaces.store"] = storeOf([workspace("base", "BASE")]);
    const host = mountMenu(moveProps);
    await host.idle();
    stub.state.readFails = true;
    clickLabel(host, "BASE");
    await host.idle();
    assert.deepEqual(called("notify"), [
      [
        {
          title: "Could not move the space",
          body: "The workspaces file could not be read: cannot read",
          level: "error",
        },
      ],
    ]);
    assert.deepEqual(called("writeTextFile"), []);
    assert.deepEqual(called("closeOverlay"), [["ov1"]]);
  });

  it("puts a space in the group of the active workspace, with the spaces Herdr lists", async () => {
    const file = {
      ...storeOf([workspace("base", "BASE")], { "abby/1": "base" }),
      groups: [{ id: "g1", name: "Alpha", workspace: "base" }],
    };
    stub.state.files[STORE_FILE] = JSON.stringify(file);
    stub.state.shared["workspaces.store"] = file;
    stub.state.shared["workspaces.active"] = "base";
    stub.state.spaces = [hostSpace("abby/1", "abby-stg", "/h")];
    const host = mountMenu({ tab: "group-move", target: { id: "abby/1" } });
    await host.idle();
    clickLabel(host, "Alpha");
    await host.idle();
    const [, text] = called("writeTextFile").at(-1) as [string, string];
    assert.deepEqual(JSON.parse(text).grouped, { "abby/1": "g1" });
    assert.deepEqual(called("closeOverlay"), [["ov1"]]);
  });

  it("shows the store's reason as a toast when the group is gone from the file by the time of the click", async () => {
    const file = {
      ...storeOf([workspace("base", "BASE")], { "abby/1": "base" }),
      groups: [{ id: "g1", name: "Alpha", workspace: "base" }],
    };
    stub.state.files[STORE_FILE] = JSON.stringify(file);
    stub.state.shared["workspaces.store"] = file;
    stub.state.shared["workspaces.active"] = "base";
    stub.state.spaces = [hostSpace("abby/1", "abby-stg", "/h")];
    const host = mountMenu({ tab: "group-move", target: { id: "abby/1" } });
    await host.idle();
    stub.state.files[STORE_FILE] = JSON.stringify({ ...file, groups: [] });
    clickLabel(host, "Alpha");
    await host.idle();
    assert.deepEqual(called("notify"), [
      [{ title: "Could not move the space", body: "This group no longer exists.", level: "error" }],
    ]);
  });

  it("deletes a group from the store file", async () => {
    const file = {
      ...storeOf([workspace("base", "BASE")], {}),
      groups: [{ id: "g1", name: "Alpha", workspace: "base" }],
      grouped: { "abby/1": "g1" },
    };
    stub.state.files[STORE_FILE] = JSON.stringify(file);
    stub.state.shared["workspaces.store"] = file;
    const host = mountMenu({ tab: "group", target: { id: "g1" } });
    await host.idle();
    clickLabel(host, "Delete");
    await host.idle();
    const [, text] = called("writeTextFile").at(-1) as [string, string];
    assert.equal(JSON.parse(text).groups, undefined);
    assert.deepEqual(called("closeOverlay"), [["ov1"]]);
  });
});

describe("the menu role's new space", () => {
  it("makes the space on the active workspace's core from a store only the file holds, then closes", async () => {
    stub.state.files[STORE_FILE] = JSON.stringify(storeOf([workspace("base", "BASE", "base-digital")]));
    stub.state.shared["workspaces.active"] = "base";
    const host = mountMenu({ tab: "spaces-new" });
    clickLabel(host, "New space");
    await host.idle();
    assert.deepEqual(called("run"), [["space.new", { machine: "base-digital" }]]);
    assert.deepEqual(called("closeOverlay"), [["ov1"]]);
  });

  it("opens the workspace's dialog when the active workspace names no core", async () => {
    stub.state.shared["workspaces.store"] = storeOf([workspace("free", "Free")]);
    stub.state.shared["workspaces.active"] = "free";
    const host = mountMenu({ tab: "spaces-new" });
    clickLabel(host, "New space");
    await host.idle();
    assert.deepEqual(called("run"), []);
    assert.deepEqual(called("openOverlay"), [
      [
        {
          mod: "workspaces",
          kind: "dialog",
          width: 420,
          height: 500,
          props: { role: "dialog", id: "free", name: "Free", icon: "folder", color: "accent" },
        },
      ],
    ]);
  });

  it("leaves a request for the Spaces block to open the folder picker, counting up from the last one", async () => {
    stub.state.files[STORE_FILE] = JSON.stringify(storeOf([workspace("base", "BASE", "base-digital")]));
    stub.state.shared["workspaces.store"] = storeOf([workspace("base", "BASE", "base-digital")]);
    stub.state.shared["workspaces.active"] = "base";
    stub.state.shared[FOLDER_SPACE_REQUEST_KEY] = { seq: 6 };
    const host = mountMenu({ tab: "spaces-new" });
    clickLabel(host, "New space from folder…");
    await host.idle();
    assert.deepEqual(called("setShared"), [[FOLDER_SPACE_REQUEST_KEY, { seq: 7 }]]);
    assert.deepEqual(called("closeOverlay"), [["ov1"]]);
  });
});

describe("the menu role's terminal removal", () => {
  const paneProps = { tab: "pane", target: { pane: "p1", terminal: "t4m" } };
  it("clears the terminal's space label through hc, then closes and parks the terminal", async () => {
    placed();
    const host = mountMenu(paneProps);
    clickLabel(host, "Remove from space");
    await host.idle();
    assert.deepEqual(called("hc"), [[["label", "t4m", "herdr.space="]]]);
    assert.deepEqual(called("run"), [["terminal.park", { terminal: "t4m" }]]);
    assert.deepEqual(called("notify"), []);
    assert.deepEqual(called("closeOverlay"), [["ov1"]]);
  });

  it("shows hc's own message as a toast when it fails, and its exit code when it says nothing", async () => {
    placed();
    stub.state.hcAnswer = () => ({ code: 3, stdout: "", stderr: "  no such label \n" });
    const host = mountMenu(paneProps);
    clickLabel(host, "Remove from space");
    await host.idle();
    stub.state.hcAnswer = () => ({ code: 3, stdout: "", stderr: "" });
    const again = mountMenu(paneProps);
    clickLabel(again, "Remove from space");
    await again.idle();
    assert.deepEqual(
      called("notify").map(([notice]) => (notice as { body: string }).body),
      ["no such label", "hc exited 3"],
    );
    assert.deepEqual(called("run"), [], "a terminal that keeps its label keeps its pane");
  });

  it("shows the thrown message as a toast when hc cannot be started", async () => {
    placed();
    stub.state.hcAnswer = () => {
      throw new Error("hc missing");
    };
    const host = mountMenu(paneProps);
    clickLabel(host, "Remove from space");
    await host.idle();
    assert.deepEqual(called("notify"), [
      [{ title: "Could not remove the terminal from its space", body: "hc missing", level: "error" }],
    ]);
    assert.deepEqual(called("closeOverlay"), [["ov1"]]);
  });

  it("says the terminal is gone when the host stops listing it between the draw and the click", async () => {
    placed();
    const host = mountMenu(paneProps);
    stub.state.terminals = [];
    clickLabel(host, "Remove from space");
    await host.idle();
    assert.deepEqual(called("hc"), []);
    assert.deepEqual(called("notify"), [
      [{ title: "Could not remove the terminal from its space", body: "The terminal is gone.", level: "error" }],
    ]);
    assert.deepEqual(called("closeOverlay"), [["ov1"]]);
  });
});

describe("the menu role when closing the overlay closes the view at once", () => {
  /** Herdr closes the view inside `closeOverlay`, before the call returns. */
  const closingTheViewAtOnce = (host: ScriptedHost) => {
    stub.state.afterCloseOverlay = () => host.close();
  };

  /** The order in which the host was asked to close an overlay and to act. */
  const order = () =>
    stub.calls.map((call) => call.verb).filter((verb) => ["closeOverlay", "run", "openOverlay"].includes(verb));

  it("still runs the item's Herdr action, after the close", async () => {
    const host = mountMenu({ tab: "tab", target: { id: "t1", space: "s1" } });
    closingTheViewAtOnce(host);
    clickLabel(host, "Close");
    await host.idle();
    assert.deepEqual(called("run"), [["tab.close", { id: "t1" }]]);
    assert.deepEqual(order(), ["closeOverlay", "run"]);
  });

  it("still opens the overlay the item asks for, after the close", async () => {
    stub.state.spaces = [hostSpace("s1", null, "/made/here")];
    const host = mountMenu({ tab: "space", target: { id: "s1" } });
    closingTheViewAtOnce(host);
    clickLabel(host, "Move to group…");
    await host.idle();
    assert.equal(called("openOverlay").length, 1);
    assert.deepEqual(order(), ["closeOverlay", "openOverlay"]);
  });

  it("still makes the new space once the store is settled, after the close", async () => {
    stub.state.files[STORE_FILE] = JSON.stringify(storeOf([workspace("base", "BASE", "base-digital")]));
    stub.state.shared["workspaces.active"] = "base";
    const host = mountMenu({ tab: "spaces-new" });
    closingTheViewAtOnce(host);
    clickLabel(host, "New space");
    await host.idle();
    assert.deepEqual(called("run"), [["space.new", { machine: "base-digital" }]]);
    assert.deepEqual(order(), ["closeOverlay", "run"]);
  });
});

describe("the menu role's commands", () => {
  it("closes the overlay and runs the item's Herdr action", async () => {
    const host = mountMenu({ tab: "tab", target: { id: "t1", space: "s1" } });
    clickLabel(host, "Close");
    await host.idle();
    assert.deepEqual(called("closeOverlay"), [["ov1"]]);
    assert.deepEqual(called("run"), [["tab.close", { id: "t1" }]]);
  });

  it("stops following the store file when the overlay closes", async () => {
    const host = mountMenu({});
    await host.idle();
    host.close();
    assert.equal(stub.state.watchers[0]?.cancelled, true);
  });
});

describe("Focus on this space through the real adapters", () => {
  const done = () =>
    stub.calls
      .filter((call) => ["closeOverlay", "setShared", "run"].includes(call.verb))
      .map((call) => [call.verb, ...call.args]);
  const entered = [
    ["closeOverlay", "ov1"],
    ["setShared", PROJECT_FOCUS_KEY, true],
    ["run", "space.select", { id: "sp1" }],
  ];

  it("closes the menu, turns the switch on, shows the space, then opens the file last open in it", () => {
    stub.state.spaces = [hostSpace("sp1", null, "/work", ["t1"])];
    stub.state.shared["editor.last-files"] = { sp1: { path: "/work/a.ts", on: null, pane: "gone" } };
    clickLabel(mountMenu({ tab: "space", target: { id: "sp1" } }), "Focus on this space");
    assert.deepEqual(done(), [
      ...entered,
      ["run", "tab.new", { name: "a.ts", space: "sp1", mod: "editor", props: { path: "/work/a.ts", on: null } }],
    ]);
  });

  it("only shows the space when it opened no file, and does nothing for a space Herdr no longer lists", () => {
    stub.state.spaces = [hostSpace("sp1", null, "/work", ["t1"])];
    clickLabel(mountMenu({ tab: "space", target: { id: "sp1" } }), "Focus on this space");
    assert.deepEqual(done(), entered);
    stub.calls.length = 0;
    clickLabel(mountMenu({ tab: "space", target: { id: "sp9" } }), "Focus on this space");
    assert.deepEqual(done(), [["closeOverlay", "ov1"]]);
  });
});
