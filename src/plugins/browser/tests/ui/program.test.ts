// Test design: the browser pane as a program on the loop's scripted host, with its real adapters over a controller that records
// what it is asked. What a person does to the pane reaches the controller, what the controller reports is drawn, and the view's
// end stops everything.
//
// | Case                  | Level           | Scenario                                                        | Asserts                                              | Proves              |
// | pointer move          | scripted host   | the pointer moves over the page                                 | the controller is told, no render runs               | no redraw on a move |
// | a frame               | scripted host   | the controller reports a frame                                  | one render, drawing the frame                        | state is drawn      |
// | the resize wait       | scripted host   | a size change, another 100 ms later, then the quiet period      | one resize, 120 ms after the last change             | keyed one-shot wait |
// | the start             | scripted host   | the pane starts with its tab hidden                             | the controller starts hidden and nothing else is asked| visibility at start |
// | the end               | scripted host   | the view closes, then every source fires                        | the controller is closed, nothing reaches `update`   | close               |
import { afterEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { THEME, READY, byId, handlerOf, mountProgram } from "./rig.ts";

const open: Awaited<ReturnType<typeof mountProgram>>[] = [];

/** Mounts the program, lets it start and draw, and reports the page ready, so the page area is on screen. */
async function showingAPage(options: Parameters<typeof mountProgram>[0] = {}) {
  const mounted = await mountProgram(options);
  open.push(mounted);
  mounted.host.settle();
  mounted.controller().emit(READY);
  await mounted.host.idle();
  return mounted;
}

afterEach(async () => {
  for (const mounted of open.splice(0)) {
    mounted.host.close();
    await mounted.dispose();
  }
});

const POINT = { x: 10, y: 20 };

describe("the pointer over the page", () => {
  it("reaches the controller with the size drawn and runs no render", async () => {
    const { host, controller } = await showingAPage();
    const viewport = byId(host.drawn!, "browser-viewport");
    handlerOf(viewport, "on_size_change")?.({ width: 800, height: 600 });
    await host.idle();
    const rendersBefore = host.renders;
    const notifiesBefore = host.notifies;
    handlerOf(viewport, "on_mouse_move")?.({ local_position: POINT });
    await host.idle();
    assert.deepEqual(controller().calls.at(-1), [
      "mouse",
      { kind: "move", event: { local_position: POINT } },
      { width: 800, height: 600 },
    ]);
    assert.equal(host.renders, rendersBefore);
    assert.equal(host.notifies, notifiesBefore);
  });

  it("reaches the controller for a key and a wheel turn too, with no render", async () => {
    const { host, controller } = await showingAPage();
    const viewport = byId(host.drawn!, "browser-viewport");
    const rendersBefore = host.renders;
    handlerOf(viewport, "on_key_down")?.({ key: "a", key_char: "a" });
    handlerOf(viewport, "on_scroll_wheel")?.(
      { delta: { x: 0, y: 3 }, local_position: POINT },
      { stop_propagation() {} },
    );
    await host.idle();
    assert.deepEqual(
      controller()
        .calls.filter(([name]) => name === "key" || name === "mouse")
        .map(([name]) => name),
      ["key", "mouse"],
    );
    assert.equal(host.renders, rendersBefore);
  });
});

describe("a frame from the controller", () => {
  it("draws once, and the page area shows the frame's file", async () => {
    const { host, controller } = await showingAPage();
    const rendersBefore = host.renders;
    controller().emit({ ...READY, frame: "me-f1.jpg" });
    host.settle();
    assert.equal(host.renders, rendersBefore + 1);
    const frame = byId(host.drawn!, "browser-viewport")?.children.find(
      (child) => typeof child !== "string" && child.tag === "image",
    );
    assert.ok(frame !== undefined && typeof frame !== "string");
    assert.deepEqual(frame.args, ["mods/browser/.frames/me-f1.jpg"]);
  });
});

describe("the wait before the browser is resized", () => {
  it("resizes once, to the last size, 120 ms after the last change", async () => {
    const mounted = await showingAPage();
    const { host, advance, controller } = mounted;
    const viewport = byId(host.drawn!, "browser-viewport");
    const resizes = () => controller().calls.filter(([name]) => name === "resize");
    handlerOf(viewport, "on_size_change")?.({ width: 801, height: 500 });
    host.settle();
    advance(100);
    handlerOf(viewport, "on_size_change")?.({ width: 900, height: 600 });
    host.settle();
    advance(119);
    await host.idle();
    assert.deepEqual(resizes(), []);
    advance(1);
    await host.idle();
    assert.deepEqual(resizes(), [["resize", 900, 600]]);
    advance(1_000);
    await host.idle();
    assert.equal(resizes().length, 1);
  });
});

describe("the start", () => {
  it("starts the controller hidden when the pane's tab is hidden, and asks it nothing about visibility", async () => {
    const mounted = await mountProgram({ windowVisible: false });
    open.push(mounted);
    mounted.host.settle();
    await mounted.host.idle();
    const [started] = mounted.controllers;
    assert.equal(started?.ports.visible, false);
    assert.deepEqual(
      started?.calls.filter(([name]) => name === "setVisible"),
      [],
    );
  });

  it("claims the only open pane and stamps itself, in Herdr's shared values", async () => {
    const mounted = await mountProgram();
    open.push(mounted);
    mounted.host.settle();
    await mounted.host.idle();
    assert.deepEqual(mounted.shared.get("browser.claims"), { p1: "me" });
    assert.deepEqual(mounted.shared.get("browser.seen"), { me: 1_700_000_000_000 });
  });

  it("draws the toolbar with the starting notice before the browser is ready", async () => {
    const mounted = await mountProgram();
    open.push(mounted);
    mounted.host.settle();
    assert.ok(byId(mounted.host.drawn!, "browser-address") !== undefined);
    assert.equal(byId(mounted.host.drawn!, "browser-viewport"), undefined);
    assert.equal(mounted.host.drawn !== null && JSON.stringify(mounted.host.drawn).includes("Starting browser"), true);
  });

  it("follows the theme: the address bar's border is the theme's", async () => {
    const mounted = await mountProgram();
    open.push(mounted);
    mounted.host.settle();
    const border = byId(mounted.host.drawn!, "browser-address")?.calls.find((call) => call.name === "border_color");
    assert.deepEqual(border?.args, [THEME.border]);
  });
});

describe("the end of the view", () => {
  it("closes the controller, gives up the claim and the stamp, and lets nothing reach update afterwards", async () => {
    const mounted = await showingAPage();
    const { host, handles, controller, seen, shared } = mounted;
    assert.deepEqual(shared.get("browser.claims"), { p1: "me" });
    const reaching = seen.length;
    const writesBefore = mounted.writes.length;

    host.close();
    assert.equal(controller().closeCalls, 1);
    assert.deepEqual(shared.get("browser.claims"), {});
    assert.deepEqual(shared.get("browser.seen"), {});
    assert.equal(handles.releases, 1);
    assert.equal(handles.stops, 1);
    const writesAtClose = mounted.writes.length;
    assert.ok(writesAtClose > writesBefore);

    controller().emit({ ...READY, url: "https://b.example/" });
    handles.focusMoved(true);
    handles.submit("example.org");
    mounted.sendHostCommand("focus");
    mounted.herdr.window = { visible: false };
    mounted.advance(120_000);
    await host.idle();

    assert.equal(seen.length, reaching);
    assert.equal(mounted.writes.length, writesAtClose);
    assert.equal(host.activeTimers, 0);
    assert.equal(host.activeTasks, 0);
    assert.deepEqual(
      controller().calls.filter(([name]) => name === "setVisible" || name === "navigate"),
      [],
    );
  });
});
