// Test design: a popup role started before any long-lived role, over the stand-in for Herdr that holds files. The popup's
// view gives the log no clock, so its warning is written with no deadline; the first long-lived role to start gives the log
// its clock after that.
//
// | Case               | Scenario                                                          | Asserts                                              |
// | popup warning      | only popups started (each of the four roles); a warning is written | the line is written, and the popup's clock holds no timer for it |
// | long-lived later   | the chrome role starts; the log's read never answers              | the popup's 5000 ms free nothing; the chrome's 5000 ms free the next line |
import { beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { ScriptedHost } from "@herdr-ade/view-program/testing";

register("../ui/switcher/herdr-state-hooks.mjs", import.meta.url);
const stub = await import("../ui/switcher/herdr-state-stub.ts");
const { roleWarning } = await import("#adapters/host.ts");
const { default: Chrome } = await import("#roles/chrome.ts");
const { default: Switcher } = await import("#roles/switcher.ts");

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

describe("the warning log when a popup role starts before any long-lived role", () => {
  let popup: ScriptedHost;

  beforeEach(() => {
    stub.reset();
    popup ??= mounted(Switcher, { role: "switcher", overlay: "ov0" });
  });

  for (const role of ["dialog", "folder-chooser", "group-dialog", "switcher"] as const) {
    it(`writes the ${role} popup's warning with no deadline`, async () => {
      const { default: Role } = await import(`#roles/${role}.ts`);
      const host = mounted(Role, role === "switcher" ? { role: "switcher", overlay: "ov1" } : {});
      await host.idle();
      const before = host.activeTimers;
      roleWarning(role)("from the popup");
      await settled();
      assert.deepEqual(logged(), [`${role}: from the popup`]);
      assert.equal(host.activeTimers, before, "the popup's clock holds no wait for the line");
    });
  }

  it("takes the clock of the first long-lived role that starts after it", async () => {
    const chrome = mounted(Chrome, { header: true });
    stub.state.readHangs = 1;
    const warn = roleWarning("chrome");
    warn("lost");
    warn("kept");
    await settled();
    popup.advance(5000);
    await settled();
    assert.deepEqual(logged(), [], "the popup's clock does not end the line's deadline");
    chrome.advance(5000);
    await settled();
    assert.deepEqual(logged(), ["chrome: kept"]);
  });
});
