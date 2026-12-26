// Test design: the projects role mounted whole, as the mod's entry mounts it: its readings over the stand-in for Herdr, its field
// on the loop's stand-in for the kit, and its commands through the host interpreter.
import { beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { byId, click, ids, texts } from "../switcher/tree.ts";
import { called, fieldOf, mountRole, storeOf, stub, workspace } from "../dialog/rig.ts";

const { default: Projects } = await import("#roles/projects.ts");

const space = (id: string, name: string, machine: string | null, active = false) => ({
  id,
  name,
  machine,
  active,
  branch: "main",
  tabs: [{ id: `tab-${id}`, index: 1, name: "one" }],
});

beforeEach(() => {
  stub.reset();
  stub.state.shared["workspaces.store"] = storeOf([workspace("w", "Work", { machine: "box" })]);
  stub.state.shared["workspaces.active"] = "w";
  stub.state.spaces = [space("a", "Alpha", "box", true), space("x", "Elsewhere", null), space("b", "Beta", "box")];
});

const open = () => mountRole(Projects, { role: "projects", overlay: "ov1" });
const rows = (host: ReturnType<typeof open>) => ids(host.drawn!).filter((id) => /^project-[a-z]$/.test(id));

describe("the projects role", () => {
  it("lists the active workspace's spaces, and counts an agent shown as a chat", () => {
    stub.state.shared["chat.panes"] = [["p1", "t1"]];
    stub.state.shared["space.colors"] = { b: "#112233" };
    stub.state.panes = [{ pane: "p1", tab: "tab-b", mod: "chat-view" }];
    stub.state.terminals = [{ address: "t1", state: "live", status: "blocked", report: { app: "claude" } }];
    const host = open();
    assert.deepEqual(rows(host), ["project-b", "project-a"]);
    assert.deepEqual(texts(byId(host.drawn!, "project-b")!), ["B", "Beta", "main", "1"]);
    const colored = (id: string) => JSON.stringify(byId(host.drawn!, id)).includes("#112233");
    assert.deepEqual([colored("project-a"), colored("project-b")], [false, true], "the badge has the stored color");
  });

  it("starts with an empty field that has the keyboard, and closes before it shows the project chosen", async () => {
    const host = open();
    assert.equal(fieldOf(host).value(), "");
    assert.equal(fieldOf(host).focusCalls, 1);
    click(byId(host.drawn!, "project-b"));
    await host.idle();
    assert.deepEqual(
      stub.calls.map((call) => [call.verb, ...call.args]),
      [
        ["closeOverlay", "ov1"],
        ["run", "space.select", { id: "b" }],
      ],
    );
    assert.deepEqual(called("closeOverlay"), [["ov1"]]);
  });
});
