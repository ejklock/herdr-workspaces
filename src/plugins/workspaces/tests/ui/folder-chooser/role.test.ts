// Test design: the folder chooser role mounted whole, as the mod's entry mounts it: the program, the real path field on the loop's
// stand-in for the kit, and the host interpreter over the stand-in for Herdr.
//
// | Case                | Scenario                                              | Asserts                                                         |
// | the first listing   | the dialog opens                                      | the host's `exec` verb runs `sh` on the machine, with the deadline |
// | the answer          | `exec` answers a listing                              | the folders are drawn; the field holds the resolved folder      |
// | the field           | the dialog opens                                      | `~` is the text, selected, with the keyboard taken once         |
// | Create              | a listing answered, Create pressed                    | the host is asked to make the space, then to close the overlay  |
// | Cancel              | Cancel pressed                                        | the host is asked to close the overlay                          |
import { beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { inputStateOf } from "@herdr-ade/view-program/testing";
import { byId, click, ids } from "../switcher/tree.ts";
import { called, mountRole, stub } from "../dialog/rig.ts";
import { listed } from "./rig.ts";

const { default: FolderChooser } = await import("#roles/folder-chooser.ts");

const PROPS = {
  role: "folder-chooser",
  overlay: "ov1",
  machine: "acme-core",
  create: { machine: "acme-core", name: "App" },
};

beforeEach(() => {
  stub.reset();
});

const open = async () => {
  const host = mountRole(FolderChooser, PROPS);
  await host.idle();
  return host;
};

describe("the folder chooser role", () => {
  it("lists `~` on the machine it was opened for through the host's `exec` verb, with the ten-second deadline", async () => {
    await open();
    const [call, ...others] = called("exec");
    assert.deepEqual(others, []);
    const [command, args, options] = call as [string, string[], object];
    assert.equal(command, "sh");
    assert.equal(args[3], "~");
    assert.deepEqual(options, { on: "acme-core", timeout: 10000 });
  });

  it("draws the folders the machine listed and puts the folder it resolved in the field", async () => {
    stub.state.execAnswer = () => listed("/home/me", "alpha", "beta");
    const host = await open();
    assert.deepEqual(
      ids(host.drawn!).filter((id) => /^fc-\d+$/.test(id)),
      ["fc-0", "fc-1", "fc-2"],
    );
    assert.equal(inputStateOf(host.drawn!)?.value(), "/home/me");
  });

  it("starts with `~` in the field, all of it selected, and the keyboard taken once", () => {
    const host = mountRole(FolderChooser, PROPS);
    const field = inputStateOf(host.drawn!);
    assert.equal(field?.value(), "~");
    assert.deepEqual(field?.selected_range(), { start: 0, end: 1 });
    assert.equal(field?.focusCalls, 1);
  });

  it("asks the host to make the space in the listed folder and then to close the overlay", async () => {
    stub.state.execAnswer = () => listed("/home/me", "alpha");
    const host = await open();
    click(byId(host.drawn!, "fc-create"));
    await host.idle();
    assert.deepEqual(called("run"), [["space.new", { machine: "acme-core", name: "App", folder: "/home/me" }]]);
    assert.deepEqual(called("closeOverlay"), [["ov1"]]);
  });

  it("asks the host to close the overlay on Cancel, and makes no space", async () => {
    const host = await open();
    click(byId(host.drawn!, "fc-cancel"));
    await host.idle();
    assert.deepEqual(called("closeOverlay"), [["ov1"]]);
    assert.deepEqual(called("run"), []);
  });
});
