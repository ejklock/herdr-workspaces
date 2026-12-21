// Test design: the waits of the window open before any view started, over a scripted host: there is no view's sleep to wait
// on, so the open waits on a `/bin/sleep` process as it always did. A view starts in another test file, never in this one.
//
// | Case         | Scenario                                              | Asserts                                              |
// | no view yet  | no view started; the socket answers on the third probe | two `/bin/sleep 1` programs were run, between probes |
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { hostWaitingFor, openBase } from "./open-window-host.ts";

register("./herdr-hooks.mjs", import.meta.url);
const { openWorkspaceWindow } = await import("#adapters/open-window.ts");

describe("the window open before any view started", () => {
  it("waits on /bin/sleep for a second between probes", async () => {
    const host = hostWaitingFor(3);
    await openWorkspaceWindow(openBase, host.run);
    const afterLaunch = host.execs.slice(host.execs.findIndex((call) => call.command === "/usr/bin/open") + 1);
    assert.deepEqual(
      afterLaunch.map((call) => (call.command === "/bin/sleep" ? `sleep ${call.args.join(" ")}` : "probe")),
      ["probe", "sleep 1", "probe", "sleep 1", "probe"],
    );
  });
});
