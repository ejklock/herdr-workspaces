// Test design: what the browser pane does as a whole, on a scripted host over a Herdr, a websocket and a Chrome that are
// stand-ins, so a person's view of the pane is the same before and after its structure changes.
//
// | Case                     | Scenario                                                          | Asserts                                                   |
// | the claim, won           | one open pane, no holder                                          | the claim names the copy, a stamp is written              |
// | the claim, lost          | two panes, one held by a live copy, no proof                      | no claim is taken and nothing is stamped                  |
// | the claim, proved        | the `focus` command, then the focused pane is the other one       | the pane is claimed on the next poll                      |
// | the claim, displaced     | another copy takes the pane                                       | it is not taken back without proof, and the stamping stops|
// | the stamp                | 4 s then 5 s after the claim                                      | one stamp, then a second at 5 s                           |
// | visibility               | the tab is hidden, shown again, the window is hidden              | the screencast stops, starts, stops                       |
// | the resize wait          | a size change, a second one before 120 ms, a non-positive one     | Chrome is resized once, to the last size, 120 ms after it |
// | the address bar          | submit, a page navigation while focused, blur                     | the page is loaded; the text is kept while focused        |
// | pointer and keys         | press, move, key down over the page                               | each reaches Chrome; the press takes the keyboard         |
// | close                    | the host closes the copy                                          | the claim and stamp go, Chrome stops, the text is released|
// | herdr-app check          | the host only checks the mod                                      | nothing starts, nothing is written                        |
import { afterEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { byId, callArgs, mountPane } from "../support/pane-rig.ts";
import type { MountedPane } from "../support/pane-rig.ts";
import { sendHostCommand } from "../support/herdr-stub.ts";

const THEME = {
  background: "#101010",
  foreground: "#eeeeee",
  accent: "#4488ff",
  border: "#222222",
  dim: "#666666",
  blocked: "#ff3333",
};

const open: MountedPane[] = [];

/** Mounts the pane, lets it start, and keeps it to be disposed after the test. */
async function started(options: Parameters<typeof mountPane>[0] = {}): Promise<MountedPane> {
  const pane = await mountPane(options);
  pane.world.theme = THEME;
  open.push(pane);
  pane.host.settle();
  await pane.settle();
  return pane;
}

afterEach(async () => {
  for (const pane of open.splice(0)) {
    pane.host.close();
    await pane.dispose();
  }
});

describe("the pane's claim on an open browser pane", () => {
  it("claims the only open pane and stamps itself once", async () => {
    const pane = await started();
    const [token] = Object.values(pane.claims());
    assert.deepEqual(Object.keys(pane.claims()), ["p1"]);
    assert.ok(token !== undefined && token !== "");
    assert.deepEqual(pane.stamps(), { [token]: pane.now() });
    assert.equal(pane.writesOf("browser.seen"), 1);
  });

  it("takes no pane while two are open and it has no proof, and stamps nothing", async () => {
    const pane = await mountPane({
      panes: ["p1", "p2"],
      shared: { "browser.claims": { p1: "other" }, "browser.seen": { other: 1_700_000_000_000 } },
    });
    open.push(pane);
    pane.host.settle();
    await pane.settle();
    assert.deepEqual(pane.claims(), { p1: "other" });
    assert.deepEqual(Object.keys(pane.stamps()), ["other"]);
  });

  it("takes the pane the host says is focused after its own `focus` command, at the next poll", async () => {
    const pane = await started({ panes: ["p1", "p2"] });
    assert.deepEqual(pane.claims(), {});
    pane.world.focused = { pane: "p2" };
    sendHostCommand("focus");
    await pane.settle();
    await pane.advance(499);
    assert.deepEqual(pane.claims(), {});
    await pane.advance(1);
    assert.deepEqual(Object.keys(pane.claims()), ["p2"]);
  });

  it("is displaced when another copy takes its pane, and neither takes it back nor stamps again without proof", async () => {
    const pane = await started();
    const [token] = Object.values(pane.claims());
    assert.ok(token !== undefined);
    pane.world.shared.set("browser.claims", { p1: "intruder" });
    pane.world.shared.set("browser.seen", { intruder: pane.now() });
    await pane.advance(60_000);
    assert.deepEqual(pane.claims(), { p1: "intruder" });
    const writes = pane.writesOf("browser.seen");
    await pane.advance(10_000);
    assert.equal(pane.writesOf("browser.seen"), writes);
    assert.deepEqual(pane.claims(), { p1: "intruder" });
  });
});

describe("the pane's liveness stamp", () => {
  it("is written again only once five seconds have passed since the last", async () => {
    const pane = await started();
    const [token] = Object.values(pane.claims());
    assert.ok(token !== undefined);
    const first = pane.now();
    await pane.advance(4000);
    assert.equal(pane.stamps()[token], first);
    await pane.advance(1000);
    assert.equal(pane.stamps()[token], first + 5000);
    assert.equal(pane.writesOf("browser.seen"), 2);
  });
});

describe("the pane's visibility", () => {
  it("stops the screencast while its tab is hidden or the window is, and starts it again when shown", async () => {
    const pane = await started();
    assert.equal(pane.chrome.sentOf("Page.startScreencast").length, 1);
    const [space] = pane.world.spaces;
    assert.ok(space !== undefined);
    space.tabs[0]!.active = false;
    await pane.advance(499);
    assert.equal(pane.chrome.sentOf("Page.stopScreencast").length, 0);
    await pane.advance(1);
    assert.equal(pane.chrome.sentOf("Page.stopScreencast").length, 1);
    space.tabs[0]!.active = true;
    await pane.advance(500);
    assert.equal(pane.chrome.sentOf("Page.startScreencast").length, 2);
    assert.ok(pane.world.window !== null);
    pane.world.window.visible = false;
    await pane.advance(500);
    assert.equal(pane.chrome.sentOf("Page.stopScreencast").length, 2);
  });
});

describe("the pane's resize wait", () => {
  it("resizes Chrome once, to the last size, 120 ms after the last change, and ignores a size that is not positive", async () => {
    const pane = await started();
    const overrides = (): unknown[] => pane.chrome.sentOf("Emulation.setDeviceMetricsOverride").map((m) => m.params);
    const before = overrides().length;
    pane.resizeTo(801.4, 500.2);
    await pane.advance(100);
    pane.resizeTo(900, 600);
    pane.resizeTo(0, 600);
    await pane.advance(119);
    assert.equal(overrides().length, before);
    await pane.advance(1);
    assert.deepEqual(overrides().slice(before), [{ width: 900, height: 600, deviceScaleFactor: 1, mobile: false }]);
  });
});

describe("the pane's address bar", () => {
  it("loads what is submitted, shows the address it loaded, and gives the page the keyboard", async () => {
    const pane = await started();
    const field = pane.address()!;
    field.set_value("example.org");
    field.emit("submit", pane.cx());
    await pane.settle();
    assert.deepEqual(
      pane.chrome.sentOf("Page.navigate").map((m) => m.params),
      [{ url: "https://example.org" }],
    );
    assert.equal(field.value(), "https://example.org");
    assert.ok(pane.host.focusHandles.some((handle) => handle.focusCalls > 0));
  });

  it("shows the address of the page the pane was opened on once it is ready", async () => {
    const pane = await started({ props: { url: "localhost:3000" } });
    assert.equal(pane.address()?.value(), "http://localhost:3000");
  });

  it("keeps what is typed while the bar has the keyboard, and shows the page's address when it loses it", async () => {
    const pane = await started();
    const field = pane.address()!;
    field.emit("focus", pane.cx());
    field.set_value("junk");
    pane.chrome.socket.push({
      method: "Page.frameNavigated",
      sessionId: "S1",
      params: { frame: { id: "F1", url: "https://news.example/" } },
    });
    await pane.settle();
    assert.equal(field.value(), "junk");
    field.emit("blur", pane.cx());
    await pane.settle();
    assert.equal(field.value(), "https://news.example/");
  });

  it("draws the bar's border in the accent while it has the keyboard", async () => {
    const pane = await started();
    const borderOf = (): unknown => callArgs(byId(pane.host.drawn!, "browser-address"), "border_color")?.[0];
    assert.equal(borderOf(), THEME.border);
    pane.address()!.emit("focus", pane.cx());
    pane.host.invalidate();
    await pane.settle();
    assert.equal(borderOf(), THEME.accent);
  });
});

describe("the pane's pointer and keys", () => {
  const POINT = { x: 10, y: 20 };

  it("sends a press, a move and a key to Chrome, and a press gives the page the keyboard", async () => {
    const pane = await started();
    pane.resizeTo(800, 600);
    await pane.settle();
    const focusesBefore = pane.host.focusHandles.reduce((sum, handle) => sum + handle.focusCalls, 0);
    pane.fire("browser-viewport", "on_mouse_down", { button: "left", click_count: 1, local_position: POINT });
    pane.fire("browser-viewport", "on_mouse_move", { local_position: POINT });
    pane.fire("browser-viewport", "on_key_down", { key: "a", key_char: "a" });
    await pane.settle();
    assert.deepEqual(
      pane.chrome.sentOf("Input.dispatchMouseEvent").map((m) => m.params?.["type"]),
      ["mousePressed", "mouseMoved"],
    );
    assert.equal(pane.chrome.sentOf("Input.dispatchKeyEvent").length, 1);
    const focusesAfter = pane.host.focusHandles.reduce((sum, handle) => sum + handle.focusCalls, 0);
    assert.equal(focusesAfter, focusesBefore + 1);
  });
});

describe("closing the pane", () => {
  it("gives up its claim and stamp, stops Chrome, releases the address bar, and writes nothing after", async () => {
    const pane = await started();
    const field = pane.address()!;
    const [token] = Object.values(pane.claims());
    assert.ok(token !== undefined);
    pane.host.close();
    await pane.closed();
    await pane.settle();
    assert.deepEqual(pane.claims(), {});
    assert.deepEqual(pane.stamps(), {});
    assert.ok(pane.chrome.calls.includes("stop"));
    assert.ok(pane.chrome.socket.closeCalls > 0);
    assert.equal(pane.wasReleased(field), true);
    const writes = pane.world.sharedWrites.length;
    await pane.advance(120_000);
    assert.equal(pane.world.sharedWrites.length, writes);
  });
});

describe("a host that only checks the mod", () => {
  it("starts no browser, writes nothing and draws the toolbar with the starting notice", async () => {
    const pane = await started({ checking: true });
    assert.deepEqual(pane.chrome.calls, []);
    assert.deepEqual(pane.world.sharedWrites, []);
    assert.equal(pane.world.commandReads, 0);
    assert.ok(byId(pane.host.drawn!, "browser-address") !== undefined);
    assert.equal(pane.address(), undefined);
  });
});
