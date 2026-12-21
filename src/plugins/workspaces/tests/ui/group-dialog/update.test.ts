// Test design: what each message of the field does to the group dialog's model and which commands it asks for, driven through
// the program's public entry (`#ui/group-dialog/index.ts`) with no loop and no host.
//
// | Case              | Scenario                                                        | Asserts                                                      |
// | name changed      | a reason is shown; the text changes, to the same text and not   | the name is taken and the reason cleared both times          |
// | Enter pressed     | after a change; again; while a write is in flight               | one write of the typed name; none while one is in flight     |
// | the keyboard      | the field loses it and gets it back                             | the model follows                                            |
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { driveUpdate } from "@herdr-ade/view-program/testing";
// oxlint-disable-next-line import/no-unassigned-import -- the import is for its effect: it registers the stand-ins
import "../dialog/rig.ts";

const { groupDialogProgram } = await import("#ui/group-dialog/index.ts");

const { program } = groupDialogProgram({}, { theme: () => ({}) as never });
const { init, update } = program;

const [START] = init({ role: "group-dialog", overlay: "ov2", space: "s1" });
const run = (model: typeof START, ...msgs: Parameters<typeof update>[1][]) => driveUpdate(update, model, msgs);

describe("the name of the group", () => {
  it("takes each change and clears the reason, even when the text is what the model already held", () => {
    const refused = run(START, { type: "storeRefused", error: "Enter a name." }).model;
    assert.equal(refused.error, "Enter a name.");
    const same = update(refused, { type: "nameChanged", text: "" })[0];
    assert.deepEqual([same.name, same.error], ["", undefined]);
    const typed = update(refused, { type: "nameChanged", text: "Build" })[0];
    assert.deepEqual([typed.name, typed.error], ["Build", undefined]);
  });

  it("follows the keyboard leaving the field and coming back", () => {
    assert.equal(START.nameFocused, true);
    const left = run(START, { type: "nameFocused", focused: false });
    assert.equal(left.model.nameFocused, false);
    assert.equal(run(left.model, { type: "nameFocused", focused: true }).model.nameFocused, true);
  });
});

describe("Enter in the field", () => {
  it("saves a new group with the name typed before it and the space the dialog was opened for", () => {
    const saved = run(START, { type: "nameChanged", text: "Build" }, { type: "nameSubmitted" });
    assert.equal(saved.model.saving, true);
    assert.deepEqual(saved.commands, [
      { type: "changeStore", change: { kind: "newGroup", name: "Build", space: "s1" } },
    ]);
  });

  it("renames the group it was opened for", () => {
    const [renaming] = init({ overlay: "ov2", group: "g1", name: "Old" });
    const saved = run(renaming, { type: "nameChanged", text: "Fresh" }, { type: "nameSubmitted" });
    assert.deepEqual(saved.commands, [
      { type: "changeStore", change: { kind: "renameGroup", group: "g1", name: "Fresh" } },
    ]);
  });

  it("asks for nothing more while a write is in flight, and again once it was refused", () => {
    const once = run(START, { type: "nameChanged", text: "Build" }, { type: "nameSubmitted" });
    assert.deepEqual(run(once.model, { type: "nameSubmitted" }, { type: "nameSubmitted" }).commands, []);
    assert.equal(run(once.model, { type: "storeRefused", error: "x" }, { type: "nameSubmitted" }).commands.length, 1);
  });
});
