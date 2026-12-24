// Test design: the diff pane's `update` as tables of messages and what each one does to the model and asks of the host, run with
// no loop and no host through `driveUpdate`.
//
// | Case                | Scenario                                                              | Asserts                                                          |
// | a target            | another file, another sequence number, the same one, none             | fold, cursor, notice, deleted, marks reset and a load asked; the same file asks nothing |
// | a load answers      | a stale generation, a current one, a message, an empty file, a deleted file | stale changes nothing; rows, message and the deleted flag as the answer says |
// | the colours         | cached colours, none cached, an older pass, a different file          | cached at once; a pass asked once; an older pass dropped; another file starts plain |
// | the centre          | a pending centre with a stop, without one, with no centre row         | the cursor on the stop and one scroll, then not pending; nothing otherwise |
// | stepping            | next and previous from nothing, at each end, with no stops, a chosen stop | the cursor stays within the stops and the row is scrolled to centred |
// | unfolding           | a hidden id, one already open, a key that is not hidden               | the rows refold; anything else changes nothing                   |
// | the clock and the folder | the tick for a remote file, a local one, a load running; a wake      | the tick reloads only a remote file with no load running; a wake always reloads |
// | opening in the editor | a request, then where the focus and the claims send it                | focus, split or tab as a run; nothing without a target or a focus; a failure is the notice |
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { driveUpdate } from "./loop.ts";
import type { Row } from "#changes/diff.ts";
import type { ViewTarget } from "#changes/rows.ts";
import { colourTexts, init, type DiffPaneModel, type DiffPaneMsg, type Tokens } from "#ui/diff-pane/model.ts";
import { update } from "#ui/diff-pane/update.ts";

const [START] = init(undefined);
const A: ViewTarget = { root: "/w", path: "a.ts", on: null, seq: 1 };
const B: ViewTarget = { root: "/w", path: "b.ts", on: null, seq: 2 };

/** A file of `total` rows in which each line named in `changed` is its own change block, as git pairs a replaced line. */
function rowsOf(changed: readonly number[], total = 30): Row[] {
  return Array.from({ length: total }, (_, i): Row => {
    const line = i + 1;
    const block = changed.indexOf(line);
    return block === -1
      ? { kind: "same", left: { line, text: `line ${line}` }, right: { line, text: `line ${line}` } }
      : { kind: "change", block, left: { line, text: `line ${line}` }, right: { line, text: `new ${line}` } };
  });
}

/** What `loadView` gives for rows, with the answer's number. */
const loaded = (generation: number, rows: Row[], extra: Record<string, unknown> = {}): DiffPaneMsg => ({
  type: "loaded",
  generation,
  view: { kind: "rows", rows, ...extra },
  cached: undefined,
});

/** The model after one message. */
function after(model: DiffPaneModel, ...msgs: DiffPaneMsg[]) {
  return driveUpdate(update, model, msgs);
}

/** A model showing `target`, loaded with `rows`, as a person sees it after the first answer. */
function showing(target: ViewTarget, rows: Row[], extra: Partial<DiffPaneModel> = {}): DiffPaneModel {
  const asked = after(START, { type: "targetRead", target });
  return after({ ...asked.model, ...extra }, loaded(asked.model.generation, rows)).model;
}

const TWO_CHANGES = rowsOf([5, 25]);
const STOPS = [4, 12];

describe("a target is read", () => {
  it("resets the fold, the cursor, the notice, the deleted flag and the marks, and asks one load", () => {
    const worn: DiffPaneModel = {
      ...showing(A, TWO_CHANGES),
      expanded: new Set([8]),
      cursor: 1,
      notice: "no such pane",
      deleted: true,
      marks: new Map([[2, { row: 2, start: 0, end: 1 }]]),
    };
    const run = after(worn, { type: "targetRead", target: B });
    assert.equal(run.model.target, B);
    assert.deepEqual([...run.model.expanded], []);
    assert.equal(run.model.cursor, undefined);
    assert.equal(run.model.notice, undefined);
    assert.equal(run.model.deleted, false);
    assert.equal(run.model.marks.size, 0);
    assert.equal(run.model.loading, true);
    assert.equal(run.model.generation, worn.generation + 1);
    assert.deepEqual(run.commands, [{ type: "loadView", target: B, generation: worn.generation + 1 }]);
  });

  it("loads again for the same file with another sequence number", () => {
    const shown = showing(A, TWO_CHANGES);
    const run = after(shown, { type: "targetRead", target: { ...A, seq: 2 } });
    assert.equal(run.commands.length, 1);
  });

  it("asks nothing for the target already shown, or for no target", () => {
    const shown = showing(A, TWO_CHANGES);
    const same = after(shown, { type: "targetRead", target: { ...A } }, { type: "targetRead", target: undefined });
    assert.equal(same.model, shown);
    assert.deepEqual(same.commands, []);
  });

  it("waits to centre only for a file shown at a line and for a replace preview", () => {
    const at: ViewTarget = {
      kind: "at",
      root: "/w",
      path: "a.ts",
      on: null,
      seq: 1,
      line: 3,
      column: 0,
      endLine: 3,
      endColumn: 1,
    };
    const replace: ViewTarget = {
      kind: "replace",
      root: "/w",
      path: "a.ts",
      on: null,
      seq: 1,
      query: { pattern: "x", isRegExp: false, isCaseSensitive: false, isWordMatch: false },
      replace: "y",
      preserveCase: false,
      matches: [],
      texts: [],
      focus: 0,
    };
    const pending = (target: ViewTarget) => after(START, { type: "targetRead", target }).model.centerPending;
    assert.deepEqual([pending(at), pending(replace), pending(A)], [true, true, false]);
  });

  it("forgets a lost watch once another file is shown", () => {
    const lost = after(showing(A, TWO_CHANGES), { type: "watchLost", root: "/w" }).model;
    assert.equal(lost.lostWatch, "/w");
    assert.equal(after(lost, { type: "targetRead", target: B }).model.lostWatch, undefined);
  });
});

describe("a load answers", () => {
  it("changes nothing for an answer of an older load", () => {
    const asked = after(START, { type: "targetRead", target: A }).model;
    const run = after(asked, loaded(asked.generation - 1, TWO_CHANGES));
    assert.equal(run.model, asked);
    assert.deepEqual(run.commands, []);
  });

  it("shows the rows of the current answer, folded, and stops loading", () => {
    const shown = showing(A, TWO_CHANGES);
    assert.equal(shown.rows.length, 30);
    assert.equal(shown.shown.length, 18);
    assert.equal(shown.message, undefined);
    assert.equal(shown.loading, false);
  });

  it("says Empty file when the answer has no rows", () => {
    assert.equal(showing(A, []).message, "Empty file");
  });

  it("marks the file deleted when the answer says so", () => {
    const asked = after(START, { type: "targetRead", target: A }).model;
    const run = after(asked, loaded(asked.generation, TWO_CHANGES, { deleted: true }));
    assert.equal(run.model.deleted, true);
  });

  it("clears the rows, the marks and the colours for a message, and keeps the message", () => {
    const shown: DiffPaneModel = {
      ...showing(A, TWO_CHANGES),
      cursor: 1,
      marks: new Map([[2, { row: 2, start: 0, end: 1 }]]),
      tokens: { old: [[{ text: "x" }]], new: [] },
      tokensOf: "a",
    };
    const reload = after(shown, { type: "folderChanged", shown: true });
    const run = after(reload.model, {
      type: "loaded",
      generation: reload.model.generation,
      view: { kind: "message", text: "No changes" },
      cached: undefined,
    });
    assert.deepEqual(
      [run.model.rows.length, run.model.shown.length, run.model.marks.size, run.model.cursor, run.model.message],
      [0, 0, 0, undefined, "No changes"],
    );
    assert.deepEqual(run.model.tokens, { old: [], new: [] });
    assert.equal(run.model.tokensOf, undefined);
    assert.equal(run.model.loading, false);
  });

  it("keeps the cursor inside the stops that remain after a reload, and drops it when none remain", () => {
    const shown: DiffPaneModel = { ...showing(A, TWO_CHANGES), cursor: 1 };
    const reload = after(shown, { type: "folderChanged", shown: true }).model;
    const one = after(reload, loaded(reload.generation, rowsOf([5]))).model;
    const none = after(reload, loaded(reload.generation, rowsOf([]))).model;
    assert.equal(one.cursor, 0);
    assert.equal(none.cursor, undefined);
  });

  it("keeps the ranges to mark by row", () => {
    const at: ViewTarget = {
      kind: "at",
      root: "/w",
      path: "a.ts",
      on: null,
      seq: 1,
      line: 2,
      column: 1,
      endLine: 2,
      endColumn: 3,
    };
    const asked = after(START, { type: "targetRead", target: at }).model;
    const run = after(asked, loaded(asked.generation, rowsOf([]), { marks: [{ row: 2, start: 1, end: 3 }] }));
    assert.deepEqual([...run.model.marks], [[2, { row: 2, start: 1, end: 3 }]]);
  });
});

describe("the syntax colours", () => {
  const cached: Tokens = { old: [[{ text: "line 1" }]], new: [[{ text: "new 1" }]] };

  it("sets colours already computed in the same step as the rows and asks no pass", () => {
    const asked = after(START, { type: "targetRead", target: A }).model;
    const run = after(asked, {
      type: "loaded",
      generation: asked.generation,
      view: { kind: "rows", rows: TWO_CHANGES },
      cached,
    });
    assert.deepEqual(run.model.tokens, cached);
    assert.deepEqual(
      run.commands.filter((command) => command.type === "colourLines"),
      [],
    );
  });

  it("asks one pass for a load with no colours computed, naming the file and both texts", () => {
    const asked = after(START, { type: "targetRead", target: A }).model;
    const run = after(asked, loaded(asked.generation, TWO_CHANGES));
    const texts = colourTexts(A, TWO_CHANGES);
    assert.deepEqual(run.commands, [
      { type: "colourLines", generation: asked.generation, path: "a.ts", old: texts.old, new: texts.new },
    ]);
    assert.ok(texts.old.includes("line 5") && texts.new.includes("new 5"));
  });

  it("colours a file shown at a line from its one side", () => {
    const at: ViewTarget = {
      kind: "at",
      root: "/w",
      path: "a.ts",
      on: null,
      seq: 1,
      line: 0,
      column: 0,
      endLine: 0,
      endColumn: 1,
    };
    const same = rowsOf([]);
    const texts = colourTexts(at, same);
    assert.equal(texts.old, "");
    assert.ok(texts.new.startsWith("line 1\nline 2"));
  });

  it("sets the colours of the current pass and drops the pass of an older load", () => {
    const shown = showing(A, TWO_CHANGES);
    const fresh: Tokens = { old: [], new: [[{ text: "x", color: "keyword" }]] };
    assert.deepEqual(
      after(shown, { type: "coloured", generation: shown.generation, tokens: fresh }).model.tokens,
      fresh,
    );
    const stale = after(shown, { type: "coloured", generation: shown.generation - 1, tokens: fresh });
    assert.equal(stale.model, shown);
  });

  it("keeps the colours of the same file until its new ones arrive, and starts a different file plain", () => {
    const coloured: DiffPaneModel = { ...showing(A, TWO_CHANGES), tokens: cached };
    const sameFile = after(coloured, { type: "folderChanged", shown: true });
    const kept = after(sameFile.model, loaded(sameFile.model.generation, TWO_CHANGES));
    assert.deepEqual(kept.model.tokens, cached);

    const otherFile = after(coloured, { type: "targetRead", target: B });
    const plain = after(otherFile.model, loaded(otherFile.model.generation, TWO_CHANGES));
    assert.deepEqual(plain.model.tokens, { old: [], new: [] });
  });
});

describe("centring on a row", () => {
  const replace = (focus = 0): ViewTarget => ({
    kind: "replace",
    root: "/w",
    path: "a.ts",
    on: null,
    seq: 1,
    query: { pattern: "x", isRegExp: false, isCaseSensitive: false, isWordMatch: false },
    replace: "y",
    preserveCase: false,
    matches: [],
    texts: [],
    focus,
  });

  it("puts the cursor on the centred change, scrolls to its row once, and is no longer pending", () => {
    const asked = after(START, { type: "targetRead", target: replace() }).model;
    const run = after(asked, loaded(asked.generation, TWO_CHANGES, { center: 24 }));
    assert.equal(run.model.cursor, 1);
    assert.equal(run.model.centerPending, false);
    assert.deepEqual(
      run.commands.filter((command) => command.type === "scrollTo"),
      [{ type: "scrollTo", row: 12 }],
    );
    const again = after(run.model, { type: "folderChanged", shown: true });
    const second = after(again.model, loaded(again.model.generation, TWO_CHANGES, { center: 24 }));
    assert.deepEqual(
      second.commands.filter((command) => command.type === "scrollTo"),
      [],
    );
  });

  it("scrolls a file shown at a line to the row itself, which has no stop to take the cursor", () => {
    const at: ViewTarget = {
      kind: "at",
      root: "/w",
      path: "a.ts",
      on: null,
      seq: 1,
      line: 12,
      column: 0,
      endLine: 12,
      endColumn: 1,
    };
    const asked = after(START, { type: "targetRead", target: at }).model;
    const run = after(asked, loaded(asked.generation, rowsOf([]), { center: 12 }));
    assert.equal(run.model.cursor, undefined);
    assert.deepEqual(
      run.commands.filter((command) => command.type === "scrollTo"),
      [{ type: "scrollTo", row: 12 }],
    );
  });

  it("stays pending and scrolls nowhere when the answer has no centre row", () => {
    const asked = after(START, { type: "targetRead", target: replace() }).model;
    const run = after(asked, loaded(asked.generation, TWO_CHANGES));
    assert.equal(run.model.centerPending, true);
    assert.deepEqual(
      run.commands.filter((command) => command.type === "scrollTo"),
      [],
    );
  });
});

describe("stepping through the changes", () => {
  const shown = showing(A, TWO_CHANGES);

  it("goes to the first stop from no cursor, whichever way it steps", () => {
    for (const direction of ["next", "previous"] as const) {
      const run = after(shown, { type: "stepped", direction });
      assert.equal(run.model.cursor, 0);
      assert.deepEqual(run.commands, [{ type: "scrollTo", row: STOPS[0] }]);
    }
  });

  it("walks the stops and stops at the last and at the first", () => {
    const run = after(
      shown,
      { type: "stepped", direction: "next" },
      { type: "stepped", direction: "next" },
      { type: "stepped", direction: "next" },
      { type: "stepped", direction: "previous" },
      { type: "stepped", direction: "previous" },
      { type: "stepped", direction: "previous" },
    );
    assert.deepEqual(
      run.models.map((model) => model.cursor),
      [0, 1, 1, 0, 0, 0],
    );
    assert.deepEqual(run.commands, [
      { type: "scrollTo", row: STOPS[0] },
      { type: "scrollTo", row: STOPS[1] },
      { type: "scrollTo", row: STOPS[0] },
    ]);
  });

  it("does nothing when the file has no change", () => {
    const flat = showing(A, rowsOf([]));
    const run = after(flat, { type: "stepped", direction: "next" }, { type: "stepped", direction: "previous" });
    assert.equal(run.model, flat);
    assert.deepEqual(run.commands, []);
  });

  it("goes to a stop the ruler names, and ignores a stop that does not exist", () => {
    const run = after(
      shown,
      { type: "stopChosen", stop: 1 },
      { type: "stopChosen", stop: 2 },
      { type: "stopChosen", stop: -1 },
    );
    assert.deepEqual(
      run.models.map((model) => model.cursor),
      [1, 1, 1],
    );
    assert.deepEqual(run.commands, [{ type: "scrollTo", row: STOPS[1] }]);
  });
});

describe("unfolding a hidden run", () => {
  const shown = showing(A, TWO_CHANGES);
  const hiddenKey = (() => {
    const row = shown.shown.find((candidate) => candidate.kind === "hidden");
    return row?.kind === "hidden" ? `hidden:${row.id}` : "none";
  })();

  it("refolds with the run's rows shown, and leaves the cursor where it was", () => {
    const run = after({ ...shown, cursor: 1 }, { type: "rowToggled", key: hiddenKey });
    assert.equal(run.model.shown.length, 30);
    assert.equal(run.model.cursor, 1);
    assert.deepEqual(run.commands, []);
  });

  it("changes nothing for a key that is not a hidden run, or a run already open", () => {
    const open = after(shown, { type: "rowToggled", key: hiddenKey }).model;
    const run = after(
      shown,
      { type: "rowToggled", key: "row:3" },
      { type: "rowToggled", key: "hidden:x" },
      { type: "rowToggled", key: "hidden:" },
    );
    assert.equal(run.model, shown);
    assert.equal(after(open, { type: "rowToggled", key: hiddenKey }).model, open);
  });
});

describe("the view's own state", () => {
  it("keeps the measured height, and asks nothing when it is the one it has", () => {
    const run = after(START, { type: "resized", height: 400 }, { type: "resized", height: 400 });
    assert.equal(run.models[0]?.bodyHeight, 400);
    assert.equal(run.models[1], run.models[0]);
  });

  it("asks for the opposite wrap to be written and takes it once the host holds it", () => {
    const run = after(START, { type: "wrapToggled" });
    assert.equal(run.model, START);
    assert.deepEqual(run.commands, [{ type: "writeWrap", wrap: false }]);
    const held = after(START, { type: "wrapRead", wrap: false }).model;
    assert.equal(held.wrap, false);
    assert.equal(after(held, { type: "wrapRead", wrap: false }).model, held);
    assert.deepEqual(after(held, { type: "wrapToggled" }).commands, [{ type: "writeWrap", wrap: true }]);
  });

  it("takes the theme and the font Herdr holds", () => {
    const run = after(
      START,
      { type: "themeRead", theme: { accent: "#123456" } },
      { type: "fontRead", font: "Fira Code" },
    );
    assert.deepEqual([run.model.theme, run.model.font], [{ accent: "#123456" }, "Fira Code"]);
  });
});

describe("the clock and the folder", () => {
  const remote: ViewTarget = { ...A, on: "box" };

  it("reloads a file on a machine on the tick, when no load is running", () => {
    const shown = showing(remote, TWO_CHANGES);
    const run = after(shown, { type: "reloadTicked", shown: true });
    assert.equal(run.model.generation, shown.generation + 1);
    assert.equal(run.model.loading, true);
    assert.deepEqual(run.commands, [{ type: "loadView", target: remote, generation: shown.generation + 1 }]);
  });

  it("leaves a local file, a running load and no file alone on the tick", () => {
    const local = showing(A, TWO_CHANGES);
    const running = { ...showing(remote, TWO_CHANGES), loading: true };
    for (const model of [local, running, START]) {
      const run = after(model, { type: "reloadTicked", shown: true });
      assert.equal(run.model, model);
      assert.deepEqual(run.commands, []);
    }
  });

  it("reloads on a wake of the folder watch even while a load runs, and ignores a wake with no file", () => {
    const running = { ...showing(A, TWO_CHANGES), loading: true };
    const run = after(running, { type: "folderChanged", shown: true });
    assert.equal(run.model.generation, running.generation + 1);
    assert.equal(run.commands.length, 1);
    assert.equal(after(START, { type: "folderChanged", shown: true }).model, START);
  });

  it("owes one read for all that is asked while the window is not on screen, and pays it when it is back", () => {
    for (const target of [A, remote]) {
      const shown = showing(target, TWO_CHANGES);
      const hidden = after(
        shown,
        { type: "folderChanged", shown: false },
        { type: "reloadTicked", shown: false },
        { type: "shownRead", shown: false },
      );
      assert.deepEqual(hidden.commands, []);
      const back = after(hidden.model, { type: "shownRead", shown: true }, { type: "shownRead", shown: true });
      assert.deepEqual(back.commands, [{ type: "loadView", target, generation: shown.generation + 1 }]);
    }
  });

  it("owes nothing with no file shown, and reads nothing when the window is back with nothing owed", () => {
    assert.equal(after(START, { type: "folderChanged", shown: false }).model, START);
    const shown = showing(A, TWO_CHANGES);
    assert.equal(after(shown, { type: "shownRead", shown: true }).model, shown);
  });
});

describe("opening the file in the editor", () => {
  const shown = showing(A, TWO_CHANGES);
  const OPEN = { path: "/w/a.ts", on: null };
  const placement = (
    focused: { tab: string; pane: string | null } | undefined,
    claims = {},
    panes: { pane: string; mod?: string; tab: string }[] = [],
  ) => ({ type: "placementRead", panes, claims, focused }) as const;

  it("asks the host where the focus and the panes are", () => {
    assert.deepEqual(after(shown, { type: "openRequested" }).commands, [{ type: "readPlacement" }]);
  });

  it("asks for nothing without a file shown", () => {
    const run = after(START, { type: "openRequested" });
    assert.equal(run.model, START);
    assert.deepEqual(run.commands, []);
  });

  it("focuses the pane of the focused tab that already shows the file", () => {
    const run = after(
      shown,
      placement({ tab: "t1", pane: "p1" }, { p9: { token: "claim-1", path: "/w/a.ts" } }, [
        { pane: "p9", mod: "editor", tab: "t1" },
      ]),
    );
    assert.deepEqual(run.commands, [{ type: "run", name: "pane.focus", args: { pane: "p9" } }]);
  });

  it("splits the focused pane to the right when no pane shows the file", () => {
    const run = after(shown, placement({ tab: "t1", pane: "p1" }));
    assert.deepEqual(run.commands, [
      { type: "run", name: "pane.split", args: { direction: "right", pane: "p1", mod: "editor", props: OPEN } },
    ]);
  });

  it("opens a new tab when the focus is a block with no pane", () => {
    const run = after(shown, placement({ tab: "t1", pane: null }));
    assert.deepEqual(run.commands, [{ type: "run", name: "tab.new", args: { mod: "editor", props: OPEN } }]);
  });

  it("names the machine of a file on another machine in what it opens", () => {
    const run = after(showing({ ...A, on: "box" }, TWO_CHANGES), placement({ tab: "t1", pane: "p1" }));
    assert.deepEqual(run.commands, [
      {
        type: "run",
        name: "pane.split",
        args: { direction: "right", pane: "p1", mod: "editor", props: { path: "/w/a.ts", on: "box" } },
      },
    ]);
  });

  it("asks nothing when nothing has the focus, or no file is shown", () => {
    assert.deepEqual(after(shown, placement(undefined)).commands, []);
    assert.deepEqual(after(START, placement({ tab: "t1", pane: "p1" })).commands, []);
  });

  it("clears the notice when it asks, and shows a failed run's error as the notice", () => {
    const worn = { ...shown, notice: "earlier" };
    const asked = after(worn, placement({ tab: "t1", pane: "p1" }));
    assert.equal(asked.model.notice, undefined);
    const failed = after(asked.model, {
      type: "commandFailed",
      command: { type: "run", name: "pane.split", args: {} },
      error: new Error("no such pane"),
    });
    assert.equal(failed.model.notice, "Error: no such pane");
  });

  it("stops loading when the load itself failed, unless a newer load has started", () => {
    const loading = after(START, { type: "targetRead", target: A }).model;
    const command = { type: "loadView", target: A, generation: loading.generation } as const;
    assert.equal(after(loading, { type: "commandFailed", command, error: new Error("x") }).model.loading, false);
    const newer = after(loading, { type: "folderChanged", shown: true }).model;
    assert.equal(after(newer, { type: "commandFailed", command, error: new Error("x") }).model, newer);
  });
});
