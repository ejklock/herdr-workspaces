// Test design: the names every list of the sidebar gives the spaces, over the stand-in for Herdr.
//
// | Case               | Scenario                                                 | Asserts                                      |
// | a chat's space     | the agent of an unnamed space is shown as a chat         | the space list and the adapter name its folder |
// | no chat            | the same space with its terminal                         | Herdr's name, and no read of the terminals   |
import { beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { CHAT_FOLDERS_SHARED, CHAT_PANES_SHARED } from "@herdr-ade/kernel";

register("../ui/switcher/herdr-state-hooks.mjs", import.meta.url);
const stub = await import("../ui/switcher/herdr-state-stub.ts");
const { listedSpaces } = await import("#adapters/space-list.ts");
const { spacesReads } = await import("#adapters/spaces.ts");

beforeEach(() => {
  stub.reset();
  stub.state.spaces = [{ id: "s1", name: "se-guard", named: false, folder: "/w/se-guard", tabs: [{ id: "t1" }] }];
  stub.state.panes = [{ pane: "p1", tab: "t1", terminal: null, cwd: null, mod: "chat-view" }];
  stub.state.terminals = [{ address: "box/t9", cwd: "/w/app" }];
});

describe("the spaces as the sidebar lists them", () => {
  it("name the space of a chat after the folder its agent works in, in every list", () => {
    stub.state.shared[CHAT_PANES_SHARED] = [["p1", "box/t9"]];
    assert.deepEqual([listedSpaces()[0]?.name, spacesReads.spaces()[0]?.name], ["app", "app"]);
    stub.state.shared[CHAT_FOLDERS_SHARED] = [["box/t9", "/w/moved"]];
    assert.deepEqual([listedSpaces()[0]?.name, spacesReads.spaces()[0]?.name], ["moved", "moved"]);
  });

  it("are looked at where the agent behind the chat works, for the folder and the branch on the card", () => {
    stub.state.shared[CHAT_PANES_SHARED] = [["p1", "box/t9"]];
    assert.equal(spacesReads.panes()[0]?.cwd, "/w/app");
  });

  it("keep Herdr's names while no agent is shown as a chat", () => {
    assert.deepEqual([listedSpaces()[0]?.name, spacesReads.spaces()[0]?.name], ["se-guard", "se-guard"]);
  });
});
