// Test design: the project in focus, from the window's switch and the spaces Herdr lists.
//
// | Case            | Scenario                                   | Asserts                         |
// | on              | the switch is on, one space shown          | that space                      |
// | off             | null, undefined, a value of another kind   | none                            |
// | no shown space  | the switch is on, no space active          | none, so nothing is in focus    |
// | the last file   | its pane open, closed, moved away; no file  | that pane, a new tab, nothing   |
// | needs elsewhere | blocked here, elsewhere, in two spaces     | how many, where, the first pane |
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { focusedSpace, lastFileAction, needsElsewhere } from "#kernel/focus.ts";

const spaces = [
  { id: "s1", name: "One" },
  { id: "s2", name: "Two", active: true },
];

describe("the project in focus", () => {
  it("is the space the window shows while the switch is on", () => {
    assert.equal(focusedSpace(true, spaces)?.id, "s2");
  });

  it("is none while the switch is off or holds something else", () => {
    for (const flag of [null, undefined, false, "s2", 1]) assert.equal(focusedSpace(flag, spaces), undefined);
  });

  it("is none when the window shows no space", () => {
    assert.equal(focusedSpace(true, [{ id: "s1", active: false }]), undefined);
    assert.equal(focusedSpace(true, []), undefined);
  });
});

describe("the agents of other spaces that need the person", () => {
  const agent = (id: string, status: string, space: string) => ({
    address: id,
    pane: `p-${id}`,
    space,
    space_name: `Space ${space}`,
    tab: "tab",
    status,
  });

  it("counts the blocked ones outside the project, and names the space they share", () => {
    const agents = [agent("a", "blocked", "s1"), agent("b", "working", "s2"), agent("c", "blocked", "s2")];
    assert.deepEqual(needsElsewhere(agents, ["s1"]), { count: 1, place: "Space s2", space: "s2", pane: "p-c" });
    assert.deepEqual(needsElsewhere([...agents, agent("d", "blocked", "s2")], ["s1"]), {
      count: 2,
      place: "Space s2",
      space: "s2",
      pane: "p-c",
    });
  });

  it("says how many spaces when they are in more than one", () => {
    const agents = [agent("c", "blocked", "s2"), agent("d", "blocked", "s3"), agent("e", "blocked", "s3")];
    assert.deepEqual(needsElsewhere(agents, ["s1"]), { count: 3, place: "2 spaces", space: "s2", pane: "p-c" });
  });

  it("names the space alone when the first of them has no pane", () => {
    const parked = { ...agent("c", "blocked", "s2"), pane: null };
    assert.deepEqual(needsElsewhere([parked], ["s1"]), { count: 1, place: "Space s2", space: "s2", pane: null });
  });

  it("leaves out every space of the project", () => {
    const agents = [agent("a", "blocked", "s1"), agent("c", "blocked", "s2"), agent("d", "blocked", "s3")];
    assert.deepEqual(needsElsewhere(agents, ["s1", "s2"]), { count: 1, place: "Space s3", space: "s3", pane: "p-d" });
  });

  it("is none when only the project's own agent waits, or no agent does", () => {
    assert.equal(needsElsewhere([agent("a", "blocked", "s1"), agent("b", "done", "s2")], ["s1"]), undefined);
    assert.equal(needsElsewhere([], ["s1"]), undefined);
  });
});

describe("the file last open in a space", () => {
  const space = { id: "s1", tabs: [{ id: "t1" }, { id: "t2" }] };
  const files = { s1: { path: "/w/a.ts", on: "box", pane: "p2" } };
  const inTab = {
    name: "tab.new",
    args: { name: "a.ts", space: "s1", mod: "editor", props: { path: "/w/a.ts", on: "box" } },
  };

  it("is shown in the pane it opened in while the space holds that pane", () => {
    const panes = [
      { pane: "p1", tab: "t1" },
      { pane: "p2", tab: "t2" },
    ];
    assert.deepEqual(lastFileAction(space, files, panes), { name: "pane.focus", args: { pane: "p2" } });
  });

  it("opens in a tab of its own once that pane is gone, or sits in another space", () => {
    assert.deepEqual(lastFileAction(space, files, []), inTab);
    assert.deepEqual(lastFileAction(space, files, [{ pane: "p2", tab: "t9" }]), inTab);
  });

  it("is nothing for a space that opened none, and when the shared value holds none", () => {
    assert.equal(lastFileAction({ ...space, id: "s2" }, files, []), undefined);
    assert.equal(lastFileAction(space, undefined, []), undefined);
  });
});
