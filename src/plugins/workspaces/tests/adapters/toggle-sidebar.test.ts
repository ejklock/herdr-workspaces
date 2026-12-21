// Test design: the sidebar's toggle command as the loop runs it, through its adapter, over the stand-in for Herdr that holds
// the layout, the platform and the shared values.
//
// | Case                    | Scenario                                         | Asserts                                                     |
// | wide on Linux           | 268 px, Linux                                    | the width is kept, collapsed is set, the 44 px rail is asked |
// | wide on macOS           | 268 px, macOS                                    | the 76 px rail is asked, which leaves the traffic lights room|
// | boundary                | 159 px, 160 px, no width                         | 159 is the rail; 160 and none are wide                       |
// | the rail                | saved width, none saved                          | the saved width, else 268 px, is asked and collapsed clears  |
import { beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";

register("../ui/switcher/herdr-state-hooks.mjs", import.meta.url);
const stub = await import("../ui/switcher/herdr-state-stub.ts");
const { toggleSidebarAdapter } = await import("#adapters/host-adapters.ts");

const WIDTH_KEY = "sidebar.width";
const COLLAPSED_KEY = "sidebar.collapsed";

/** A layout whose sidebar block is `px` wide, or has no width when `px` is undefined. */
const layoutWith = (px: number | undefined) => ({
  id: "root",
  children: [{ id: "main" }, { id: "sidebar", ...(px === undefined ? {} : { size: { px } }) }],
});

/** Presses the toggle with the sidebar `px` wide, and gives what it did to Herdr, in order. */
function toggled(px: number | undefined, platform = "linux") {
  stub.state.layout = layoutWith(px);
  stub.state.platform = platform;
  toggleSidebarAdapter({ type: "toggleSidebar" });
  return stub.calls.map((call) => [call.verb, ...call.args]);
}

beforeEach(() => {
  stub.reset();
});

describe("toggling the sidebar from its command", () => {
  it("keeps the wide width, sets collapsed and narrows to the 44 px rail on Linux", () => {
    assert.deepEqual(toggled(268), [
      ["setShared", WIDTH_KEY, 268],
      ["setShared", COLLAPSED_KEY, true],
      ["run", "layout.resize", { id: "sidebar", px: 44 }],
    ]);
  });

  it("narrows to the 76 px rail that leaves room for the traffic lights on macOS", () => {
    assert.deepEqual(toggled(268, "macos").at(-1), ["run", "layout.resize", { id: "sidebar", px: 76 }]);
  });

  it("treats 159 px as the rail, and 160 px and an unknown width as wide", () => {
    const writes = (px: number | undefined) => {
      stub.reset();
      return toggled(px)
        .filter((call) => call[0] === "setShared")
        .map((call) => call.slice(1));
    };
    assert.deepEqual(writes(159), [[COLLAPSED_KEY, false]]);
    assert.deepEqual(writes(160), [
      [WIDTH_KEY, 160],
      [COLLAPSED_KEY, true],
    ]);
    assert.deepEqual(writes(undefined), [
      [WIDTH_KEY, undefined],
      [COLLAPSED_KEY, true],
    ]);
  });

  it("widens the rail back to the width it had, and clears collapsed", () => {
    stub.state.shared[WIDTH_KEY] = 300;
    assert.deepEqual(toggled(44), [
      ["setShared", COLLAPSED_KEY, false],
      ["run", "layout.resize", { id: "sidebar", px: 300 }],
    ]);
  });

  it("widens the rail to 268 px when no width was kept", () => {
    assert.deepEqual(toggled(44).at(-1), ["run", "layout.resize", { id: "sidebar", px: 268 }]);
  });
});
