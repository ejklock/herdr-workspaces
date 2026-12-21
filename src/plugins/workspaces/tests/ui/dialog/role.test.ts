// Test design: the workspace dialog role mounted whole, as the mod's entry mounts it: its fields and buttons are drawn on the
// recording kit, its writes go through the real adapters and the host interpreter, and the stand-in for Herdr holds the store file.
//
// | Case                          | Scenario                                                         | Asserts                                                    |
// | create                        | type a name, press Create                                        | the store holds it, it becomes active, the dialog closes   |
// | create with Enter             | type a name, press Enter in the field                            | the same write; one write for two Enter presses            |
// | Enter in the frame of the key | type and press Enter with no draw between; twice                 | the whole typed name is written, once                      |
// | a change clears the reason    | a reason is shown; the text changes and returns before a draw    | the reason is gone                                         |
// | empty name                    | nothing, then spaces, then Create                                | nothing written, the dialog stays, "Enter a name."         |
// | the error follows the text    | an error is shown, the text changes                              | the error is gone; an icon click keeps it                  |
// | name taken                    | a name that differs from an existing one only in case            | refused with the reason; nothing written                   |
// | edit                          | rename a workspace with its icon, color and core kept            | same id, new name, other workspaces and assignments kept   |
// | edit of a vanished workspace  | the store lost it                                                | "This workspace no longer exists."; nothing written        |
// | icon, color and core          | pick each, press Save                                            | the store holds the picks; the picked ones are marked      |
// | delete                        | Delete, Confirm delete; the active workspace is the deleted one  | removed with its assignments; the active key is Default    |
// | delete, another is active     | Confirm delete                                                   | the active key stays                                       |
// | stale write retried           | another window changes the file once between read and write      | the change lands on the fresh file                         |
// | stale write every time        | another window changes it on every read                          | the reason is shown, the dialog stays, Esc closes it       |
// | the file cannot be made       | the program that makes the folder fails                          | "Could not save: mkdir ..."; nothing written               |
// | Escape and Cancel             | press each                                                       | the dialog closes with no write; Esc stops the key         |
// | Escape while writing          | the write does not settle yet                                    | the dialog stays open                                      |
// | cores                         | hc lists three; one belongs to another workspace; it fails       | the chips, "None" first; the reason on failure             |
// | field focus                   | the dialog starts; the keyboard leaves and returns               | taken at the start and once more; the border follows       |
// | after the view stops          | the view closes; then a name is typed and Enter pressed          | nothing is written                                         |
import { beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { byId, callArgs, click, ids, texts } from "../switcher/tree.ts";
import {
  STORE_FILE,
  called,
  fieldFrame,
  enterInField,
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
} from "./rig.ts";

const { default: Dialog } = await import("#roles/dialog.ts");

const PROPS = { role: "dialog", overlay: "ov1" };
const ACTIVE = "workspaces.active";

const listing = (...machines: object[]) => ({ code: 0, stdout: JSON.stringify({ machines }), stderr: "" });
const attached = (name: string, state = "connected") => ({ name, state, target: "ssh" });

beforeEach(() => {
  stub.reset();
  stub.state.hcAnswer = () => listing();
});

const open = async (props: object = PROPS) => {
  const host = mountRole(Dialog, { ...PROPS, ...props });
  await host.idle();
  return host;
};

const press = async (host: Awaited<ReturnType<typeof open>>, id: string) => {
  click(byId(host.drawn!, id));
  await host.idle();
};

const errorOf = (host: Awaited<ReturnType<typeof open>>) => texts(byId(host.drawn!, "wd-error")!).join("");

describe("making a workspace", () => {
  it("writes the typed name with the first icon and color, makes it the active workspace and closes", async () => {
    fileHolds(storeOf([workspace("a", "Alpha")]));
    const host = await open();
    assert.ok(texts(host.drawn!).includes("New workspace"));
    typeName(host, "Beta Test");
    await press(host, "wd-save");
    assert.deepEqual(storeInFile(), {
      version: 1,
      workspaces: [workspace("a", "Alpha"), { id: "beta-test", name: "Beta Test", icon: "folder", color: "ansi6" }],
      assign: {},
    });
    assert.deepEqual(called("exec")[0], ["/bin/mkdir", ["-p", "/users/me/.config/herdr-app/workspaces"]]);
    assert.deepEqual(called("setShared"), [[ACTIVE, "beta-test"]]);
    assert.deepEqual(called("closeOverlay"), [["ov1"]]);
  });

  it("makes the store when the file does not exist yet", async () => {
    const host = await open();
    typeName(host, "First");
    await press(host, "wd-save");
    assert.deepEqual(storeInFile(), {
      version: 1,
      workspaces: [{ id: "first", name: "First", icon: "folder", color: "ansi6" }],
      assign: {},
    });
  });

  it("saves on Enter in the field, and a second Enter while the write is in flight writes nothing more", async () => {
    stub.state.writeHangs = 1;
    const host = await open();
    typeName(host, "Gamma");
    pressEnter(host);
    pressEnter(host);
    await host.idle();
    assert.equal(writes(), 1);
    assert.deepEqual(called("closeOverlay"), []);
  });

  it("saves the whole typed name when Enter comes in the same frame as the last key, with no draw between", async () => {
    const host = await open();
    typeInField(host, "Gam");
    typeInField(host, "Gamma");
    enterInField(host);
    await host.idle();
    assert.equal(writes(), 1);
    assert.deepEqual(
      (storeInFile()["workspaces"] as { name: string }[]).map((w) => w.name),
      ["Gamma"],
    );
  });

  it("writes once for two Enters with no draw between", async () => {
    const host = await open();
    typeInField(host, "Delta");
    enterInField(host);
    enterInField(host);
    await host.idle();
    assert.equal(writes(), 1);
  });

  it("keeps the dialog open and writes nothing for an empty name or one of spaces", async () => {
    const host = await open();
    await press(host, "wd-save");
    assert.equal(writes(), 0);
    assert.deepEqual(called("closeOverlay"), []);
    assert.equal(errorOf(host), "Enter a name.");
    typeName(host, "   ");
    await press(host, "wd-save");
    assert.equal(writes(), 0);
    assert.deepEqual(called("closeOverlay"), []);
    assert.equal(errorOf(host), "Enter a name.");
  });

  it("clears the reason once the text changes, and keeps it when an icon is picked", async () => {
    const host = await open();
    await press(host, "wd-save");
    await press(host, "wd-icon-server");
    assert.equal(errorOf(host), "Enter a name.");
    typeName(host, "N");
    assert.equal(errorOf(host), "");
  });

  it("clears the reason on the next change even when the text returns to what it was before the draw", async () => {
    const host = await open();
    await press(host, "wd-save");
    assert.equal(errorOf(host), "Enter a name.");
    typeInField(host, "N");
    typeInField(host, "");
    host.settle();
    assert.equal(errorOf(host), "");
  });

  it("refuses a name an existing workspace has, ignoring case, and writes nothing", async () => {
    fileHolds(storeOf([workspace("a", "Alpha")]));
    const before = stub.state.files[STORE_FILE];
    const host = await open();
    typeName(host, "ALPHA");
    await press(host, "wd-save");
    assert.equal(errorOf(host), 'A workspace named "ALPHA" already exists.');
    assert.equal(writes(), 0);
    assert.equal(stub.state.files[STORE_FILE], before);
    assert.deepEqual(called("closeOverlay"), []);
  });

  it("reports a folder that cannot be made, and writes nothing", async () => {
    stub.state.execAnswer = () => ({ code: 1, stdout: "", stderr: "read-only volume\n" });
    const host = await open();
    typeName(host, "Alpha");
    await press(host, "wd-save");
    assert.equal(
      errorOf(host),
      "Could not save: mkdir /users/me/.config/herdr-app/workspaces failed: read-only volume",
    );
    assert.equal(writes(), 0);
    assert.deepEqual(called("closeOverlay"), []);
  });
});

const editedStore = () =>
  storeOf([workspace("a", "Alpha"), workspace("b", "Beta", { icon: "server", color: "ansi3", machine: "core-b" })], {
    assign: { s1: "b", s2: "a" },
  });

describe("editing a workspace", () => {
  const EDIT = { id: "b", name: "Beta", icon: "server", color: "ansi3", machine: "core-b" };

  it("starts with the workspace's name selected, and its icon, color and core marked", async () => {
    fileHolds(editedStore());
    stub.state.hcAnswer = () => listing(attached("core-b"), attached("core-c"));
    const host = await open(EDIT);
    assert.ok(texts(host.drawn!).includes("Edit workspace"));
    assert.equal(fieldOf(host).value(), "Beta");
    assert.deepEqual(fieldOf(host).selected_range(), { start: 0, end: 4 });
    const border = (id: string) => callArgs(byId(host.drawn!, id), "border_color")?.[0];
    assert.equal(border("wd-icon-server"), "#4488ff");
    assert.notEqual(border("wd-icon-folder"), "#4488ff");
    assert.equal(border("wd-color-ansi3"), "#eeeeee");
    assert.notEqual(border("wd-color-ansi6"), "#eeeeee");
    assert.equal(border("wd-core-core-b"), "#4488ff");
    assert.notEqual(border("wd-core-core-c"), "#4488ff");
    assert.deepEqual(
      ids(host.drawn!).filter((id) => ["wd-save", "wd-delete", "wd-cancel"].includes(id)),
      ["wd-delete", "wd-cancel", "wd-save"],
    );
  });

  it("renames in place: the id, the assignments and the other workspaces stay, and no workspace becomes active", async () => {
    fileHolds(editedStore());
    stub.state.hcAnswer = () => listing(attached("core-b"));
    const host = await open(EDIT);
    typeName(host, "Beta Two");
    await press(host, "wd-save");
    assert.deepEqual(storeInFile(), {
      version: 1,
      workspaces: [
        workspace("a", "Alpha"),
        workspace("b", "Beta Two", { icon: "server", color: "ansi3", machine: "core-b" }),
      ],
      assign: { s1: "b", s2: "a" },
    });
    assert.deepEqual(called("setShared"), []);
    assert.deepEqual(called("closeOverlay"), [["ov1"]]);
  });

  it("saves the icon, color and core that were picked, and unbinds the core when None is picked", async () => {
    fileHolds(editedStore());
    stub.state.hcAnswer = () => listing(attached("core-b"), attached("core-c", "not_connected"));
    const host = await open(EDIT);
    await press(host, "wd-icon-clock");
    await press(host, "wd-color-ansi1");
    await press(host, "wd-core-core-c");
    assert.equal(callArgs(byId(host.drawn!, "wd-icon-clock"), "border_color")?.[0], "#4488ff");
    assert.equal(callArgs(byId(host.drawn!, "wd-color-ansi1"), "border_color")?.[0], "#eeeeee");
    await press(host, "wd-save");
    assert.deepEqual((storeInFile()["workspaces"] as object[])[1], {
      id: "b",
      name: "Beta",
      icon: "clock",
      color: "ansi1",
      machine: "core-c",
    });

    stub.reset();
    stub.state.hcAnswer = () => listing(attached("core-b"));
    fileHolds(editedStore());
    const again = await open(EDIT);
    await press(again, "wd-core-none");
    await press(again, "wd-save");
    assert.deepEqual((storeInFile()["workspaces"] as object[])[1], {
      id: "b",
      name: "Beta",
      icon: "server",
      color: "ansi3",
    });
  });

  it("refuses to save a workspace the store no longer holds, and writes nothing", async () => {
    fileHolds(storeOf([workspace("a", "Alpha")]));
    const host = await open(EDIT);
    typeName(host, "Beta Two");
    await press(host, "wd-save");
    assert.equal(errorOf(host), "This workspace no longer exists.");
    assert.equal(writes(), 0);
    assert.deepEqual(called("closeOverlay"), []);
  });
});

const storeToDeleteFrom = () =>
  storeOf([workspace("a", "Alpha"), workspace("b", "Beta")], {
    assign: { s1: "b", s2: "a" },
    groups: [{ id: "g", name: "G", workspace: "b" }],
    grouped: { s1: "g" },
  });

describe("deleting a workspace", () => {
  const EDIT = { id: "b", name: "Beta", icon: "folder", color: "ansi2" };

  it("asks for confirmation first: Delete writes nothing and shows Confirm delete", async () => {
    fileHolds(storeToDeleteFrom());
    const host = await open(EDIT);
    await press(host, "wd-delete");
    assert.equal(writes(), 0);
    assert.deepEqual(called("closeOverlay"), []);
    assert.equal(byId(host.drawn!, "wd-delete"), undefined);
    assert.deepEqual(texts(byId(host.drawn!, "wd-confirm")!), ["Confirm delete"]);
  });

  it("removes the workspace with its assignments and groups, moves the active key to Default and closes", async () => {
    fileHolds(storeToDeleteFrom());
    stub.state.shared[ACTIVE] = "b";
    const host = await open(EDIT);
    await press(host, "wd-delete");
    await press(host, "wd-confirm");
    assert.deepEqual(storeInFile(), { version: 1, workspaces: [workspace("a", "Alpha")], assign: { s2: "a" } });
    assert.equal(stub.state.shared[ACTIVE], null);
    assert.deepEqual(called("closeOverlay"), [["ov1"]]);
  });

  it("leaves the active key alone when another workspace is active", async () => {
    fileHolds(storeToDeleteFrom());
    stub.state.shared[ACTIVE] = "a";
    const host = await open(EDIT);
    await press(host, "wd-delete");
    await press(host, "wd-confirm");
    assert.equal(stub.state.shared[ACTIVE], "a");
    assert.deepEqual(called("setShared"), []);
    assert.deepEqual(called("closeOverlay"), [["ov1"]]);
  });
});

describe("a store another window changes", () => {
  it("retries a write the file's change made stale, on the content the file holds then", async () => {
    fileHolds(storeOf([workspace("a", "Alpha")]));
    const host = await open();
    stub.state.checkExpected = true;
    let reads = 0;
    stub.state.afterRead = () => {
      reads += 1;
      if (reads === 1) fileHolds(storeOf([workspace("a", "Alpha"), workspace("z", "Zed")]));
    };
    typeName(host, "Beta");
    await press(host, "wd-save");
    assert.deepEqual(
      (storeInFile()["workspaces"] as { id: string }[]).map((w) => w.id),
      ["a", "z", "beta"],
    );
    assert.deepEqual(called("closeOverlay"), [["ov1"]]);
  });

  it("shows the reason and keeps the dialog open when the file keeps changing, and Esc then closes it", async () => {
    fileHolds(storeOf([workspace("a", "Alpha")]));
    const host = await open();
    stub.state.checkExpected = true;
    let reads = 0;
    stub.state.afterRead = () => {
      reads += 1;
      fileHolds(storeOf([workspace("a", `Alpha ${reads}`)]));
    };
    typeName(host, "Beta");
    await press(host, "wd-save");
    assert.match(errorOf(host), /^The workspaces file kept changing; try again\./);
    assert.deepEqual(called("closeOverlay"), []);
    pressKey(host, "workspace-dialog", "escape");
    await host.idle();
    assert.deepEqual(called("closeOverlay"), [["ov1"]]);
  });
});

describe("cancelling", () => {
  it("closes on Cancel and on Escape without writing, and Escape stops the key", async () => {
    fileHolds(storeOf([workspace("a", "Alpha")]));
    const host = await open();
    typeName(host, "Typed");
    await press(host, "wd-cancel");
    assert.deepEqual(called("closeOverlay"), [["ov1"]]);
    const stops = pressKey(host, "workspace-dialog", "escape");
    await host.idle();
    assert.equal(stops, 1);
    assert.deepEqual(called("closeOverlay"), [["ov1"], ["ov1"]]);
    assert.equal(writes(), 0);
  });

  it("lets any other key travel on", async () => {
    const host = await open();
    assert.equal(pressKey(host, "workspace-dialog", "a"), 0);
    await host.idle();
    assert.deepEqual(called("closeOverlay"), []);
  });

  it("stays open on Escape and Cancel while a write is in flight, because Herdr cancels a closed overlay's tasks", async () => {
    stub.state.writeHangs = 1;
    const host = await open();
    typeName(host, "Alpha");
    await press(host, "wd-save");
    pressKey(host, "workspace-dialog", "escape");
    await press(host, "wd-cancel");
    assert.deepEqual(called("closeOverlay"), []);
  });
});

describe("the Core row", () => {
  it("lists None and the attached cores no other workspace has, a core that is not connected with its state", async () => {
    fileHolds(storeOf([workspace("a", "Alpha", { machine: "taken" })]));
    stub.state.hcAnswer = () =>
      listing(attached("zeta"), attached("alpha", "not_connected"), attached("taken"), {
        name: "tmp",
        temporary: true,
      });
    const host = await open();
    const chips = ids(host.drawn!).filter((id) => id.startsWith("wd-core-"));
    assert.deepEqual(chips, ["wd-core-none", "wd-core-alpha", "wd-core-zeta"]);
    assert.deepEqual(texts(byId(host.drawn!, "wd-core-alpha")!), ["alpha (not connected)"]);
    assert.deepEqual(texts(byId(host.drawn!, "wd-core-zeta")!), ["zeta"]);
    assert.deepEqual(called("hc"), [[["machine", "ls", "--json"]]]);
  });

  it("shows Loading until the machines are listed, and the reason when they cannot be", async () => {
    const host = mountRole(Dialog, PROPS);
    assert.deepEqual(texts(byId(host.drawn!, "wd-cores-loading")!), ["Loading…"]);
    await host.idle();
    assert.equal(byId(host.drawn!, "wd-cores-loading"), undefined);

    stub.reset();
    stub.state.hcAnswer = () => ({ code: 3, stdout: "", stderr: "no daemon\n" });
    const failed = await open();
    assert.deepEqual(texts(byId(failed.drawn!, "wd-cores-error")!), ["Could not list the cores: no daemon"]);
    assert.equal(byId(failed.drawn!, "wd-core-none"), undefined);

    stub.reset();
    stub.state.hcAnswer = () => ({ code: 0, stdout: "not json", stderr: "" });
    const garbled = await open();
    const [reason] = texts(byId(garbled.drawn!, "wd-cores-error")!);
    assert.match(reason ?? "", /^Could not list the cores: /);
  });

  it("keeps the edited workspace's own core first as not attached when hc no longer lists it", async () => {
    fileHolds(storeOf([workspace("b", "Beta", { machine: "gone" })]));
    stub.state.hcAnswer = () => listing(attached("core-c"));
    const host = await open({ id: "b", name: "Beta", machine: "gone" });
    assert.deepEqual(
      ids(host.drawn!).filter((id) => id.startsWith("wd-core-")),
      ["wd-core-none", "wd-core-gone", "wd-core-core-c"],
    );
    assert.deepEqual(texts(byId(host.drawn!, "wd-core-gone")!), ["gone (not attached)"]);
  });
});

describe("the name field", () => {
  it("takes the keyboard at the start and once more 600 ms later, and not again", async () => {
    const host = await open();
    assert.equal(fieldOf(host).focusCalls, 1);
    host.advance(599);
    assert.equal(fieldOf(host).focusCalls, 1);
    host.advance(1);
    await host.idle();
    assert.equal(fieldOf(host).focusCalls, 2);
    host.advance(5000);
    assert.equal(fieldOf(host).focusCalls, 2);
  });

  it("draws its border in the accent while it holds the keyboard, and in the input color when it does not", async () => {
    const host = await open();
    const border = () => callArgs(fieldFrame(host), "border_color")?.[0];
    assert.equal(border(), "#4488ff");
    moveKeyboard(host, "blur");
    assert.notEqual(border(), "#4488ff");
    moveKeyboard(host, "focus");
    assert.equal(border(), "#4488ff");
  });

  it("sends nothing to the dialog once its view stopped, so a late Enter writes nothing", async () => {
    const host = await open();
    host.close();
    typeInField(host, "Late");
    enterInField(host);
    await host.idle();
    assert.equal(writes(), 0);
  });

  it("starts empty with nothing selected for a new workspace", async () => {
    const host = await open();
    assert.equal(fieldOf(host).value(), "");
    assert.deepEqual(fieldOf(host).selected_range(), { start: 0, end: 0 });
  });
});
