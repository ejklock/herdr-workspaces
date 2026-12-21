// Test design: the sources that follow the workspace store's file, mounted whole on the scripted host over the stand-in
// for Herdr that holds files, shared values and folder watches.
//
// | Case                    | Scenario                                              | Asserts                                              |
// | host calls in a task    | the source starts                                     | one view task holds the follow; no call before it    |
// | a change while open     | the file changes, the folder watch answers            | the new store arrives once                           |
// | a change after close    | the view closes, then the file changes                | no store arrives, no task is left, no further read   |
// | closed during a read    | the view closes while the first read has no answer yet| no folder watch starts, nothing is delivered         |
// | a read that rejects     | the file cannot be read; later it can                 | the last store stays; the next change is delivered   |
// | a watch that rejects    | the folder watch rejects                              | the task fails, the program keeps its model          |
// | the shared copy         | a read differs from the shared copy; one equals it    | the copy is refreshed only for the one that differs  |
import { beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { mountOnScriptedHost } from "@herdr-ade/view-program/testing";
import type { Program, SourceHost } from "@herdr-ade/view-program";
import type { Store } from "#kernel/store.ts";

register("../ui/switcher/herdr-state-hooks.mjs", import.meta.url);
const stub = await import("../ui/switcher/herdr-state-stub.ts");
const { followStoreFile, followWorkspaceStore } = await import("#adapters/store-source.ts");

const DIR = "/users/me/.config/herdr-app/workspaces";
const FILE = `${DIR}/workspaces.json`;
const EMPTY: Store = { version: 1, workspaces: [], assign: {} };

const workspace = (id: string, name: string) => ({ id, name, icon: "folder", color: "accent" });
const storeOf = (...workspaces: { id: string; name: string; icon: string; color: string }[]): Store => ({
  version: 1,
  workspaces,
  assign: {},
});

type Msg = { readonly type: "read"; readonly store: Store };
type Follow = (onStore: (store: Store) => void, host: SourceHost) => () => void;

/** A program that keeps each store its source sent, and draws the names of the last one. */
function listing(follow: Follow): Program<Store[], Msg, never> {
  return {
    init: () => [[], []],
    update: (model, msg) => [[...model, msg.store], []],
    view: (model) =>
      (model
        .at(-1)
        ?.workspaces.map((w) => w.name)
        .join("+") ?? "none") + `/${model.length}`,
    subscriptions: () => [
      { key: "follow", kind: "source", start: (send, host) => follow((store) => send({ type: "read", store }), host) },
    ],
  };
}

const followFile: Follow = (onStore, host) => followStoreFile({ dir: DIR, file: FILE }, EMPTY, onStore, host);

const mountListing = (follow: Follow) => {
  const host = mountOnScriptedHost(listing(follow), {
    adapters: {} as never,
    commandFailed: (command) => {
      throw new Error(`no command is expected, got ${command.type}`);
    },
  });
  host.settle();
  return host;
};

const called = (verb: string) => stub.calls.filter((call) => call.verb === verb).map((call) => call.args);

beforeEach(() => {
  stub.reset();
});

describe("the store file's source", () => {
  it("runs its host calls in one task of the view, which ends with the view", async () => {
    stub.state.files[FILE] = JSON.stringify(storeOf(workspace("a", "Alpha")));
    const host = mountListing(followFile);
    assert.equal(host.activeTasks, 1);
    await host.idle();
    assert.equal(host.drawn, "Alpha/1");
    assert.deepEqual(called("exec")[0], ["/bin/mkdir", ["-p", DIR]]);
    assert.deepEqual(called("watchFolder"), [[DIR]]);
    host.close();
    assert.equal(host.activeTasks, 0);
  });

  it("delivers the store a change of the folder brings, once", async () => {
    stub.state.files[FILE] = JSON.stringify(storeOf(workspace("a", "Alpha")));
    const host = mountListing(followFile);
    await host.idle();
    stub.state.files[FILE] = JSON.stringify(storeOf(workspace("a", "Alpha"), workspace("b", "Beta")));
    stub.folderChanged();
    await host.idle();
    assert.equal(host.drawn, "Alpha+Beta/2");
    await host.idle();
    assert.equal(host.drawn, "Alpha+Beta/2");
  });

  it("delivers nothing and reads nothing after the view closes", async () => {
    stub.state.files[FILE] = JSON.stringify(storeOf(workspace("a", "Alpha")));
    const host = mountListing(followFile);
    await host.idle();
    host.close();
    const reads = called("readTextFile").length;
    stub.state.files[FILE] = JSON.stringify(storeOf(workspace("z", "Zeta")));
    stub.folderChanged();
    await host.idle();
    assert.equal(host.drawn, "Alpha/1");
    assert.equal(called("readTextFile").length, reads);
    assert.equal(host.activeTasks, 0);
    assert.equal(stub.state.watchers.at(-1)?.cancelled, true);
  });

  it("starts no folder watch and delivers nothing when the view closes while a read is still in flight", async () => {
    stub.state.files[FILE] = JSON.stringify(storeOf(workspace("a", "Alpha")));
    let release = () => {};
    stub.state.readGate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const host = mountListing(followFile);
    await new Promise<void>((resolve) => setImmediate(resolve));
    assert.equal(called("readTextFile").length, 1, "the read is in flight");
    host.close();
    release();
    await new Promise<void>((resolve) => setImmediate(resolve));
    assert.deepEqual(called("watchFolder"), []);
    assert.equal(stub.state.watchers.length, 0);
    assert.equal(host.drawn, "none/0");
  });

  it("keeps the last store when a read rejects, and delivers the next change", async () => {
    stub.state.files[FILE] = JSON.stringify(storeOf(workspace("a", "Alpha")));
    const host = mountListing(followFile);
    await host.idle();
    stub.state.readFails = true;
    stub.folderChanged();
    await host.idle();
    assert.equal(host.drawn, "Alpha/1");
    assert.deepEqual(host.takeTaskErrors(), []);
    stub.state.readFails = false;
    stub.state.files[FILE] = JSON.stringify(storeOf(workspace("b", "Beta")));
    stub.folderChanged();
    await host.idle();
    assert.equal(host.drawn, "Beta/2");
  });

  it("fails its task when the folder watch rejects, and the program keeps what it drew", async () => {
    stub.state.files[FILE] = JSON.stringify(storeOf(workspace("a", "Alpha")));
    const host = mountListing(followFile);
    await host.idle();
    stub.state.watchFails = true;
    stub.folderChanged();
    await assert.rejects(host.idle(), { message: "cannot watch" });
    assert.equal(host.takeTaskErrors().length, 1);
    assert.equal(host.drawn, "Alpha/2");
    assert.equal(host.activeTasks, 0);
  });
});

describe("the follower of the window's own workspace store", () => {
  const follower: Follow = (onStore, host) => followWorkspaceStore(onStore, host);

  it("reads the file of the home the window uses and refreshes the shared copy only when the file differs", async () => {
    stub.state.files[FILE] = JSON.stringify(storeOf(workspace("a", "Alpha")));
    stub.state.shared["workspaces.store"] = storeOf(workspace("old", "Old"));
    const host = mountListing(follower);
    await host.idle();
    assert.equal(host.drawn, "Alpha/1");
    assert.deepEqual(called("setShared"), [["workspaces.store", storeOf(workspace("a", "Alpha"))]]);
    stub.folderChanged();
    await host.idle();
    assert.equal(called("setShared").length, 1, "an equal file leaves the shared copy alone");
  });

  it("follows the file of the shared home when the window shares another home's store", async () => {
    stub.state.shared["workspaces.home"] = "/main/home";
    stub.state.files["/main/home/workspaces/workspaces.json"] = JSON.stringify(storeOf(workspace("m", "Main")));
    const host = mountListing(follower);
    await host.idle();
    assert.equal(host.drawn, "Main/1");
    assert.deepEqual(called("watchFolder"), [["/main/home/workspaces"]]);
  });
});
