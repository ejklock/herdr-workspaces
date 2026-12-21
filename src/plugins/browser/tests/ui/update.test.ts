// Test design: the browser pane's `update` as tables of messages over a pure model, with no host. A row names the model it
// starts from, the message and what the model and the commands become; the boundaries are asked at, just below and just above.
//
// | Case               | Level  | Input scenario                                                    | Asserts                                              | Proves                   |
// | the claim at start | update | open panes, holders and their stamps, a pane Herdr supplied       | the pane held, the claim written, the dead reaped    | claim won / lost         |
// | the claim later    | update | a beat or a reading after another copy took the pane or it closed | the pane kept, lost or never taken back without proof| displaced, stale reading |
// | proof by focus     | update | the address bar gains the keyboard, then Herdr names the focus    | the focused open pane is claimed, once               | proof                    |
// | the stamp          | update | a tick 4 999, 5 000 and 5 001 ms after the last stamp             | one stamp per period, none without a pane            | beat due, once a period  |
// | visibility         | update | the window, the tab or the pane's own tab change                  | the browser is told only when it changes             | visibility               |
// | the resize wait    | update | size changes, a stale wait, a size that is equal or not positive  | one resize, to the last size, after its own wait     | quiet period, restart    |
// | the address bar    | update | focus, blur, submit, a page address changing                      | the bar follows the page except while it has the keys| address bar              |
// | pointer and keys   | update | a press, a move, a wheel, a key                                   | each reaches the browser; only a press changes the model | no redraw on a move  |
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { driveUpdate } from "@herdr-ade/view-program/testing";
import { initialUrlOf } from "../../src/ui/browser/model.ts";
import type { BrowserCommand, BrowserModel, BrowserMsg } from "../../src/ui/browser/model.ts";
import { start, update } from "../../src/ui/browser/update.ts";
import { T0, holding, holdingNone, host, launch, started } from "./fixtures.ts";

const run = (model: BrowserModel, ...msgs: BrowserMsg[]) => driveUpdate(update, model, msgs);

const ready = (url: string): BrowserMsg => ({
  type: "stateChanged",
  state: { phase: "ready", url, frame: undefined, previousFrame: undefined, deviceWidth: 800, deviceHeight: 600 },
});

const claimsOf = (pane: string, token = "me"): BrowserCommand => ({ type: "writeClaims", claims: { [pane]: token } });

describe("the claim at the start", () => {
  const rows: {
    name: string;
    over: Parameters<typeof launch>[0];
    pane: string | undefined;
    commands: BrowserCommand[];
  }[] = [
    {
      name: "the only open pane, held by nobody, is won and stamped",
      over: {},
      pane: "p1",
      commands: [claimsOf("p1"), { type: "writeStamp", token: "me", now: T0 }, { type: "sweepLeftovers" }],
    },
    {
      name: "two open panes and no proof: none is taken",
      over: { host: host({ openPanes: ["p1", "p2"] }) },
      pane: undefined,
      commands: [{ type: "sweepLeftovers" }],
    },
    {
      name: "a pane Herdr supplies is taken among two open ones",
      over: { host: host({ openPanes: ["p1", "p2"], suppliedPane: "p2" }) },
      pane: "p2",
      commands: [claimsOf("p2"), { type: "writeStamp", token: "me", now: T0 }, { type: "sweepLeftovers" }],
    },
    {
      name: "a supplied pane that is not open is no proof",
      over: { host: host({ openPanes: ["p1", "p2"], suppliedPane: "p9" }) },
      pane: undefined,
      commands: [{ type: "sweepLeftovers" }],
    },
    {
      name: "the only pane, held by a copy stamped 14 999 ms ago, is not taken",
      over: { host: host({ claims: { p1: "holder" }, stamps: { holder: T0 - 14_999 } }) },
      pane: undefined,
      commands: [{ type: "sweepLeftovers" }],
    },
    {
      name: "the only pane, held by a copy stamped 15 000 ms ago, is taken and the holder reaped",
      over: { host: host({ claims: { p1: "holder" }, stamps: { holder: T0 - 15_000 } }) },
      pane: "p1",
      commands: [
        claimsOf("p1"),
        { type: "writeStamp", token: "me", now: T0 },
        { type: "reapCopies", tokens: ["holder"] },
        { type: "sweepLeftovers" },
      ],
    },
    {
      name: "the only pane, held by a copy with no stamp, is taken",
      over: { host: host({ claims: { p1: "holder" } }) },
      pane: "p1",
      commands: [
        claimsOf("p1"),
        { type: "writeStamp", token: "me", now: T0 },
        { type: "reapCopies", tokens: ["holder"] },
        { type: "sweepLeftovers" },
      ],
    },
  ];

  for (const row of rows) {
    it(row.name, () => {
      const [model, commands] = started(row.over);
      assert.equal(model.claim.paneId, row.pane);
      assert.deepEqual(commands, row.commands);
    });
  }

  it("a copy that holds its pane at the start has not been displaced, has no proof pending, and was stamped now", () => {
    const [model] = started();
    assert.deepEqual(model.claim, { paneId: "p1", displaced: false, pendingProof: false, lastStampAt: T0 });
  });

  it("starts nothing and claims nothing under `herdr-app check`", () => {
    const [model, commands] = started({ checking: true });
    assert.equal(model.checking, true);
    assert.equal(model.claim.paneId, undefined);
    assert.deepEqual(commands, []);
    assert.deepEqual(model.state, { phase: "starting", url: "" });
  });
});

describe("the claim after the start", () => {
  it("keeps its pane while a reading shows the claim it wrote", () => {
    const model = holding();
    const { model: next, commands } = run(model, {
      type: "hostRead",
      host: host({ claims: { p1: "me" } }),
      now: T0 + 500,
    });
    assert.equal(next, model);
    assert.deepEqual(commands, []);
  });

  it("is displaced when another copy holds its pane at the beat, and writes nothing over the other's claim", () => {
    const { model, commands } = run(holding(), {
      type: "beatTicked",
      host: host({ claims: { p1: "other" }, stamps: { other: T0 } }),
      now: T0 + 60_000,
    });
    assert.deepEqual(model.claim, { paneId: undefined, displaced: true, pendingProof: false, lastStampAt: undefined });
    assert.deepEqual(commands, [{ type: "beatBrowser" }]);
  });

  it("never takes the pane back without proof once it was displaced, even when the holder is dead", () => {
    const displaced = run(holding(), {
      type: "beatTicked",
      host: host({ claims: { p1: "other" } }),
      now: T0 + 60_000,
    }).model;
    const { model, commands } = run(displaced, {
      type: "hostRead",
      host: host({ claims: { p1: "other" } }),
      now: T0 + 61_000,
    });
    assert.equal(model, displaced);
    assert.deepEqual(commands, []);
  });

  it("takes the pane back with proof: its own focus command, then Herdr naming that pane", () => {
    const displaced = run(holding(), {
      type: "beatTicked",
      host: host({ claims: { p1: "other" } }),
      now: T0 + 60_000,
    }).model;
    const { model, commands } = run(
      displaced,
      { type: "focusRequested" },
      { type: "hostRead", host: host({ claims: { p1: "other" }, focusedPane: "p1" }), now: T0 + 61_000 },
    );
    assert.deepEqual(model.claim, { paneId: "p1", displaced: false, pendingProof: false, lastStampAt: T0 + 61_000 });
    assert.deepEqual(commands, [
      { type: "focusViewport" },
      claimsOf("p1"),
      { type: "writeStamp", token: "me", now: T0 + 61_000 },
      { type: "reapCopies", tokens: ["other"] },
    ]);
  });

  it("keeps its pane and writes its claim again when a reading was taken before its claim was written", () => {
    const { model, commands } = run(holding(), { type: "beatTicked", host: host({ claims: {} }), now: T0 + 60_000 });
    assert.equal(model.claim.paneId, "p1");
    assert.deepEqual(commands, [
      claimsOf("p1"),
      { type: "writeStamp", token: "me", now: T0 + 60_000 },
      { type: "beatBrowser" },
    ]);
  });

  it("loses its pane when the pane closes, and the claims lose its entry", () => {
    const { model, commands } = run(holding(), {
      type: "beatTicked",
      host: host({ openPanes: [], claims: { p1: "me" } }),
      now: T0 + 60_000,
    });
    assert.deepEqual(model.claim, { paneId: undefined, displaced: false, pendingProof: false, lastStampAt: undefined });
    assert.deepEqual(commands, [{ type: "writeClaims", claims: {} }, { type: "beatBrowser" }]);
  });

  it("reaps the copies of panes that closed, and asks for the beat", () => {
    const { commands } = run(holding(), {
      type: "beatTicked",
      host: host({ claims: { p1: "me", p2: "gone" }, openPanes: ["p1"] }),
      now: T0 + 1_000,
    });
    assert.deepEqual(commands, [
      { type: "writeClaims", claims: { p1: "me" } },
      { type: "reapCopies", tokens: ["gone"] },
      { type: "beatBrowser" },
    ]);
  });
});

describe("proof of the pane by focus", () => {
  it("claims the open pane Herdr names as focused after the address bar gained the keyboard, and uses the proof up", () => {
    const { model, commands } = run(
      holdingNone(),
      { type: "addressFocusChanged", focused: true },
      { type: "hostRead", host: host({ openPanes: ["p1", "p2"], focusedPane: "p2" }), now: T0 + 500 },
    );
    assert.deepEqual(model.claim, { paneId: "p2", displaced: false, pendingProof: false, lastStampAt: T0 + 500 });
    assert.deepEqual(commands, [claimsOf("p2"), { type: "writeStamp", token: "me", now: T0 + 500 }]);
  });

  it("ignores the focus Herdr names when the copy's own keyboard did not move", () => {
    const model = holdingNone();
    const { model: next, commands } = run(model, {
      type: "hostRead",
      host: host({ openPanes: ["p1", "p2"], focusedPane: "p2" }),
      now: T0 + 500,
    });
    assert.equal(next, model);
    assert.deepEqual(commands, []);
  });

  it("uses the proof up even when the focused pane is not an open browser pane", () => {
    const { model, commands } = run(
      holdingNone(),
      { type: "focusRequested" },
      { type: "hostRead", host: host({ openPanes: ["p1", "p2"], focusedPane: "p3" }), now: T0 + 500 },
    );
    assert.deepEqual(model.claim, { paneId: undefined, displaced: false, pendingProof: false, lastStampAt: undefined });
    assert.deepEqual(commands, [{ type: "focusViewport" }]);
  });

  it("takes a press on the page as proof too", () => {
    const { model } = run(
      holdingNone(),
      { type: "pointerUsed", input: { kind: "press", event: { button: "left", click_count: 1 } } },
      { type: "hostRead", host: host({ openPanes: ["p1", "p2"], focusedPane: "p1" }), now: T0 + 500 },
    );
    assert.equal(model.claim.paneId, "p1");
  });
});

describe("the liveness stamp", () => {
  const rows: { after: number; stamps: boolean }[] = [
    { after: 1_000, stamps: false },
    { after: 4_999, stamps: false },
    { after: 5_000, stamps: true },
    { after: 5_001, stamps: true },
    { after: 60_000, stamps: true },
  ];
  for (const row of rows) {
    it(`${row.stamps ? "writes" : "does not write"} a stamp ${row.after} ms after the last`, () => {
      const model = holding();
      const { model: next, commands } = run(model, { type: "stampTicked", now: T0 + row.after });
      if (row.stamps) {
        assert.deepEqual(commands, [{ type: "writeStamp", token: "me", now: T0 + row.after }]);
        assert.equal(next.claim.lastStampAt, T0 + row.after);
      } else {
        assert.equal(next, model);
        assert.deepEqual(commands, []);
      }
    });
  }

  it("counts the next period from the stamp it wrote", () => {
    const { commands } = run(
      holding(),
      { type: "stampTicked", now: T0 + 5_000 },
      { type: "stampTicked", now: T0 + 9_999 },
      { type: "stampTicked", now: T0 + 10_000 },
    );
    assert.deepEqual(commands, [
      { type: "writeStamp", token: "me", now: T0 + 5_000 },
      { type: "writeStamp", token: "me", now: T0 + 10_000 },
    ]);
  });

  it("is written by a copy that holds a pane only", () => {
    const model = holdingNone();
    const { model: next, commands } = run(model, { type: "stampTicked", now: T0 + 60_000 });
    assert.equal(next, model);
    assert.deepEqual(commands, []);
  });
});

describe("the visibility of the pane", () => {
  const rows: { name: string; reading: Partial<Parameters<typeof host>[0]>; visible: boolean }[] = [
    { name: "a hidden window hides it", reading: { windowVisible: false }, visible: false },
    { name: "a hidden tab hides it", reading: { tabShown: { t1: false } }, visible: false },
    { name: "a pane in no known tab counts as shown", reading: { tabOfPane: {} }, visible: true },
    { name: "a tab Herdr does not list counts as shown", reading: { tabShown: {} }, visible: true },
  ];
  for (const row of rows) {
    it(`${row.name}`, () => {
      const hidden = run(holding(), { type: "hostRead", host: host({ windowVisible: false }), now: T0 + 500 }).model;
      const from = row.visible ? hidden : holding();
      const { model, commands } = run(from, { type: "hostRead", host: host(row.reading), now: T0 + 1_000 });
      assert.equal(model.visible, row.visible);
      assert.deepEqual(commands, [{ type: "showBrowser", visible: row.visible }]);
    });
  }

  it("tells the browser nothing while the pane stays as visible as it was", () => {
    const model = holding();
    const { model: next, commands } = run(model, { type: "hostRead", host: host(), now: T0 + 500 });
    assert.equal(next, model);
    assert.deepEqual(commands, []);
  });

  it("starts hidden when the window is hidden at the start, and asks nothing about it", () => {
    const [model, commands] = started({ host: host({ windowVisible: false }) });
    assert.equal(model.visible, false);
    assert.equal(
      commands.some((command) => command.type === "showBrowser"),
      false,
    );
  });

  it("follows the tab of the pane it holds, not another tab", () => {
    const { model } = run(holding(), {
      type: "hostRead",
      host: host({ tabOfPane: { p1: "t1", p2: "t2" }, tabShown: { t1: true, t2: false } }),
      now: T0 + 500,
    });
    assert.equal(model.visible, true);
  });
});

describe("the resize wait", () => {
  it("waits for the quiet period after a size change, with the size rounded", () => {
    const { model, commands } = run(holding(), { type: "viewportResized", size: { width: 801.4, height: 500.2 } });
    assert.deepEqual(model.drawn, { width: 801, height: 500 });
    assert.deepEqual(model.resize, { waiting: { width: 801, height: 500 }, request: 1 });
    assert.deepEqual(commands, []);
  });

  it("restarts the wait with a second change, so the first wait answers nothing", () => {
    const { model, commands } = run(
      holding(),
      { type: "viewportResized", size: { width: 801, height: 500 } },
      { type: "viewportResized", size: { width: 900, height: 600 } },
      { type: "resizeWaited", request: 1 },
    );
    assert.deepEqual(model.resize, { waiting: { width: 900, height: 600 }, request: 2 });
    assert.deepEqual(commands, []);
  });

  it("resizes the browser once, to the last size, when the wait of the last change ends", () => {
    const { model, commands } = run(
      holding(),
      { type: "viewportResized", size: { width: 801, height: 500 } },
      { type: "viewportResized", size: { width: 900, height: 600 } },
      { type: "resizeWaited", request: 2 },
      { type: "resizeWaited", request: 2 },
    );
    assert.deepEqual(model.resize, { waiting: undefined, request: 2 });
    assert.deepEqual(model.drawn, { width: 900, height: 600 });
    assert.deepEqual(commands, [{ type: "resizeBrowser", width: 900, height: 600 }]);
  });

  it("asks nothing for a size equal to the one drawn", () => {
    const sized = run(holding(), { type: "viewportResized", size: { width: 801, height: 500 } }).model;
    const { model, commands } = run(sized, { type: "viewportResized", size: { width: 801.3, height: 499.6 } });
    assert.equal(model, sized);
    assert.deepEqual(commands, []);
  });

  const ignored: [string, number, number][] = [
    ["a width that rounds to zero", 0.49, 600],
    ["a height that rounds to zero", 800, 0.49],
    ["a negative width", -5, 600],
    ["a zero height", 800, 0],
  ];
  for (const [name, width, height] of ignored) {
    it(`ignores ${name}`, () => {
      const model = holding();
      const { model: next, commands } = run(model, { type: "viewportResized", size: { width, height } });
      assert.equal(next, model);
      assert.deepEqual(commands, []);
    });
  }

  it("takes a size that rounds up to one pixel", () => {
    const { model } = run(holding(), { type: "viewportResized", size: { width: 0.5, height: 600 } });
    assert.deepEqual(model.drawn, { width: 1, height: 600 });
  });

  it("has no wait to end when none was asked", () => {
    const model = holding();
    const { model: next, commands } = run(model, { type: "resizeWaited", request: 0 });
    assert.equal(next, model);
    assert.deepEqual(commands, []);
  });
});

describe("the address bar", () => {
  it("starts holding the address it was given, and its page's normalized address in the page state", () => {
    const [model] = started({ url: "localhost:3000" });
    assert.equal(model.addressText, "localhost:3000");
    assert.deepEqual(model.state, { phase: "starting", url: "http://localhost:3000" });
  });

  it("starts empty and with no page address when it was given none", () => {
    const [model] = started();
    assert.equal(model.addressText, "");
    assert.deepEqual(model.state, { phase: "starting", url: "" });
  });

  it("shows the page's address when it changes while the bar has no keyboard", () => {
    const { model, commands } = run(holding(), ready("https://a.example/"));
    assert.equal(model.state.url, "https://a.example/");
    assert.equal(model.addressText, "https://a.example/");
    assert.deepEqual(commands, [{ type: "setAddress", text: "https://a.example/" }]);
  });

  it("asks nothing when a frame arrives and the address did not change", () => {
    const { commands } = run(holding(), ready("https://a.example/"), ready("https://a.example/"));
    assert.deepEqual(commands, [{ type: "setAddress", text: "https://a.example/" }]);
  });

  it("asks nothing for a page with no address yet", () => {
    const { commands } = run(holding(), ready(""));
    assert.deepEqual(commands, []);
  });

  it("keeps what is typed while the bar has the keyboard, and shows the page's address when it loses it", () => {
    const { model, commands } = run(
      holding(),
      { type: "addressFocusChanged", focused: true },
      ready("https://a.example/"),
      { type: "addressFocusChanged", focused: false },
    );
    assert.equal(model.addressFocused, false);
    assert.deepEqual(commands, [{ type: "setAddress", text: "https://a.example/" }]);
  });

  it("restores the page's address when the bar loses the keyboard with the address unchanged", () => {
    const { commands } = run(
      holding(),
      ready("https://a.example/"),
      { type: "addressFocusChanged", focused: true },
      { type: "addressFocusChanged", focused: false },
    );
    assert.deepEqual(commands, [
      { type: "setAddress", text: "https://a.example/" },
      { type: "setAddress", text: "https://a.example/" },
    ]);
  });

  it("has nothing to restore when the page has no address", () => {
    const { commands } = run(
      holding(),
      { type: "addressFocusChanged", focused: true },
      { type: "addressFocusChanged", focused: false },
    );
    assert.deepEqual(commands, []);
  });

  it("marks the bar focused and the pane's proof pending when it gains the keyboard", () => {
    const { model } = run(holding(), { type: "addressFocusChanged", focused: true });
    assert.equal(model.addressFocused, true);
    assert.equal(model.claim.pendingProof, true);
  });

  const submits: [string, string][] = [
    ["example.org", "https://example.org"],
    ["localhost:3000", "http://localhost:3000"],
    ["https://example.org/a", "https://example.org/a"],
    ["  ", "about:blank"],
  ];
  for (const [typed, url] of submits) {
    it(`navigates to ${JSON.stringify(url)} for ${JSON.stringify(typed)}, gives the page the keyboard and leaves the bar`, () => {
      const { model, commands } = run(
        holding(),
        { type: "addressFocusChanged", focused: true },
        { type: "addressSubmitted", text: typed },
      );
      assert.equal(model.addressFocused, false);
      assert.deepEqual(commands, [{ type: "focusViewport" }, { type: "navigate", url }]);
    });
  }

  it("shows the page's address once the navigation has been handed over", () => {
    const { commands } = run(holding(), ready("https://a.example/"), { type: "navigated" });
    assert.deepEqual(commands.at(-1), { type: "setAddress", text: "https://a.example/" });
  });

  it("does not overwrite the bar when the navigation is handed over while the bar has the keyboard", () => {
    const { commands } = run(holding(), { type: "addressFocusChanged", focused: true }, { type: "navigated" });
    assert.deepEqual(commands, []);
  });

  it("gives the bar the keyboard when it is clicked", () => {
    const { commands } = run(holding(), { type: "addressClicked" });
    assert.deepEqual(commands, [{ type: "focusAddress" }]);
  });
});

describe("history and the page's own events", () => {
  for (const step of ["back", "forward", "reload"] as const) {
    it(`asks the browser to go ${step}, and changes nothing the screen shows`, () => {
      const model = holding();
      const { model: next, commands } = run(model, { type: "historyPressed", step });
      assert.equal(next, model);
      assert.deepEqual(commands, [{ type: "stepHistory", step }]);
    });
  }

  it("keeps the theme it was read with", () => {
    const { model } = run(holding(), { type: "themeRead", theme: { accent: "#4488ff" } });
    assert.deepEqual(model.theme, { accent: "#4488ff" });
  });

  it("keeps the state the browser reported", () => {
    const { model } = run(holding(), { type: "stateChanged", state: { phase: "missing", url: "", message: "none" } });
    assert.deepEqual(model.state, { phase: "missing", url: "", message: "none" });
  });
});

describe("the pointer and the keys", () => {
  const point = { x: 10, y: 20 };

  it("sends a move to the browser and leaves the model the very same object, so nothing redraws", () => {
    const model = holding();
    const input = { kind: "move", event: { local_position: point } } as const;
    const { model: next, commands } = run(model, { type: "pointerUsed", input });
    assert.equal(next, model);
    assert.deepEqual(commands, [{ type: "sendMouse", input, drawn: { width: 0, height: 0 } }]);
  });

  it("sends a wheel and a release the same way", () => {
    const model = holding();
    const wheel = { kind: "wheel", event: { delta: { x: 0, y: 4 }, local_position: point } } as const;
    const release = { kind: "release", event: { button: "left", click_count: 1, local_position: point } } as const;
    const { model: next, commands } = run(
      model,
      { type: "pointerUsed", input: wheel },
      { type: "pointerUsed", input: release },
    );
    assert.equal(next, model);
    assert.equal(commands.length, 2);
  });

  it("sends the size drawn with each pointer event", () => {
    const sized = run(holding(), { type: "viewportResized", size: { width: 800, height: 600 } }).model;
    const input = { kind: "move", event: { local_position: point } } as const;
    const { commands } = run(sized, { type: "pointerUsed", input });
    assert.deepEqual(commands, [{ type: "sendMouse", input, drawn: { width: 800, height: 600 } }]);
  });

  it("takes the keyboard for the page on a press, and keeps the proof pending", () => {
    const input = { kind: "press", event: { button: "left", click_count: 1, local_position: point } } as const;
    const { model, commands } = run(holding(), { type: "pointerUsed", input });
    assert.equal(model.claim.pendingProof, true);
    assert.deepEqual(commands, [
      { type: "focusViewport" },
      { type: "sendMouse", input, drawn: { width: 0, height: 0 } },
    ]);
  });

  it("sends a key and changes nothing", () => {
    const model = holding();
    const input = { kind: "down", event: { key: "a", key_char: "a" } } as const;
    const { model: next, commands } = run(model, { type: "keyUsed", input });
    assert.equal(next, model);
    assert.deepEqual(commands, [{ type: "sendKey", input }]);
  });

  it("takes the keyboard for the page when the host asks for the focus", () => {
    const { model, commands } = run(holding(), { type: "focusRequested" });
    assert.equal(model.claim.pendingProof, true);
    assert.deepEqual(commands, [{ type: "focusViewport" }]);
  });
});

describe("what the pane is opened with", () => {
  const rows: [string, unknown, string | undefined][] = [
    ["a url", { url: "example.org" }, "example.org"],
    ["a url with spaces around it", { url: "  example.org " }, "example.org"],
    ["an empty url", { url: "" }, undefined],
    ["a url of spaces", { url: "   " }, undefined],
    ["a url that is not text", { url: 7 }, undefined],
    ["no props", undefined, undefined],
    ["props that are not an object", "example.org", undefined],
  ];
  for (const [name, given, url] of rows) {
    it(`reads ${name}`, () => {
      assert.equal(initialUrlOf(given), url);
    });
  }

  it("starts from nothing but what it is given", () => {
    assert.deepEqual(start(launch()), start(launch()));
  });
});
