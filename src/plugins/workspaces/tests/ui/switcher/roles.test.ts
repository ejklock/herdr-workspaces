// Test design: the three roles mounted whole, as the mod's entry mounts them: the role's readings read from a stand-in for
// Herdr that holds the host's state, its commands run through the real adapters and the host interpreter, and the scripted
// host draws and clicks. This covers the wiring the program tests leave out.
//
// | Case                       | Scenario                                                    | Asserts                                              |
// | header first frame         | the shared store and active workspace                       | the chip names the active workspace                  |
// | header follows the file    | the store file differs from the shared copy; it changes     | the chip follows the file; the shared copy refreshed |
// | header stops on close      | the view closes                                             | the folder watch is cancelled                        |
// | header view icons          | a click on a view of the rail                               | Herdr is asked to select that view of the stack      |
// | header panel list          | the tab bar's list still holds buttons                      | it is emptied in shared state                        |
// | header new window request  | a popup leaves a request after the header started           | the window open runs, here finding it already open   |
// | header new-space key       | the key comes with a core, under Default, with no core       | one space on the core; Edit when there is none       |
// | brand toggle               | a click on the sidebar toggle                               | width and flag kept, the sidebar resized to the rail |
// | footer                     | a click on Settings                                         | Herdr is asked for the settings                      |
// | status                     | agents, one blocked; a click on the shortcut                | the count; the palette is asked for                  |
// | a project's worktree       | two spaces at one repository, one blocked agent in the other | the look, the shared value, the count, no notice     |
// | switcher                   | a click on a workspace                                      | the active key is set and the popup's overlay closed |
import { beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { ScriptedHost } from "@herdr-ade/view-program/testing";
import { byId, click, ids, texts } from "./tree.ts";

register("./herdr-state-hooks.mjs", import.meta.url);
const stub = await import("./herdr-state-stub.ts");
const { default: Chrome } = await import("#roles/chrome.ts");
const { default: Status } = await import("#roles/status.ts");
const { default: Switcher } = await import("#roles/switcher.ts");

const { WINDOW_SPACE_KEY } = await import("#kernel/window.ts");
const { PROJECT_FOCUS_KEY } = await import("#kernel/focus.ts");
const { SPACE_REPOS_KEY } = await import("#kernel/project-spaces.ts");

const STORE_FILE = "/users/me/.config/herdr-app/workspaces/workspaces.json";

const LAYOUT = {
  id: "root",
  children: [
    { id: "sidebar", size: { px: 268 } },
    {
      id: "sidebar-views",
      active: "files",
      children: [{ id: "sidebar-spaces" }, { id: "files" }, { id: "changes" }],
    },
  ],
};

const workspace = (id: string, name: string) => ({ id, name, icon: "folder", color: "accent" });
const storeOf = (...workspaces: object[]) => ({ version: 1, workspaces, assign: {} });

const mountRole = (Role: unknown, props: object) => {
  const host = new ScriptedHost(Role as never, props, {}, []);
  host.settle();
  return host;
};

const called = (verb: string) => stub.calls.filter((call) => call.verb === verb).map((call) => call.args);

beforeEach(() => {
  stub.reset();
  stub.state.layout = LAYOUT;
});

describe("the chrome role's header", () => {
  it("draws the active workspace from the shared copy of the store on its first frame", () => {
    stub.state.shared["workspaces.store"] = storeOf(workspace("a", "Alpha"), workspace("b", "Beta"));
    stub.state.shared["workspaces.active"] = "b";
    const host = mountRole(Chrome, { header: true });
    assert.deepEqual(texts(host.drawn!), ["Beta"]);
    assert.deepEqual(ids(host.drawn!), ["workspace-switcher", "view-sidebar-spaces", "view-files", "view-changes"]);
  });

  it("follows the store file: draws what it holds, refreshes the shared copy, and reads again when the folder changes", async () => {
    stub.state.shared["workspaces.store"] = storeOf(workspace("b", "Beta"));
    stub.state.shared["workspaces.active"] = "b";
    stub.state.files[STORE_FILE] = JSON.stringify(storeOf(workspace("b", "Beta from the file")));
    const host = mountRole(Chrome, { header: true });
    await host.idle();
    assert.deepEqual(texts(host.drawn!), ["Beta from the file"]);
    assert.deepEqual(called("exec")[0], ["/bin/mkdir", ["-p", "/users/me/.config/herdr-app/workspaces"]]);
    assert.deepEqual(called("watchFolder"), [["/users/me/.config/herdr-app/workspaces"]]);
    assert.deepEqual(stub.state.shared["workspaces.store"], storeOf(workspace("b", "Beta from the file")));
    stub.state.files[STORE_FILE] = JSON.stringify(storeOf(workspace("b", "Beta again")));
    stub.folderChanged();
    await host.idle();
    assert.deepEqual(texts(host.drawn!), ["Beta again"]);
  });

  it("stops watching the folder when the view closes", async () => {
    const host = mountRole(Chrome, { header: true });
    await host.idle();
    assert.equal(stub.state.watchers.length, 1);
    host.close();
    assert.equal(stub.state.watchers[0]?.cancelled, true);
  });

  it("puts the space its window was opened for in focus once Herdr lists it, and never again", async () => {
    stub.state.shared[WINDOW_SPACE_KEY] = "sp4d";
    const asked = () => called("run").filter(([name]) => name === "space.select");
    const host = mountRole(Chrome, { header: true });
    await host.idle();
    assert.deepEqual(asked(), []);
    assert.equal(stub.state.shared[WINDOW_SPACE_KEY], "sp4d", "the ask waits for the space");
    stub.state.spaces = [{ id: "sp4d", name: "four", active: false, machine: null, tabs: [] }];
    for (let draws = 0; draws < 2; draws++) {
      host.invalidate();
      host.settle();
      await host.idle();
    }
    assert.deepEqual(asked(), [["space.select", { id: "sp4d" }]]);
    assert.equal(stub.state.shared[WINDOW_SPACE_KEY], null);
    assert.equal(stub.state.shared[PROJECT_FOCUS_KEY], true);
  });

  it("asks Herdr to select the view whose icon was clicked", async () => {
    const host = mountRole(Chrome, { header: true });
    click(byId(host.drawn!, "view-changes"));
    await host.idle();
    assert.deepEqual(called("run"), [["layout.select", { stack: "sidebar-views", child: "changes" }]]);
  });

  it("opens the workspace popup with the height of its rows", async () => {
    stub.state.shared["workspaces.store"] = storeOf(workspace("a", "Alpha"));
    const host = mountRole(Chrome, { header: true });
    click(byId(host.drawn!, "workspace-switcher"));
    await host.idle();
    assert.deepEqual(called("openOverlay"), [
      [{ mod: "workspaces", kind: "popup", width: 260, height: 147, props: { role: "switcher" } }],
    ]);
  });

  it("empties the tab bar's panel list in shared state", async () => {
    stub.state.shared["workspace.panels"] = ["files", "changes"];
    mountRole(Chrome, { header: true }).close();
    assert.deepEqual(stub.state.shared["workspace.panels"], []);
    assert.deepEqual(called("setShared"), [["workspace.panels", []]]);
  });

  it("runs the window open a popup asked for, and says the window is already open when its socket answers", async () => {
    stub.state.shared["workspaces.open-request"] = { id: "a", seq: 1 };
    const host = mountRole(Chrome, { header: true });
    await host.idle();
    assert.deepEqual(called("notify"), []);
    stub.state.shared["workspaces.open-request"] = { id: "a", seq: 2 };
    host.invalidate();
    await host.idle();
    assert.deepEqual(called("notify"), [
      [
        {
          title: "This workspace is already open",
          body: "Its window is running; switch to it from the Dock or Mission Control.",
          level: "info",
        },
      ],
    ]);
  });
});

describe("the new-space key, which the header takes with any view shown", () => {
  /** What Herdr was asked for once the key came, with the workspace active and only the store file to say where its core is. */
  const pressed = async (active: string | undefined, ...names: string[]) => {
    const acme = { ...workspace("acme", "Acme"), machine: "acme-core" };
    stub.state.files[STORE_FILE] = JSON.stringify(storeOf(acme, workspace("solo", "Solo")));
    if (active !== undefined) stub.state.shared["workspaces.active"] = active;
    stub.state.keyCommands = names;
    await mountRole(Chrome, { header: true }).idle();
  };

  it("makes one space on the active workspace's core, though the store was not read yet when the key came", async () => {
    await pressed("acme", "new-space");
    assert.deepEqual(called("run"), [["space.new", { machine: "acme-core" }]]);
  });

  it("makes a space on this computer's core under Default, one for each press", async () => {
    await pressed(undefined, "new-space", "something-else", "new-space");
    assert.deepEqual(called("run"), [
      ["space.new", {}],
      ["space.new", {}],
    ]);
  });

  it("opens Edit when the active workspace names no core", async () => {
    await pressed("solo", "new-space");
    assert.deepEqual(called("run"), []);
    const [[spec]] = called("openOverlay") as [[{ kind: string; props: { role: string; id: string } }]];
    assert.deepEqual([spec.kind, spec.props.role, spec.props.id], ["dialog", "dialog", "solo"]);
  });

  it("is left to the header by the footer and the brand row, so one press makes one space", async () => {
    stub.state.keyCommands = ["new-space"];
    await mountRole(Chrome, { footer: true }).idle();
    await mountRole(Chrome, {}).idle();
    assert.deepEqual(stub.state.keyCommands, ["new-space"]);
  });
});

describe("the chrome role's brand row and footer", () => {
  it("turns the sidebar into the rail from the toggle, keeping the width it had", async () => {
    const host = mountRole(Chrome, {});
    click(byId(host.drawn!, "sidebar-toggle"));
    await host.idle();
    assert.deepEqual(called("setShared"), [
      ["sidebar.width", 268],
      ["sidebar.collapsed", true],
    ]);
    assert.deepEqual(called("run"), [["layout.resize", { id: "sidebar", px: 44 }]]);
  });

  it("narrows to the 76 px rail that leaves room for the traffic lights on macOS", async () => {
    stub.state.platform = "macos";
    const host = mountRole(Chrome, {});
    click(byId(host.drawn!, "sidebar-toggle"));
    await host.idle();
    assert.deepEqual(called("run"), [["layout.resize", { id: "sidebar", px: 76 }]]);
  });

  it("treats 159 px as the rail, and 160 px and an unknown width as wide", async () => {
    const toggled = async (px: number | undefined) => {
      stub.reset();
      stub.state.layout = { ...LAYOUT, children: [{ id: "sidebar", size: { px } }] };
      const host = mountRole(Chrome, {});
      click(byId(host.drawn!, "sidebar-toggle"));
      await host.idle();
      return called("setShared").map(([key, value]) => [key, value]);
    };
    assert.deepEqual(await toggled(159), [["sidebar.collapsed", false]]);
    assert.deepEqual(await toggled(160), [
      ["sidebar.width", 160],
      ["sidebar.collapsed", true],
    ]);
    assert.deepEqual(await toggled(undefined), [
      ["sidebar.width", undefined],
      ["sidebar.collapsed", true],
    ]);
  });

  it("widens the rail back to the width it had, or to 268 px when none was kept", async () => {
    const widened = async (kept: unknown) => {
      stub.reset();
      stub.state.layout = { ...LAYOUT, children: [{ id: "sidebar", size: { px: 44 } }] };
      stub.state.shared["sidebar.width"] = kept;
      const host = mountRole(Chrome, {});
      click(byId(host.drawn!, "sidebar-toggle"));
      await host.idle();
      return called("run");
    };
    assert.deepEqual(await widened(300), [["layout.resize", { id: "sidebar", px: 300 }]]);
    assert.deepEqual(await widened(undefined), [["layout.resize", { id: "sidebar", px: 268 }]]);
  });

  it("opens the picker from the search button", async () => {
    const host = mountRole(Chrome, {});
    click(byId(host.drawn!, "search"));
    await host.idle();
    assert.deepEqual(called("run"), [["mod.open", { name: "picker" }]]);
  });

  it("opens Herdr's settings from the footer, which shows the dot once an update is staged", async () => {
    stub.state.updateReady = "1.2.3";
    const host = mountRole(Chrome, { footer: true });
    assert.deepEqual(texts(host.drawn!), ["Settings", "Add machine"]);
    click(byId(host.drawn!, "settings"));
    await host.idle();
    assert.deepEqual(called("run"), [["app.settings", undefined]]);
  });
});

describe("the status role", () => {
  it("counts the agents Herdr lists and the blocked ones, and opens the palette from the shortcut", async () => {
    stub.state.spaces = [{ id: "s1", name: "s1", active: true, machine: "abby", branch: "main", tabs: [] }];
    stub.state.agents = [
      { address: "t1", space: "s1", status: "working" },
      { address: "t2", space: "s1", status: "blocked" },
    ];
    const host = mountRole(Status, {});
    assert.deepEqual(
      texts(host.drawn!).toSorted(),
      ["2 agents", "abby", "main", "· 1 needs you", "Ctrl Shift P  commands"].toSorted(),
    );
    click(byId(host.drawn!, "palette"));
    await host.idle();
    assert.deepEqual(called("run"), [["app.palette", undefined]]);
  });
});

describe("a project in focus whose worktree is another space", () => {
  const space = (id: string, folder: string, active = false) => ({
    id,
    name: id,
    active,
    machine: null,
    branch: null,
    folder,
    tabs: [{ id: `tab-${id}`, index: 1, name: "1" }],
  });
  const agent = (address: string, status: string, at: string) => ({
    address,
    pane: `p-${address}`,
    space: at,
    space_name: at,
    tab: `tab-${at}`,
    status,
  });
  /** The looks at git; the header also makes the store's folder. */
  const gitLooks = () => called("exec").filter(([command]) => command === "git");
  const gitSays = (folders: Record<string, string>) => {
    stub.state.execAnswer = (_command, _args, options) => {
      const repo = folders[(options as { cwd: string }).cwd];
      return repo === undefined
        ? { code: 128, stdout: "", stderr: "fatal: not a git repository" }
        : { code: 0, stdout: `${repo}\n`, stderr: "" };
    };
  };

  beforeEach(() => {
    stub.state.shared[PROJECT_FOCUS_KEY] = true;
    stub.state.spaces = [space("app", "/w/app", true), space("fix", "/w/fix"), space("site", "/w/site")];
    stub.state.agents = [agent("t1", "working", "app"), agent("t2", "blocked", "fix"), agent("t3", "idle", "site")];
  });

  it("is found by the header, and then counted by the status bar and left out of the footer's notice", async () => {
    assert.ok(
      texts(mountRole(Chrome, { footer: true }).drawn!)
        .join(" ")
        .includes("fix"),
      "told of before it is known",
    );
    gitSays({ "/w/app": "/w/app/.git", "/w/fix": "/w/app/.git" });
    await mountRole(Chrome, { header: true }).idle();
    const looks = gitLooks();
    assert.deepEqual(looks[0], [
      "git",
      ["rev-parse", "--path-format=absolute", "--git-common-dir"],
      { cwd: "/w/app", on: null, timeout: 10_000 },
    ]);
    assert.equal(looks.length, 3);
    const repo = JSON.stringify([null, "/w/app/.git"]);
    assert.deepEqual(stub.state.shared[SPACE_REPOS_KEY], { app: repo, fix: repo });
    const status = texts(mountRole(Status, {}).drawn!);
    assert.ok(status.includes("2 agents here") && status.includes("· 1 needs you"), status.join(" | "));
    assert.ok(
      !texts(mountRole(Chrome, { footer: true }).drawn!)
        .join(" ")
        .includes("fix"),
    );
  });

  it("is not looked for out of focus", async () => {
    stub.state.shared[PROJECT_FOCUS_KEY] = null;
    await mountRole(Chrome, { header: true }).idle();
    assert.deepEqual(gitLooks(), []);
  });

  /** What is shared for the three spaces after the header looked, over what an earlier run shared. */
  const sharedAfter = async (answer: () => { code: number; stdout: string; stderr: string }) => {
    stub.state.shared[SPACE_REPOS_KEY] = { app: "old", fix: "old", site: "old" };
    stub.state.panes = ["app", "fix", "site"].map((id) => ({ pane: `p-${id}`, tab: `tab-${id}`, cwd: `/w/${id}` }));
    stub.state.execAnswer = answer;
    await mountRole(Chrome, { header: true }).idle();
    assert.equal(gitLooks().length, 3);
    return stub.state.shared[SPACE_REPOS_KEY];
  };

  it("keeps what was known when git cannot start or cannot tell", async () => {
    const old = { app: "old", fix: "old", site: "old" };
    const cannotStart = () => {
      throw new Error("not installed");
    };
    assert.deepEqual(await sharedAfter(cannotStart), old);
    stub.reset();
    stub.state.layout = LAYOUT;
    stub.state.shared[PROJECT_FOCUS_KEY] = true;
    stub.state.spaces = [space("app", "/w/app", true), space("fix", "/w/fix"), space("site", "/w/site")];
    stub.state.agents = [agent("t2", "blocked", "fix"), agent("t3", "idle", "site")];
    const unsafe = () => ({ code: 128, stdout: "", stderr: "fatal: detected dubious ownership in repository" });
    assert.deepEqual(await sharedAfter(unsafe), old);
  });

  it("names no repository for a folder in none", async () => {
    const none = () => ({ code: 128, stdout: "", stderr: "fatal: not a git repository" });
    assert.deepEqual(await sharedAfter(none), {});
  });

  it("is told for an agent shown as a chat by the folder its terminal works in", async () => {
    stub.state.shared["chat.panes"] = [["p-t2", "t2"]];
    stub.state.panes = [{ pane: "p-t2", tab: "tab-fix", mod: "chat-view" }];
    stub.state.agents = [agent("t1", "working", "app")];
    stub.state.hcAnswer = ([, address]) => ({
      code: 0,
      stdout: JSON.stringify({ address, cwd: "/tmp", foreground: { cwd: "/w/tree" } }),
      stderr: "",
    });
    gitSays({ "/w/app": "/w/app/.git", "/w/tree": "/w/app/.git" });
    await mountRole(Chrome, { header: true }).idle();
    const repo = JSON.stringify([null, "/w/app/.git"]);
    assert.deepEqual(stub.state.shared[SPACE_REPOS_KEY], { app: repo, fix: repo });
    assert.deepEqual(called("hc"), [[["get", "t2", "--json"]]]);
  });

  it("keeps what was known of a chat when the core does not say its folder", async () => {
    const answers = [
      { code: 1, stdout: "", stderr: "no such terminal" },
      { code: 0, stdout: "not JSON", stderr: "" },
      { code: 0, stdout: '{"cwd":"/tmp","foreground":null}', stderr: "" },
    ];
    for (const answer of answers) {
      stub.state.shared["chat.panes"] = [["p-t2", "t2"]];
      stub.state.shared[SPACE_REPOS_KEY] = { fix: "old" };
      stub.state.panes = [{ pane: "p-t2", tab: "tab-fix", mod: "chat-view" }];
      stub.state.agents = [];
      stub.state.hcAnswer = () => answer;
      gitSays({ "/w/app": "/w/app/.git" });
      await mountRole(Chrome, { header: true }).idle();
      const repo = JSON.stringify([null, "/w/app/.git"]);
      assert.deepEqual(stub.state.shared[SPACE_REPOS_KEY], { app: repo, fix: "old" });
    }
  });

  it("does not take one short answer of an old git for one repository", async () => {
    const old = () => ({ code: 0, stdout: "--path-format=absolute\n.git\n", stderr: "" });
    assert.deepEqual(await sharedAfter(old), {});
  });
});

describe("the switcher role", () => {
  it("sets the clicked workspace active and closes its own overlay", async () => {
    stub.state.shared["workspaces.store"] = storeOf(workspace("a", "Alpha"), workspace("b", "Beta"));
    const host = mountRole(Switcher, { role: "switcher", overlay: "ov9" });
    assert.deepEqual(texts(host.drawn!).slice(0, 3), ["Default", "Alpha", "Beta"]);
    click(byId(host.drawn!, "ws-b"));
    await host.idle();
    assert.equal(stub.state.shared["workspaces.active"], "b");
    assert.deepEqual(called("closeOverlay"), [["ov9"]]);
  });
});
