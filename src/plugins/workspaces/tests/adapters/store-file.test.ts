// Test design: the one adapter that writes a change to the store file, over the stand-in for Herdr that holds files. A change
// is read from the file, applied and written back through the host verbs; every role and adapter that changes the store goes
// through it.
//
// | Case                  | Scenario                                              | Asserts                                                     |
// | read, apply, write    | the file holds a store; a change assigns a space      | the change saw the file's store; the file holds the result  |
// | no file yet           | the file is absent                                    | the change sees an empty store; the write expects no file   |
// | stale write retried   | another window changes the file once after the read   | the change runs again on the fresh file and lands           |
// | stale every time      | another window changes the file on every read         | the reason is returned; the file holds the other window's   |
// | refused change        | the change is refused                                 | its reason is returned; nothing is written                  |
// | unreadable file       | the read rejects                                      | the reason is returned; nothing is written                  |
import { beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";

register("../ui/switcher/herdr-state-hooks.mjs", import.meta.url);
const stub = await import("../ui/switcher/herdr-state-stub.ts");
const { changeStoreFile } = await import("#adapters/store-file.ts");
const { assignSpace } = await import("#kernel/store.ts");

const FILE = "/users/me/.config/herdr-app/workspaces/workspaces.json";

const storeText = (assign: Record<string, string>): string =>
  `${JSON.stringify({ version: 1, workspaces: [{ id: "a", name: "Alpha", icon: "folder", color: "ansi2" }], assign }, null, 2)}\n`;

const written = () => stub.calls.filter((call) => call.verb === "writeTextFile");

beforeEach(() => {
  stub.reset();
  stub.state.checkExpected = true;
});

describe("changing the store file", () => {
  it("applies the change to the store the file holds and writes the result back", async () => {
    stub.state.files[FILE] = storeText({ s1: "a" });
    const seen: unknown[] = [];
    const result = await changeStoreFile(FILE, (store) => {
      seen.push(store.assign);
      return { store: assignSpace(store, "s2", "a") };
    });
    assert.deepEqual(seen, [{ s1: "a" }]);
    assert.ok("store" in result);
    assert.deepEqual(JSON.parse(stub.state.files[FILE]!).assign, { s1: "a", s2: "a" });
    assert.equal(written().length, 1);
  });

  it("gives the change an empty store, and expects no file, when the file does not exist yet", async () => {
    const seen: unknown[] = [];
    const result = await changeStoreFile(FILE, (store) => {
      seen.push(store.workspaces);
      return { store };
    });
    assert.deepEqual(seen, [[]]);
    assert.ok("store" in result);
    assert.deepEqual(written()[0]?.args.slice(2), [null]);
  });

  it("applies the change again to the fresh file when another window changed it between the read and the write", async () => {
    stub.state.files[FILE] = storeText({});
    let changedByOther = false;
    stub.state.afterRead = (path) => {
      if (changedByOther) return;
      changedByOther = true;
      stub.state.files[path] = storeText({ other: "a" });
    };
    const seen: unknown[] = [];
    const result = await changeStoreFile(FILE, (store) => {
      seen.push({ ...store.assign });
      return { store: assignSpace(store, "mine", "a") };
    });
    assert.deepEqual(seen, [{}, { other: "a" }]);
    assert.ok("store" in result);
    assert.deepEqual(JSON.parse(stub.state.files[FILE]!).assign, { other: "a", mine: "a" });
  });

  it("returns the reason, and keeps the other window's file, when the file changes on every read", async () => {
    let turn = 0;
    stub.state.files[FILE] = storeText({});
    stub.state.afterRead = (path) => {
      turn += 1;
      stub.state.files[path] = storeText({ [`other${turn}`]: "a" });
    };
    const result = await changeStoreFile(FILE, (store) => ({ store: assignSpace(store, "mine", "a") }));
    assert.ok("error" in result);
    assert.match(result.error, /^The workspaces file kept changing; try again\./);
    assert.deepEqual(JSON.parse(stub.state.files[FILE]!).assign, { other3: "a" });
  });

  it("returns the reason of a refused change and writes nothing", async () => {
    stub.state.files[FILE] = storeText({});
    const result = await changeStoreFile(FILE, () => ({ error: "Not allowed." }));
    assert.deepEqual(result, { error: "Not allowed." });
    assert.deepEqual(written(), []);
  });

  it("returns the reason, and writes nothing, when the file cannot be read", async () => {
    stub.state.readFails = true;
    const result = await changeStoreFile(FILE, (store) => ({ store }));
    assert.deepEqual(result, { error: "The workspaces file could not be read: cannot read" });
    assert.deepEqual(written(), []);
  });
});
