import { test } from "node:test";
import assert from "node:assert/strict";
import {
  newSpaceArgs,
  newSpaceIsLocal,
  newSpaceMachine,
  newSpaceOffersFolder,
  newSpacePopupHeight,
  newSpaceStep,
} from "#kernel/new-space.ts";
import { core, cores, loose, storeOf, workspace } from "./fixtures.ts";

test("new space machine: the active workspace's machine", () => {
  assert.equal(newSpaceMachine(core, "base"), "base-digital");
});

test("new space machine: none under Default, for a deleted workspace id and for a workspace with no machine", () => {
  assert.equal(newSpaceMachine(core, undefined), undefined);
  assert.equal(newSpaceMachine(core, "deleted"), undefined);
  assert.equal(newSpaceMachine(core, "loose"), undefined);
});

test("new space args: carry the machine when there is one and are empty otherwise", () => {
  assert.deepEqual(newSpaceArgs(core, "base"), { machine: "base-digital" });
  assert.deepEqual(newSpaceArgs(core, undefined), {});
  assert.deepEqual(newSpaceArgs(core, "loose"), {});
});

test("new space step: a workspace with a core creates the space on that core", () => {
  assert.deepEqual(newSpaceStep(core, "base"), { create: { machine: "base-digital" } });
});

test("new space step: Default, an id the store no longer holds and an empty store create on the local core", () => {
  assert.deepEqual(newSpaceStep(core, undefined), { create: {} });
  assert.deepEqual(newSpaceStep(core, "deleted"), { create: {} });
  assert.deepEqual(newSpaceStep(storeOf([]), "w1"), { create: {} });
});

test("new space step: a workspace with no core opens its edit dialog and creates nothing", () => {
  assert.deepEqual(newSpaceStep(core, "loose"), { edit: loose });
});

test("new space step: a workspace whose machine is an empty string opens its edit dialog", () => {
  const blank = { ...workspace("w1", "Blank"), machine: "" };
  assert.deepEqual(newSpaceStep(storeOf([blank]), "w1"), { edit: blank });
});

const localMachines = [
  { name: "base-digital", target: "sh -c" },
  { name: "planet-argon", target: "ssh base" },
];

test("folder space local: Default and a core listed as this computer", () => {
  assert.equal(newSpaceIsLocal(cores, undefined, localMachines), true);
  assert.equal(newSpaceIsLocal(cores, undefined, undefined), true);
  assert.equal(newSpaceIsLocal(cores, "base", localMachines), true);
});

test("folder space local: a core reached over ssh, unlisted or not yet loaded", () => {
  assert.equal(newSpaceIsLocal(cores, "argon", localMachines), false);
  assert.equal(newSpaceIsLocal(cores, "base", [{ name: "other", target: "sh -c" }]), false);
  assert.equal(newSpaceIsLocal(cores, "base", undefined), false);
});

test("folder space local: a workspace with no core opens Edit, so no folder", () => {
  assert.equal(newSpaceIsLocal(cores, "free", localMachines), false);
});

test("folder space local: malformed machines", () => {
  assert.equal(newSpaceIsLocal(cores, "base", "sh -c"), false);
  assert.equal(newSpaceIsLocal(cores, "base", [{ target: "sh -c" }, null, "x"]), false);
});

test("spaces new menu: the folder item count the popup is sized for", () => {
  assert.equal(newSpaceOffersFolder(cores, "base"), true);
  assert.equal(newSpaceOffersFolder(cores, "argon"), true);
  assert.equal(newSpaceOffersFolder(cores, undefined), true);
  assert.equal(newSpaceOffersFolder(cores, "free"), false);
});

test("folder space local: a core target other than exactly sh -c is not this computer", () => {
  for (const target of ["sh", "sh -c ssh host", "shell", "sh -c ", "SH -C"]) {
    assert.equal(newSpaceIsLocal(cores, "base", [{ name: "base-digital", target }]), false, target);
  }
  assert.equal(newSpaceIsLocal(cores, "base", [{ name: "base-digital", target: "sh -c" }]), true);
});

test("new space popup height: fits one row or two rows of 31px plus 5px padding each side", () => {
  assert.equal(newSpacePopupHeight(1), 41);
  assert.equal(newSpacePopupHeight(2), 72);
});
