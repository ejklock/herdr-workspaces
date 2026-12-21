// Test design: the waits of the window open once a view has started, over a scripted host. The open waits between probes
// of the new window's socket; the view's sleep does the waiting, so the open runs no `/bin/sleep` process.
//
// | Case              | Scenario                                              | Asserts                                              |
// | the view's sleep  | a view started; the socket answers on the third probe | two waits of 1000 ms went to the view's sleep        |
// | no process        | the same open                                         | no `/bin/sleep` was run                              |
// | the same steps    | the same open                                         | the other programs run in the order they always did  |
// | a failed sleep    | the view's sleep rejects or throws, as a closed one's | the open waits on `/bin/sleep` for 1 second instead  |
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { hostWaitingFor, openBase } from "./open-window-host.ts";

register("./herdr-hooks.mjs", import.meta.url);
const { startWarningLog } = await import("#adapters/host.ts");
const { openWorkspaceWindow } = await import("#adapters/open-window.ts");

describe("the window open after a view started", () => {
  it("waits on the view's sleep, for the same milliseconds, and runs no /bin/sleep", async () => {
    const asked: number[] = [];
    startWarningLog({
      sleep: (ms) => {
        asked.push(ms);
        return Promise.resolve();
      },
    });
    const host = hostWaitingFor(3);
    await openWorkspaceWindow(openBase, host.run);
    assert.deepEqual(asked, [1000, 1000]);
    const programs = host.execs.map((call) => call.command);
    assert.ok(!programs.includes("/bin/sleep"), "no program was run to wait");
    assert.ok(programs.indexOf("/bin/mkdir") < programs.indexOf("/usr/bin/open"), "the folders come before the launch");
    assert.equal(programs.filter((command) => command === "/bin/sh").length, 4, "the socket is probed four times");
  });

  it("waits on /bin/sleep for the same time when the view's sleep rejects or throws", async () => {
    for (const failing of [
      () => Promise.reject(new Error("the view is closed")),
      () => {
        throw new Error("the view is closed");
      },
    ]) {
      startWarningLog({ sleep: failing });
      const host = hostWaitingFor(2);
      // oxlint-disable-next-line eslint/no-await-in-loop -- each failing sleep gets its own open
      await openWorkspaceWindow(openBase, host.run);
      assert.deepEqual(
        host.execs.filter((call) => call.command === "/bin/sleep").map((call) => call.args),
        [["1"]],
      );
    }
  });
});
