// Test design: the folder the search looks in as the focus moves, read as the sidebar's Files view reads it.
//
// | Case              | Scenario                                                             | Asserts                                      |
// | a terminal        | it works in a project, the space was opened from the folder above it | the project's folder, not the space's        |
// | a file or a match | it takes the focus after a terminal of the same space                | the folder stays, so the results do too      |
// | another space     | an editor has the focus there                                        | that space's folder, not the one before      |
// | another machine   | the space is on it                                                   | its folder on that machine                   |
// | no folder         | no focus and no space, or a space that has none                      | none                                         |
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { FocusedPlace } from "#kernel/focused-place.ts";
import { followPlace } from "#search/place.ts";

const above = (id: string, machine: string | null = null) => ({ id, folder: "/projects", machine });
const terminalIn = (cwd: string, space = above("A")): FocusedPlace => ({
  focus: { space: space.id, pane: "p1", terminal: "7", cwd },
  pane: { pane: "p1", cwd },
  space,
});
const editorIn = (space: NonNullable<FocusedPlace["space"]>): FocusedPlace => ({
  focus: { space: space.id, pane: "e1", terminal: null, cwd: null },
  pane: { pane: "e1", mod: "editor", cwd: null },
  space,
});

/** What each reading of the place gives, one after another, as the focus goes from one to the next. */
function readingsOf(...places: readonly FocusedPlace[]) {
  const left = [...places];
  const read = followPlace(() => left.shift() ?? assert.fail("read more often than asked"));
  return places.map(() => read());
}

describe("the folder the search looks in", () => {
  it("is the one the focused terminal works in, not the one the space was opened from", () => {
    assert.deepEqual(readingsOf(terminalIn("/projects/a")), [{ root: "/projects/a", on: null }]);
  });

  it("stays while a file of the same space has the focus", () => {
    const [, kept] = readingsOf(terminalIn("/projects/a"), editorIn(above("A")));
    assert.deepEqual(kept, { root: "/projects/a", on: null });
  });

  it("is the other space's once the window shows another", () => {
    const [, moved] = readingsOf(terminalIn("/projects/a"), editorIn({ ...above("B"), folder: "/projects/b" }));
    assert.deepEqual(moved, { root: "/projects/b", on: null });
  });

  it("is on the machine of the space", () => {
    assert.deepEqual(readingsOf(terminalIn("/srv/a", above("box/A", "box"))), [{ root: "/srv/a", on: "box" }]);
  });

  it("is none with no space, and with one that has no folder", () => {
    const nowhere: FocusedPlace = { focus: null, pane: undefined, space: undefined };
    assert.deepEqual(readingsOf(nowhere, editorIn({ ...above("A"), folder: null })), [undefined, undefined]);
  });
});
