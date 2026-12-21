// Test design: the mod's entry mounted on the scripted host with each real role, over the stand-in for Herdr. The host's `View`
// runs `init` when script code constructs a view, so an entry that hands its life to a role built as a view fails here as it fails
// in the app, and a role started twice shows in the count of programs the roles start.
//
// | Case                 | Scenario                                              | Asserts                                                       |
// | each role draws      | the entry is mounted with the props of each role      | the role is drawn, not the "no role" text                     |
// | each role starts once| the same mounts                                       | the roles started exactly one program                         |
// | closing              | each mounted entry is closed                          | nothing throws                                                |
import { beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { ScriptedHost } from "@herdr-ade/view-program/testing";
import { texts } from "../ui/switcher/tree.ts";

const world = globalThis as unknown as { startedPrograms: unknown[] };
world.startedPrograms = [];

register("./herdr-entry-hooks.mjs", import.meta.url);
const stub = await import("./herdr-entry-stub.ts");
const { default: Workspaces } = await import("../../src/main.ts");

/** The props each role is given by the layout or the overlay that opens it. */
const ROLE_PROPS: Readonly<Record<string, Record<string, unknown>>> = {
  spaces: { role: "spaces" },
  agents: { role: "agents" },
  chrome: { role: "chrome", header: true },
  status: { role: "status" },
  menu: { role: "menu", overlay: "ov1" },
  switcher: { role: "switcher", overlay: "ov1" },
  dialog: { role: "dialog", overlay: "ov1" },
  "group-dialog": { role: "group-dialog", overlay: "ov1" },
  "folder-chooser": {
    role: "folder-chooser",
    overlay: "ov1",
    machine: "acme-core",
    create: { machine: "acme-core", name: "App" },
  },
};

beforeEach(() => {
  stub.reset();
  world.startedPrograms = [];
  Object.assign(globalThis, { localStorage: { getItem: () => null, setItem: () => {} } });
});

describe("the mod's entry with each real role", () => {
  for (const [role, props] of Object.entries(ROLE_PROPS)) {
    it(`draws the ${role} role and starts one program for it`, async () => {
      const host = new ScriptedHost(Workspaces as never, props, {}, []);
      host.settle();
      await host.idle();
      assert.notEqual(host.drawn, null);
      const drawnTexts = typeof host.drawn === "string" ? [host.drawn] : texts(host.drawn!);
      assert.ok(!drawnTexts.some((text) => text.startsWith("workspaces: no role")), "the entry found no role");
      assert.equal(world.startedPrograms.length, 1);
      host.close();
    });
  }
});
