import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { arrangeRows } from "#kernel/rows.ts";
import { menuIcon, menuItems } from "#ui/menu/items.ts";
import { core, cores, groupedStore, grp, listed, space, storeOf, term } from "../../kernel/fixtures.ts";

const menuProps = (tab) => ({ tab, target: { id: "s1", space: "s1" } });

const newSpaceItem = (store, activeId) => menuItems(menuProps(undefined), null, store, activeId, [])[0];

test("menu: New space carries the active workspace's core", () => {
  assert.deepEqual(newSpaceItem(core, "base"), ["New space", "space.new", { machine: "base-digital" }]);
});

test("menu: New space carries no core under Default, for a deleted workspace and for an unbound workspace", () => {
  for (const id of [undefined, "deleted", "loose"])
    assert.deepEqual(newSpaceItem(core, id), ["New space", "space.new", {}]);
});

const remoteSpaces = [space("s1", "abby-stg")];

test("menu: the space tab lists rename, move, worktree items for a repo and close", () => {
  const items = (git) => menuItems(menuProps("space"), git, core, "base", [], remoteSpaces).map((i) => i.slice(0, 3));
  assert.deepEqual(items(null), [
    ["Focus on this space", "workspaces.focus-space", { space: "s1" }],
    ["Open in new window", "workspaces.open-window", { space: "s1" }],
    ["Rename", "space.rename", { id: "s1" }],
    ["Move to workspace…", "workspaces.move", { space: "s1" }],
    ["Move to group…", "workspaces.group-move", { space: "s1" }],
    ["Close", "space.close", { id: "s1" }],
  ]);
  assert.deepEqual(
    items("linked").map((i) => i[0]),
    [
      "Focus on this space",
      "Open in new window",
      "Rename",
      "Move to workspace…",
      "Move to group…",
      "New worktree",
      "Open worktree",
      "Remove worktree",
      "Close",
    ],
  );
});

test("menu: the workspace-move tab checks the space's current workspace", () => {
  const assigned = storeOf(core.workspaces, { s1: "base" });
  const items = menuItems(menuProps("workspace-move"), null, assigned, undefined, []);
  assert.deepEqual(
    items.map((i) => [i[0], i[3]]),
    [["Default", false], ...core.workspaces.map((w) => [w.name, w.id === "base"])],
  );
});

test("menu: Move to workspace is offered for a space on another machine only", () => {
  const labels = (spaces) => menuItems(menuProps("space"), null, core, "base", [], spaces).map((i) => i[0]);
  assert.ok(labels(remoteSpaces).includes("Move to workspace…"));
  assert.ok(!labels([space("s1")]).includes("Move to workspace…"));
  assert.ok(!labels([space("s1", "base-digital")]).includes("Move to workspace…"));
  assert.ok(!labels([]).includes("Move to workspace…"));
});

test("menu: the focus item draws the focus icon, which ships with the mod", () => {
  const icon = menuIcon("workspaces.focus-space");
  assert.ok(existsSync(new URL(`../../../${icon}`, import.meta.url)), icon);
});

test("menu: a space's menu offers Move to group… after rename", () => {
  const items = menuItems(menuProps("space"), null, core, "base", [], []).map((i) => i.slice(0, 3));
  assert.deepEqual(items, [
    ["Focus on this space", "workspaces.focus-space", { space: "s1" }],
    ["Open in new window", "workspaces.open-window", { space: "s1" }],
    ["Rename", "space.rename", { id: "s1" }],
    ["Move to group…", "workspaces.group-move", { space: "s1" }],
    ["Close", "space.close", { id: "s1" }],
  ]);
});

test("menu: the group-move tab lists the listing workspace's groups, checks the current, then No group and New group…", () => {
  const store = groupedStore([grp("g1", "Alpha", "base"), grp("g2", "Beta", "base"), grp("g3", "Loose")], { s1: "g2" });
  const items = menuItems(menuProps("group-move"), null, store, "base", []);
  assert.deepEqual(
    items.map((i) => i.slice(0, 4)),
    [
      ["Alpha", "workspaces.group", { space: "s1", group: "g1" }, false],
      ["Beta", "workspaces.group", { space: "s1", group: "g2" }, true],
      ["No group", "workspaces.group", { space: "s1" }, false],
      ["New group…", "workspaces.group-new", { space: "s1" }, false],
    ],
  );
  const none = menuItems(menuProps("group-move"), null, store, undefined, []);
  assert.deepEqual(
    none.map((i) => [i[0], i[3]]),
    [
      ["Loose", false],
      ["No group", true],
      ["New group…", false],
    ],
  );
});

test("menu: the group-move tab ignores a member entry of another workspace's group", () => {
  const store = groupedStore([grp("g1", "Alpha", "base"), grp("g2", "Beta", "argon")], { s1: "g2" });
  assert.deepEqual(
    menuItems(menuProps("group-move"), null, store, "base", []).map((i) => [i[0], i[3]]),
    [
      ["Alpha", false],
      ["No group", true],
      ["New group…", false],
    ],
  );
});

test("menu: a group header's menu has Rename and Delete naming the group", () => {
  const p = { tab: "group", target: { id: "g1" } };
  assert.deepEqual(
    menuItems(p, null, core, "base", []).map((i) => i.slice(0, 3)),
    [
      ["Rename", "workspaces.group-rename", { group: "g1" }],
      ["Delete", "workspaces.group-delete", { group: "g1" }],
    ],
  );
});

test("menu icon: every group command shows its own icon, never the close one", () => {
  const dir = "mods/workspace-chrome/";
  for (const [command, icon] of [
    ["workspaces.group", "layers"],
    ["workspaces.group-move", "layers"],
    ["workspaces.group-new", "plus"],
    ["workspaces.group-rename", "square-pen"],
    ["workspaces.group-delete", "x"],
  ]) {
    assert.equal(menuIcon(command), `${dir}${icon}.svg`, command);
  }
});

test("menu icon: a split down has its own icon", () => {
  assert.equal(menuIcon("pane.split", { direction: "down" }), "mods/workspace-chrome/panel-bottom.svg");
  assert.equal(menuIcon("pane.split", { direction: "right" }), "mods/workspace-chrome/panel-right.svg");
});

test("menu icon: close is x, space.rename is square-pen and an unknown command is terminal", () => {
  assert.equal(menuIcon("space.close"), "mods/workspace-chrome/x.svg");
  assert.equal(menuIcon("tab.close"), "mods/workspace-chrome/x.svg");
  assert.equal(menuIcon("space.rename"), "mods/workspace-chrome/square-pen.svg");
  assert.equal(menuIcon("something.else"), "mods/workspace-chrome/terminal.svg");
});

test("worktree rows: Move to group… on a worktree checks the group it is drawn in", () => {
  const store = groupedStore([grp("g1", "Alpha", "base"), grp("g2", "Beta", "base")], { main: "g1" });
  const wt = arrangeRows(listed).find((r) => r.w.id === "wt");
  const p = { tab: "space", target: { id: wt.w.id, groupSpace: wt.groupSpace } };
  const move = menuItems(p, null, store, "base", [], []).find((i) => i[0] === "Move to group…");
  assert.deepEqual(move.slice(0, 3), ["Move to group…", "workspaces.group-move", { space: "main" }]);
  const sub = menuItems({ tab: "group-move", target: { id: move[2].space } }, null, store, "base", []);
  assert.deepEqual(
    sub.map((i) => [i[0], i[3]]),
    [
      ["Alpha", true],
      ["Beta", false],
      ["No group", false],
      ["New group…", false],
    ],
  );
});

test("remove from space: a placed terminal's pane menu offers it right before Close pane", () => {
  const items = menuItems({ tab: "pane", target: { terminal: "t4m", pane: "p1" } }, null, cores, undefined, [
    term("t4m", { "herdr.space": "sp1" }),
  ]);
  const at = items.findIndex((it) => it[0] === "Remove from space");
  assert.deepEqual(items[at], ["Remove from space", "workspaces.unplace", { terminal: "t4m" }]);
  assert.equal(items[at + 1][0], "Close pane");
});

test("remove from space: an empty or absent space label offers none", () => {
  const labels = (l) =>
    menuItems({ tab: "pane", target: { terminal: "t4m", pane: "p1" } }, null, cores, undefined, [term("t4m", l)]).map(
      (it) => it[0],
    );
  assert.ok(!labels({ "herdr.space": "" }).includes("Remove from space"));
  assert.ok(!labels({}).includes("Remove from space"));
  assert.ok(!labels(undefined).includes("Remove from space"));
});

test("remove from space: a pane with no terminal offers none", () => {
  const items = menuItems({ tab: "pane", target: { pane: "p1" } }, null, cores, undefined, []);
  assert.ok(!items.some((it) => it[0] === "Remove from space"));
});

test("spaces new menu: the folder item shows for a core on this computer and for an ssh core, never for a workspace with no core", () => {
  const rows = (activeId) => menuItems({ tab: "spaces-new" }, null, cores, activeId, []).map((i) => i.slice(0, 3));
  const folder = ["New space from folder…", "workspaces.new-space-from-folder", {}];
  assert.deepEqual(rows("base"), [["New space", "space.new", { machine: "base-digital" }], folder]);
  assert.deepEqual(rows("argon"), [["New space", "space.new", { machine: "planet-argon" }], folder]);
  assert.deepEqual(rows(undefined), [["New space", "space.new", {}], folder]);
  assert.deepEqual(rows("free"), [["New space", "space.new", {}]]);
});

test("menu icon: the new space from folder command shows the folder-plus icon", () => {
  assert.equal(menuIcon("workspaces.new-space-from-folder"), "mods/workspaces/folder-plus.svg");
});
