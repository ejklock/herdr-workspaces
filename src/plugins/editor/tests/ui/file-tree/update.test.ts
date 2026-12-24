// Test design: the file tree's `update` as tables of messages and what each one does to the model and asks of the host, run with
// no loop and no host through `driveUpdate`.
//
// | Case                | Scenario                                                                | Asserts                                                                  |
// | a space change      | the first space, another space, the same space again, an editor of the same and of another space focused | a new context asks the new root's listing; the same one asks nothing; an editor leaves the tree within its space |
// | expanding           | a folder, expanded, collapsed and expanded again while it loads         | one listing asked; the folder shows open at once                         |
// | collapsing          | a folder with a listed folder inside it                                 | both folders and their rows are dropped; the root's rows stay            |
// | a listing arrives   | for the context shown, for an older one, for a folder collapsed meanwhile | stored and limited; dropped otherwise                                    |
// | a failed listing    | a folder of the context shown, a folder of an older context             | the folder is collapsed with nothing listed and the error shown; an older one is dropped |
// | the refresh         | the tick and the folder wake: idle, loading, no folder                  | every expanded folder asked again; nothing while loading or without a folder |
// | the refresh answers | the listings and marks, a failure, an answer of an older context        | rows and marks replaced, the error cleared; the failure shown; the older one dropped |
// | a folder fails      | an open folder the root no longer holds, one it still holds, a nested one, a cut parent listing, an error to clear | what listed applies; a folder gone is folded without an error, any other keeps its rows and shows the error |
// | opening a file      | a click, then where the focus and the claims send it                    | focus, split or tab as a run with the file's path and machine; nothing without a focus |
// | the look            | a theme and the dark setting                                            | the model holds both                                                     |
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { driveUpdate } from "../diff-pane/loop.ts";
import type { Entry } from "#files/tree.ts";
import { init, type FileTreeModel, type FileTreeMsg, type Where } from "#ui/file-tree/model.ts";
import { update } from "#ui/file-tree/update.ts";

const [START] = init(undefined);

/** Where the focus is when a terminal of the space `folder` has it. */
const inSpace = (folder: string, machine: string | null = null): Where => ({
  pane: undefined,
  focused: { pane: "p1", terminal: "t1", cwd: null },
  space: { id: folder, folder, machine },
});

/** Where the focus is when an editor pane of the space `id` has it. */
const editorIn = (id: string, folder: string): Where => ({
  pane: { pane: "e1", mod: "editor", cwd: null },
  focused: { pane: "e1", terminal: null, cwd: null },
  space: { id, folder, machine: null },
});

const A = inSpace("/a");
const B = inSpace("/b");

const file = (name: string): Entry => ({ name, dir: false });
const dir = (name: string): Entry => ({ name, dir: true });

/** The model after the messages. */
function after(model: FileTreeModel, ...msgs: FileTreeMsg[]) {
  return driveUpdate(update, model, msgs);
}

/** The context the model shows, which every answer must carry. */
const contextOf = (model: FileTreeModel): string => model.context ?? "";

/** The tree of `/a` with its root listed, a `src` folder beside `readme.md`, and nothing loading. */
function shown(over: Partial<FileTreeModel> = {}): FileTreeModel {
  const asked = after(START, { type: "whereRead", where: A }).model;
  const listed = after(asked, {
    type: "refreshed",
    context: contextOf(asked),
    listings: [{ path: "", entries: [dir("src"), file("readme.md")] }],
    marks: {},
    gitInside: true,
  }).model;
  return { ...listed, ...over };
}

describe("the space changes", () => {
  it("starts a context for the first space and asks its root's listing", () => {
    const run = after(START, { type: "whereRead", where: A });
    assert.equal(run.model.root, "/a");
    assert.equal(run.model.on, null);
    assert.equal(run.model.loading, true);
    assert.deepEqual(run.commands, [
      { type: "refresh", context: contextOf(run.model), root: "/a", on: null, folders: [] },
    ]);
  });

  it("forgets what the last folder showed when another space is focused, and asks the new root's listing", () => {
    const tree = shown({ folders: new Set(["src"]), marks: { "/a/readme.md": "M" }, error: "boom" });
    const run = after(tree, { type: "whereRead", where: B });
    assert.equal(run.model.root, "/b");
    assert.deepEqual([...run.model.entries.keys()], []);
    assert.deepEqual([...run.model.folders], []);
    assert.deepEqual(run.model.marks, {});
    assert.equal(run.model.error, undefined);
    assert.notEqual(run.model.context, tree.context);
    assert.deepEqual(run.commands, [
      { type: "refresh", context: contextOf(run.model), root: "/b", on: null, folders: [] },
    ]);
  });

  it("asks nothing for the space already shown", () => {
    const tree = shown();
    const run = after(tree, { type: "whereRead", where: A });
    assert.equal(run.model, tree);
    assert.deepEqual(run.commands, []);
  });

  it("asks nothing when the space has no folder, and shows no folder", () => {
    const run = after(START, { type: "whereRead", where: { pane: undefined, focused: null, space: undefined } });
    assert.equal(run.model.root, undefined);
    assert.equal(run.model.loading, false);
    assert.deepEqual(run.commands, []);
  });

  it("keeps the tree where it was while an editor pane of the same space has the focus", () => {
    const tree = shown();
    const run = after(tree, { type: "whereRead", where: editorIn("/a", "/elsewhere") });
    assert.equal(run.model, tree);
    assert.deepEqual(run.commands, []);
  });

  it("moves to another space's folder when an editor pane of that space gets the focus", () => {
    assert.equal(after(shown(), { type: "whereRead", where: editorIn("B", "/b") }).model.root, "/b");
  });

  it("keeps the tree for an editor of a second space that shows the same folder", () => {
    const second: Where = { ...A, space: { id: "B", folder: "/a", machine: null } };
    const run = after(
      shown(),
      { type: "whereRead", where: second },
      { type: "whereRead", where: editorIn("B", "/elsewhere") },
    );
    assert.equal(run.model.root, "/a");
    assert.deepEqual(run.commands, []);
  });

  it("shows another machine's folder with the machine", () => {
    const run = after(START, { type: "whereRead", where: inSpace("/srv", "box") });
    assert.equal(run.model.on, "box");
    assert.deepEqual(run.commands, [
      { type: "refresh", context: contextOf(run.model), root: "/srv", on: "box", folders: [] },
    ]);
  });
});

describe("a folder is expanded", () => {
  it("shows the folder open at once and asks its listing once", () => {
    const tree = shown();
    const run = after(tree, { type: "folderToggled", path: "src" });
    assert.deepEqual([...run.model.folders], ["src"]);
    assert.deepEqual([...run.model.pending], ["src"]);
    assert.deepEqual(run.commands, [
      { type: "listFolder", context: contextOf(tree), root: "/a", on: null, path: "src" },
    ]);
  });

  it("asks nothing when the folder is expanded again while its listing is still coming", () => {
    const run = after(
      shown(),
      { type: "folderToggled", path: "src" },
      { type: "folderToggled", path: "src" },
      { type: "folderToggled", path: "src" },
    );
    assert.deepEqual([...run.model.folders], ["src"]);
    assert.equal(run.commands.length, 1);
  });

  it("asks nothing for a folder that was listed before, and draws what it listed", () => {
    const tree = shown({
      entries: new Map([
        ["", [dir("src")]],
        ["src", [file("a.ts")]],
      ]),
    });
    const run = after(tree, { type: "folderToggled", path: "src" });
    assert.deepEqual([...run.model.folders], ["src"]);
    assert.deepEqual(run.commands, []);
  });
});

describe("a folder is collapsed", () => {
  it("drops the folder's rows and those of the folders inside it, and keeps the others", () => {
    const tree = shown({
      folders: new Set(["src", "src/deep", "srcs", "docs"]),
      entries: new Map([
        ["", [dir("src"), dir("srcs"), dir("docs")]],
        ["src", [dir("deep")]],
        ["src/deep", [file("x.ts")]],
        ["srcs", [file("y.ts")]],
        ["docs", [file("z.md")]],
      ]),
    });
    const run = after(tree, { type: "folderToggled", path: "src" });
    assert.deepEqual(run.model.folders, new Set(["srcs", "docs"]));
    assert.deepEqual(new Set(run.model.entries.keys()), new Set(["", "srcs", "docs"]));
    assert.deepEqual(run.commands, []);
  });
});

describe("a listing arrives", () => {
  it("stores the folder's rows, folders first and then by name, and stops waiting", () => {
    const tree = after(shown(), { type: "folderToggled", path: "src" }).model;
    const run = after(tree, {
      type: "listed",
      context: contextOf(tree),
      path: "src",
      entries: [file("b.ts"), file("a.ts"), dir("lib")],
    });
    assert.deepEqual(run.model.entries.get("src"), [dir("lib"), file("a.ts"), file("b.ts")]);
    assert.deepEqual([...run.model.pending], []);
  });

  it("keeps 500 rows of a folder and says the list is limited", () => {
    const tree = after(shown(), { type: "folderToggled", path: "src" }).model;
    const many = Array.from({ length: 501 }, (_, i) => file(`f${String(i).padStart(3, "0")}`));
    const run = after(tree, { type: "listed", context: contextOf(tree), path: "src", entries: many });
    assert.equal(run.model.entries.get("src")?.length, 500);
    assert.equal(run.model.limited, true);
  });

  it("drops a listing that arrives for a context no longer shown", () => {
    const first = after(START, { type: "whereRead", where: A }).model;
    const asked = after(first, { type: "folderToggled", path: "src" }).model;
    const moved = after(asked, { type: "whereRead", where: B }).model;
    const run = after(moved, { type: "listed", context: contextOf(asked), path: "src", entries: [file("a.ts")] });
    assert.equal(run.model, moved);
    assert.deepEqual(run.commands, []);
  });

  it("drops a listing of a folder collapsed meanwhile, and stops waiting for it", () => {
    const tree = after(shown(), { type: "folderToggled", path: "src" }, { type: "folderToggled", path: "src" }).model;
    const run = after(tree, { type: "listed", context: contextOf(tree), path: "src", entries: [file("a.ts")] });
    assert.equal(run.model.entries.has("src"), false);
    assert.deepEqual([...run.model.pending], []);
  });
});

describe("a listing fails", () => {
  const failed = (model: FileTreeModel, context: string) =>
    after(model, {
      type: "commandFailed",
      command: { type: "listFolder", context, root: "/a", on: null, path: "src" },
      error: new Error("Cannot list this folder"),
    });

  it("leaves the folder collapsed with nothing listed, shows the error and throws nothing", () => {
    const tree = after(shown(), { type: "folderToggled", path: "src" }).model;
    const run = failed(tree, contextOf(tree));
    assert.deepEqual([...run.model.folders], []);
    assert.equal(run.model.entries.has("src"), false);
    assert.deepEqual([...run.model.pending], []);
    assert.equal(run.model.error, "Error: Cannot list this folder");
  });

  it("drops the failure of a context no longer shown", () => {
    const tree = after(shown(), { type: "folderToggled", path: "src" }).model;
    const run = failed(tree, "an older context");
    assert.equal(run.model, tree);
  });
});

const TICK = { type: "refreshAsked", shown: true, changed: false } as const;
const CHANGE = { type: "refreshAsked", shown: true, changed: true } as const;

describe("the refresh", () => {
  const open = (): FileTreeModel => shown({ folders: new Set(["src", "src/deep"]) });

  it("asks the root and every expanded folder again on the tick, and shows it is loading", () => {
    const tree = open();
    const run = after(tree, TICK);
    assert.equal(run.model.loading, true);
    assert.deepEqual(run.commands, [
      { type: "refresh", context: contextOf(tree), root: "/a", on: null, folders: ["src", "src/deep"] },
    ]);
  });

  it("asks them again when the folder watch wakes", () => {
    const tree = open();
    const run = after(tree, CHANGE);
    assert.deepEqual(run.commands, [
      { type: "refresh", context: contextOf(tree), root: "/a", on: null, folders: ["src", "src/deep"] },
    ]);
  });

  it("asks nothing for the tick while a refresh is loading", () => {
    const loading = after(open(), TICK).model;
    const run = after(loading, TICK);
    assert.equal(run.model, loading);
    assert.deepEqual(run.commands, []);
  });

  it("asks once more after the refresh that was loading when the folder changed, however often it did", () => {
    const loading = after(open(), TICK).model;
    const changed = after(loading, CHANGE, CHANGE);
    assert.deepEqual(changed.commands, []);
    const answer = { context: contextOf(loading), listings: [], marks: {}, gitInside: true } as const;
    const next = after(changed.model, { type: "refreshed", ...answer });
    assert.deepEqual(
      next.commands.map((command) => command.type),
      ["refresh"],
    );
    assert.deepEqual(after(next.model, { type: "refreshed", ...answer }).commands, []);
  });

  it("owes one refresh for all that is asked while the window is not on screen, and pays it when it is back", () => {
    const hidden = after(
      open(),
      { ...TICK, shown: false },
      { ...CHANGE, shown: false },
      { type: "shownRead", shown: false },
    );
    assert.deepEqual(hidden.commands, []);
    const back = after(hidden.model, { type: "shownRead", shown: true });
    assert.deepEqual(
      back.commands.map((command) => command.type),
      ["refresh"],
    );
    assert.equal(back.model.owed, false);
  });

  it("pays what it owes after the refresh that still runs when the window is back", () => {
    const loading = after(open(), TICK).model;
    const back = after(loading, { ...CHANGE, shown: false }, { type: "shownRead", shown: true });
    assert.deepEqual(back.commands, []);
    const answer = { context: contextOf(loading), listings: [], marks: {}, gitInside: true } as const;
    const next = after(back.model, { type: "refreshed", ...answer });
    assert.equal(next.commands.length, 1);
    assert.equal(next.model.owed, false);
  });

  it("asks nothing when the window is back and nothing is owed", () => {
    const tree = open();
    assert.equal(after(tree, { type: "shownRead", shown: true }).model, tree);
  });

  it("asks nothing with no folder to show", () => {
    const run = after(START, TICK, CHANGE);
    assert.equal(run.model, START);
    assert.deepEqual(run.commands, []);
  });

  it("forgets the limit once it asks again", () => {
    const run = after({ ...open(), limited: true }, TICK);
    assert.equal(run.model.limited, false);
  });

  it("watches a folder whose watch was lost again once a refresh succeeds", () => {
    const asked = after({ ...open(), lostWatch: "/a" }, TICK).model;
    assert.equal(asked.lostWatch, "/a");
    const answered = after(asked, {
      type: "refreshed",
      context: contextOf(asked),
      listings: [],
      marks: {},
      gitInside: true,
    }).model;
    assert.equal(answered.lostWatch, undefined);
  });
});

describe("the refresh answers", () => {
  it("replaces the rows and marks, clears the error and stops loading", () => {
    const asked = after(shown({ folders: new Set(["src"]), error: "old" }), TICK).model;
    const run = after(asked, {
      type: "refreshed",
      context: contextOf(asked),
      listings: [
        { path: "", entries: [file("z.md"), dir("src")] },
        { path: "src", entries: [file("a.ts")] },
      ],
      marks: { "/a/src/a.ts": "M" },
      gitInside: true,
    });
    assert.deepEqual(run.model.entries.get(""), [dir("src"), file("z.md")]);
    assert.deepEqual(run.model.entries.get("src"), [file("a.ts")]);
    assert.deepEqual(run.model.marks, { "/a/src/a.ts": "M" });
    assert.equal(run.model.error, undefined);
    assert.equal(run.model.loading, false);
  });

  it("drops the listing of a folder collapsed while it was listed", () => {
    const asked = after(shown({ folders: new Set(["src"]) }), TICK).model;
    const collapsed = after(asked, { type: "folderToggled", path: "src" }).model;
    const run = after(collapsed, {
      type: "refreshed",
      context: contextOf(collapsed),
      listings: [
        { path: "", entries: [dir("src")] },
        { path: "src", entries: [file("a.ts")] },
      ],
      marks: {},
      gitInside: true,
    });
    assert.equal(run.model.entries.has("src"), false);
  });

  it("drops the answer of a context no longer shown and keeps the newer refresh loading", () => {
    const first = after(START, { type: "whereRead", where: A }).model;
    const moved = after(first, { type: "whereRead", where: B }).model;
    const run = after(moved, {
      type: "refreshed",
      context: contextOf(first),
      listings: [],
      marks: {},
      gitInside: true,
    });
    assert.equal(run.model, moved);
    assert.equal(run.model.loading, true);
  });

  it("shows the failure of the refresh and stops loading, and drops the failure of an older context", () => {
    const asked = after(shown(), TICK).model;
    const refresh = (context: string): FileTreeMsg => ({
      type: "commandFailed",
      command: { type: "refresh", context, root: "/a", on: null, folders: [] },
      error: new Error("Cannot list this folder"),
    });
    const failed = after(asked, refresh(contextOf(asked))).model;
    assert.equal(failed.error, "Error: Cannot list this folder");
    assert.equal(failed.loading, false);
    assert.equal(after(asked, refresh("an older context")).model, asked);
  });
});

describe("the refresh lists some folders and not others", () => {
  const GONE = "Error: no such folder";
  const failure = (path: string) => ({ path, error: GONE });

  /** The tree with `src` open (and `src/deep` inside it, when `deep`), showing the rows it listed before, and a refresh asked. */
  function asking(deep = false, error?: string): FileTreeModel {
    const entries = new Map<string, readonly Entry[]>([
      ["", [dir("src"), file("readme.md")]],
      ["src", deep ? [dir("deep"), file("old.ts")] : [file("old.ts")]],
      ...(deep ? ([["src/deep", [file("x.ts")]]] as const) : []),
    ]);
    const open = new Set(deep ? ["src", "src/deep"] : ["src"]);
    return after({ ...shown({ folders: open, entries }), error }, TICK).model;
  }

  /** The model after the refresh answers with `listings`. */
  const answered = (asked: FileTreeModel, listings: Extract<FileTreeMsg, { type: "refreshed" }>["listings"]) =>
    after(asked, {
      type: "refreshed",
      context: contextOf(asked),
      listings,
      marks: { "/a/new.ts": "A" },
      gitInside: true,
    }).model;

  it("folds an open folder the root no longer holds, applies the root's new rows and shows no error", () => {
    const run = answered(asking(), [{ path: "", entries: [file("new.ts"), file("readme.md")] }, failure("src")]);
    assert.deepEqual(run.entries.get(""), [file("new.ts"), file("readme.md")]);
    assert.deepEqual([...run.folders], []);
    assert.equal(run.entries.has("src"), false);
    assert.equal(run.error, undefined);
    assert.equal(run.loading, false);
    assert.deepEqual(run.marks, { "/a/new.ts": "A" });
  });

  it("folds an open folder that the root now lists as a file", () => {
    const run = answered(asking(), [{ path: "", entries: [file("src"), file("readme.md")] }, failure("src")]);
    assert.deepEqual([...run.folders], []);
    assert.equal(run.error, undefined);
  });

  it("keeps an open folder the root still holds, with its previous rows, and shows its error", () => {
    const run = answered(asking(), [{ path: "", entries: [dir("src"), file("new.ts")] }, failure("src")]);
    assert.deepEqual(run.entries.get(""), [dir("src"), file("new.ts")]);
    assert.deepEqual([...run.folders], ["src"]);
    assert.deepEqual(run.entries.get("src"), [file("old.ts")]);
    assert.equal(run.error, GONE);
    assert.equal(run.loading, false);
  });

  it("applies the listing of a folder that listed beside one that failed", () => {
    const run = answered(asking(true), [
      { path: "", entries: [dir("src"), file("readme.md")] },
      { path: "src", entries: [dir("deep"), file("fresh.ts")] },
      failure("src/deep"),
    ]);
    assert.deepEqual(run.entries.get("src"), [dir("deep"), file("fresh.ts")]);
    assert.deepEqual(run.entries.get("src/deep"), [file("x.ts")]);
    assert.equal(run.error, GONE);
  });

  it("folds a nested open folder that its open parent's fresh listing no longer holds", () => {
    const run = answered(asking(true), [
      { path: "", entries: [dir("src"), file("readme.md")] },
      { path: "src", entries: [file("fresh.ts")] },
      failure("src/deep"),
    ]);
    assert.deepEqual([...run.folders], ["src"]);
    assert.equal(run.entries.has("src/deep"), false);
    assert.deepEqual(run.entries.get("src"), [file("fresh.ts")]);
    assert.equal(run.error, undefined);
  });

  it("folds a folder and the folders inside it when the root no longer holds the folder and neither can be listed", () => {
    const run = answered(asking(true), [
      { path: "", entries: [file("readme.md")] },
      failure("src"),
      failure("src/deep"),
    ]);
    assert.deepEqual([...run.folders], []);
    assert.deepEqual([...run.entries.keys()], [""]);
    assert.equal(run.error, undefined);
  });

  it("keeps a nested folder open and shows its error when its parent failed to list too and the root still holds the parent", () => {
    const run = answered(asking(true), [
      { path: "", entries: [dir("src"), file("readme.md")] },
      failure("src"),
      failure("src/deep"),
    ]);
    assert.deepEqual([...run.folders], ["src", "src/deep"]);
    assert.deepEqual(run.entries.get("src/deep"), [file("x.ts")]);
    assert.equal(run.error, GONE);
  });

  it("keeps a folder open and shows its error when its parent's listing was cut at 501 entries and cannot show whether it holds it", () => {
    const many = Array.from({ length: 501 }, (_, i) => file(`f${String(i).padStart(3, "0")}`));
    const run = answered(asking(), [{ path: "", entries: many }, failure("src")]);
    assert.deepEqual([...run.folders], ["src"]);
    assert.equal(run.error, GONE);
  });

  it("clears the error of an earlier refresh once every folder lists", () => {
    const run = answered(asking(false, GONE), [
      { path: "", entries: [dir("src"), file("readme.md")] },
      { path: "src", entries: [file("old.ts")] },
    ]);
    assert.equal(run.error, undefined);
    assert.deepEqual([...run.folders], ["src"]);
  });

  it("clears the error of an earlier refresh when the folder that failed is gone", () => {
    const run = answered(asking(false, GONE), [{ path: "", entries: [file("readme.md")] }, failure("src")]);
    assert.equal(run.error, undefined);
  });

  it("applies nothing and shows the error when the root's listing fails, as the whole refresh failing", () => {
    const asked = asking();
    const run = after(asked, {
      type: "commandFailed",
      command: { type: "refresh", context: contextOf(asked), root: "/a", on: null, folders: ["src"] },
      error: new Error("Cannot list this folder"),
    }).model;
    assert.equal(run.error, "Error: Cannot list this folder");
    assert.equal(run.loading, false);
    assert.deepEqual(run.entries, asked.entries);
    assert.deepEqual([...run.folders], ["src"]);
  });

  it("drops an answer with failures that is for a context no longer shown", () => {
    const first = after(START, { type: "whereRead", where: A }).model;
    const moved = after(first, { type: "whereRead", where: B }).model;
    const run = after(moved, {
      type: "refreshed",
      context: contextOf(first),
      listings: [{ path: "", entries: [file("a")] }, failure("src")],
      marks: {},
      gitInside: true,
    });
    assert.equal(run.model, moved);
  });
});

describe("a file is opened", () => {
  const PLACED = { panes: [{ pane: "p1", tab: "tab1" }], claims: {}, focused: { tab: "tab1", pane: "p1" } };
  const placed = (over: Partial<Extract<FileTreeMsg, { type: "placementRead" }>> = {}): FileTreeMsg => ({
    type: "placementRead",
    path: "src/a.ts",
    ...PLACED,
    ...over,
  });

  it("asks where the focus and the editor panes are", () => {
    const run = after(shown(), { type: "fileOpened", path: "src/a.ts" });
    assert.deepEqual(run.commands, [{ type: "readPlacement", path: "src/a.ts" }]);
  });

  it("splits a new editor pane right of the focused pane, with the file's path and machine", () => {
    const run = after(shown(), placed());
    assert.deepEqual(run.commands, [
      {
        type: "run",
        name: "pane.split",
        args: { direction: "right", pane: "p1", mod: "editor", props: { path: "/a/src/a.ts", on: null } },
      },
    ]);
  });

  it("carries the machine of the folder in the file's props", () => {
    const remote = after(START, { type: "whereRead", where: inSpace("/srv", "box") }).model;
    const run = after(remote, placed());
    assert.deepEqual(run.commands, [
      {
        type: "run",
        name: "pane.split",
        args: { direction: "right", pane: "p1", mod: "editor", props: { path: "/srv/src/a.ts", on: "box" } },
      },
    ]);
  });

  it("focuses the editor pane of the focused tab that already shows the file", () => {
    const run = after(
      shown(),
      placed({
        panes: [
          { pane: "p1", tab: "tab1" },
          { pane: "e1", mod: "editor", tab: "tab1" },
        ],
        claims: { e1: { token: "t", path: "/a/src/a.ts" } },
      }),
    );
    assert.deepEqual(run.commands, [{ type: "run", name: "pane.focus", args: { pane: "e1" } }]);
  });

  it("opens a new tab when the focus is on a block that has no pane", () => {
    const run = after(shown(), placed({ focused: { tab: "tab1", pane: null } }));
    assert.deepEqual(run.commands, [
      { type: "run", name: "tab.new", args: { mod: "editor", props: { path: "/a/src/a.ts", on: null } } },
    ]);
  });

  it("asks nothing when nothing has the focus or no folder is shown", () => {
    assert.deepEqual(after(shown(), placed({ focused: undefined })).commands, []);
    assert.deepEqual(after(START, placed()).commands, []);
  });

  it("shows the error of a command that failed", () => {
    const run = after(shown(), {
      type: "commandFailed",
      command: { type: "run", name: "pane.split", args: {} },
      error: new Error("no such pane"),
    });
    assert.equal(run.model.error, "Error: no such pane");
  });
});

describe("the look is read", () => {
  it("holds the theme and whether the app is dark", () => {
    const run = after(START, { type: "lookRead", theme: { dim: "#777777" }, dark: false });
    assert.deepEqual(run.model.theme, { dim: "#777777" });
    assert.equal(run.model.dark, false);
  });
});
