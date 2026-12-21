import { test } from "node:test";
import assert from "node:assert/strict";
import { newSpaceArgs } from "#kernel/new-space.ts";
import { sidebarSections } from "#kernel/rows.ts";
import {
  activeWorkspace,
  assignSpace,
  canMoveSpace,
  createGroup,
  createWorkspace,
  deleteGroup,
  deleteWorkspace,
  dialogCores,
  ensureStoreDir,
  loadStore,
  moveToGroup,
  newGroupId,
  newWorkspaceId,
  parseStore,
  readStoreOnce,
  renameGroup,
  renameWorkspace,
  serializeStore,
  settledStore,
  showsCoreRow,
  spaceGroup,
  storeFromShared,
  storeHome,
  storePaths,
  updateStore,
  visibleSpaces,
  workspaceGroups,
} from "#kernel/store.ts";
import { argon, base, core, everySpace, groupedStore, grp, loose, space, storeOf, workspace } from "./fixtures.ts";

// An in-memory file with the app's optimistic write: a stale snapshot is refused.
function fakeFile(initial) {
  const file = {
    text: initial,
    writes: 0,
    read: async () => file.text,
    write: async (_path, text, expected) => {
      if (file.text !== expected) throw new Error("stale");
      file.text = text;
      file.writes += 1;
    },
  };
  return file;
}

test("store: missing file or empty text gives an empty store without an error", () => {
  for (const text of [undefined, "", "  \n"]) {
    assert.deepEqual(parseStore(text), { store: storeOf([]), error: undefined });
  }
});

test("store: a valid file round-trips byte-identical", () => {
  const text = serializeStore(storeOf([workspace("w1", "Acme"), workspace("w2", "Beta")], { s1: "w1", "m/s2": "w2" }));
  const { store, error } = parseStore(text);
  assert.equal(error, undefined);
  assert.equal(serializeStore(store), text);
});

test("store: malformed JSON gives an empty store and a reported error", () => {
  const { store, error } = parseStore("{not json");
  assert.deepEqual(store, storeOf([]));
  assert.match(error, /JSON/i);
});

test("store: a version other than 1 gives an empty store and a reported error", () => {
  const { store, error } = parseStore(
    JSON.stringify({ version: 2, workspaces: [workspace("w1", "Acme")], assign: {} }),
  );
  assert.deepEqual(store, storeOf([]));
  assert.match(error, /version/);
});

test("store: a workspace missing id or name is dropped and the rest is kept", () => {
  const text = JSON.stringify(
    storeOf([
      { name: "No id", icon: "layers", color: "accent" },
      { id: "w2", icon: "layers", color: "accent" },
      workspace("w3", "Kept"),
    ]),
  );
  assert.deepEqual(parseStore(text).store.workspaces, [workspace("w3", "Kept")]);
});

test("store: a duplicate workspace id drops the later entry", () => {
  const text = JSON.stringify(storeOf([workspace("w1", "First"), workspace("w1", "Second")]));
  assert.deepEqual(parseStore(text).store.workspaces, [workspace("w1", "First")]);
});

test("store: an assignment to an unknown workspace is dropped and the others stay", () => {
  const text = JSON.stringify(storeOf([workspace("w1", "Acme")], { s1: "w1", s2: "gone" }));
  assert.deepEqual(parseStore(text).store.assign, { s1: "w1" });
});

test("cached store: an absent value gives the empty store", () => {
  assert.deepEqual(storeFromShared(undefined), storeOf([]));
});

test("cached store: a valid store object equals the store parsed from its serialized text", () => {
  const cached = storeOf([workspace("w1", "Acme"), workspace("w2", "Beta")], { s1: "w1", "m/s2": "w2" });
  assert.deepEqual(storeFromShared(cached), parseStore(serializeStore(cached)).store);
  assert.deepEqual(storeFromShared(cached), cached);
});

test("cached store: a malformed workspace and an unknown assignment are cleaned like file text", () => {
  const cached = storeOf([{ name: "No id" }, workspace("w1", "Acme")], { s1: "w1", s2: "gone" });
  assert.deepEqual(storeFromShared(cached), storeOf([workspace("w1", "Acme")], { s1: "w1" }));
  assert.deepEqual(storeFromShared(cached), parseStore(JSON.stringify(cached)).store);
});

test("cached store: a value that is not an object gives the empty store", () => {
  const validStoreText = serializeStore(storeOf([workspace("w1", "Acme")]));
  for (const cached of ["text", validStoreText, 7, [], null, [storeOf([workspace("w1", "Acme")])]]) {
    assert.deepEqual(storeFromShared(cached), storeOf([]));
  }
});

test("store: a one-character name is accepted", () => {
  const { store, error } = createWorkspace(storeOf([]), { name: "A", icon: "layers", color: "accent" }, "w1");
  assert.equal(error, undefined);
  assert.equal(store.workspaces[0].name, "A");
});

test("store: an empty or whitespace-only name is rejected", () => {
  for (const name of ["", "   ", "\t"]) {
    const result = createWorkspace(storeOf([]), { name, icon: "layers", color: "accent" }, "w1");
    assert.equal(result.store, undefined);
    assert.match(result.error, /name/i);
  }
});

test("store: a name equal to another's ignoring case and surrounding spaces is rejected", () => {
  const start = storeOf([workspace("w1", "Acme")]);
  const result = createWorkspace(start, { name: "  aCME ", icon: "layers", color: "accent" }, "w2");
  assert.equal(result.store, undefined);
  assert.match(result.error, /already/i);
});

test("store: a created workspace keeps the trimmed name", () => {
  const { store } = createWorkspace(storeOf([]), { name: "  Acme ", icon: "server", color: "ansi2" }, "w1");
  assert.deepEqual(store.workspaces, [{ id: "w1", name: "Acme", icon: "server", color: "ansi2" }]);
});

test("store: renaming a workspace to its own name is accepted", () => {
  const start = storeOf([workspace("w1", "Acme")]);
  const { store, error } = renameWorkspace(start, "w1", { name: "ACME", icon: "server", color: "ansi2" });
  assert.equal(error, undefined);
  assert.deepEqual(store.workspaces, [{ id: "w1", name: "ACME", icon: "server", color: "ansi2" }]);
});

test("store: renaming onto another workspace's name is rejected", () => {
  const start = storeOf([workspace("w1", "Acme"), workspace("w2", "Beta")]);
  const result = renameWorkspace(start, "w1", { name: "beta", icon: "layers", color: "accent" });
  assert.equal(result.store, undefined);
  assert.match(result.error, /already/i);
});

test("store: deleting a workspace removes its assignments and leaves the others", () => {
  const start = storeOf([workspace("w1", "Acme"), workspace("w2", "Beta")], { s1: "w1", s2: "w2", s3: "w1" });
  const next = deleteWorkspace(start, "w1");
  assert.deepEqual(next, storeOf([workspace("w2", "Beta")], { s2: "w2" }));
});

test("store: assigning a space moves it and none removes it", () => {
  const start = storeOf([workspace("w1", "Acme"), workspace("w2", "Beta")], { s1: "w1" });
  assert.deepEqual(assignSpace(start, "s1", "w2").assign, { s1: "w2" });
  assert.deepEqual(assignSpace(start, "s1", undefined).assign, {});
});

test("store: assigning to an unknown workspace changes nothing", () => {
  const start = storeOf([workspace("w1", "Acme")], { s1: "w1" });
  assert.deepEqual(assignSpace(start, "s1", "gone"), start);
});

const idsOf = (list) => list.map((s) => s.id);

test("visible spaces: a workspace lists every space of its core plus the other-machine spaces assigned to it", () => {
  assert.deepEqual(idsOf(visibleSpaces(core, "base", everySpace)), [
    "base-digital/1",
    "base-digital/2",
    "abby-stg/1",
    "abby-stg/2",
  ]);
});

test("visible spaces: a workspace does not list a local space or another workspace's core space assigned to it", () => {
  const ids = idsOf(visibleSpaces(core, "base", everySpace));
  assert.ok(!ids.includes("local1"));
  assert.ok(!ids.includes("planet-argon/1"));
});

test("visible spaces: a workspace does not list an unassigned other-machine space", () => {
  assert.ok(!idsOf(visibleSpaces(core, "base", everySpace)).includes("abby-stg/5"));
});

test("visible spaces: Default lists only the local core, whatever the assignment", () => {
  assert.deepEqual(idsOf(visibleSpaces(core, undefined, everySpace)), ["local1", "local2", "local3"]);
});

test("visible spaces: an active id the store no longer holds behaves as Default", () => {
  assert.deepEqual(idsOf(visibleSpaces(core, "deleted", everySpace)), ["local1", "local2", "local3"]);
  assert.equal(activeWorkspace(core, "deleted"), undefined);
});

test("visible spaces: a workspace with no machine lists only the other-machine spaces assigned to it", () => {
  assert.deepEqual(idsOf(visibleSpaces(core, "loose", everySpace)), ["abby-stg/4"]);
});

test("visible spaces: a workspace naming a machine with no spaces gives an empty list", () => {
  const quiet = storeOf([{ ...workspace("q", "Quiet"), machine: "inovatec" }]);
  assert.deepEqual(visibleSpaces(quiet, "q", everySpace), []);
});

test("visible spaces: an assignment to a space that no longer exists is ignored", () => {
  const stale = storeOf([loose], { ghost: "loose", "abby-stg/4": "loose" });
  assert.deepEqual(idsOf(visibleSpaces(stale, "loose", everySpace)), ["abby-stg/4"]);
});

test("visible spaces: no workspace and an empty store lists every local space only", () => {
  assert.deepEqual(idsOf(visibleSpaces(storeOf([]), undefined, everySpace)), ["local1", "local2", "local3"]);
});

test("store machine: a workspace's machine is kept when it is a non-empty string", () => {
  const text = JSON.stringify(storeOf([{ ...workspace("w1", "Acme"), machine: "base-digital" }]));
  assert.equal(parseStore(text).store.workspaces[0].machine, "base-digital");
});

test("store machine: an absent, empty or non-string machine leaves no field and keeps the workspace", () => {
  for (const machine of [undefined, "", 42, null, ["x"]]) {
    const text = JSON.stringify(storeOf([{ ...workspace("w1", "Acme"), machine }]));
    const kept = parseStore(text).store.workspaces;
    assert.deepEqual(kept, [workspace("w1", "Acme")]);
    assert.equal("machine" in kept[0], false);
  }
});

test("store machine: of two workspaces naming one machine, the first keeps it and the second loses only that field", () => {
  const text = JSON.stringify(
    storeOf([
      { ...workspace("w1", "One"), machine: "m" },
      { ...workspace("w2", "Two"), machine: "m" },
    ]),
  );
  assert.deepEqual(parseStore(text).store.workspaces, [
    { ...workspace("w1", "One"), machine: "m" },
    workspace("w2", "Two"),
  ]);
});

test("store machine: a store with and without machines round-trips and stays version 1", () => {
  for (const workspaces of [
    [workspace("w1", "Acme")],
    [{ ...workspace("w1", "Acme"), machine: "m" }, workspace("w2", "Beta")],
  ]) {
    const text = serializeStore(storeOf(workspaces, { s1: "w1" }));
    const { store, error } = parseStore(text);
    assert.equal(error, undefined);
    assert.equal(store.version, 1);
    assert.equal(serializeStore(store), text);
  }
});

test("store machine: renaming a workspace keeps its machine", () => {
  const start = storeOf([{ ...workspace("w1", "Acme"), machine: "m" }]);
  const { store } = renameWorkspace(start, "w1", { name: "Acme 2", icon: "server", color: "ansi2" });
  assert.deepEqual(store.workspaces, [{ id: "w1", name: "Acme 2", icon: "server", color: "ansi2", machine: "m" }]);
});

test("store machine: a workspace created without a machine has no machine field", () => {
  const { store } = createWorkspace(storeOf([]), { name: "Acme", icon: "server", color: "ansi2" }, "w1");
  assert.equal("machine" in store.workspaces[0], false);
});

test("store file: a missing file loads as an empty store", async () => {
  const { store, error } = await loadStore(fakeFile(null).read, "/p");
  assert.deepEqual(store, storeOf([]));
  assert.equal(error, undefined);
});

test("store file: a change is written and an absent file is created", async () => {
  const file = fakeFile(null);
  const result = await updateStore(file, "/p", (s) =>
    createWorkspace(s, { name: "Acme", icon: "layers", color: "accent" }, "w1"),
  );
  assert.equal(result.error, undefined);
  assert.deepEqual(
    parseStore(file.text).store.workspaces.map((w) => w.name),
    ["Acme"],
  );
});

test("store file: a refused change writes nothing and reports the reason", async () => {
  const start = serializeStore(storeOf([workspace("w1", "Acme")]));
  const file = fakeFile(start);
  const result = await updateStore(file, "/p", (s) =>
    createWorkspace(s, { name: "acme", icon: "layers", color: "accent" }, "w2"),
  );
  assert.match(result.error, /already/i);
  assert.equal(file.text, start);
});

test("store file: a write that lost a race is retried on the fresh content", async () => {
  const file = fakeFile(serializeStore(storeOf([workspace("w1", "Acme")])));
  const rival = serializeStore(storeOf([workspace("w1", "Acme"), workspace("w9", "Rival")]));
  const realWrite = file.write;
  file.write = async (path, text, expected) => {
    file.text = rival;
    file.write = realWrite;
    return realWrite(path, text, expected);
  };
  const result = await updateStore(file, "/p", (s) =>
    createWorkspace(s, { name: "Beta", icon: "layers", color: "accent" }, "w2"),
  );
  assert.equal(result.error, undefined);
  assert.deepEqual(
    parseStore(file.text).store.workspaces.map((w) => w.name),
    ["Acme", "Rival", "Beta"],
  );
});

test("workspace id: a name becomes a lowercase dashed slug", () => {
  assert.equal(newWorkspaceId(storeOf([]), "  Acme Corp! "), "acme-corp");
});

test("workspace id: a name with no letters or digits still gets an id", () => {
  assert.equal(newWorkspaceId(storeOf([]), "★"), "workspace");
});

test("workspace id: a taken slug gets the next free number", () => {
  const store = storeOf([workspace("acme", "Acme"), workspace("acme-2", "Acme two")]);
  assert.equal(newWorkspaceId(store, "ACME"), "acme-3");
});

test("store file: every write stale reports the failure after exactly three write attempts and leaves the file unchanged", async () => {
  const start = serializeStore(storeOf([workspace("w1", "Acme")]));
  const file = fakeFile(start);
  let attempts = 0;
  file.write = async () => {
    attempts += 1;
    throw new Error("stale");
  };
  const result = await updateStore(file, "/p", (s) =>
    createWorkspace(s, { name: "Beta", icon: "layers", color: "accent" }, "w2"),
  );
  assert.equal(attempts, 3);
  assert.match(result.error, /kept changing/);
  assert.equal(result.store, undefined);
  assert.equal(file.text, start);
});

test("store file: stale twice then accepted succeeds on the third write attempt", async () => {
  const file = fakeFile(serializeStore(storeOf([workspace("w1", "Acme")])));
  const realWrite = file.write;
  let attempts = 0;
  file.write = async (path, text, expected) => {
    attempts += 1;
    if (attempts < 3) throw new Error("stale");
    return realWrite(path, text, expected);
  };
  const result = await updateStore(file, "/p", (s) =>
    createWorkspace(s, { name: "Beta", icon: "layers", color: "accent" }, "w2"),
  );
  assert.equal(attempts, 3);
  assert.equal(result.error, undefined);
  assert.deepEqual(
    parseStore(file.text).store.workspaces.map((w) => w.name),
    ["Acme", "Beta"],
  );
});

test("store file: a read that rejects reports the failure and writes nothing", async () => {
  const file = fakeFile(null);
  file.read = async () => {
    throw new Error("disk gone");
  };
  const result = await updateStore(file, "/p", (s) =>
    createWorkspace(s, { name: "Beta", icon: "layers", color: "accent" }, "w2"),
  );
  assert.match(result.error, /disk gone/);
  assert.equal(file.writes, 0);
});

test("store file: a write that rejects reports the failure", async () => {
  const file = fakeFile(null);
  file.write = async () => {
    throw new Error("read-only volume");
  };
  const result = await updateStore(file, "/p", (s) =>
    createWorkspace(s, { name: "Beta", icon: "layers", color: "accent" }, "w2"),
  );
  assert.match(result.error, /read-only volume/);
  assert.equal(result.store, undefined);
});

test("store file: an invalid name reports the reason and attempts no write", async () => {
  const file = fakeFile(null);
  let attempts = 0;
  file.write = async () => {
    attempts += 1;
  };
  const result = await updateStore(file, "/p", (s) =>
    createWorkspace(s, { name: "   ", icon: "layers", color: "accent" }, "w2"),
  );
  assert.ok(result.error);
  assert.equal(attempts, 0);
});

test("settled store: a store that already holds workspaces is used without reading the file", async () => {
  let reads = 0;
  const read = async () => {
    reads += 1;
    return undefined;
  };
  assert.equal(await settledStore(core, read, "/p"), core);
  assert.equal(reads, 0);
});

test("settled store: an empty store waits for the file read and gives what the file holds", async () => {
  const file = fakeFile(serializeStore(core));
  const store = await settledStore(storeOf([]), file.read, "/p");
  assert.deepEqual(newSpaceArgs(store, "base"), { machine: "base-digital" });
});

const machineEntry = (name, target = "sh -c", extra = {}) => ({
  name,
  session: name,
  state: "connected",
  target,
  ...extra,
});

const ownerMachines = [
  machineEntry("base-digital"),
  machineEntry("planet-argon"),
  machineEntry("inovatec"),
  machineEntry("abby-stg", "abby-stg", { state: "unreachable" }),
  machineEntry("dev-home", "dev-home"),
];

const fields = (machine) => ({
  name: "Acme",
  icon: "server",
  color: "ansi2",
  ...(machine === undefined ? {} : { machine }),
});

test("create with a core: a core no workspace names is stored", () => {
  const { store, error } = createWorkspace(storeOf([base]), fields("inovatec"), "acme");
  assert.equal(error, undefined);
  assert.equal(store.workspaces[1].machine, "inovatec");
});

test("create with a core: a core another workspace names is refused by name and the store is untouched", () => {
  const start = storeOf([base]);
  const result = createWorkspace(start, fields("base-digital"), "acme");
  assert.equal(result.store, undefined);
  assert.match(result.error, /BASE/);
  assert.match(result.error, /base-digital/);
  assert.deepEqual(start, storeOf([base]));
});

test("create with a core: no machine leaves no machine key", () => {
  const { store } = createWorkspace(storeOf([]), fields(undefined), "acme");
  assert.equal("machine" in store.workspaces[0], false);
});

test("create with a core: a machine that is not a non-empty text is refused", () => {
  for (const machine of ["", null, 5, {}]) {
    const result = createWorkspace(storeOf([]), fields(machine), "acme");
    assert.equal(typeof result.error, "string", `machine ${JSON.stringify(machine)}`);
    assert.equal(result.store, undefined);
  }
});

test("create with a core: a name differing only in case is another machine", () => {
  const { store, error } = createWorkspace(storeOf([base]), fields("Base-Digital"), "acme");
  assert.equal(error, undefined);
  assert.equal(store.workspaces[1].machine, "Base-Digital");
});

test("rename with a core: keeping its own core is allowed", () => {
  const { store, error } = renameWorkspace(storeOf([base]), "base", { ...fields("base-digital"), name: "BASE 2" });
  assert.equal(error, undefined);
  assert.equal(store.workspaces[0].machine, "base-digital");
});

test("rename with a core: another workspace's core is refused by name", () => {
  const result = renameWorkspace(storeOf([base, argon]), "base", fields("planet-argon"));
  assert.match(result.error, /Planet Argon/);
  assert.equal(result.store, undefined);
});

test("rename with a core: an explicitly absent machine removes the key and keeps the assignments", () => {
  const start = storeOf([base], { "abby-stg/1": "base" });
  const { store } = renameWorkspace(start, "base", { ...fields(undefined), machine: undefined });
  assert.equal("machine" in store.workspaces[0], false);
  assert.deepEqual(store.assign, { "abby-stg/1": "base" });
});

test("rename with a core: a machine that is not a non-empty text is refused", () => {
  for (const machine of ["", null, 7])
    assert.equal(typeof renameWorkspace(storeOf([base]), "base", fields(machine)).error, "string");
});

test("store machine: a hand-edited file with two workspaces on one core parses with the first winning", () => {
  const text = JSON.stringify(
    storeOf([
      { ...workspace("a", "A"), machine: "m" },
      { ...workspace("b", "B"), machine: "m" },
    ]),
  );
  const { store } = parseStore(text);
  assert.equal(store.workspaces[0].machine, "m");
  assert.equal("machine" in store.workspaces[1], false);
});

test("dialog cores: creating offers every free attached machine by name, SSH ones included", () => {
  const shown = dialogCores(storeOf([]), ownerMachines, undefined);
  assert.deepEqual(
    shown.map((m) => m.name),
    ["abby-stg", "base-digital", "dev-home", "inovatec", "planet-argon"],
  );
  assert.equal(shown[0].state, "unreachable");
});

test("dialog cores: a core another workspace names is not offered", () => {
  assert.deepEqual(
    dialogCores(storeOf([base]), ownerMachines, undefined).map((m) => m.name),
    ["abby-stg", "dev-home", "inovatec", "planet-argon"],
  );
});

test("dialog cores: an SSH machine bound to a workspace is absent when creating another and listed when editing it", () => {
  const home = { ...workspace("home", "Home"), machine: "dev-home" };
  assert.equal(
    dialogCores(storeOf([home]), ownerMachines, undefined).some((m) => m.name === "dev-home"),
    false,
  );
  assert.deepEqual(
    dialogCores(storeOf([home]), ownerMachines, "home").find((m) => m.name === "dev-home"),
    { name: "dev-home", state: "connected" },
  );
});

test("dialog cores: a temporary SSH machine is left out and an entry with no target is offered", () => {
  const list = [machineEntry("tmp", "tmp", { temporary: true }), { name: "bare" }];
  assert.deepEqual(dialogCores(storeOf([]), list, undefined), [{ name: "bare", state: "unknown" }]);
});

test("dialog cores: editing a workspace lists its own core with the free ones, sorted by name", () => {
  assert.deepEqual(
    dialogCores(storeOf([base]), ownerMachines, "base").map((m) => m.name),
    ["abby-stg", "base-digital", "dev-home", "inovatec", "planet-argon"],
  );
  assert.deepEqual(
    dialogCores(storeOf([base, argon]), ownerMachines, "argon").map((m) => m.name),
    ["abby-stg", "dev-home", "inovatec", "planet-argon"],
  );
});

test("dialog cores: a temporary machine is excluded and an unreachable one of any target is listed with its state", () => {
  const list = [
    machineEntry("tmp", "sh -c", { temporary: true }),
    machineEntry("down", "down", { state: "unreachable" }),
  ];
  assert.deepEqual(dialogCores(storeOf([]), list, undefined), [{ name: "down", state: "unreachable" }]);
});

test("dialog cores: editing keeps the workspace's own core first as not attached when the machine list lacks it", () => {
  const list = [machineEntry("inovatec", "sh -c", { state: "connected" })];
  assert.deepEqual(dialogCores(storeOf([base]), list, "base"), [
    { name: "base-digital", state: "not attached" },
    { name: "inovatec", state: "connected" },
  ]);
});

test("dialog cores: the own core listed with an SSH target shows once with its listed state, listed as temporary it shows once as not attached", () => {
  const listed = dialogCores(
    storeOf([base]),
    [machineEntry("base-digital", "ssh", { state: "unreachable" }), machineEntry("inovatec")],
    "base",
  );
  assert.deepEqual(listed, [
    { name: "base-digital", state: "unreachable" },
    { name: "inovatec", state: "connected" },
  ]);
  const temp = dialogCores(
    storeOf([base]),
    [machineEntry("base-digital", "sh -c", { temporary: true }), machineEntry("inovatec")],
    "base",
  );
  assert.deepEqual(temp, [
    { name: "base-digital", state: "not attached" },
    { name: "inovatec", state: "connected" },
  ]);
});

test("dialog cores: creating or editing another workspace never adds a core missing from the list", () => {
  const list = [machineEntry("inovatec")];
  assert.deepEqual(
    dialogCores(storeOf([base]), list, undefined).map((c) => c.name),
    ["inovatec"],
  );
  assert.deepEqual(
    dialogCores(storeOf([base, argon]), list, "argon").map((c) => c.name),
    ["planet-argon", "inovatec"],
  );
});

test("dialog cores: a listed own core appears once with its listed state", () => {
  const list = [machineEntry("base-digital", "sh -c", { state: "connected" }), machineEntry("inovatec", "sh -c", {})];
  const shown = dialogCores(storeOf([base]), list, "base");
  assert.equal(shown.filter((c) => c.name === "base-digital").length, 1);
  assert.equal(shown.find((c) => c.name === "base-digital").state, "connected");
});

test("dialog cores: every entry has a non-empty text state, defaulting to unknown", () => {
  const entry = (state) => ({ name: "x", target: "sh -c", state });
  for (const bad of [undefined, 7, "", null, {}]) {
    const raw = bad === undefined ? { name: "x", target: "sh -c" } : entry(bad);
    assert.deepEqual(dialogCores(storeOf([]), [raw], undefined), [{ name: "x", state: "unknown" }]);
  }
  assert.deepEqual(dialogCores(storeOf([]), [entry("connected")], undefined), [{ name: "x", state: "connected" }]);
});

test("dialog cores: malformed input gives an empty list", () => {
  for (const bad of [undefined, null, "x", 3, [null, 5, {}, { target: "sh -c" }, { name: "", target: "sh -c" }]]) {
    assert.deepEqual(dialogCores(storeOf([]), bad, undefined), []);
  }
});

test("move to workspace: offered only for a space on a machine no workspace names", () => {
  assert.equal(canMoveSpace(core, space("a", null)), false);
  assert.equal(canMoveSpace(core, space("a", "base-digital")), false);
  assert.equal(canMoveSpace(core, space("a", "abby-stg")), true);
  assert.equal(canMoveSpace(storeOf([]), space("a", "base-digital")), true);
  assert.equal(canMoveSpace(core, undefined), false);
});

test("core row: shown for an active workspace with no machine only", () => {
  assert.equal(showsCoreRow(core, "loose"), true);
  assert.equal(showsCoreRow(core, "base"), false);
  assert.equal(showsCoreRow(core, undefined), false);
  assert.equal(showsCoreRow(core, "deleted"), false);
});

test("core row: the listed spaces stay the moved-in ones of other machines", () => {
  assert.equal(showsCoreRow(core, "loose"), true);
  assert.deepEqual(idsOf(visibleSpaces(core, "loose", everySpace)), ["abby-stg/4"]);
});

const parseGroups = (data) =>
  parseStore(JSON.stringify({ version: 1, workspaces: core.workspaces, assign: {}, ...data })).store;

test("groups parsing: a file with no groups or grouped keys has none and adds no keys", () => {
  const store = parseStore(serializeStore(storeOf([workspace("w1", "Acme")]))).store;
  assert.deepEqual(workspaceGroups(store, undefined), []);
  assert.equal("groups" in store, false);
  assert.equal("grouped" in store, false);
});

test("groups parsing: a group of a workspace the store lacks is dropped with its members", () => {
  const store = parseGroups({
    groups: [grp("g1", "Keep", "base"), grp("g2", "Lost", "gone"), grp("g3", "Default one")],
    grouped: { a: "g1", b: "g2", c: "g3" },
  });
  assert.deepEqual(store.groups, [grp("g1", "Keep", "base"), grp("g3", "Default one")]);
  assert.deepEqual(store.grouped, { a: "g1", c: "g3" });
});

test("groups parsing: a group whose workspace is not a text is dropped", () => {
  assert.equal(
    parseGroups({
      groups: [
        { id: "g1", name: "X", workspace: 5 },
        { id: "g2", name: "Y", workspace: "" },
      ],
    }).groups,
    undefined,
  );
});

test("groups parsing: a duplicate group id keeps the first", () => {
  const store = parseGroups({
    groups: [grp("g1", "First", "base"), grp("g1", "Second", "argon")],
    grouped: { a: "g1" },
  });
  assert.deepEqual(store.groups, [grp("g1", "First", "base")]);
  assert.deepEqual(store.grouped, { a: "g1" });
});

test("groups parsing: a member whose group is gone is dropped and the others stay", () => {
  const store = parseGroups({ groups: [grp("g1", "One", "base")], grouped: { a: "g1", b: "gone", c: 7 } });
  assert.deepEqual(store.grouped, { a: "g1" });
});

test("groups parsing: a group with a missing or non-text name or id is dropped", () => {
  const store = parseGroups({
    groups: [{ id: "g1", name: 4 }, { id: "g2" }, { name: "No id" }, grp("g3", "Fine", "base")],
  });
  assert.deepEqual(store.groups, [grp("g3", "Fine", "base")]);
});

test("groups parsing: an array where an object is expected, and the reverse, is ignored", () => {
  assert.equal(parseGroups({ groups: { g1: "x" }, grouped: ["g1"] }).groups, undefined);
  const store = parseGroups({ groups: [grp("g1", "One", "base")], grouped: ["g1"] });
  assert.equal(store.grouped, undefined);
  assert.deepEqual(store.groups, [grp("g1", "One", "base")]);
  assert.equal(parseGroups({ groups: [["g1"], "g2", null] }).groups, undefined);
});

test("groups parsing: a store with groups, their order and members round-trips and stays version 1", () => {
  const text = serializeStore(
    groupedStore([grp("g2", "Second", "base"), grp("g1", "First"), grp("g3", "Third", "base")], {
      a: "g1",
      b: "g2",
      c: "g2",
    }),
  );
  const { store, error } = parseStore(text);
  assert.equal(error, undefined);
  assert.equal(store.version, 1);
  assert.deepEqual(
    store.groups.map((g) => g.id),
    ["g2", "g1", "g3"],
  );
  assert.equal(serializeStore(store), text);
});

test("group create: adds to the end of the active workspace's groups, or to Default with no workspace", () => {
  const first = createGroup(groupedStore([grp("g1", "One", "base")]), "base", "  Two ", "g2");
  assert.deepEqual(first.store.groups, [grp("g1", "One", "base"), grp("g2", "Two", "base")]);
  const def = createGroup(storeOf([]), undefined, "Loose", "g1");
  assert.deepEqual(def.store.groups, [grp("g1", "Loose")]);
});

test("group create: an empty name or one equal ignoring case in the same workspace is refused", () => {
  const store = groupedStore([grp("g1", "Alpha", "base"), grp("g2", "Beta")]);
  for (const name of ["", "   "]) assert.match(createGroup(store, "base", name, "g9").error, /name/i);
  assert.match(createGroup(store, "base", " ALPHA ", "g9").error, /already/);
  assert.match(createGroup(store, undefined, "beta", "g9").error, /already/);
});

test("group create: the same name in another workspace or in Default is allowed", () => {
  const store = groupedStore([grp("g1", "Alpha", "base")]);
  assert.equal(createGroup(store, "argon", "Alpha", "g2").error, undefined);
  assert.equal(createGroup(store, undefined, "Alpha", "g2").error, undefined);
});

test("group create: a workspace the store lacks is refused", () => {
  assert.match(createGroup(groupedStore([]), "gone", "Alpha", "g1").error, /workspace/i);
});

test("group id: a name becomes a dashed slug, numbered when taken", () => {
  const store = groupedStore([grp("api", "API", "base"), grp("api-2", "API 2", "base")]);
  assert.equal(newGroupId(store, " Web App "), "web-app");
  assert.equal(newGroupId(store, "API"), "api-3");
  assert.equal(newGroupId(store, "!!!"), "group");
});

test("group rename: trims, follows the same refusals and lets a group keep its own name", () => {
  const store = groupedStore([grp("g1", "Alpha", "base"), grp("g2", "Beta", "base"), grp("g3", "Alpha", "argon")], {
    a: "g1",
  });
  assert.deepEqual(renameGroup(store, "g1", " New ").store.groups[0], grp("g1", "New", "base"));
  assert.deepEqual(renameGroup(store, "g1", "ALPHA").store.groups[0], grp("g1", "ALPHA", "base"));
  assert.match(renameGroup(store, "g1", "beta").error, /already/);
  assert.match(renameGroup(store, "g1", " ").error, /name/i);
  assert.equal(renameGroup(store, "g3", "Beta").error, undefined);
  assert.deepEqual(renameGroup(store, "g1", "New").store.grouped, { a: "g1" });
  assert.match(renameGroup(store, "gone", "New").error, /no longer/);
});

test("group delete: removes the group and its members, and the spaces list in no group", () => {
  const store = groupedStore([grp("g1", "Alpha", "base"), grp("g2", "Beta", "base")], {
    "base-digital/1": "g1",
    "base-digital/2": "g2",
    "abby-stg/1": "g1",
  });
  const { store: after } = deleteGroup(store, "g1");
  assert.deepEqual(after.groups, [grp("g2", "Beta", "base")]);
  assert.deepEqual(after.grouped, { "base-digital/2": "g2" });
  const rows = visibleSpaces(after, "base", everySpace).map((s) => ({ w: s, tree: null }));
  assert.equal(sidebarSections(after, "base", rows)[0].rows.length, 3);
  assert.equal(spaceGroup(after, "base", "base-digital/1"), undefined);
});

test("group delete: the last group leaves no groups or grouped keys", () => {
  const { store } = deleteGroup(groupedStore([grp("g1", "Alpha", "base")], { a: "g1" }), "g1");
  assert.equal("groups" in store, false);
  assert.equal("grouped" in store, false);
});

test("workspace delete: removes its groups and their members and keeps the others'", () => {
  const store = groupedStore([grp("g1", "Alpha", "base"), grp("g2", "Beta", "argon"), grp("g3", "Loose")], {
    a: "g1",
    b: "g2",
    c: "g3",
  });
  const after = deleteWorkspace(store, "base");
  assert.deepEqual(after.groups, [grp("g2", "Beta", "argon"), grp("g3", "Loose")]);
  assert.deepEqual(after.grouped, { b: "g2", c: "g3" });
});

const baseGroups = groupedStore([grp("g1", "Alpha", "base"), grp("g2", "Beta", "argon"), grp("g3", "Loose")]);

test("move to group: sets the member entry and No group removes it", () => {
  const moved = moveToGroup(baseGroups, "base", everySpace, "abby-stg/1", "g1");
  assert.deepEqual(moved.store.grouped, { "abby-stg/1": "g1" });
  const again = moveToGroup(moved.store, "base", everySpace, "abby-stg/1", undefined);
  assert.equal("grouped" in again.store, false);
  assert.deepEqual(again.store.groups, baseGroups.groups);
});

test("move to group: Default's group takes a local space", () => {
  assert.deepEqual(moveToGroup(baseGroups, undefined, everySpace, "local1", "g3").store.grouped, { local1: "g3" });
});

test("move to group: a group of another workspace than the one listing the space is refused and nothing changes", () => {
  for (const [active, spaceId, groupId] of [
    ["base", "abby-stg/1", "g2"],
    ["base", "abby-stg/1", "g3"],
    [undefined, "local1", "g1"],
    ["base", "local1", "g1"],
    ["base", "abby-stg/1", "gone"],
  ]) {
    const result = moveToGroup(baseGroups, active, everySpace, spaceId, groupId);
    assert.ok(result.error, `${active} ${spaceId} ${groupId}`);
    assert.equal(result.store, undefined);
  }
});

test("space group: an entry whose group belongs to another workspace is ignored and kept", () => {
  const store = groupedStore([grp("g1", "Alpha", "base"), grp("g2", "Beta", "argon")], {
    "abby-stg/1": "g2",
    "base-digital/1": "g1",
  });
  assert.equal(spaceGroup(store, "base", "abby-stg/1"), undefined);
  assert.equal(spaceGroup(store, "base", "base-digital/1"), "g1");
  assert.equal(spaceGroup(store, undefined, "base-digital/1"), undefined);
  assert.deepEqual(store.grouped, { "abby-stg/1": "g2", "base-digital/1": "g1" });
});

test("space group: a rebound space shows in no group, and the entry returns when it comes back", () => {
  const store = groupedStore([grp("g1", "Alpha", "base")], { "abby-stg/3": "g1" });
  const rows = [{ w: space("abby-stg/3", "abby-stg"), tree: null }];
  assert.equal(sidebarSections(store, "argon", rows)[0].rows.length, 1);
  assert.equal(sidebarSections(store, "base", rows)[1].rows.length, 1);
});

test("workspace groups: only the active workspace's, or Default's, in order", () => {
  const store = groupedStore([grp("g1", "A", "base"), grp("g2", "B"), grp("g3", "C", "base")]);
  assert.deepEqual(
    workspaceGroups(store, "base").map((g) => g.id),
    ["g1", "g3"],
  );
  assert.deepEqual(
    workspaceGroups(store, undefined).map((g) => g.id),
    ["g2"],
  );
  assert.deepEqual(
    workspaceGroups(store, "deleted").map((g) => g.id),
    ["g2"],
  );
});

test("no group: an entry naming another workspace's group stays and the store is unchanged", () => {
  const store = groupedStore([grp("g1", "Alpha", "base"), grp("g2", "Beta", "argon")], { "abby-stg/1": "g2" });
  const result = moveToGroup(store, "base", everySpace, "abby-stg/1", undefined);
  assert.equal(result.store, store);
  assert.deepEqual(result.store.grouped, { "abby-stg/1": "g2" });
});

test("no group: an entry naming a group of the listing workspace is removed", () => {
  const store = groupedStore([grp("g1", "Alpha", "base")], { "abby-stg/1": "g1" });
  assert.equal("grouped" in moveToGroup(store, "base", everySpace, "abby-stg/1", undefined).store, false);
});

test("no group: an entry naming a group of Default stays when another workspace lists the space", () => {
  const store = groupedStore([grp("g3", "Loose")], { "abby-stg/1": "g3" });
  assert.equal(moveToGroup(store, "base", everySpace, "abby-stg/1", undefined).store, store);
});

const ownHome = "/Users/x/.config/herdr-app-windows/id";

test("store home: an absolute workspaces.home wins over this window's app home", () => {
  assert.equal(storeHome("/Users/x/.config/herdr-app", ownHome), "/Users/x/.config/herdr-app");
});

test("store home: a trailing slash is dropped so the store paths have no double slash", () => {
  const home = storeHome("/Users/x/.config/herdr-app/", ownHome);
  assert.equal(home, "/Users/x/.config/herdr-app");
  assert.equal(storePaths(home).file, "/Users/x/.config/herdr-app/workspaces/workspaces.json");
});

test("store home: an unusable workspaces.home falls back to this window's app home", () => {
  for (const value of [undefined, null, "", "/", "herdr-app", "./x", 7, {}, ["/abs"], true]) {
    assert.equal(storeHome(value, ownHome), ownHome, JSON.stringify(value));
  }
});

test("store home: a workspaces.home equal to the app home gives the app home", () => {
  assert.equal(storeHome(ownHome, ownHome), ownHome);
});

const VALID_TEXT = serializeStore({
  version: 1,
  workspaces: [{ id: "w1", name: "Acme", icon: "layers", color: "accent" }],
  assign: {},
});

const KEPT = storeFromShared({
  version: 1,
  workspaces: [{ id: "k", name: "Kept", icon: "layers", color: "accent" }],
  assign: {},
});

test("a store read that finds a valid file gives that store, counted as read", async () => {
  const result = await readStoreOnce(async () => VALID_TEXT, "/f", KEPT);
  assert.deepEqual(
    result.store.workspaces.map((w) => w.id),
    ["w1"],
  );
  assert.equal(result.read, true);
});

test("a store read that finds no file gives the empty store, counted as read", async () => {
  const result = await readStoreOnce(async () => null, "/f", KEPT);
  assert.deepEqual(result.store, parseStore(undefined).store);
  assert.equal(result.read, true);
});

test("a store read that rejects keeps the previous store and is not counted as read", async () => {
  const result = await readStoreOnce(
    async () => {
      throw new Error("denied");
    },
    "/f",
    KEPT,
  );
  assert.equal(result.store, KEPT);
  assert.equal(result.read, false);
});

test("a store read that finds malformed JSON gives what the parser gives, counted as read", async () => {
  const result = await readStoreOnce(async () => "{not json", "/f", KEPT);
  assert.deepEqual(result.store, parseStore("{not json").store);
  assert.equal(result.read, true);
});

test("a store read that finds the file after a rejected one gives that store, counted as read", async () => {
  let calls = 0;
  const read = async () => {
    calls += 1;
    if (calls === 1) throw new Error("denied");
    return VALID_TEXT;
  };
  const first = await readStoreOnce(read, "/f", KEPT);
  const second = await readStoreOnce(read, "/f", first.store);
  assert.equal(first.read, false);
  assert.deepEqual(
    second.store.workspaces.map((w) => w.id),
    ["w1"],
  );
  assert.equal(second.read, true);
});

test("the store folder is made with mkdir -p through the given exec", async () => {
  const calls = [];
  const result = await ensureStoreDir(async (...args) => {
    calls.push(args);
    return { code: 0, stderr: "" };
  }, "/h/workspaces");
  assert.deepEqual(calls, [["/bin/mkdir", ["-p", "/h/workspaces"]]]);
  assert.equal(result.error, undefined);
});

test("a store folder that cannot be made names mkdir and its stderr, or its exit code when stderr is empty", async () => {
  const withStderr = await ensureStoreDir(async () => ({ code: 1, stderr: "denied\n" }), "/d");
  assert.match(withStderr.error, /mkdir/);
  assert.match(withStderr.error, /denied/);
  const silent = await ensureStoreDir(async () => ({ code: 7, stderr: "" }), "/d");
  assert.match(silent.error, /mkdir/);
  assert.match(silent.error, /7/);
});
