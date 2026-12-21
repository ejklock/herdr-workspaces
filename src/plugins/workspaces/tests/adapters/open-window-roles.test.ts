// Test design: the window open as the chrome role runs it, with a popup role started after it, over the stand-in for Herdr
// that holds the host's state. The popup's view stays open but its clock is never moved, as a popup that closed would never
// answer; the open must wait on the chrome view's own clock.
//
// | Case                | Scenario                                                          | Asserts                                              |
// | the chrome's clock  | a request arrives; the socket refuses twice, then answers         | the waits end when the chrome's clock moves; no /bin/sleep |
// | a second open       | the first open is over, a second request for the same workspace   | the second open runs its steps                       |
import { beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { ScriptedHost } from "@herdr-ade/view-program/testing";

register("../ui/switcher/herdr-state-hooks.mjs", import.meta.url);
const stub = await import("../ui/switcher/herdr-state-stub.ts");
const { default: Chrome } = await import("#roles/chrome.ts");
const { default: Switcher } = await import("#roles/switcher.ts");

const REQUEST_KEY = "workspaces.open-request";

/** The programs the open ran, in order. */
const programs = () => stub.calls.filter((call) => call.verb === "exec").map((call) => call.args[0]);
const count = (command: string) => programs().filter((program) => program === command).length;

/** The socket probes refused so far and how many are still to be refused: the first answer after them is a running window. */
let refusals = 0;

beforeEach(() => {
  stub.reset();
  refusals = 0;
  stub.state.execAnswer = (command) => ({
    code: command === "/bin/sh" && refusals-- > 0 ? 1 : 0,
    stdout: "",
    stderr: "",
  });
});

describe("the window open run by the chrome role", () => {
  it("waits on the chrome view's own clock, though a popup started after it never answers, and then opens again", async () => {
    stub.state.shared[REQUEST_KEY] = { id: "a", seq: 1 };
    const chrome = new ScriptedHost(Chrome as never, { header: true }, {}, []);
    chrome.settle();
    await chrome.idle();
    const popup = new ScriptedHost(Switcher as never, { role: "switcher", overlay: "ov1" }, {}, []);
    popup.settle();

    // The socket refuses the first check, then two probes, and answers the third.
    refusals = 3;
    stub.state.shared[REQUEST_KEY] = { id: "a", seq: 2 };
    chrome.invalidate();
    await chrome.idle();
    for (let second = 0; second < 5 && count("/bin/sh") < 4; second += 1) {
      chrome.advance(1000);
      // oxlint-disable-next-line eslint/no-await-in-loop -- each wait must end before the next probe is asked
      await chrome.idle();
    }
    assert.equal(count("/bin/sh"), 4, "the socket was checked, then probed three times, as the chrome's clock moved");
    assert.equal(count("/bin/sleep"), 0, "no program was run to wait");
    const opened = count("/bin/mkdir");
    assert.ok(opened > 0, "the first open ran its steps");

    // The window is not running when the second request arrives, and answers the first probe after its launch.
    refusals = 1;
    stub.state.shared[REQUEST_KEY] = { id: "a", seq: 3 };
    chrome.invalidate();
    await chrome.idle();
    assert.equal(count("/bin/mkdir"), opened + 1, "the second open of the same workspace ran its steps");
  });
});
