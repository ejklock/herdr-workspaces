// Test design: the Changes list's upper column (its files, the commit's files, the cut note, the note and the commit box) as a program's
// `update`, run as tables of messages with no loop and no host through `driveUpdate`: what each message does to the model and which
// commands it asks for, in order.
//
// | Case                 | Scenario                                                              | Asserts                                                                     |
// | a snapshot           | files in the three sections; a folded section; another folder         | the rows in order with their counts; the box and the selection start over   |
// | a file row           | a click on a file, on a header, on a key that is none, with no root   | the diff pane's file asked once after the focus; a fold; nothing            |
// | a diff opened        | the answer of the diff command                                        | the file is the selected row                                                |
// | a row's menu         | a right-click on a file, on a Merge Changes row, while busy           | the menu opens once for the repository; none for a conflict or while busy   |
// | an operation         | stage and unstage asked by a pick, again while it runs, then it ends  | one command, none for a second ask while busy; asking works again after      |
// | the keys             | down, up, space and escape, with and without the box focused          | the next file shown; the file toggled; nothing typed over; the verdict       |
// | the commit box       | a message, Enter, the button, with and without staged files           | one commit of the trimmed message; nothing for an empty one; the stage-all plan |
// | a commit ends        | cleared, refused                                                      | the box is emptied after a commit and keeps its text after a refusal        |
// | the commit mode      | a commit's files, a click on a file, down, up, the Back row            | the file in that commit shown; the Back row closes the mode                 |
// | a confirmed request  | commit-all, another action, for another folder, while busy, earlier   | the program commits; any other action is handed on once; the rest wait or are dropped |
// | a pick               | a file and a section item, another row's item, for another folder     | the program stages and unstages; any other pick is handed on once           |
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { driveUpdate } from "../diff-pane/loop.ts";
import { CONFIRMED_KEY } from "#list/confirm.ts";
import { commitColumnRows, commitFileKey, selectionKey, type CommitMode } from "#list/column-rows.ts";
import { PICKED_KEY } from "#list/menus.ts";
import type { FileChange } from "#list/status.ts";
import {
  EMPTY_SNAPSHOT,
  init,
  type ChangesCommand,
  type ChangesModel,
  type ChangesMsg,
  type Snapshot,
} from "#ui/changes-list/model.ts";
import { rowsOf } from "#ui/changes-list/rows.ts";
import { claimsKey, update } from "#ui/changes-list/update.ts";

const [START] = init(undefined);

/** The model after the messages, and what they asked. */
const after = (model: ChangesModel, ...msgs: ChangesMsg[]) => driveUpdate(update, model, msgs);

const file = (path: string, status = "M"): FileChange => ({ path, status, add: 1, del: 0 });

/** A snapshot of a repository at /w that is not busy, with the changes `extra` says. */
const snapshot = (extra: Partial<Snapshot> = {}): Snapshot => ({
  ...EMPTY_SNAPSHOT,
  context: "ctx",
  root: "/w",
  on: null,
  idle: true,
  ...extra,
});

const read = (extra: Partial<Snapshot> = {}): ChangesMsg => ({ type: "snapshotRead", snapshot: snapshot(extra) });

/** A model that has read one repository with a staged and two changed files, and whatever else the snapshot says. */
const listing = (extra: Partial<Snapshot> = {}): ChangesModel =>
  after(START, read({ staged: [file("s.ts")], changes: [file("a.ts"), file("b.ts")], ...extra })).model;

const commandsOf = <Type extends ChangesCommand["type"]>(commands: readonly ChangesCommand[], type: Type) =>
  commands.filter((command): command is Extract<ChangesCommand, { type: Type }> => command.type === type);

const keyOf = (rows: ReturnType<typeof rowsOf>) => rows.map((row) => row.key);

describe("a snapshot", () => {
  it("lists the sections in order with their counts, Changes always and the others while they hold files", () => {
    const model = after(
      START,
      read({ conflicts: [file("c.ts", "U")], staged: [file("s.ts")], changes: [file("a.ts")] }),
    ).model;
    const rows = rowsOf(model);
    assert.deepEqual(keyOf(rows), [
      "header:merge",
      selectionKey("merge", "c.ts"),
      "header:staged",
      selectionKey("staged", "s.ts"),
      "header:changes",
      selectionKey("changes", "a.ts"),
    ]);
    assert.deepEqual(
      rows.filter((row) => row.kind === "header").map((row) => row.count),
      [1, 1, 1],
    );
  });

  it("lists no file of a folded section", () => {
    const model = after(listing(), { type: "foldedRead", value: { merge: false, staged: true } }).model;
    assert.deepEqual(keyOf(rowsOf(model)), [
      "header:staged",
      "header:changes",
      selectionKey("changes", "a.ts"),
      selectionKey("changes", "b.ts"),
    ]);
  });

  it("starts the box and the selection over for another folder, and empties the field", () => {
    const typed = after(
      listing(),
      { type: "fieldChanged", text: "msg" },
      { type: "diffOpened", key: selectionKey("changes", "a.ts") },
    );
    assert.equal(typed.model.message, "msg");
    assert.equal(typed.model.selected, selectionKey("changes", "a.ts"));
    const moved = after(typed.model, read({ context: "other", root: "/o", changes: [file("z.ts")] }));
    assert.equal(moved.model.message, "");
    assert.equal(moved.model.selected, null);
    assert.deepEqual(moved.commands, [{ type: "setMessage", text: "" }]);
  });

  it("drops a selection whose file is no longer listed, and keeps one that is", () => {
    const selected = after(listing(), { type: "diffOpened", key: selectionKey("changes", "a.ts") }).model;
    assert.equal(
      after(selected, read({ staged: [file("s.ts")], changes: [file("a.ts")] })).model.selected,
      selectionKey("changes", "a.ts"),
    );
    assert.equal(after(selected, read({ staged: [file("s.ts")], changes: [file("b.ts")] })).model.selected, null);
  });

  it("drops the selection when a commit's files open or close", () => {
    const selected = after(listing(), { type: "diffOpened", key: selectionKey("changes", "a.ts") }).model;
    assert.equal(after(selected, read({ epoch: 1, changes: [file("a.ts")] })).model.selected, null);
  });
});

describe("a file row is clicked", () => {
  const open = listing();

  it("takes the focus, then asks the diff pane's file once", () => {
    const run = after(open, { type: "rowClicked", key: selectionKey("changes", "a.ts") });
    assert.deepEqual(run.commands, [
      { type: "focusFrame" },
      { type: "openDiff", key: selectionKey("changes", "a.ts"), file: { root: "/w", path: "a.ts", on: null } },
    ]);
  });

  it("folds the section of a header that is clicked", () => {
    assert.deepEqual(after(open, { type: "rowClicked", key: "header:changes" }).commands, [
      { type: "focusFrame" },
      { type: "toggleFold", id: "changes" },
    ]);
  });

  it("asks nothing for a key that is no row", () => {
    assert.deepEqual(after(open, { type: "rowClicked", key: "nothing" }).commands, []);
  });

  it("shows no file while no repository is read", () => {
    const none = after(START, read({ root: null, changes: [file("a.ts")] })).model;
    assert.deepEqual(
      commandsOf(after(none, { type: "rowClicked", key: selectionKey("changes", "a.ts") }).commands, "openDiff"),
      [],
    );
  });

  it("marks the row as selected only once the diff command answers", () => {
    const key = selectionKey("changes", "a.ts");
    const asked = after(open, { type: "rowClicked", key });
    assert.equal(asked.model.selected, null);
    assert.equal(after(asked.model, { type: "diffOpened", key }).model.selected, key);
  });
});

describe("a row's menu", () => {
  it("opens the menu of a Changes file for the repository", () => {
    const run = after(listing(), { type: "rowMenuAsked", key: selectionKey("changes", "a.ts") });
    const [menu] = commandsOf(run.commands, "openMenu");
    assert.equal(run.commands.length, 1);
    assert.deepEqual(
      [menu?.root, menu?.on, menu?.target],
      ["/w", null, { kind: "file", section: "changes", path: "a.ts" }],
    );
    assert.deepEqual(
      menu?.items.map((item) => item.id),
      ["stage"],
    );
  });

  it("opens none for a Merge Changes row or a key that is no row", () => {
    const model = after(START, read({ conflicts: [file("c.ts", "U")] })).model;
    assert.deepEqual(after(model, { type: "rowMenuAsked", key: selectionKey("merge", "c.ts") }).commands, []);
    assert.deepEqual(after(model, { type: "rowMenuAsked", key: "nothing" }).commands, []);
  });

  it("opens none while a command or a read runs", () => {
    const key = selectionKey("changes", "a.ts");
    assert.deepEqual(after(listing({ busy: true, idle: false }), { type: "rowMenuAsked", key }).commands, []);
  });
});

describe("an operation", () => {
  const pick = (item: string, target: object, seq = 1): ChangesMsg => ({
    type: "pickedRead",
    value: { seq, pick: { root: "/w", on: null, target, item } },
  });
  const started = (model: ChangesModel) => after(model, { type: "pickedRead", value: undefined });

  it("stages the file of a picked Changes row once, and ignores a second pick while it runs", () => {
    const model = started(listing()).model;
    const first = after(model, pick("stage", { kind: "file", section: "changes", path: "a.ts" }));
    assert.deepEqual(first.commands, [{ type: "change", op: { kind: "stage", paths: ["a.ts"] } }]);
    const second = after(first.model, pick("stage", { kind: "file", section: "changes", path: "b.ts" }, 2));
    assert.deepEqual(second.commands, [], "the second pick waits while the first runs");
    const done = after(second.model, { type: "opSettled" });
    assert.deepEqual(commandsOf(done.commands, "change"), [{ type: "change", op: { kind: "stage", paths: ["b.ts"] } }]);
  });

  it("unstages the file of a picked Staged Changes row", () => {
    const model = started(listing()).model;
    assert.deepEqual(after(model, pick("unstage", { kind: "file", section: "staged", path: "s.ts" })).commands, [
      { type: "change", op: { kind: "unstage", paths: ["s.ts"] } },
    ]);
  });

  it("stages every listed Changes path for Stage all, and unstages every Staged path for Unstage all", () => {
    const model = started(listing()).model;
    assert.deepEqual(after(model, pick("stage-all", { kind: "section", section: "changes" })).commands, [
      { type: "change", op: { kind: "stage", paths: ["a.ts", "b.ts"] } },
    ]);
    assert.deepEqual(after(model, pick("unstage-all", { kind: "section", section: "staged" })).commands, [
      { type: "change", op: { kind: "unstage", paths: ["s.ts"] } },
    ]);
  });

  it("stages everything with one command for Stage all when the list is cut and none is conflicted", () => {
    const model = started(listing({ limited: true })).model;
    assert.deepEqual(after(model, pick("stage-all", { kind: "section", section: "changes" })).commands, [
      { type: "change", op: { kind: "stageAll" } },
    ]);
  });

  it("stages the listed paths and shows the note when the list is cut and a conflict is somewhere", () => {
    const model = started(listing({ limited: true, conflicted: true })).model;
    const [change] = commandsOf(
      after(model, pick("stage-all", { kind: "section", section: "changes" })).commands,
      "change",
    );
    assert.equal(change?.op.kind, "stage");
    assert.deepEqual(change?.op.kind === "stage" ? change.op.paths : [], ["a.ts", "b.ts"]);
    assert.equal(typeof (change?.op.kind === "stage" ? change.op.note : undefined), "string");
  });

  it("asks nothing for a file that is no longer listed in the section the pick names", () => {
    const model = started(listing()).model;
    assert.deepEqual(after(model, pick("stage", { kind: "file", section: "changes", path: "gone.ts" })).commands, []);
  });
});

describe("the keys", () => {
  const key = (keystroke: string): ChangesMsg => ({ type: "keyPressed", key: keystroke, keystroke });

  it("shows the first file on down, then the next ones in the order the sections draw them", () => {
    const first = after(listing(), key("down"));
    assert.deepEqual(first.commands, [
      { type: "openDiff", key: selectionKey("staged", "s.ts"), file: { root: "/w", path: "s.ts", on: null } },
    ]);
    const next = after(first.model, { type: "diffOpened", key: selectionKey("staged", "s.ts") }, key("down"));
    assert.deepEqual(
      commandsOf(next.commands, "openDiff").map((c) => c.key),
      [selectionKey("changes", "a.ts")],
    );
  });

  it("selects the last file on up when nothing is selected", () => {
    assert.deepEqual(
      commandsOf(after(listing(), key("up")).commands, "openDiff").map((c) => c.key),
      [selectionKey("changes", "b.ts")],
    );
  });

  it("skips the files of a folded section", () => {
    const model = after(listing(), { type: "foldedRead", value: { merge: false, staged: true } }).model;
    assert.deepEqual(
      commandsOf(after(model, key("down")).commands, "openDiff").map((c) => c.key),
      [selectionKey("changes", "a.ts")],
    );
  });

  it("stages the selected Changes file on space, and unstages the selected Staged file", () => {
    const selected = (section: "changes" | "staged", path: string) =>
      after(listing(), { type: "diffOpened", key: selectionKey(section, path) }).model;
    assert.deepEqual(after(selected("changes", "a.ts"), key("space")).commands, [
      { type: "change", op: { kind: "stage", paths: ["a.ts"] } },
    ]);
    assert.deepEqual(after(selected("staged", "s.ts"), key("space")).commands, [
      { type: "change", op: { kind: "unstage", paths: ["s.ts"] } },
    ]);
  });

  it("does nothing on space with no selection, on a conflict, in a folded section or while a command runs", () => {
    assert.deepEqual(after(listing(), key("space")).commands, []);
    const conflict = after(START, read({ conflicts: [file("c.ts", "U")] }), {
      type: "diffOpened",
      key: selectionKey("merge", "c.ts"),
    });
    assert.deepEqual(after(conflict.model, key("space")).commands, []);
    const folded = after(
      listing(),
      { type: "diffOpened", key: selectionKey("changes", "a.ts") },
      { type: "foldedRead", value: { changes: true } },
    );
    assert.deepEqual(after(folded.model, key("space")).commands, []);
    const busy = after(
      listing(),
      { type: "diffOpened", key: selectionKey("changes", "a.ts") },
      read({ busy: true, idle: false, changes: [file("a.ts")] }),
    );
    assert.deepEqual(after(busy.model, key("space")).commands, []);
  });

  it("moves nothing for a key that is not an arrow", () => {
    assert.deepEqual(after(listing(), key("a")).commands, []);
  });

  it("moves nothing while the commit box has the keyboard, and leaves the box on escape with the focus back on the frame", () => {
    const typing = after(listing(), { type: "fieldFocused", focused: true }).model;
    assert.deepEqual(after(typing, key("down")).commands, []);
    const left = after(typing, key("escape"));
    assert.equal(left.model.typing, false);
    assert.deepEqual(left.commands, [{ type: "focusFrame" }]);
  });

  it("claims the arrows, a toggle that can run and escape in the box, and nothing else", () => {
    const model = listing();
    assert.equal(claimsKey(model, { key: "down", keystroke: "down" }), true);
    assert.equal(claimsKey(model, { key: "a", keystroke: "a" }), false);
    assert.equal(claimsKey(model, { key: "space", keystroke: "space" }), false, "no selection to toggle");
    const selected = after(model, { type: "diffOpened", key: selectionKey("changes", "a.ts") }).model;
    assert.equal(claimsKey(selected, { key: "space", keystroke: "space" }), true);
    const typing = after(model, { type: "fieldFocused", focused: true }).model;
    assert.equal(claimsKey(typing, { key: "escape", keystroke: "escape" }), true);
    assert.equal(claimsKey(typing, { key: "down", keystroke: "down" }), false);
  });
});

describe("the commit box", () => {
  const typed = (model: ChangesModel, text: string) => after(model, { type: "fieldChanged", text }).model;
  const press: ChangesMsg = { type: "commitClicked" };

  it("commits the index with the message without the spaces around it, once, and reads Committing…", () => {
    const run = after(typed(listing(), "  fix it \n"), press);
    assert.deepEqual(run.commands, [{ type: "commit", message: "fix it" }]);
    assert.equal(run.model.committing, true);
    assert.deepEqual(after(run.model, press).commands, [], "a second press while it runs commits nothing");
    assert.deepEqual(after(run.model, { type: "fieldSubmitted" }).commands, [], "nor does Enter");
  });

  it("commits nothing for an empty message or one of spaces", () => {
    assert.deepEqual(after(listing(), press).commands, []);
    assert.deepEqual(after(typed(listing(), " \n "), press).commands, []);
  });

  it("commits nothing while no repository is read, or while a command or a read runs", () => {
    assert.deepEqual(after(typed(after(START, read({ root: null })).model, "m"), press).commands, []);
    assert.deepEqual(after(typed(listing({ busy: true, idle: false }), "m"), press).commands, []);
    assert.deepEqual(after(typed(listing({ loading: true, idle: false }), "m"), press).commands, []);
  });

  it("commits by Enter in the box as by the button", () => {
    assert.deepEqual(after(typed(listing(), "m"), { type: "fieldSubmitted" }).commands, [
      { type: "commit", message: "m" },
    ]);
  });

  it("asks before staging when nothing is staged and a file is changed", () => {
    const run = after(typed(after(START, read({ changes: [file("a.ts")] })).model, "m"), press);
    assert.deepEqual(run.commands, [{ type: "askCommitAll", root: "/w", on: null, message: "m" }]);
    assert.equal(run.model.committing, false);
  });

  it("stages the listed files at once and commits once Always was chosen", () => {
    const model = after(START, read({ changes: [file("a.ts")] }), { type: "alwaysRead", value: true }).model;
    assert.deepEqual(after(typed(model, "m"), press).commands, [
      { type: "commit", message: "m", plan: { kind: "paths", paths: ["a.ts"] } },
    ]);
  });

  it("stages everything with one command when the list is cut and none is conflicted", () => {
    const model = after(START, read({ changes: [file("a.ts")], limited: true }), {
      type: "alwaysRead",
      value: true,
    }).model;
    assert.deepEqual(commandsOf(after(typed(model, "m"), press).commands, "commit")[0]?.plan, { kind: "everything" });
  });

  it("only says so when there is nothing to commit", () => {
    const run = after(typed(after(START, read()).model, "m"), press);
    assert.deepEqual(run.commands, [{ type: "say", note: "No changes to commit" }]);
  });

  it("commits a merge in progress with nothing staged", () => {
    const model = after(START, read({ inProgress: true })).model;
    assert.deepEqual(after(typed(model, "m"), press).commands, [{ type: "commit", message: "m" }]);
  });

  it("follows the field: the typed text, the focus it has and the focus it loses", () => {
    const run = after(listing(), { type: "fieldChanged", text: "x" }, { type: "fieldFocused", focused: true });
    assert.equal(run.model.message, "x");
    assert.equal(run.model.typing, true);
    assert.equal(after(run.model, { type: "fieldFocused", focused: false }).model.typing, false);
  });

  it("returns the same model for the text it holds already", () => {
    const model = typed(listing(), "x");
    assert.equal(after(model, { type: "fieldChanged", text: "x" }).model, model);
  });
});

describe("a commit ends", () => {
  const committing = () => after(listing(), { type: "fieldChanged", text: "m" }, { type: "commitClicked" }).model;

  it("empties the box and the field when it was made", () => {
    const run = after(committing(), { type: "commitSettled", cleared: true });
    assert.equal(run.model.message, "");
    assert.equal(run.model.committing, false);
    assert.equal(run.model.working, false);
    assert.deepEqual(run.commands, [{ type: "setMessage", text: "" }]);
  });

  it("keeps the typed message when git refused it", () => {
    const run = after(committing(), { type: "commitSettled", cleared: false });
    assert.equal(run.model.message, "m");
    assert.equal(run.model.committing, false);
    assert.deepEqual(run.commands, []);
  });
});

describe("the commit mode", () => {
  const files = [
    { status: "M" as const, path: "a.ts" },
    { status: "R" as const, path: "new.ts", oldPath: "old.ts" },
  ];
  const mode = (extra: Partial<CommitMode["state"]> = {}): CommitMode => ({
    sha: "c0ffee",
    subject: "the subject",
    state: { kind: "ready", merge: false, parent: "p1", files, total: 2, ...extra } as CommitMode["state"],
  });
  const reading = (commitMode: CommitMode | undefined = mode()) => after(START, read({ commitMode })).model;

  it("shows a file's change in that commit against the first parent, with a rename's old path", () => {
    const run = after(reading(), { type: "commitRowClicked", key: commitFileKey("new.ts") });
    assert.deepEqual(run.commands, [
      { type: "focusFrame" },
      {
        type: "openDiff",
        key: commitFileKey("new.ts"),
        file: { root: "/w", path: "new.ts", on: null, commit: "c0ffee", parent: "p1", oldPath: "old.ts" },
      },
    ]);
  });

  it("shows a root commit's file against nothing", () => {
    const root: CommitMode = { sha: "c0ffee", subject: "s", state: { kind: "ready", merge: false, files, total: 2 } };
    const [open] = commandsOf(
      after(reading(root), { type: "commitRowClicked", key: commitFileKey("a.ts") }).commands,
      "openDiff",
    );
    assert.deepEqual(open?.file, { root: "/w", path: "a.ts", on: null, commit: "c0ffee" });
  });

  it("moves through the commit's files with the arrows, from none to the first and the last", () => {
    assert.deepEqual(
      commandsOf(after(reading(), { type: "keyPressed", key: "down", keystroke: "down" }).commands, "openDiff").map(
        (c) => c.key,
      ),
      [commitFileKey("a.ts")],
    );
    assert.deepEqual(
      commandsOf(after(reading(), { type: "keyPressed", key: "up", keystroke: "up" }).commands, "openDiff").map(
        (c) => c.key,
      ),
      [commitFileKey("new.ts")],
    );
  });

  it("moves nothing while the commit's files are still read", () => {
    const loading = reading({ sha: "c0ffee", subject: "s", state: { kind: "loading" } });
    assert.deepEqual(after(loading, { type: "keyPressed", key: "down", keystroke: "down" }).commands, []);
  });

  it("asks the list to go back from the Back row, after taking the focus", () => {
    const back = commitColumnRows(mode()).find((row) => row.kind === "back");
    assert.deepEqual(after(reading(), { type: "commitRowClicked", key: back?.key ?? "" }).commands, [
      { type: "focusFrame" },
      { type: "closeCommit" },
    ]);
  });

  it("asks for nothing on the heading", () => {
    const head = commitColumnRows(mode()).find((row) => row.kind === "commit-head");
    assert.deepEqual(after(reading(), { type: "commitRowClicked", key: head?.key ?? "" }).commands, []);
  });
});

describe("a confirmed request", () => {
  const request = (action: object, seq = 2): ChangesMsg => ({ type: "confirmedRead", value: { seq, action } });
  const commitAll = (extra: object = {}) => ({
    kind: "commit-all",
    root: "/w",
    on: null,
    message: "m",
    remember: false,
    ...extra,
  });
  /** A model that has read the repository and the shared request key as it was at the start, with request 1 already there. */
  const settled = (extra: Partial<Snapshot> = {}) =>
    after(START, read({ changes: [file("a.ts")], ...extra }), {
      type: "confirmedRead",
      value: { seq: 1, action: commitAll() },
    }).model;

  it("takes no request that was stored before the view started", () => {
    assert.deepEqual(after(settled(), { type: "pickedRead", value: undefined }).commands, []);
  });

  it("stages every listed file and commits once for a confirmed commit-all", () => {
    const run = after(settled(), request(commitAll()));
    assert.deepEqual(run.commands, [{ type: "commit", message: "m", plan: { kind: "paths", paths: ["a.ts"] } }]);
    assert.equal(run.model.committing, true);
  });

  it("stores Always before it commits when the dialog's Always was chosen", () => {
    const run = after(settled(), request(commitAll({ remember: true })));
    assert.deepEqual(
      run.commands.map((c) => c.type),
      ["rememberAlways", "commit"],
    );
  });

  it("only says so when the files are gone by the time the dialog answers", () => {
    const run = after(settled({ changes: [] }), request(commitAll()));
    assert.deepEqual(run.commands, [{ type: "say", note: "No changes to commit" }]);
  });

  it("runs a request once, however often the snapshot is read after it", () => {
    const run = after(settled(), request(commitAll()));
    const again = after(run.model, request(commitAll()), read({ changes: [file("a.ts")] }));
    assert.deepEqual(again.commands, []);
  });

  it("hands any other action to the list's own handler, once", () => {
    const action = { kind: "branch-delete", root: "/w", on: null, name: "topic", force: false };
    const run = after(settled(), request(action));
    assert.deepEqual(run.commands, [{ type: "runLegacy", run: { kind: "action", action } }]);
    assert.deepEqual(after(run.model, request(action)).commands, []);
  });

  it("drops a request for another repository", () => {
    const run = after(settled(), request(commitAll({ root: "/elsewhere" })));
    assert.deepEqual(run.commands, []);
    assert.deepEqual(
      after(run.model, read({ changes: [file("a.ts")] })).commands,
      [],
      "it is not kept for later either",
    );
  });

  it("waits while a command or a read runs, and runs when the list is idle", () => {
    const busy = after(settled({ busy: true, idle: false }), request(commitAll()));
    assert.deepEqual(busy.commands, []);
    assert.deepEqual(after(busy.model, read({ changes: [file("a.ts")] })).commands, [
      { type: "commit", message: "m", plan: { kind: "paths", paths: ["a.ts"] } },
    ]);
  });
});

describe("a pick", () => {
  const picked = (pick: object, seq = 2): ChangesMsg => ({ type: "pickedRead", value: { seq, pick } });
  const settled = () => after(listing(), { type: "pickedRead", value: { seq: 1, pick: {} } }).model;

  it("hands a pick on another row to the list's own handler, once", () => {
    const pick = { root: "/w", on: null, target: { kind: "commit", sha: "abc1234" }, item: "copy-sha" };
    const run = after(settled(), picked(pick));
    assert.deepEqual(run.commands, [{ type: "runLegacy", run: { kind: "pick", pick } }]);
    assert.deepEqual(after(run.model, picked(pick)).commands, []);
  });

  it("drops a pick for another repository", () => {
    const pick = { root: "/elsewhere", on: null, target: { kind: "commit", sha: "abc1234" }, item: "copy-sha" };
    assert.deepEqual(after(settled(), picked(pick)).commands, []);
  });

  it("reads the keys it watches from the shared values", () => {
    assert.equal(typeof CONFIRMED_KEY, "string");
    assert.equal(typeof PICKED_KEY, "string");
  });
});
