// Test design: the spaces role mounted whole, as the mod's entry mounts it: its reads come from a stand-in for Herdr that
// holds the host's state, its commands run through the real adapters, and the scripted host draws and clicks.
//
// | Case                     | Scenario                                                  | Asserts                                              |
// | lists the spaces         | Herdr lists two spaces, git answers no repo               | a card for each; git was asked in each folder        |
// | follows the store file   | the file names the workspace; it changes; the view closes | the row for its core follows; no read after close    |
// | the shared copy          | the shared store is set; the file is not read yet         | the first frame draws it                             |
// | selects a space          | a click on a space of the narrow rail                     | Herdr is asked to select it                          |
// | the saved folds          | a group header is released                                | the fold is kept in the copy's storage               |
import { afterEach, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { ScriptedHost, findNode, type ElementNode } from "@herdr-ade/view-program/testing";

register("../switcher/herdr-state-hooks.mjs", import.meta.url);
const stub = await import("../switcher/herdr-state-stub.ts");

const saved: Record<string, string> = {};
Object.assign(globalThis, {
  localStorage: {
    getItem: (key: string) => saved[key] ?? null,
    setItem: (key: string, value: string) => {
      saved[key] = value;
    },
  },
});

const { default: Spaces } = await import("#roles/spaces.ts");

const STORE_FILE = "/users/me/.config/herdr-app/workspaces/workspaces.json";
const NO_REPO = { code: 128, stdout: "", stderr: "fatal: not a git repository" };

const space = (id: string, name: string, extra: object = {}) => ({
  id,
  name,
  machine: null,
  folder: `/work/${id}`,
  active: false,
  status: null,
  tabs: [{ id: `${id}-tab` }],
  ...extra,
});

const layoutOf = (px: number) => ({ id: "root", children: [{ id: "sidebar", size: { px } }] });

const idOf = (node: ElementNode): string | undefined =>
  node.calls.find((call) => call.name === "id")?.args[0] as string | undefined;

const drawn = (host: ScriptedHost): ElementNode => {
  assert.ok(host.drawn !== null && typeof host.drawn !== "string", "the role drew no element");
  return host.drawn;
};

const byId = (host: ScriptedHost, id: string) => findNode(drawn(host), (node) => idOf(node) === id);

const called = (verb: string) => stub.calls.filter((call) => call.verb === verb).map((call) => call.args);

function startRole(props: object = {}): ScriptedHost {
  const host = new ScriptedHost(Spaces as never, props, {}, []);
  host.settle();
  return host;
}

beforeEach(() => {
  stub.reset();
  stub.state.layout = layoutOf(268);
  stub.state.machines = [{ name: null, layout: "ready" }];
  stub.state.execAnswer = () => NO_REPO;
});

afterEach(() => {
  for (const key of Object.keys(saved)) delete saved[key];
});

describe("the spaces role in the sidebar", () => {
  it("draws a card for each space Herdr lists, and asks git in the folder of each", async () => {
    stub.state.spaces = [space("s1", "Alpha"), space("s2", "Beta")];
    const host = startRole();
    assert.ok(byId(host, "space-s1"));
    assert.ok(byId(host, "space-s2"));
    host.advance(250);
    await host.idle();
    assert.deepEqual(
      called("exec")
        .filter((args) => (args[1] as string[]).includes("status"))
        .map((args) => (args[2] as { cwd: string }).cwd),
      ["/work/s1", "/work/s2"],
    );
  });

  it("asks for the machine list every 15 seconds only while the sidebar shows the spaces", async () => {
    const lists = () => called("hc").length;
    const views = (active: string) => ({
      id: "root",
      children: [
        { id: "sidebar", size: { px: 268 }, children: [{ id: "sidebar-views", active, children: [{ id: "search" }] }] },
      ],
    });
    stub.state.layout = views("sidebar-spaces");
    const host = startRole();
    await host.idle();
    host.advance(15_000);
    await host.idle();
    assert.equal(lists(), 2);
    for (const other of ["files", "changes", "search"]) {
      stub.state.layout = views(other);
      host.advance(15_000);
      await host.idle();
    }
    assert.equal(lists(), 2);
  });

  it("draws the row that asks for a core once the store file names a workspace with none, and follows the file after it", async () => {
    stub.state.shared["workspaces.active"] = "solo";
    const solo = (name: string) =>
      JSON.stringify({
        version: 1,
        workspaces: [{ id: "solo", name, icon: "layers", color: "ansi6" }],
        assign: {},
      });
    stub.state.files[STORE_FILE] = solo("Solo");
    const host = startRole();
    assert.equal(byId(host, "workspace-choose-core"), undefined, "the file is not read yet");
    await host.idle();
    assert.ok(byId(host, "workspace-choose-core"));
    stub.state.files[STORE_FILE] = JSON.stringify({ version: 1, workspaces: [], assign: {} });
    stub.folderChanged();
    await host.idle();
    assert.equal(byId(host, "workspace-choose-core"), undefined, "the file's next store replaces the first");
    host.close();
    assert.equal(host.activeTasks, 0);
    const reads = called("readTextFile").length;
    stub.state.files[STORE_FILE] = solo("Solo");
    stub.folderChanged();
    await host.idle();
    assert.equal(called("readTextFile").length, reads, "a change after the view closed is not read");
  });

  it("draws the shared copy of the store on its first frame, before the file is read", () => {
    stub.state.shared["workspaces.active"] = "solo";
    stub.state.shared["workspaces.store"] = {
      version: 1,
      workspaces: [{ id: "solo", name: "Solo", icon: "layers", color: "ansi6" }],
      assign: {},
    };
    const host = startRole();
    assert.ok(byId(host, "workspace-choose-core"));
  });

  it("selects the space of a rail row through Herdr when it is clicked", async () => {
    stub.state.layout = layoutOf(100);
    stub.state.spaces = [space("s1", "Alpha"), space("s2", "Beta")];
    const host = startRole();
    const handler = byId(host, "space-s2")?.calls.find((call) => call.name === "on_click")?.args[0] as
      | ((event: unknown, cx: unknown) => void)
      | undefined;
    assert.ok(handler, "the rail row has a click handler");
    handler({}, { stop_propagation: () => {} });
    host.settle();
    await host.idle();
    assert.deepEqual(called("run"), [["space.select", { id: "s2" }]]);
  });

  it("writes the colors the spaces were given to the shared key once, and not again for what it wrote", async () => {
    stub.state.spaces = [space("s1", "Alpha"), space("s2", "Beta")];
    const host = startRole();
    await host.idle();
    host.invalidate();
    host.settle();
    await host.idle();
    assert.deepEqual(called("setShared"), [["space.colors", { s1: "ansi6", s2: "ansi3" }]]);
  });

  it("writes the colors again when another writer drops a live space's entry from the shared key", async () => {
    stub.state.spaces = [space("s1", "Alpha")];
    const host = startRole();
    await host.idle();
    stub.state.shared["space.colors"] = {};
    host.invalidate();
    host.settle();
    await host.idle();
    assert.deepEqual(called("setShared"), [
      ["space.colors", { s1: "ansi6" }],
      ["space.colors", { s1: "ansi6" }],
    ]);
  });

  it("leaves the key commands to the header, so one press makes one space", async () => {
    stub.state.keyCommands = ["new-space"];
    await startRole().idle();
    assert.deepEqual(stub.state.keyCommands, ["new-space"]);
  });
});
