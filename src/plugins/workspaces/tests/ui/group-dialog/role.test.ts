// Test design: the group dialog role mounted whole, as the mod's entry mounts it, over the stand-in for Herdr that holds the store
// file and the spaces the host lists.
//
// | Case                       | Scenario                                                         | Asserts                                                  |
// | new group                  | type a name, press Create                                        | the group is in the active workspace; the dialog closes  |
// | new group for a space      | open for a space of Default; and for a space of a workspace      | the group is made and the space is in it                 |
// | rename                     | open for a group, type, press Save                               | the group keeps its id and members; the dialog closes    |
// | Enter                      | press Enter in the field, twice while the write is in flight     | one write                                                |
// | Enter in the frame of a key| type and press Enter with no draw between; twice; after the stop | the whole typed name is written once; nothing after the stop |
// | a change clears the reason | a reason is shown; the text changes and returns before a draw    | the reason is gone                                       |
// | empty name                 | nothing, then spaces                                             | "Enter a name."; nothing written; the dialog stays       |
// | name taken                 | the name of a group of the same workspace, in another case       | refused with the reason; the same name in another workspace is allowed |
// | the group vanished         | rename a group the store lost                                    | "This group no longer exists."; nothing written          |
// | the space is not listed    | a new group for a space the host does not list here              | the whole change is refused: no group is made            |
// | stale write retried        | another window changes the file once between read and write      | the change lands on the fresh file                       |
// | the folder cannot be made  | the program that makes it fails                                  | "Could not save: mkdir ..."; nothing written             |
// | Escape and Cancel          | press each; Escape while the write does not settle               | closes with no write; stays open while writing           |
// | the field                  | the keyboard leaves it                                           | the border stays in the accent; taken again at 600 ms    |
import { beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { byId, callArgs, click, ids, texts } from "../switcher/tree.ts";
import {
  called,
  enterInField,
  fieldFrame,
  fieldOf,
  fileHolds,
  moveKeyboard,
  mountRole,
  pressEnter,
  pressKey,
  stub,
  storeInFile,
  storeOf,
  typeInField,
  typeName,
  workspace,
  writes,
} from "../dialog/rig.ts";

const { default: GroupDialog } = await import("#roles/group-dialog.ts");

const PROPS = { role: "group-dialog", overlay: "ov2" };
const ACTIVE = "workspaces.active";

const space = (id: string, machine: string | null = null) => ({ id, name: id, machine, tabs: [] });
const group = (id: string, name: string, workspaceId?: string) => ({
  id,
  name,
  ...(workspaceId === undefined ? {} : { workspace: workspaceId }),
});

beforeEach(() => {
  stub.reset();
});

const open = async (props: object = {}) => {
  const host = mountRole(GroupDialog, { ...PROPS, ...props });
  await host.idle();
  return host;
};

const press = async (host: Awaited<ReturnType<typeof open>>, id: string) => {
  click(byId(host.drawn!, id));
  await host.idle();
};

const errorOf = (host: Awaited<ReturnType<typeof open>>) => texts(byId(host.drawn!, "gd-error")!).join("");

describe("making a group", () => {
  it("makes it in Default with the name typed and closes", async () => {
    fileHolds(storeOf([]));
    const host = await open();
    assert.ok(texts(host.drawn!).includes("New group"));
    assert.deepEqual(texts(byId(host.drawn!, "gd-save")!), ["Create"]);
    typeName(host, "Build Tools");
    await press(host, "gd-save");
    assert.deepEqual(storeInFile(), {
      version: 1,
      workspaces: [],
      assign: {},
      groups: [group("build-tools", "Build Tools")],
    });
    assert.deepEqual(called("exec")[0], ["/bin/mkdir", ["-p", "/users/me/.config/herdr-app/workspaces"]]);
    assert.deepEqual(called("closeOverlay"), [["ov2"]]);
    assert.deepEqual(called("setShared"), []);
  });

  it("makes it in the active workspace", async () => {
    fileHolds(storeOf([workspace("a", "Alpha")]));
    stub.state.shared[ACTIVE] = "a";
    const host = await open();
    typeName(host, "Docs");
    await press(host, "gd-save");
    assert.deepEqual(storeInFile()["groups"], [group("docs", "Docs", "a")]);
  });

  it("puts the space it was opened for in the new group, in Default and in a workspace", async () => {
    fileHolds(storeOf([]));
    stub.state.spaces = [space("s1"), space("s2")];
    const inDefault = await open({ space: "s1" });
    typeName(inDefault, "Mine");
    await press(inDefault, "gd-save");
    assert.deepEqual(storeInFile(), {
      version: 1,
      workspaces: [],
      assign: {},
      groups: [group("mine", "Mine")],
      grouped: { s1: "mine" },
    });

    stub.reset();
    fileHolds(storeOf([workspace("a", "Alpha", { machine: "core-a" })]));
    stub.state.shared[ACTIVE] = "a";
    stub.state.spaces = [space("r1", "core-a"), space("s1")];
    const inWorkspace = await open({ space: "r1" });
    typeName(inWorkspace, "Remote");
    await press(inWorkspace, "gd-save");
    assert.deepEqual(storeInFile()["groups"], [group("remote", "Remote", "a")]);
    assert.deepEqual(storeInFile()["grouped"], { r1: "remote" });
  });

  it("refuses the whole change when the space is not listed in the active workspace, making no group", async () => {
    fileHolds(storeOf([]));
    stub.state.spaces = [space("s1")];
    const before = stub.state.files["/users/me/.config/herdr-app/workspaces/workspaces.json"];
    const host = await open({ space: "elsewhere" });
    typeName(host, "Mine");
    await press(host, "gd-save");
    assert.equal(errorOf(host), "That space is not listed in this workspace.");
    assert.equal(writes(), 0);
    assert.equal(stub.state.files["/users/me/.config/herdr-app/workspaces/workspaces.json"], before);
    assert.deepEqual(called("closeOverlay"), []);
  });

  it("saves on Enter, and a second Enter while the write is in flight writes nothing more", async () => {
    stub.state.writeHangs = 1;
    const host = await open();
    typeName(host, "Once");
    pressEnter(host);
    pressEnter(host);
    await host.idle();
    assert.equal(writes(), 1);
    assert.deepEqual(called("closeOverlay"), []);
  });
});

describe("Enter in the frame of the last key", () => {
  it("saves the whole typed name with no draw between the key and Enter", async () => {
    fileHolds(storeOf([]));
    const host = await open();
    typeInField(host, "Bui");
    typeInField(host, "Build");
    enterInField(host);
    await host.idle();
    assert.equal(writes(), 1);
    assert.deepEqual(storeInFile()["groups"], [group("build", "Build")]);
  });

  it("writes once for two Enters with no draw between", async () => {
    const host = await open();
    typeInField(host, "Twice");
    enterInField(host);
    enterInField(host);
    await host.idle();
    assert.equal(writes(), 1);
  });

  it("sends nothing to the dialog once its view stopped, so a late Enter writes nothing", async () => {
    const host = await open();
    host.close();
    typeInField(host, "Late");
    enterInField(host);
    await host.idle();
    assert.equal(writes(), 0);
  });
});

describe("a name that is refused", () => {
  it("keeps the dialog open and writes nothing for an empty name or one of spaces", async () => {
    const host = await open();
    await press(host, "gd-save");
    assert.equal(errorOf(host), "Enter a name.");
    typeName(host, "   ");
    await press(host, "gd-save");
    assert.equal(errorOf(host), "Enter a name.");
    assert.equal(writes(), 0);
    assert.deepEqual(called("closeOverlay"), []);
  });

  it("clears the reason once the text changes", async () => {
    const host = await open();
    await press(host, "gd-save");
    typeName(host, "N");
    assert.equal(errorOf(host), "");
  });

  it("clears the reason on the next change even when the text returns to what it was before the draw", async () => {
    const host = await open();
    await press(host, "gd-save");
    assert.equal(errorOf(host), "Enter a name.");
    typeInField(host, "N");
    typeInField(host, "");
    host.settle();
    assert.equal(errorOf(host), "");
  });

  it("refuses the name of a group of the same workspace, ignoring case, and allows it in another workspace", async () => {
    fileHolds(storeOf([workspace("a", "Alpha")], { groups: [group("build", "Build", "a")] }));
    stub.state.shared[ACTIVE] = "a";
    const host = await open();
    typeName(host, "BUILD");
    await press(host, "gd-save");
    assert.equal(errorOf(host), 'A group named "BUILD" already exists.');
    assert.equal(writes(), 0);
    assert.deepEqual(called("closeOverlay"), []);

    stub.reset();
    fileHolds(storeOf([workspace("a", "Alpha")], { groups: [group("build", "Build", "a")] }));
    const inDefault = await open();
    typeName(inDefault, "Build");
    await press(inDefault, "gd-save");
    assert.deepEqual(
      (storeInFile()["groups"] as { id: string }[]).map((g) => g.id),
      ["build", "build-2"],
    );
  });

  it("reports a folder that cannot be made, and writes nothing", async () => {
    stub.state.execAnswer = () => ({ code: 1, stdout: "", stderr: "read-only volume\n" });
    const host = await open();
    typeName(host, "Build");
    await press(host, "gd-save");
    assert.equal(
      errorOf(host),
      "Could not save: mkdir /users/me/.config/herdr-app/workspaces failed: read-only volume",
    );
    assert.equal(writes(), 0);
  });
});

const storeWithGroups = () =>
  storeOf([workspace("a", "Alpha")], {
    groups: [group("g1", "Old", "a"), group("g2", "Other", "a")],
    grouped: { s1: "g1" },
  });

describe("renaming a group", () => {
  it("starts with the group's name selected, and renames it keeping its id and members", async () => {
    fileHolds(storeWithGroups());
    const host = await open({ group: "g1", name: "Old" });
    assert.ok(texts(host.drawn!).includes("Rename group"));
    assert.deepEqual(texts(byId(host.drawn!, "gd-save")!), ["Save"]);
    assert.equal(fieldOf(host).value(), "Old");
    assert.deepEqual(fieldOf(host).selected_range(), { start: 0, end: 3 });
    typeName(host, "Fresh");
    await press(host, "gd-save");
    assert.deepEqual(storeInFile()["groups"], [group("g1", "Fresh", "a"), group("g2", "Other", "a")]);
    assert.deepEqual(storeInFile()["grouped"], { s1: "g1" });
    assert.deepEqual(called("closeOverlay"), [["ov2"]]);
  });

  it("lets a group keep its own name in another case, and refuses another group's name", async () => {
    fileHolds(storeWithGroups());
    const host = await open({ group: "g1", name: "Old" });
    typeName(host, "OLD");
    await press(host, "gd-save");
    assert.deepEqual((storeInFile()["groups"] as { name: string }[])[0]?.name, "OLD");

    stub.reset();
    fileHolds(storeWithGroups());
    const clash = await open({ group: "g1", name: "Old" });
    typeName(clash, "other");
    await press(clash, "gd-save");
    assert.equal(errorOf(clash), 'A group named "other" already exists.');
  });

  it("refuses to rename a group the store no longer holds, and writes nothing", async () => {
    fileHolds(storeOf([workspace("a", "Alpha")]));
    const host = await open({ group: "g1", name: "Old" });
    typeName(host, "Fresh");
    await press(host, "gd-save");
    assert.equal(errorOf(host), "This group no longer exists.");
    assert.equal(writes(), 0);
    assert.deepEqual(called("closeOverlay"), []);
  });

  it("retries a write the file's change made stale, on the content the file holds then", async () => {
    fileHolds(storeWithGroups());
    const host = await open({ group: "g1", name: "Old" });
    stub.state.checkExpected = true;
    let reads = 0;
    stub.state.afterRead = () => {
      reads += 1;
      if (reads === 1)
        fileHolds(storeOf([workspace("a", "Alpha")], { groups: [group("g1", "Old", "a"), group("g3", "New", "a")] }));
    };
    typeName(host, "Fresh");
    await press(host, "gd-save");
    assert.deepEqual(storeInFile()["groups"], [group("g1", "Fresh", "a"), group("g3", "New", "a")]);
    assert.deepEqual(called("closeOverlay"), [["ov2"]]);
  });

  it("shows the reason and stays open when the file keeps changing", async () => {
    fileHolds(storeWithGroups());
    const host = await open({ group: "g1", name: "Old" });
    stub.state.checkExpected = true;
    let reads = 0;
    stub.state.afterRead = () => {
      reads += 1;
      fileHolds(storeOf([workspace("a", `Alpha ${reads}`)], { groups: [group("g1", "Old", "a")] }));
    };
    typeName(host, "Fresh");
    await press(host, "gd-save");
    assert.match(errorOf(host), /^The workspaces file kept changing; try again\./);
    assert.deepEqual(called("closeOverlay"), []);
  });
});

describe("cancelling", () => {
  it("closes on Cancel and on Escape without writing, and Escape stops the key", async () => {
    const host = await open();
    typeName(host, "Typed");
    await press(host, "gd-cancel");
    assert.deepEqual(called("closeOverlay"), [["ov2"]]);
    const stops = pressKey(host, "group-dialog", "escape");
    await host.idle();
    assert.equal(stops, 1);
    assert.deepEqual(called("closeOverlay"), [["ov2"], ["ov2"]]);
    assert.equal(writes(), 0);
  });

  it("lets any other key travel on", async () => {
    const host = await open();
    assert.equal(pressKey(host, "group-dialog", "a"), 0);
    assert.deepEqual(called("closeOverlay"), []);
  });

  it("stays open on Escape and Cancel while a write is in flight", async () => {
    stub.state.writeHangs = 1;
    const host = await open();
    typeName(host, "Build");
    await press(host, "gd-save");
    pressKey(host, "group-dialog", "escape");
    await press(host, "gd-cancel");
    assert.deepEqual(called("closeOverlay"), []);
  });
});

describe("the name field", () => {
  it("keeps its border in the accent when the keyboard leaves, and takes the keyboard again at 600 ms", async () => {
    const host = await open();
    const border = () => callArgs(fieldFrame(host), "border_color")?.[0];
    assert.equal(border(), "#4488ff");
    moveKeyboard(host, "blur");
    assert.equal(border(), "#4488ff");
    assert.equal(fieldOf(host).focusCalls, 1);
    host.advance(600);
    await host.idle();
    assert.equal(fieldOf(host).focusCalls, 2);
  });

  it("draws the name field, a spacer and the two buttons, Cancel first", async () => {
    const host = await open();
    assert.deepEqual(
      ids(host.drawn!).filter((id) => id.startsWith("gd-") || id === "group-dialog"),
      ["group-dialog", "gd-error", "gd-cancel", "gd-save"],
    );
  });
});
