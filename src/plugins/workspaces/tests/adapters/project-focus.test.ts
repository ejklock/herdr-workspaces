// Test design: what putting a space in focus asks of Herdr, over the stand-in for Herdr.
//
// | Case                     | Scenario                                                | Asserts                                      |
// | another space            | the window shows s1, the ask is for s2                  | the switch, the space, then its last file    |
// | the shown space          | asked by its id, as its card does, and by none, a key   | the switch and the space; no file is brought |
// | a window of its own      | the new window already shows the space it was opened for | the last file comes back                     |
// | no such space            | an id Herdr does not list                               | nothing                                      |
import { beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { LAST_FILES_SHARED } from "@herdr-ade/kernel";
import { PROJECT_FOCUS_KEY } from "#kernel/focus.ts";

register("../ui/switcher/herdr-state-hooks.mjs", import.meta.url);
const stub = await import("../ui/switcher/herdr-state-stub.ts");
const { focusSpaceAdapter } = await import("#adapters/project-focus.ts");

const SWITCHED = { verb: "setShared", args: [PROJECT_FOCUS_KEY, true] };
const selected = (id: string) => ({ verb: "run", args: ["space.select", { id }] });
const fileShown = (pane: string) => ({ verb: "run", args: ["pane.focus", { pane }] });

/** What was asked of Herdr, its reads left out. */
const asked = () => stub.calls.filter(({ verb }) => verb === "setShared" || verb === "run");

beforeEach(() => {
  stub.reset();
  stub.state.spaces = [
    { id: "s1", active: true, tabs: [{ id: "t1" }, { id: "t2" }] },
    { id: "s2", active: false, tabs: [{ id: "t3" }] },
  ];
  stub.state.panes = [
    { pane: "p2", tab: "t2" },
    { pane: "p3", tab: "t3" },
  ];
  stub.state.shared[LAST_FILES_SHARED] = {
    s1: { path: "/w/a.ts", on: null, pane: "p2" },
    s2: { path: "/x/b.ts", on: null, pane: "p3" },
  };
});

describe("putting a space in focus", () => {
  it("brings back the file last open in a space the window did not show", () => {
    focusSpaceAdapter({ type: "focusSpace", space: "s2" });
    assert.deepEqual(asked(), [SWITCHED, selected("s2"), fileShown("p3")]);
  });

  it("keeps what the shown space shows, asked by its id or by the key command", () => {
    focusSpaceAdapter({ type: "focusSpace", space: "s1" });
    assert.deepEqual(asked(), [SWITCHED, selected("s1")]);
    stub.calls.length = 0;
    focusSpaceAdapter({ type: "focusSpace" });
    assert.deepEqual(asked(), [SWITCHED, selected("s1")]);
  });

  it("brings the file back in a window opened for the space, which already shows it", () => {
    focusSpaceAdapter({ type: "focusSpace", space: "s1", newWindow: true });
    assert.deepEqual(asked(), [SWITCHED, selected("s1"), fileShown("p2")]);
  });

  it("asks nothing for a space Herdr does not list", () => {
    focusSpaceAdapter({ type: "focusSpace", space: "gone" });
    assert.deepEqual(asked(), []);
  });
});
