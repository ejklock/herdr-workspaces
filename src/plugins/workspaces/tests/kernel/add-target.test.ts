// Which space the "+" of an "Unplaced" row adds a terminal to.
import { test } from "node:test";
import assert from "node:assert/strict";
import { addTarget } from "#kernel/add-target.ts";
import { hostSpace, shown, term } from "./fixtures.ts";

const NOWHERE = { panes: [], terminals: [], chatPanes: undefined };

test("add target: a local terminal and a local shown space give that space", () => {
  assert.equal(addTarget(term("t4m", {}), [hostSpace("a"), shown("b")], NOWHERE).id, "b");
});

test("add target: a terminal and a shown space on the same other machine give that space", () => {
  assert.equal(addTarget(term("m1/t7", {}), [shown("m1/sp1", "m1")], NOWHERE).id, "m1/sp1");
});

test("add target: a local terminal with the shown space on another machine gives none", () => {
  assert.equal(addTarget(term("t4m", {}), [shown("m1/sp1", "m1")], NOWHERE), undefined);
});

test("add target: a remote terminal with a local shown space gives none", () => {
  assert.equal(addTarget(term("m1/t7", {}), [shown("sp1")], NOWHERE), undefined);
});

test("add target: no shown space gives none", () => {
  assert.equal(addTarget(term("t4m", {}), [hostSpace("a")], NOWHERE), undefined);
  assert.equal(addTarget(term("t4m", {}), [], NOWHERE), undefined);
});

test("add target: of several spaces only the shown one counts", () => {
  assert.equal(
    addTarget(term("t4m", {}), [hostSpace("a"), hostSpace("b"), shown("c"), hostSpace("d")], NOWHERE).id,
    "c",
  );
});

const inFolder = (address, cwd) => ({ ...term(address, {}), cwd });
/** A space with one tab per folder, and the panes of those tabs. */
const holding = (space, ...folders) => ({
  space: { ...space, tabs: folders.map((_, at) => ({ id: `${space.id}-tab${at}` })) },
  panes: folders.map((cwd, at) => ({ pane: `${space.id}-pane${at}`, tab: `${space.id}-tab${at}`, cwd })),
});
const targetAmong = (terminal, ...held) =>
  addTarget(
    terminal,
    held.map(({ space }) => space),
    { ...NOWHERE, panes: held.flatMap(({ panes }) => panes) },
  )?.id;

test("add target: the space that works in the terminal's folder comes before the shown one", () => {
  const terminal = inFolder("t4m", "/work/notes");
  assert.equal(targetAmong(terminal, holding(shown("a"), "/work/site"), holding(hostSpace("b"), "/work/notes/")), "b");
  assert.equal(targetAmong(terminal, holding(shown("a"), "/work/site"), holding(hostSpace("b"), "/work/notes2")), "a");
});

test("add target: of several spaces in the folder, the one with most panes there, then the shown one, then the first", () => {
  const terminal = inFolder("t4m", "/work/notes");
  const one = "/work/notes";
  assert.equal(targetAmong(terminal, holding(shown("a"), one), holding(hostSpace("b"), one, one)), "b");
  assert.equal(targetAmong(terminal, holding(hostSpace("a"), one), holding(shown("b"), one)), "b");
  assert.equal(targetAmong(terminal, holding(hostSpace("a"), one), holding(hostSpace("b"), one)), "a");
});

test("add target: a space in the same folder on another machine does not count, and one of its own counts with no space shown there", () => {
  const folder = "/work/notes";
  assert.equal(targetAmong(inFolder("t4m", folder), holding(hostSpace("m1/sp1", "m1"), folder)), undefined);
  assert.equal(
    targetAmong(inFolder("m1/t7", folder), holding(shown("a"), folder), holding(hostSpace("m1/sp1", "m1"), folder)),
    "m1/sp1",
  );
});

test("add target: panes and terminals with no folder give the shown space", () => {
  assert.equal(targetAmong(inFolder("t4m", null), holding(hostSpace("a"), null), holding(shown("b"))), "b");
  assert.equal(targetAmong(inFolder("t4m", ""), holding(hostSpace("a"), ""), holding(shown("b"))), "b");
});

test("add target: a chat pane counts with the folder of the terminal behind it", () => {
  const api = { ...hostSpace("api"), tabs: [{ id: "tab1" }] };
  const work = {
    panes: [{ pane: "c1", tab: "tab1" }],
    terminals: [{ address: "t9", cwd: "/work/api" }],
    chatPanes: [["c1", "t9"]],
  };
  const target = (over) => addTarget(inFolder("t1", "/work/api"), [shown("site"), api], { ...work, ...over })?.id;
  assert.equal(target({}), "api");
  assert.equal(target({ chatPanes: undefined }), "site");
  assert.equal(target({ terminals: [] }), "site");
});

test("add target: with no space in the folder, the one in the nearest folder around it, as for a worktree in its project", () => {
  const worktree = inFolder("t1", "/work/notes/.worktrees/fix");
  const home = holding(hostSpace("home"), "/work", "/work");
  const notes = holding(hostSpace("notes"), "/work/notes");
  assert.equal(targetAmong(worktree, holding(shown("site"), "/work/site"), home, notes), "notes");
  assert.equal(targetAmong(worktree, home, notes, holding(shown("too"), "/work/notes")), "too");
  assert.equal(targetAmong(worktree, notes, holding(hostSpace("fix"), "/work/notes/.worktrees/fix")), "fix");
});

test("add target: with none around it either, the only space that works beneath the folder", () => {
  const terminal = inFolder("t1", "/work/notes");
  const site = holding(shown("site"), "/work/site");
  const source = holding(hostSpace("source"), "/work/notes/src", "/work/notes/docs");
  assert.equal(targetAmong(terminal, site, source), "source");
  assert.equal(targetAmong(terminal, site, source, holding(hostSpace("other"), "/work/notes/app")), "site");
});
