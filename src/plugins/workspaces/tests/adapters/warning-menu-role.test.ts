// Test design: the menu role mounted whole, over the menu's stand-in for Herdr. The menu is a popup, so its view gives the log
// no clock: a warning's line is written with no deadline, and the menu's clock holds no wait for it.
//
// | Case            | Scenario                                    | Asserts                                                  |
// | no clock given  | the role starts, then a warning is written  | the line is written; the view's clock holds no new wait  |
import { beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { ScriptedHost } from "@herdr-ade/view-program/testing";

register("../ui/menu/herdr-state-hooks.mjs", import.meta.url);
const stub = await import("../ui/menu/herdr-state-stub.ts");
const { default: Menu } = await import("#roles/menu.ts");
const { roleWarning } = await import("#adapters/host.ts");

const LOG = "/users/me/.config/herdr-app/logs/workspaces.log";

/** Lets every call the stand-in is holding settle: its calls end in microtasks. */
const settled = () => new Promise<void>((resolve) => setImmediate(resolve));

const logged = () => (stub.state.files[LOG] ?? "").split("\n").filter((line) => line !== "");

beforeEach(() => {
  stub.reset();
});

describe("the menu role", () => {
  it("gives the warning log no clock: a line is written with no deadline on the menu's view", async () => {
    const host = new ScriptedHost(
      Menu as ConstructorParameters<typeof ScriptedHost>[0],
      { role: "menu", overlay: "ov1" },
      {},
      [],
    );
    host.settle();
    const before = host.activeTimers;
    roleWarning("menu")("from the menu");
    await settled();
    assert.deepEqual(
      logged().map((line) => line.replace(/^\S+ /, "")),
      ["menu: from the menu"],
    );
    assert.equal(host.activeTimers, before, "the menu's clock holds no wait for the line");
  });
});
