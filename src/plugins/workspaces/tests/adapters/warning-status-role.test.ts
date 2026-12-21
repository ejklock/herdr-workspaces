// Test design: the status role started before any other long-lived role, over the stand-in for Herdr that holds files. Its
// view's clock is the one the log's line waits on, so a line the log is holding is freed by that clock and by no other.
//
// | Case             | Scenario                                                               | Asserts                                                                   |
// | the view's clock | the role starts first; the log's read never answers; a line is written | the line holds at 4999 ms of the view's clock; 5000 ms free the next line |
import { before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { ScriptedHost } from "@herdr-ade/view-program/testing";

register("../ui/switcher/herdr-state-hooks.mjs", import.meta.url);
const stub = await import("../ui/switcher/herdr-state-stub.ts");
const { roleWarning } = await import("#adapters/host.ts");
const { default: Status } = await import("#roles/status.ts");

const LOG = "/users/me/.config/herdr-app/logs/workspaces.log";

/** Lets every call the stand-in is holding settle: its calls end in microtasks. */
const settled = () => new Promise<void>((resolve) => setImmediate(resolve));
const logged = () =>
  (stub.state.files[LOG] ?? "")
    .split("\n")
    .filter((line) => line !== "")
    .map((line) => line.replace(/^\S+ /, ""));

describe("the warning log's deadline with the status role started first", () => {
  let host: ScriptedHost;

  before(() => {
    stub.reset();
    host = new ScriptedHost(Status as never, {}, {}, []);
    host.settle();
  });

  it("waits on the status view's clock: a line is held at 4999 ms and freed at 5000 ms", async () => {
    stub.state.readHangs = 1;
    const before = host.activeTimers;
    const warn = roleWarning("status");
    warn("lost");
    warn("kept");
    await settled();
    assert.equal(host.activeTimers, before + 1, "the view's clock holds one wait for the line");
    host.advance(4999);
    await settled();
    assert.deepEqual(logged(), [], "the line's deadline is not over yet");
    host.advance(1);
    await settled();
    assert.deepEqual(logged(), ["status: kept"]);
  });
});
