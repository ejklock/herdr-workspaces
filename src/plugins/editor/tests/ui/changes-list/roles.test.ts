// Test design: the mod's entry for a row's confirmation dialog, a row's menu and the list, mounted on the loop's scripted host over
// the fake Herdr. The host's `View` runs `init` when script code constructs a view, so an entry whose router builds its role as a view
// fails here as it fails in the app; a role started twice takes the keyboard's focus handle twice.
//
// | Case         | Scenario                                       | Asserts                                                |
// | confirmation | the props name the confirm role                | the dialog draws its title; one focus handle was made |
// | menu         | the props name the menu role                   | the menu draws; one focus handle was made             |
// | the list     | no role in the props                           | the list draws its header; one focus handle was made  |
import { beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { ScriptedHost, findNode } from "../diff-pane/loop.ts";
import { deleteProps } from "#list/confirm.ts";
import { menuProps } from "#list/menus.ts";
import { FakeRepo, ROOT, fake, focusTerminalIn, work } from "./rig.ts";

const ENTRY = "../../../src/mods/editor-changes/main.ts";

type Mounted = ConstructorParameters<typeof ScriptedHost>[0];

/** The mod's entry mounted with the props Herdr gives the view, drawn once. */
async function mountEntry(props: Record<string, unknown> | undefined): Promise<ScriptedHost> {
  fake.world.props = props;
  const { default: Entry } = (await import(ENTRY)) as { default: Mounted };
  const host = new ScriptedHost(Entry, props, {}, []);
  await work(host);
  return host;
}

const hasId = (host: ScriptedHost, id: string): boolean =>
  typeof host.drawn !== "string" &&
  findNode(host.drawn!, (node) => node.calls.some((call) => call.name === "id" && call.args[0] === id)) !== undefined;

beforeEach(() => {
  fake.resetWorld();
  focusTerminalIn(ROOT);
  new FakeRepo().install();
});

describe("the mod's entry with each role", () => {
  it("draws the confirmation dialog the props describe, and takes one focus handle for it", async () => {
    const host = await mountEntry({ ...deleteProps({ root: ROOT, on: null, name: "topic" }), overlay: "ov1" });
    assert.ok(hasId(host, "confirm"));
    assert.equal(host.focusHandles.length, 1);
  });

  it("draws the row's menu the props describe, and takes one focus handle for it", async () => {
    const props = menuProps({
      root: ROOT,
      on: null,
      target: { kind: "branch", name: "topic" },
      items: [{ id: "switch", label: "Switch" }],
    });
    const host = await mountEntry({ ...props, overlay: "ov1" });
    assert.ok(hasId(host, "menu"));
    assert.equal(host.focusHandles.length, 1);
  });

  it("draws the list when the props name no role, and takes one focus handle for it", async () => {
    const host = await mountEntry(undefined);
    assert.ok(hasId(host, "changes"));
    assert.equal(host.focusHandles.length, 1);
  });
});
