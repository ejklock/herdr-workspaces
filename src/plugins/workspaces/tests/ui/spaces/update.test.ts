import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { initModel } from "#ui/spaces/init.ts";
import { update } from "#ui/spaces/update.ts";
import type { Command, GitAnswer, Model, Msg } from "#ui/spaces/model.ts";
import { COLORS_KEY, FOCUS_KEY, STORE_FILE, ids, layout, live, modelOf, pane, seed, space, store } from "./support.ts";

/** Sends the messages in order, as the loop does, and gives the last model and every command asked for. */
function feed(model: Model, ...msgs: Msg[]): { model: Model; commands: Command[] } {
  let current = model;
  const commands: Command[] = [];
  for (const msg of msgs) {
    const [next, asked] = update(current, msg);
    current = next;
    commands.push(...asked);
  }
  return { model: current, commands };
}

const placeKey = (machine: string | null, folder: string): string => JSON.stringify([machine, folder]);

/** The git map of a model that already looked at every place of `spaces`, finding no repo. */
const looked = (...spaces: ReturnType<typeof space>[]): Model["git"] =>
  Object.fromEntries(spaces.map((s) => [placeKey(s.machine, s.folder), null]));

const REPO_STATUS = "# branch.oid abc\n# branch.head main\n# branch.upstream origin/main\n# branch.ab +2 -1\n";

const readAnswer = (extra: Partial<Extract<GitAnswer, { kind: "read" }>> = {}): GitAnswer => ({
  kind: "read",
  status: REPO_STATUS,
  top: "/work/s1\n",
  common: "/work/s1/.git\n",
  ...extra,
});

const acmeSpaces = [
  space("a1", { machine: "acme-core" }),
  space("a2", { machine: "acme-core" }),
  space("a3", { machine: "acme-core" }),
];

/** An acme window listing three spaces, the third one in the group g1. */
const acmeModel = (over: Partial<Model> = {}): Model =>
  modelOf(
    { active: "acme", spaces: acmeSpaces },
    { store: { ...store, grouped: { a3: "g1" } }, git: looked(...acmeSpaces), ...over },
  );

describe("starting the list", () => {
  it("asks for the machine list, and keeps the folds an earlier run saved", () => {
    const [model, commands] = initModel(seed({ foldedMachines: ["g1/abby"], foldedGroups: ["g2"] }));
    assert.deepEqual(commands, [{ type: "listMachines" }]);
    assert.deepEqual(ids(model.folded), ["g1/abby"]);
    assert.deepEqual(ids(model.foldedGroups), ["g2"]);
  });

  it("gives every space listed at the start a badge color and writes the colors, none to the space named ~", () => {
    const [model, commands] = initModel(seed({ spaces: [space("s1"), space("s2"), space("home", { name: "~" })] }));
    assert.deepEqual(model.colors, { s1: "ansi6", s2: "ansi3" });
    assert.deepEqual(commands.slice(1), [
      { type: "setShared", key: "space.colors", value: { s1: "ansi6", s2: "ansi3" } },
    ]);
  });

  it("does not wait for a space listed at the start to be drawn", () => {
    const [model] = initModel(seed({ spaces: [space("s1")] }));
    assert.deepEqual(ids(model.shown), ["s1"]);
  });
});

describe("folding", () => {
  it("a released group header folds its group and saves the folds; released again it unfolds", () => {
    const start = acmeModel();
    const folded = feed(start, { type: "groupHeaderReleased", groupId: "g1" });
    assert.deepEqual(ids(folded.model.foldedGroups), ["g1"]);
    assert.deepEqual(folded.commands, [{ type: "saveFolds", key: "groups.folded", ids: ["g1"] }]);
    const open = feed(folded.model, { type: "groupHeaderReleased", groupId: "g1" });
    assert.deepEqual(ids(open.model.foldedGroups), []);
    assert.deepEqual(open.commands, [{ type: "saveFolds", key: "groups.folded", ids: [] }]);
  });

  it("a clicked machine header folds that machine in its section and saves the folds; clicked again it unfolds", () => {
    const folded = feed(acmeModel(), { type: "machineHeaderClicked", key: "g1/abby-stg" });
    assert.deepEqual(ids(folded.model.folded), ["g1/abby-stg"]);
    assert.deepEqual(folded.commands, [{ type: "saveFolds", key: "machines.folded", ids: ["g1/abby-stg"] }]);
    const open = feed(folded.model, { type: "machineHeaderClicked", key: "g1/abby-stg" });
    assert.deepEqual(ids(open.model.folded), []);
    assert.deepEqual(open.commands, [{ type: "saveFolds", key: "machines.folded", ids: [] }]);
  });
});

describe("selecting and dragging a space", () => {
  it("pressing and releasing on the same row selects the space and ends the press", () => {
    const pressed = feed(acmeModel(), { type: "rowPressed", index: 1 });
    assert.equal(pressed.model.pressed, 1);
    const released = feed(pressed.model, { type: "rowReleased", index: 1, id: "a2", groupId: undefined });
    assert.equal(released.model.pressed, null);
    assert.deepEqual(released.commands, [{ type: "run", name: "space.select", args: { id: "a2" } }]);
  });

  it("a click on a compact row selects the space", () => {
    const { commands } = feed(acmeModel({ narrow: true }), { type: "compactRowClicked", id: "a2" });
    assert.deepEqual(commands, [{ type: "run", name: "space.select", args: { id: "a2" } }]);
  });

  it("releasing a dragged space on a row of a group moves it there and into that group", () => {
    const { model, commands } = feed(
      acmeModel(),
      { type: "rowPressed", index: 0 },
      { type: "rowReleased", index: 2, id: "a3", groupId: "g1" },
    );
    assert.equal(model.pressed, null);
    assert.deepEqual(commands, [
      { type: "run", name: "space.move", args: { id: "a1", index: 3 } },
      {
        type: "setGroup",
        path: STORE_FILE,
        active: "acme",
        spaces: acmeSpaces.map((s) => ({ id: s.id, machine: s.machine })),
        spaceId: "a1",
        groupId: "g1",
      },
    ]);
  });

  it("releasing a dragged space on a row of no group moves it without a group change when it has none", () => {
    const { commands } = feed(
      acmeModel(),
      { type: "rowPressed", index: 0 },
      { type: "rowReleased", index: 1, id: "a2", groupId: undefined },
    );
    assert.deepEqual(commands, [{ type: "run", name: "space.move", args: { id: "a1", index: 2 } }]);
  });

  it("releasing a dragged grouped space on a row of no group takes it out of its group", () => {
    const { commands } = feed(
      acmeModel(),
      { type: "rowPressed", index: 2 },
      { type: "rowReleased", index: 0, id: "a1", groupId: undefined },
    );
    assert.deepEqual(
      commands.map((c) => (c.type === "setGroup" ? [c.spaceId, c.groupId] : c.type)),
      ["run", ["a3", undefined]],
    );
  });

  it("releasing a dragged space on a group header puts it in that group without folding the group", () => {
    const { model, commands } = feed(
      acmeModel(),
      { type: "rowPressed", index: 1 },
      { type: "groupHeaderReleased", groupId: "g2" },
    );
    assert.equal(model.pressed, null);
    assert.deepEqual(ids(model.foldedGroups), []);
    assert.deepEqual(
      commands.map((c) => (c.type === "setGroup" ? [c.spaceId, c.groupId] : c.type)),
      [["a2", "g2"]],
    );
  });

  it("a nested worktree acts on the group entry of its main checkout", () => {
    const repo = JSON.stringify(["acme-core", "/work/a1/.git"]);
    const git = {
      ...looked(...acmeSpaces),
      [placeKey("acme-core", "/work/a1")]: { name: "a1", branch: "main", ahead: 0, behind: 0, repo, linked: false },
      [placeKey("acme-core", "/work/a2")]: { name: "a1", branch: "fix", ahead: 0, behind: 0, repo, linked: true },
    };
    const { commands } = feed(
      acmeModel({ git }),
      { type: "rowPressed", index: 1 },
      { type: "groupHeaderReleased", groupId: "g2" },
    );
    assert.deepEqual(
      commands.map((c) => (c.type === "setGroup" ? [c.spaceId, c.groupId] : c.type)),
      [["a1", "g2"]],
    );
  });

  it("a release anywhere in the list ends a press", () => {
    const pressed = feed(acmeModel(), { type: "rowPressed", index: 1 });
    assert.equal(feed(pressed.model, { type: "listReleased" }).model.pressed, null);
  });
});

describe("putting a space in focus", () => {
  it("the card's button puts the space in focus, and the pointer counts as gone", () => {
    const start = modelOf({ spaces: [space("s1"), space("s2")] });
    const over = feed(start, { type: "rowHovered", id: "s2", on: true }).model;
    assert.equal(over.hovered, "s2");
    const asked = feed(over, { type: "focusAsked", id: "s2" });
    assert.deepEqual(asked.commands, [{ type: "focusSpace", space: "s2" }]);
    assert.equal(asked.model.hovered, null);
  });

  it("the exit of a card the pointer already left for another changes nothing", () => {
    const start = modelOf({ spaces: [space("s1"), space("s2")] });
    const over = feed(
      start,
      { type: "rowHovered", id: "s1", on: true },
      { type: "rowHovered", id: "s2", on: true },
    ).model;
    assert.equal(update(over, { type: "rowHovered", id: "s1", on: false })[0], over);
    assert.equal(feed(over, { type: "rowHovered", id: "s2", on: false }).model.hovered, null);
  });
});

describe("the menus", () => {
  it("the + menu offers the folder item for a workspace with a core and only the plain item otherwise", () => {
    const withCore = feed(modelOf({ active: "acme" }, { store }), { type: "newSpaceMenuAsked" });
    assert.deepEqual(withCore.commands, [
      {
        type: "openOverlay",
        spec: { mod: "workspaces", kind: "popup", width: 220, height: 72, props: { role: "menu", tab: "spaces-new" } },
      },
    ]);
    const without = feed(modelOf({ active: "solo" }, { store }), { type: "newSpaceMenuAsked" });
    assert.deepEqual(
      without.commands.map((c) => c.type === "openOverlay" && c.spec.height),
      [41],
    );
  });

  it("a space's right-click menu names the space and the space whose group it changes", () => {
    const { commands } = feed(acmeModel(), { type: "spaceMenuAsked", id: "a2", groupSpace: "a1" });
    assert.deepEqual(commands, [
      {
        type: "openOverlay",
        spec: {
          mod: "workspaces",
          kind: "popup",
          width: 200,
          height: 300,
          props: { role: "menu", tab: "space", target: { id: "a2", groupSpace: "a1" } },
        },
      },
    ]);
  });

  it("a group's right-click menu names the group", () => {
    const { commands } = feed(acmeModel(), { type: "groupMenuAsked", id: "g1" });
    assert.deepEqual(commands, [
      {
        type: "openOverlay",
        spec: {
          mod: "workspaces",
          kind: "popup",
          width: 200,
          height: 120,
          props: { role: "menu", tab: "group", target: { id: "g1" } },
        },
      },
    ]);
  });

  it("the + of a connected machine's header makes a space on that machine", () => {
    const { commands } = feed(acmeModel(), { type: "machineSpaceRequested", machine: "abby-stg" });
    assert.deepEqual(commands, [{ type: "run", name: "space.new", args: { machine: "abby-stg" } }]);
  });

  it("the row that asks for a core opens the active workspace in Edit", () => {
    const { commands } = feed(modelOf({ active: "solo" }, { store }), { type: "coreRowClicked" });
    assert.deepEqual(commands, [{ type: "openWorkspaceDialog", workspace: store.workspaces[1] }]);
  });
});

describe("the new space from a folder", () => {
  it("a folder request newer than the last one handled reads the store and remembers its seq", () => {
    const start = modelOf({ active: "acme" }, { store });
    const { model, commands } = feed(start, { type: "folderRequestRead", request: { seq: 4 } });
    assert.equal(model.handledFolderSeq, 4);
    assert.deepEqual(commands, [{ type: "settleStore", store, path: STORE_FILE }]);
  });

  it("a folder request already handled, an older one and a value that is no request ask for nothing", () => {
    const start = modelOf({ handledFolderSeq: 4 });
    for (const request of [{ seq: 4 }, { seq: 3 }, null, undefined, "x", { seq: "5" }]) {
      const step = feed(start, { type: "folderRequestRead", request });
      assert.deepEqual(step.commands, [], JSON.stringify(request));
      assert.equal(step.model, start);
    }
  });

  it("asks the system picker for a folder when the new space is made on this computer", () => {
    const { commands } = feed(modelOf(), { type: "storeSettled", store });
    assert.deepEqual(commands, [{ type: "pickFolder", create: {} }]);
  });

  it("asks the system picker for a core on this computer's shell", () => {
    const start = modelOf(
      { active: "acme" },
      { machines: [{ name: "acme-core", target: "sh -c", state: "connected" }] },
    );
    const { commands } = feed(start, { type: "storeSettled", store });
    assert.deepEqual(commands, [{ type: "pickFolder", create: { machine: "acme-core" } }]);
  });

  it("opens the folder chooser for a core on another machine", () => {
    const start = modelOf(
      { active: "acme" },
      { machines: [{ name: "acme-core", target: "ssh acme", state: "connected" }] },
    );
    const { commands } = feed(start, { type: "storeSettled", store });
    assert.deepEqual(commands, [
      {
        type: "openOverlay",
        spec: {
          mod: "workspaces",
          kind: "dialog",
          width: 520,
          height: 440,
          props: { role: "folder-chooser", machine: "acme-core", create: { machine: "acme-core" } },
        },
      },
    ]);
  });

  it("opens Edit instead of asking for a folder when the active workspace names no core", () => {
    const { commands } = feed(modelOf({ active: "solo" }), { type: "storeSettled", store });
    assert.deepEqual(commands, [{ type: "openWorkspaceDialog", workspace: store.workspaces[1] }]);
  });

  it("makes the space in the folder the picker answered, on the core it was asked for", () => {
    const { commands } = feed(modelOf(), {
      type: "folderPicked",
      folder: "/work/new",
      create: { machine: "acme-core" },
    });
    assert.deepEqual(commands, [
      { type: "run", name: "space.new", args: { machine: "acme-core", folder: "/work/new" } },
    ]);
  });

  it("makes nothing when the picker is cancelled", () => {
    const start = modelOf();
    for (const folder of [null, ""]) {
      const step = feed(start, { type: "folderPicked", folder, create: {} });
      assert.deepEqual(step.commands, []);
      assert.equal(step.model, start);
    }
  });
});

describe("following the focus key", () => {
  const two = [space("s1"), space("s2")];
  const ready = (over: Partial<Model> = {}) =>
    modelOf({ spaces: two }, { storeRead: true, git: looked(...two), ...over });
  const flagged = (extra: Partial<ReturnType<typeof live>> = {}) =>
    ({ type: "tick", now: 1000, live: live({ spaces: two, focusFlag: true, ...extra }) }) satisfies Msg;

  it("selects the first listed space and clears the flag once the store was read and the spaces are listed", () => {
    const { commands } = feed(ready(), flagged());
    assert.deepEqual(commands, [
      { type: "setShared", key: FOCUS_KEY, value: null },
      { type: "run", name: "space.select", args: { id: "s1" } },
    ]);
  });

  it("selects the first space the list draws: the rows in no group come before the groups", () => {
    const start = modelOf(
      { active: "acme", spaces: acmeSpaces },
      { storeRead: true, store: { ...store, grouped: { a1: "g1" } }, git: looked(...acmeSpaces) },
    );
    const tick = {
      type: "tick",
      now: 1000,
      live: live({ spaces: acmeSpaces, active: "acme", focusFlag: true }),
    } satisfies Msg;
    assert.deepEqual(feed(start, tick).commands.at(-1), { type: "run", name: "space.select", args: { id: "a2" } });
  });

  it("does nothing without the flag", () => {
    assert.deepEqual(feed(ready(), flagged({ focusFlag: null })).commands, []);
  });

  it("waits until the store file was read", () => {
    assert.deepEqual(feed(ready({ storeRead: false }), flagged()).commands, []);
  });

  it("waits for a workspace window until the store holds its workspace", () => {
    assert.deepEqual(feed(ready(), flagged({ active: "acme" })).commands, []);
  });

  it("waits while the machine's layout is still being read", () => {
    const loading = [layout(null, "loading")];
    assert.deepEqual(feed(ready({ layouts: loading }), flagged({ layouts: loading })).commands, []);
  });

  it("clears the flag and selects nothing when no space is listed", () => {
    const { commands } = feed(modelOf({}, { storeRead: true }), {
      type: "tick",
      now: 1000,
      live: live({ focusFlag: true }),
    });
    assert.deepEqual(commands, [{ type: "setShared", key: FOCUS_KEY, value: null }]);
  });
});

const tickOf = (spaces: ReturnType<typeof space>[], now = 1000, extra: Partial<ReturnType<typeof live>> = {}) =>
  ({ type: "tick", now, live: live({ spaces, ...extra }) }) satisfies Msg;

describe("looking at git", () => {
  const s1 = space("s1");
  const key = placeKey(null, "/work/s1");

  it("looks at a place that has no answer yet, in the space's own folder", () => {
    const { commands } = feed(modelOf({ spaces: [s1] }), tickOf([s1]));
    assert.deepEqual(commands, [{ type: "checkGit", key, on: null, cwd: "/work/s1" }]);
  });

  it("looks where the space's first terminal is now rather than where the space was made", () => {
    const moved = pane("s1", { cwd: "/work/s1/sub" });
    const { commands } = feed(modelOf({ spaces: [s1] }), tickOf([s1], 1000, { panes: [moved] }));
    assert.deepEqual(commands, [
      { type: "checkGit", key: placeKey(null, "/work/s1/sub"), on: null, cwd: "/work/s1/sub" },
    ]);
  });

  it("looks at one place at a time and then at the next", () => {
    const s2 = space("s2");
    const first = feed(modelOf({ spaces: [s1, s2] }), tickOf([s1, s2]));
    assert.deepEqual(first.commands, [{ type: "checkGit", key, on: null, cwd: "/work/s1" }]);
    const next = feed(first.model, {
      type: "gitChecked",
      key,
      startedAt: 1000,
      answer: { kind: "refused", stderr: "fatal: not a git repository" },
    });
    assert.deepEqual(next.commands, [{ type: "checkGit", key: placeKey(null, "/work/s2"), on: null, cwd: "/work/s2" }]);
  });

  it("reads the branch, the commits ahead and behind and the repo's name, and watches a local repo's folder", () => {
    const asked = feed(modelOf({ spaces: [s1] }), tickOf([s1]));
    const { model, commands } = feed(asked.model, { type: "gitChecked", key, startedAt: 1000, answer: readAnswer() });
    assert.deepEqual(model.git[key], {
      name: "s1",
      branch: "main",
      ahead: 2,
      behind: 1,
      repo: JSON.stringify([null, "/work/s1/.git"]),
      linked: false,
    });
    assert.equal(model.checked[key], 1000);
    assert.deepEqual(commands, [{ type: "watchRepo", repo: "/work/s1/.git" }]);
    assert.deepEqual(ids(model.watching), ["/work/s1/.git"]);
    assert.equal(model.refreshing, false);
  });

  it("names a bare repo without its .git suffix and marks a worktree whose top differs from the repo's", () => {
    const asked = feed(modelOf({ spaces: [s1] }), tickOf([s1]));
    const { model } = feed(asked.model, {
      type: "gitChecked",
      key,
      startedAt: 1000,
      answer: readAnswer({ top: "/work/feature\n", common: "/srv/app.git\n" }),
    });
    assert.deepEqual([model.git[key]?.name, model.git[key]?.linked], ["app", true]);
  });

  it("does not watch the repo of a place on another machine", () => {
    const far = space("s3", { machine: "abby" });
    const farKey = placeKey("abby", "/work/s3");
    const asked = feed(modelOf({ spaces: [far] }), tickOf([far]));
    const { commands } = feed(asked.model, { type: "gitChecked", key: farKey, startedAt: 1000, answer: readAnswer() });
    assert.deepEqual(commands, []);
  });

  it("remembers only git's own refusal as no repo, and asks again after any other failure", () => {
    const asked = feed(modelOf({ spaces: [s1] }), tickOf([s1]));
    const no = feed(asked.model, {
      type: "gitChecked",
      key,
      startedAt: 1000,
      answer: { kind: "refused", stderr: "fatal: Not a git repository" },
    });
    assert.deepEqual([no.model.git[key], no.model.unsure.has(key)], [null, false]);
    const other = feed(asked.model, {
      type: "gitChecked",
      key,
      startedAt: 1000,
      answer: { kind: "refused", stderr: "dubious ownership" },
    });
    assert.deepEqual([other.model.git[key], other.model.unsure.has(key)], [null, true]);
  });

  it("keeps what it showed when the machine cannot be asked, and looks again later", () => {
    const asked = feed(modelOf({ spaces: [s1] }), tickOf([s1]));
    const known = feed(asked.model, { type: "gitChecked", key, startedAt: 1000, answer: readAnswer() });
    const away = feed(known.model, { type: "gitChecked", key, startedAt: 2000, answer: { kind: "unreachable" } });
    assert.equal(away.model.git[key]?.branch, "main");
    assert.equal(away.model.unsure.has(key), true);
  });

  it("looks at the places of a repo again when its watched folder changes, and keeps watching", () => {
    const repo = JSON.stringify([null, "/work/s1/.git"]);
    const info = { name: "s1", branch: "main", ahead: 0, behind: 0, repo, linked: false };
    const start = modelOf({ spaces: [s1] }, { git: { [key]: info }, watching: new Set(["/work/s1/.git"]) });
    const { commands } = feed(start, { type: "repoChanged", repo: "/work/s1/.git" });
    assert.deepEqual(commands, [
      { type: "checkGit", key, on: null, cwd: "/work/s1" },
      { type: "watchRepo", repo: "/work/s1/.git" },
    ]);
  });

  it("stops watching a repo no place uses any more", () => {
    const start = modelOf({ spaces: [s1] }, { watching: new Set(["/old/.git"]) });
    const asked = feed(start, tickOf([s1]));
    const { model, commands } = feed(asked.model, {
      type: "gitChecked",
      key,
      startedAt: 1000,
      answer: { kind: "refused", stderr: "fatal: not a git repository" },
    });
    assert.deepEqual(ids(model.watching), []);
    assert.deepEqual(commands, []);
    assert.deepEqual(feed(model, { type: "repoChanged", repo: "/old/.git" }).commands, []);
  });

  it("forgets a watch that failed", () => {
    const start = modelOf({}, { watching: new Set(["/work/s1/.git"]) });
    assert.deepEqual(ids(feed(start, { type: "watchFailed", repo: "/work/s1/.git" }).model.watching), []);
  });

  it("looks again at the places of a repo when an agent's turn or a command in one of its places ends", () => {
    const repo = JSON.stringify([null, "/work/s1/.git"]);
    const info = { name: "s1", branch: "main", ahead: 0, behind: 0, repo, linked: false };
    const s2 = space("s2");
    const start = modelOf(
      { spaces: [s1, s2] },
      { git: { [key]: info, [placeKey(null, "/work/s2")]: { ...info, linked: true } }, busy: { "s1-pane": true } },
    );
    const first = feed(start, tickOf([s1, s2], 1000, { panes: [pane("s1")] }));
    assert.deepEqual(first.commands, [{ type: "checkGit", key, on: null, cwd: "/work/s1" }]);
    const answered = feed(first.model, { type: "gitChecked", key, startedAt: 1000, answer: readAnswer() });
    assert.deepEqual(
      answered.commands.filter((c) => c.type === "checkGit"),
      [{ type: "checkGit", key: placeKey(null, "/work/s2"), on: null, cwd: "/work/s2" }],
    );
  });

  it("looks again at a place a space moved to, when it already knew that place", () => {
    const moved = pane("s1", { cwd: "/elsewhere" });
    const elsewhere = placeKey(null, "/elsewhere");
    const start = modelOf({ spaces: [s1] }, { git: { [elsewhere]: null }, spacePlace: { s1: key } });
    const { commands } = feed(start, tickOf([s1], 1000, { panes: [moved] }));
    assert.deepEqual(commands, [{ type: "checkGit", key: elsewhere, on: null, cwd: "/elsewhere" }]);
  });

  it("looks again at the places of a machine whose layout became readable", () => {
    const far = space("s3", { machine: "abby" });
    const farKey = placeKey("abby", "/work/s3");
    const start = modelOf({ spaces: [far] }, { git: { [farKey]: null }, machineReady: { abby: false } });
    const { commands } = feed(start, tickOf([far], 1000, { layouts: [layout("abby", "ready")] }));
    assert.deepEqual(commands, [{ type: "checkGit", key: farKey, on: "abby", cwd: "/work/s3" }]);
  });

  describe("the fallback look, for changes made outside Herdr", () => {
    const repo = JSON.stringify([null, "/work/s1/.git"]);
    const info = { name: "s1", branch: "main", ahead: 0, behind: 0, repo, linked: false };
    const known = (over: Partial<Model> = {}) =>
      modelOf({ spaces: [s1] }, { git: { [key]: info }, checked: { [key]: 1000 }, spacePlace: { s1: key }, ...over });

    it("looks at a repo in view once a minute has passed while the window is in front", () => {
      const { commands } = feed(known(), tickOf([s1], 61001, { inFront: true }));
      assert.deepEqual(commands, [{ type: "checkGit", key, on: null, cwd: "/work/s1" }]);
    });

    it("waits until more than a minute has passed", () => {
      assert.deepEqual(feed(known(), tickOf([s1], 61000, { inFront: true })).commands, []);
    });

    it("does not look while the window is behind another", () => {
      assert.deepEqual(feed(known(), tickOf([s1], 90000, { inFront: false })).commands, []);
    });

    it("does not look at a repo whose machine header is folded away", () => {
      const start = known({ folded: new Set(["/null"]) });
      assert.deepEqual(feed(start, tickOf([s1], 90000, { inFront: true })).commands, []);
    });

    it("looks at a place git could not answer for, even if it holds no repo", () => {
      const start = known({ git: { [key]: null }, unsure: new Set([key]) });
      const { commands } = feed(start, tickOf([s1], 90000, { inFront: true }));
      assert.deepEqual(commands, [{ type: "checkGit", key, on: null, cwd: "/work/s1" }]);
    });

    it("does not look again at a place known not to be a repo", () => {
      const start = known({ git: { [key]: null } });
      assert.deepEqual(feed(start, tickOf([s1], 90000, { inFront: true })).commands, []);
    });

    it("counts the minute from the look that began last, and asks again just after it, not just before", () => {
      const first = feed(known(), tickOf([s1], 61001, { inFront: true }));
      const answered = feed(first.model, { type: "gitChecked", key, startedAt: 61001, answer: readAnswer() });
      assert.deepEqual(feed(answered.model, tickOf([s1], 121000, { inFront: true })).commands, []);
      assert.deepEqual(feed(answered.model, tickOf([s1], 121002, { inFront: true })).commands, [
        { type: "checkGit", key, on: null, cwd: "/work/s1" },
      ]);
    });

    it("does not ask for a repo whose look is still in flight, and its answer does not start another look", () => {
      const first = feed(known(), tickOf([s1], 61001, { inFront: true }));
      assert.deepEqual(first.commands, [{ type: "checkGit", key, on: null, cwd: "/work/s1" }]);
      const during = feed(first.model, tickOf([s1], 61251, { inFront: true }), tickOf([s1], 61501, { inFront: true }));
      assert.deepEqual(during.commands, []);
      const answered = feed(during.model, { type: "gitChecked", key, startedAt: 61001, answer: readAnswer() });
      assert.deepEqual(
        answered.commands.filter((command) => command.type === "checkGit"),
        [],
      );
    });

    it("counts a look as made, and the place as sure, from the moment it begins", () => {
      const unsureStart = known({ git: { [key]: null }, unsure: new Set([key]) });
      const { model } = feed(unsureStart, tickOf([s1], 90000, { inFront: true }));
      assert.equal(model.checked[key], 90000);
      assert.equal(model.unsure.has(key), false);
    });

    it("leaves a place out of the unsure ones when its look found git's own no, and keeps it there after any other failure", () => {
      const start = known({ git: { [key]: null }, unsure: new Set([key]) });
      const asked = feed(start, tickOf([s1], 90000, { inFront: true }));
      const no = feed(asked.model, {
        type: "gitChecked",
        key,
        startedAt: 90000,
        answer: { kind: "refused", stderr: "fatal: not a git repository" },
      });
      assert.equal(no.model.unsure.has(key), false);
      const away = feed(asked.model, { type: "gitChecked", key, startedAt: 90000, answer: { kind: "unreachable" } });
      assert.equal(away.model.unsure.has(key), true);
    });
  });

  it("asks once for a new place however many ticks pass before git answers, and starts no second look when it does", () => {
    const first = feed(modelOf({ spaces: [s1] }), tickOf([s1], 1000));
    assert.deepEqual(first.commands, [{ type: "checkGit", key, on: null, cwd: "/work/s1" }]);
    const during = feed(first.model, tickOf([s1], 1250), tickOf([s1], 1500));
    assert.deepEqual(during.commands, []);
    const answered = feed(during.model, {
      type: "gitChecked",
      key,
      startedAt: 1000,
      answer: { kind: "refused", stderr: "fatal: not a git repository" },
    });
    assert.deepEqual(answered.commands, []);
    assert.equal(answered.model.refreshing, false);
  });

  it("looks again, after the look in flight, at a repo whose folder changed meanwhile", () => {
    const repo = JSON.stringify([null, "/work/s1/.git"]);
    const info = { name: "s1", branch: "main", ahead: 0, behind: 0, repo, linked: false };
    const start = modelOf({ spaces: [s1] }, { git: { [key]: info }, watching: new Set(["/work/s1/.git"]) });
    const first = feed(start, { type: "repoChanged", repo: "/work/s1/.git" });
    const second = feed(first.model, { type: "repoChanged", repo: "/work/s1/.git" });
    const answered = feed(second.model, { type: "gitChecked", key, startedAt: 1000, answer: readAnswer() });
    assert.deepEqual(
      answered.commands.filter((command) => command.type === "checkGit"),
      [{ type: "checkGit", key, on: null, cwd: "/work/s1" }],
    );
  });
});

describe("a new space waiting for its git", () => {
  const s1 = space("s1");
  const s2 = space("s2");
  const key2 = placeKey(null, "/work/s2");
  const arrived = () =>
    feed(modelOf({ spaces: [s1], active: undefined }, { git: looked(s1) }), { type: "spacesRead", spaces: [s1, s2] })
      .model;
  const tickAt = (now: number): Msg => ({ type: "tick", now, live: live({ spaces: [s1, s2] }) });

  it("is not drawn when it appears", () => {
    assert.deepEqual(ids(arrived().shown), ["s1"]);
  });

  it("is drawn once 1.5 seconds passed since it was first seen", () => {
    const first = feed(arrived(), tickAt(1000));
    assert.deepEqual(ids(first.model.shown), ["s1"]);
    assert.deepEqual(ids(feed(first.model, tickAt(2500)).model.shown), ["s1"]);
    assert.deepEqual(ids(feed(first.model, tickAt(2501)).model.shown), ["s1", "s2"]);
  });

  it("is drawn at once when git answers for its place", () => {
    const asked = feed(arrived(), tickAt(1000));
    const { model } = feed(asked.model, {
      type: "gitChecked",
      key: key2,
      startedAt: 1100,
      answer: { kind: "refused", stderr: "fatal: not a git repository" },
    });
    assert.deepEqual(ids(model.shown), ["s1", "s2"]);
  });
});

describe("a change that Herdr draws the list again for", () => {
  const s1 = space("s1");
  const s2 = space("s2");
  const at = (folder: string) => pane("s1", { cwd: folder });

  it("is looked at at once: a new space, a pane that moved, and a command that ended", () => {
    const start = modelOf({ spaces: [s1] }, { git: looked(s1, s2), spacePlace: { s1: placeKey(null, "/work/s1") } });
    const other = space("s3");
    assert.deepEqual(feed(start, { type: "spacesRead", spaces: [s1, other] }).commands[0], {
      type: "checkGit",
      key: placeKey(null, "/work/s3"),
      on: null,
      cwd: "/work/s3",
    });
    const moved = feed(start, { type: "panesRead", panes: [at("/work/s2")] });
    assert.deepEqual(moved.commands, [
      { type: "checkGit", key: placeKey(null, "/work/s2"), on: null, cwd: "/work/s2" },
    ]);
    const running = modelOf(
      { spaces: [s1], panes: [pane("s1")] },
      { git: looked(s1), busy: { [pane("s1").pane]: true } },
    );
    const ended = feed(running, { type: "panesRead", panes: [pane("s1", { shell: true, status: "idle" })] });
    assert.deepEqual(
      ended.commands.map((command) => command.type),
      ["checkGit"],
    );
  });

  it("is looked at for a machine that is back", () => {
    const far = space("s3", { machine: "abby" });
    const away = modelOf(
      { spaces: [far], layouts: [layout("abby", "unavailable")] },
      { git: { [placeKey("abby", "/work/s3")]: null }, machineReady: { abby: false } },
    );
    const { model, commands } = feed(away, { type: "layoutsRead", layouts: [layout("abby", "ready")] });
    assert.deepEqual(
      commands.map((command) => command.type),
      ["checkGit"],
    );
    assert.equal(model.machineReady.abby, true);
  });

  it("asks for no look at a place that is only old: that is the clock's", () => {
    const start = modelOf({ spaces: [s1] }, { git: looked(s1), checked: { [placeKey(null, "/work/s1")]: 0 } });
    assert.deepEqual(feed(start, { type: "spacesRead", spaces: [{ ...s1, name: "Renamed" }] }).commands, []);
  });
});

describe("the badge colors", () => {
  /** The writes among what a message asks for; a change of the spaces asks git too. */
  const writesIn = (commands: readonly Command[]) => commands.filter((command) => command.type === "setShared");

  it("gives a space with no color the palette color used least, and writes the colors", () => {
    const start = modelOf({ spaces: [space("s1")], sharedColors: { s1: "ansi6" } });
    const spaces = [space("s1"), space("s2"), space("s3")];
    const { model, commands } = feed(start, { type: "spacesRead", spaces });
    assert.deepEqual(model.colors, { s1: "ansi6", s2: "ansi3", s3: "ansi4" });
    assert.deepEqual(writesIn(commands), [
      { type: "setShared", key: "space.colors", value: { s1: "ansi6", s2: "ansi3", s3: "ansi4" } },
    ]);
  });

  it("drops the color of a space that is gone and writes the rest", () => {
    const start = modelOf({ spaces: [space("s1"), space("s2")], sharedColors: { s1: "ansi6", s2: "ansi3" } });
    const { model, commands } = feed(start, { type: "spacesRead", spaces: [space("s1")] });
    assert.deepEqual(model.colors, { s1: "ansi6" });
    assert.deepEqual(writesIn(commands), [{ type: "setShared", key: "space.colors", value: { s1: "ansi6" } }]);
  });

  it("writes nothing when every space has its color", () => {
    const start = modelOf({ spaces: [space("s1")], sharedColors: { s1: "ansi2" } });
    const { model, commands } = feed(start, { type: "colorsRead", colors: { s1: "ansi2" } });
    assert.deepEqual(commands, []);
    assert.equal(model.colors.s1, "ansi2");
  });

  it("keeps the color another window wrote", () => {
    const start = modelOf({ spaces: [space("s1")], sharedColors: { s1: "ansi6" } });
    const { model, commands } = feed(start, { type: "colorsRead", colors: { s1: "ansi1" } });
    assert.deepEqual([model.colors.s1, commands], ["ansi1", []]);
  });

  it("writes the colors again when the shared value loses a live space's entry and the same color is given back", () => {
    const start = modelOf({ spaces: [space("s1")], sharedColors: { s1: "ansi6" } });
    const { model, commands } = feed(start, { type: "colorsRead", colors: {} });
    assert.deepEqual(model.colors, { s1: "ansi6" });
    assert.deepEqual(writesIn(commands), [{ type: "setShared", key: COLORS_KEY, value: { s1: "ansi6" } }]);
  });

  it("writes once more, with the latest colors, when the spaces changed twice while a write was pending", () => {
    const s1 = space("s1");
    const spaces = (...more: ReturnType<typeof space>[]) =>
      ({ type: "spacesRead", spaces: [s1, ...more] }) satisfies Msg;
    const [model, started] = initModel(seed({ spaces: [s1] }));
    assert.deepEqual(started.slice(1), [{ type: "setShared", key: COLORS_KEY, value: { s1: "ansi6" } }]);
    const during = feed(model, spaces(space("s2")), spaces(space("s2"), space("s3")));
    assert.deepEqual(writesIn(during.commands), []);
    const landed = feed(during.model, { type: "colorsRead", colors: { s1: "ansi6" } });
    assert.deepEqual(landed.commands, [
      { type: "setShared", key: COLORS_KEY, value: { s1: "ansi6", s2: "ansi3", s3: "ansi4" } },
    ]);
  });

  it("writes again on the next change of the readings after a write failed, and not before", () => {
    const [model] = initModel(seed({ spaces: [space("s1")] }));
    const failed = feed(model, { type: "commandFailed", command: "setShared", key: COLORS_KEY });
    assert.deepEqual(failed.commands, []);
    const next = feed(failed.model, { type: "colorsRead", colors: {} });
    assert.deepEqual(next.commands, [{ type: "setShared", key: COLORS_KEY, value: { s1: "ansi6" } }]);
  });

  it("keeps the write of the colors pending when the write that failed was another shared key's", () => {
    const [model] = initModel(seed({ spaces: [space("s1")] }));
    assert.equal(model.colorsPending, true);
    const failed = feed(model, { type: "commandFailed", command: "setShared", key: FOCUS_KEY });
    assert.equal(failed.model, model);
    const changed = feed(failed.model, { type: "spacesRead", spaces: [space("s1"), space("s2")] });
    assert.deepEqual(writesIn(changed.commands), [], "no second write of the colors while the first is pending");
  });

  it("asks for no redraw when a command other than a write of the colors failed", () => {
    const [model] = initModel(seed({ spaces: [space("s1")] }));
    assert.equal(feed(model, { type: "commandFailed", command: "run" }).model, model);
  });
});

describe("the machines", () => {
  it("asks for no list while nobody sees it, and for one once it is seen again", () => {
    const start = modelOf();
    const away = { type: "machinesRefreshAsked", seen: false } as const;
    const hidden = feed(start, away, away);
    assert.deepEqual(hidden.commands, []);
    assert.equal(feed(hidden.model, away).model, hidden.model);
    const back = feed(hidden.model, { type: "machinesRefreshAsked", seen: true });
    assert.deepEqual(back.commands, [{ type: "listMachines" }]);
    assert.equal(back.model.machinesOwed, false);
  });

  it("asks for the machine list every time the timer fires", () => {
    assert.deepEqual(feed(modelOf(), { type: "machinesRefreshAsked", seen: true }).commands, [
      { type: "listMachines" },
    ]);
  });

  it("lists the machines without the temporary ones", () => {
    const listed = [
      { name: "abby", state: "connected" },
      { name: "tmp", temporary: true },
    ];
    const { model } = feed(modelOf(), { type: "machinesListed", machines: listed });
    assert.deepEqual(model.machines, [{ name: "abby", state: "connected" }]);
  });

  it("keeps the machines it had when the list could not be read", () => {
    const start = modelOf({}, { machines: [{ name: "abby", state: "connected" }] });
    assert.equal(feed(start, { type: "machinesListed", machines: null }).model, start);
  });
});

describe("the terminals no space holds", () => {
  const live1 = { address: "t1", state: "live", labels: {}, name: "node" };
  const start = (spaces = [space("s1", { active: true })]) =>
    modelOf({ spaces, terminals: [live1] }, { git: looked(...spaces) });

  it("adds a terminal to the shown space by labelling it with the space's id", () => {
    const { commands } = feed(start(), { type: "unplacedAddRequested", address: "t1" });
    assert.deepEqual(commands, [{ type: "placeTerminal", args: ["label", "t1", "herdr.space=s1"], spaceId: "s1" }]);
  });

  it("adds nothing when no space is shown", () => {
    assert.deepEqual(feed(start([space("s1")]), { type: "unplacedAddRequested", address: "t1" }).commands, []);
  });

  it("closes a terminal through Herdr", () => {
    const { commands } = feed(start(), { type: "unplacedCloseRequested", address: "t1" });
    assert.deepEqual(commands, [{ type: "run", name: "terminal.kill", args: { terminal: "t1" } }]);
  });
});

describe("what changes nothing", () => {
  it("a reading that gives what the model already holds asks for no redraw", () => {
    const start = modelOf({ spaces: [space("s1")], panes: [pane("s1")], terminals: [], active: undefined });
    for (const msg of [
      { type: "spacesRead", spaces: start.spaces },
      { type: "panesRead", panes: start.panes },
      { type: "themeRead", theme: start.theme },
      { type: "narrowRead", narrow: false },
      { type: "layoutsRead", layouts: start.layouts },
      { type: "terminalsRead", terminals: start.terminals },
      { type: "homeRead", home: start.home },
      { type: "activeRead", active: undefined },
      { type: "colorsRead", colors: start.sharedColors },
      { type: "focusFlagRead", flag: null },
    ] satisfies Msg[]) {
      assert.equal(feed(start, msg).model, start, msg.type);
    }
  });

  it("a tick that finds nothing new asks for no redraw", () => {
    const s1 = space("s1");
    const first = feed(modelOf({ spaces: [s1] }, { git: looked(s1) }), {
      type: "tick",
      now: 1000,
      live: live({ spaces: [s1] }),
    });
    const again = feed(first.model, { type: "tick", now: 1250, live: live({ spaces: [s1] }) });
    assert.equal(again.model, first.model);
    assert.deepEqual(again.commands, []);
  });

  it("a failed command asks for no redraw", () => {
    const start = modelOf();
    assert.equal(feed(start, { type: "commandFailed", command: "run" }).model, start);
  });

  it("the store as it was read asks for no redraw, and a changed one is adopted", () => {
    const start = modelOf({}, { store, storeRead: true });
    assert.equal(feed(start, { type: "storeFollowed", store: structuredClone(store), read: true }).model, start);
    const changed = feed(start, { type: "storeFollowed", store: { ...store, workspaces: [] }, read: true });
    assert.deepEqual(changed.model.store.workspaces, []);
  });
});
