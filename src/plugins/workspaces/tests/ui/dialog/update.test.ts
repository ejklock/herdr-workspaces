// Test design: what each message does to the workspace dialog's model and which commands it asks for, driven through the
// program's public entry (`#ui/dialog/index.ts`) with no loop and no host, and what a store change does to a store (the shared
// entry `#ui/name-dialog/index.ts`).
//
// | Case                          | Scenario                                                      | Asserts                                                   |
// | starting state                | no props; an edit's props; props of the wrong type            | defaults, the edit's fields, junk ignored; the cores list |
// | name changed                  | the same text; another text with an error shown               | the name taken and the error cleared both times           |
// | Enter pressed                 | after a change; again; while a write is in flight             | one write with the typed name; none while one is in flight |
// | write settled                 | created; edited; deleted; refused                             | the commands that follow, the reason shown, saving ends   |
// | escape                        | idle; saving                                                  | closes; asks for nothing                                  |
// | store change                  | create, edit, vanished, delete, group rename, new group       | the store, the refusal and the id made                    |
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { driveUpdate } from "@herdr-ade/view-program/testing";
// oxlint-disable-next-line import/no-unassigned-import -- the import is for its effect: it registers the stand-ins
import "./rig.ts";

const { dialogProgram } = await import("#ui/dialog/index.ts");
const { applyDialogChange } = await import("#ui/name-dialog/index.ts");

const { program } = dialogProgram({}, { theme: () => ({}) as never });
const { init, update } = program;

const [START] = init({ role: "dialog", overlay: "ov1" });
const EDITING = init({
  role: "dialog",
  overlay: "ov1",
  id: "b",
  name: "Beta",
  icon: "server",
  color: "ansi3",
  machine: "c",
})[0];
const run = (model: typeof START, ...msgs: Parameters<typeof update>[1][]) => driveUpdate(update, model, msgs);

describe("the starting state", () => {
  it("makes a workspace with the first icon and color and asks for the cores", () => {
    const [model, commands] = init({ role: "dialog", overlay: "ov1" });
    assert.deepEqual(
      { id: model.id, name: model.name, icon: model.icon, color: model.color, machine: model.machine },
      { id: undefined, name: "", icon: "folder", color: "ansi6", machine: undefined },
    );
    assert.equal(model.overlay, "ov1");
    assert.equal(model.saving, false);
    assert.equal(model.confirming, false);
    assert.deepEqual(model.cores, { kind: "loading" });
    assert.deepEqual(commands, [{ type: "listCores", id: undefined }]);
  });

  it("starts from the fields of the workspace it edits, and asks for the cores with its id", () => {
    const [model, commands] = init({ id: "b", name: "Beta", icon: "server", color: "ansi3", machine: "c" });
    assert.deepEqual(
      { id: model.id, name: model.name, icon: model.icon, color: model.color, machine: model.machine },
      { id: "b", name: "Beta", icon: "server", color: "ansi3", machine: "c" },
    );
    assert.deepEqual(commands, [{ type: "listCores", id: "b" }]);
  });

  it("ignores props that are not text, and starts with no overlay when the host gave none", () => {
    const [model] = init({ id: 7, name: null, icon: {}, color: [], machine: false });
    assert.equal(model.id, undefined);
    assert.equal(model.name, "");
    assert.equal(model.icon, "folder");
    assert.equal(model.color, "ansi6");
    assert.equal(model.machine, undefined);
    assert.equal(model.overlay, "");
    assert.equal(init(undefined)[0].overlay, "");
  });
});

describe("what was read", () => {
  it("takes each change of the name and clears the reason, even when the text is what the model already held", () => {
    const refused = run(START, { type: "storeRefused", error: "Enter a name." }).model;
    assert.equal(refused.error, "Enter a name.");
    const same = update(refused, { type: "nameChanged", text: "" })[0];
    assert.deepEqual([same.name, same.error], ["", undefined]);
    const typed = update(refused, { type: "nameChanged", text: "A" })[0];
    assert.deepEqual([typed.name, typed.error], ["A", undefined]);
  });

  it("keeps the reason when an icon or a color is picked, and clears it when a core is", () => {
    const refused = run(START, { type: "storeRefused", error: "Enter a name." }).model;
    const picked = run(refused, { type: "iconChosen", icon: "clock" }, { type: "colorChosen", color: "ansi1" }).model;
    assert.deepEqual([picked.icon, picked.color, picked.error], ["clock", "ansi1", "Enter a name."]);
    const bound = update(picked, { type: "coreChosen", machine: "c" })[0];
    assert.deepEqual([bound.machine, bound.error], ["c", undefined]);
  });

  it("follows the keyboard of the field and the theme, and the cores listed or refused", () => {
    const cores = [{ name: "c", state: "connected" }];
    const model = run(
      START,
      { type: "nameFocused", focused: false },
      { type: "themeRead", theme: { accent: "#123456" } as never },
      { type: "coresListed", cores },
    ).model;
    assert.equal(model.nameFocused, false);
    assert.equal(model.theme["accent"], "#123456");
    assert.deepEqual(model.cores, { kind: "listed", cores });
    assert.deepEqual(update(model, { type: "coresFailed", message: "no" })[0].cores, { kind: "failed", message: "no" });
  });

  it("asks the field for the keyboard once, when the refocus is due", () => {
    assert.equal(START.refocusPending, true);
    const [model, commands] = update(START, { type: "refocusDue" });
    assert.equal(model.refocusPending, false);
    assert.deepEqual(commands, [{ type: "focusName" }]);
  });
});

describe("saving", () => {
  const FIELDS = { name: "Beta", icon: "server", color: "ansi3", machine: "c" };

  it("writes the fields as typed, for a new workspace and for an edit, and holds the dialog open meanwhile", () => {
    const made = run(START, { type: "nameChanged", text: " New " }, { type: "saveRequested" });
    assert.equal(made.model.saving, true);
    assert.deepEqual(made.commands, [
      {
        type: "changeStore",
        change: {
          kind: "saveWorkspace",
          id: undefined,
          fields: { name: " New ", icon: "folder", color: "ansi6", machine: undefined },
        },
      },
    ]);
    const edited = run(EDITING, { type: "saveRequested" });
    assert.deepEqual(edited.commands, [
      { type: "changeStore", change: { kind: "saveWorkspace", id: "b", fields: FIELDS } },
    ]);
  });

  it("saves on Enter with the name typed before it, and on no Enter that comes while a write is in flight", () => {
    const once = run(START, { type: "nameChanged", text: "Typed" }, { type: "nameSubmitted" });
    assert.equal(once.commands.length, 1);
    assert.equal(once.model.saving, true);
    assert.deepEqual(once.commands[0], {
      type: "changeStore",
      change: {
        kind: "saveWorkspace",
        id: undefined,
        fields: { name: "Typed", icon: "folder", color: "ansi6", machine: undefined },
      },
    });
    const again = run(once.model, { type: "nameSubmitted" }, { type: "nameSubmitted" });
    assert.deepEqual(again.commands, []);
    const settled = run(once.model, { type: "storeRefused", error: "x" }, { type: "nameSubmitted" });
    assert.equal(settled.commands.length, 1);
  });

  it("makes the workspace it created the active one, then closes", () => {
    const saving = run(START, { type: "saveRequested" }).model;
    const done = update(saving, {
      type: "storeWritten",
      change: { kind: "saveWorkspace", id: undefined, fields: { name: "A", icon: "folder", color: "ansi6" } },
      created: "a",
    });
    assert.equal(done[0].saving, false);
    assert.deepEqual(done[1], [
      { type: "setShared", key: "workspaces.active", value: "a" },
      { type: "closeOverlay", id: "ov1" },
    ]);
  });

  it("only closes after an edit, which makes nothing", () => {
    const saving = run(EDITING, { type: "saveRequested" }).model;
    const done = update(saving, {
      type: "storeWritten",
      change: { kind: "saveWorkspace", id: "b", fields: FIELDS },
      created: undefined,
    });
    assert.deepEqual(done[1], [{ type: "closeOverlay", id: "ov1" }]);
  });

  it("shows the reason of a refused write and lets the dialog be saved or closed again", () => {
    const saving = run(START, { type: "saveRequested" }).model;
    const refused = update(saving, { type: "storeRefused", error: "Enter a name." })[0];
    assert.equal(refused.saving, false);
    assert.equal(refused.error, "Enter a name.");
    assert.equal(run(refused, { type: "saveRequested" }).commands.length, 1);
    assert.deepEqual(update(refused, { type: "cancelRequested" })[1], [{ type: "closeOverlay", id: "ov1" }]);
  });

  it("writes nothing while a write is in flight", () => {
    const saving = run(START, { type: "saveRequested" }).model;
    assert.deepEqual(update(saving, { type: "saveRequested" })[1], []);
    assert.deepEqual(update(saving, { type: "cancelRequested" })[1], []);
  });
});

describe("deleting", () => {
  it("asks for confirmation first, and writes the delete only when it is confirmed", () => {
    const asked = run(EDITING, { type: "deleteRequested" });
    assert.equal(asked.model.confirming, true);
    assert.deepEqual(asked.commands, []);
    const confirmed = run(asked.model, { type: "deleteConfirmed" });
    assert.equal(confirmed.model.saving, true);
    assert.deepEqual(confirmed.commands, [{ type: "changeStore", change: { kind: "deleteWorkspace", id: "b" } }]);
  });

  it("moves the active workspace to Default when it was the one deleted, then closes", () => {
    const deleting = run(EDITING, { type: "deleteConfirmed" }).model;
    const done = update(deleting, {
      type: "storeWritten",
      change: { kind: "deleteWorkspace", id: "b" },
      created: undefined,
    });
    assert.deepEqual(done[1], [
      { type: "releaseActive", id: "b" },
      { type: "closeOverlay", id: "ov1" },
    ]);
  });

  it("deletes nothing when the dialog makes a workspace", () => {
    assert.deepEqual(run(START, { type: "deleteConfirmed" }).commands, []);
  });
});

const fields = (name: string, extra: object = {}) => ({ name, icon: "clock", color: "ansi1", ...extra });

describe("what a store change does to a store", () => {
  const store = {
    version: 1 as const,
    workspaces: [
      { id: "a", name: "Alpha", icon: "folder", color: "ansi2" },
      { id: "b", name: "Beta", icon: "folder", color: "ansi2", machine: "core-b" },
    ],
    assign: { s1: "b" },
    groups: [{ id: "g", name: "G", workspace: "b" }],
    grouped: { s1: "g" },
  };
  const world = { active: null, spaces: [{ id: "s1", machine: null }] };
  const refusal = (change: Parameters<typeof applyDialogChange>[1]) => applyDialogChange(store, change, world).outcome;

  it("makes a workspace with a free id, and tells which", () => {
    const applied = applyDialogChange(
      store,
      { kind: "saveWorkspace", id: undefined, fields: fields("Alpha 2") },
      world,
    );
    assert.equal(applied.created, "alpha-2");
    assert.ok("store" in applied.outcome);
    assert.deepEqual(applied.outcome.store.workspaces.at(-1), {
      id: "alpha-2",
      name: "Alpha 2",
      icon: "clock",
      color: "ansi1",
    });
  });

  it("refuses a duplicate name, an empty one and a core that is taken, as the store does", () => {
    assert.deepEqual(refusal({ kind: "saveWorkspace", id: undefined, fields: fields("alpha") }), {
      error: 'A workspace named "alpha" already exists.',
    });
    assert.deepEqual(refusal({ kind: "saveWorkspace", id: undefined, fields: fields("  ") }), {
      error: "Enter a name.",
    });
    assert.deepEqual(refusal({ kind: "saveWorkspace", id: "a", fields: fields("A", { machine: "core-b" }) }), {
      error: 'The core "core-b" already belongs to Beta.',
    });
  });

  it("edits in place, keeping the id, and unbinds the core when the fields name none", () => {
    const applied = applyDialogChange(
      store,
      { kind: "saveWorkspace", id: "b", fields: fields("Beta 2", { machine: undefined }) },
      world,
    );
    assert.equal(applied.created, undefined);
    assert.ok("store" in applied.outcome);
    assert.deepEqual(applied.outcome.store.workspaces[1], { id: "b", name: "Beta 2", icon: "clock", color: "ansi1" });
    assert.deepEqual(applied.outcome.store.assign, { s1: "b" });
  });

  it("refuses an edit of a workspace that is gone", () => {
    assert.deepEqual(
      applyDialogChange(store, { kind: "saveWorkspace", id: "zz", fields: fields("Z") }, world).outcome,
      {
        error: "This workspace no longer exists.",
      },
    );
  });

  it("deletes a workspace with its assignments and groups", () => {
    const { outcome } = applyDialogChange(store, { kind: "deleteWorkspace", id: "b" }, world);
    assert.ok("store" in outcome);
    assert.deepEqual(outcome.store, {
      version: 1,
      workspaces: [{ id: "a", name: "Alpha", icon: "folder", color: "ansi2" }],
      assign: {},
    });
  });

  it("renames a group, and makes one in the active workspace with the space in it", () => {
    const renamed = applyDialogChange(store, { kind: "renameGroup", group: "g", name: "H" }, world).outcome;
    assert.ok("store" in renamed);
    assert.deepEqual(renamed.store.groups, [{ id: "g", name: "H", workspace: "b" }]);
    const made = applyDialogChange(
      store,
      { kind: "newGroup", name: "New", space: "s1" },
      { active: null, spaces: [{ id: "s1", machine: null }] },
    ).outcome;
    assert.ok("store" in made);
    assert.deepEqual(made.store.groups?.at(-1), { id: "new", name: "New" });
    assert.equal(made.store.grouped?.["s1"], "new");
  });
});
