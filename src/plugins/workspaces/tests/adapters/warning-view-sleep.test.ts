// Test design: whose clock bounds a warning's line, with the chrome role started first, a popup role after it and a second
// long-lived role last, over the stand-in for Herdr that holds files. Each view has a clock of its own that only the test
// moves.
//
// | Case                 | Scenario                                                            | Asserts                                              |
// | the first long-lived | the log's read never answers; the popup's, status and spaces clocks run | the line holds at 5000 ms of those; the chrome's 5000 ms free the next |
import { before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { ScriptedHost } from "@herdr-ade/view-program/testing";

register("../ui/switcher/herdr-state-hooks.mjs", import.meta.url);
const stub = await import("../ui/switcher/herdr-state-stub.ts");
const { roleWarning } = await import("#adapters/host.ts");
const { default: Chrome } = await import("#roles/chrome.ts");
const { default: Switcher } = await import("#roles/switcher.ts");
const { default: Status } = await import("#roles/status.ts");
const { default: Spaces } = await import("#roles/spaces.ts");

const LOG = "/users/me/.config/herdr-app/logs/workspaces.log";

/** Lets every call the stand-in is holding settle: its calls end in microtasks. */
const settled = () => new Promise<void>((resolve) => setImmediate(resolve));
const logged = () =>
  (stub.state.files[LOG] ?? "")
    .split("\n")
    .filter((line) => line !== "")
    .map((line) => line.replace(/^\S+ /, ""));

const mounted = (Role: unknown, props: object) => {
  const host = new ScriptedHost(Role as never, props, {}, []);
  host.settle();
  return host;
};

describe("the warning log's deadline with the chrome role started first", () => {
  let chrome: ScriptedHost;
  let popup: ScriptedHost;
  let status: ScriptedHost;
  let spaces: ScriptedHost;

  before(() => {
    stub.reset();
    chrome = mounted(Chrome, { header: true });
    popup = mounted(Switcher, { role: "switcher", overlay: "ov1" });
    status = mounted(Status, {});
    spaces = mounted(Spaces, {});
  });

  it("stays on the chrome view's clock: the clocks of a popup and of a later long-lived view do not free a line", async () => {
    stub.state.readHangs = 1;
    const warn = roleWarning("chrome");
    warn("lost");
    warn("kept");
    await settled();
    popup.advance(5000);
    status.advance(5000);
    spaces.advance(5000);
    await settled();
    assert.deepEqual(logged(), [], "the popup's and the status view's clocks do not end the line's deadline");
    chrome.advance(4999);
    await settled();
    assert.deepEqual(logged(), [], "the chrome's deadline is not over yet");
    chrome.advance(1);
    await settled();
    assert.deepEqual(logged(), ["chrome: kept"]);
  });
});
