// Test design: the menu role mounted whole, over the menu's stand-in for Herdr. Once its view has started, a warning's line has a
// deadline on the clock of that view, so the log runs no program to wait.
//
// | Case              | Scenario                                                     | Asserts                                              |
// | the view's clock  | the role starts; the log's read never settles; two warnings   | at 4999 ms nothing is written; at 5000 ms the second |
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
  it("bounds a warning's line by its view's own clock: 4999 ms hold the next line, 5000 ms free it", async () => {
    const host = new ScriptedHost(
      Menu as ConstructorParameters<typeof ScriptedHost>[0],
      { role: "menu", overlay: "ov1" },
      {},
      [],
    );
    host.settle();
    stub.state.readHangs = 1;
    const warn = roleWarning("menu");
    warn("lost");
    warn("kept");
    await settled();
    assert.deepEqual(logged(), [], "nothing moves while the read has no answer");
    host.advance(4999);
    await settled();
    assert.deepEqual(logged(), [], "the line's deadline is not over yet");
    host.advance(1);
    await settled();
    assert.deepEqual(
      logged().map((line) => line.replace(/^\S+ /, "")),
      ["menu: kept"],
    );
  });
});
