// Test design: the git flows of a commit's menu (check out, branch here, cherry-pick, revert), the branch name row and the stash message
// row, as the program's `update` decides them, run as tables of messages through `driveUpdate`: when each starts, what holds the list
// while it runs, what it leaves when it ends, and how the two input rows open, take their keys and close.
//
// | Case                    | Scenario                                                                    | Asserts                                                              |
// | a picked commit item    | check out, branch here, cherry-pick, revert while the list is idle          | one command that works in the repository shown; the list is held     |
// | waiting                 | the same picks while a read runs or a command holds the list                | nothing at first; one command the moment the list is idle; none again |
// | another place           | the same picks for another folder, another machine, both                    | nothing, now or on any later read                                    |
// | the end of a flow       | a settled flow with and without a note, for the repository shown or another | the note shows only for the repository shown; the repository is read again |
// | opening a row           | the Branches header, a branch's Rename, a commit's Branch here, the Stashes header | the row is open with its text and start; the focus is asked; a folded section is unfolded |
// | a row's Enter           | create, rename, stash, an empty name, a name git would refuse, while busy    | the command that runs; the row closes or shows why; Enter while busy runs once the list is idle |
// | a row's keys            | Escape and a letter in a focused row; a blur with and without text           | Escape closes the row and gives the keyboard back; a blur of an empty row closes it |
// | the end of a row's flow | a settled create, rename and stash, for the repository shown or another      | the row closes on success only, for the repository shown only        |
// | branch here             | the check ends with no reason, with a reason, for another place             | the name row opens at the commit; the reason shows and a row at another commit closes |
// | another place           | the focus moves to another folder while both rows are open                  | both close and give the keyboard back                                 |
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { Branch } from "#list/branches.ts";
import type { ChangesCommand, ChangesMsg } from "#ui/changes-list/model.ts";
import { claimsKey } from "#ui/changes-list/update.ts";
import { AT, HERE, START, after, loadingOf, read, workingOf } from "./loading.ts";

const main: Branch = { name: "main", short: "main", current: true, gone: false };
const topic: Branch = { name: "topic", short: "topic", current: false, gone: false };
const SHA = "abc1234";
const FULL = "d".repeat(40);
const dirty = { path: "a.ts", status: "M", add: 1, del: 0 } as const;

/** A read of the repository ends, and shows it idle, with a change to stash. */
const idle = (): ChangesMsg[] => read({ branches: [main, topic], changes: [dirty] });
/** A read of the repository starts, and has not answered. */
const busy = (): ChangesMsg => ({ type: "refreshAsked", place: HERE, shown: true });
/** What the commands ask other than a read of the repository. */
const ranOnly = (commands: readonly ChangesCommand[]) => commands.filter((command) => command.type !== "read");
const typesOf = (commands: readonly ChangesCommand[]) => commands.map((command) => command.type);

const picked = (item: string, place: object = {}, seq = 2): ChangesMsg => ({
  type: "pickedRead",
  value: { seq, pick: { root: "/w", on: null, target: { kind: "commit", sha: SHA }, item, ...place } },
});
const onItem = (target: object, item: string, seq = 2): ChangesMsg => ({
  type: "pickedRead",
  value: { seq, pick: { root: "/w", on: null, target, item } },
});

/** A model that read an idle list and the shared value of the picks as it was at the start, with pick 1 already stored. */
const started = () => after(START, idle(), { type: "pickedRead", value: { seq: 1, pick: {} } }).model;

const flows: readonly (readonly [string, string, ChangesCommand])[] = [
  ["check out", "checkout", { type: "checkoutCommit", sha: SHA, at: AT }],
  ["cherry-pick", "cherry-pick", { type: "applyCommit", kind: "cherry-pick", sha: SHA, at: AT }],
  ["revert", "revert", { type: "applyCommit", kind: "revert", sha: SHA, at: AT }],
  ["branch here", "branch-here", { type: "branchHere", sha: SHA, at: AT }],
];

for (const [name, item, command] of flows) {
  describe(`${name} picked on a commit`, () => {
    it("runs once for the repository shown while the list is idle, and holds the list", () => {
      const run = after(started(), picked(item));
      assert.deepEqual(run.commands, [command]);
      assert.deepEqual(run.model.working, command);
      assert.deepEqual(after(run.model, picked(item), { type: "opSettled" }, idle(), idle()).commands, []);
    });

    it("waits while a read runs, and runs once the read ends", () => {
      const waiting = after(started(), busy(), picked(item));
      assert.deepEqual(ranOnly(waiting.commands), []);
      const run = after(waiting.model, idle());
      assert.deepEqual(run.commands, [command]);
      assert.deepEqual(ranOnly(after(run.model, { type: "opSettled" }, idle(), idle()).commands), []);
    });

    it("waits while a command holds the list, and runs once that command answered and the list was read", () => {
      const waiting = after(workingOf(started()), picked(item));
      assert.deepEqual(waiting.commands, []);
      const answered = after(waiting.model, { type: "opSettled", context: AT.context, reload: true });
      assert.deepEqual(ranOnly(answered.commands), []);
      assert.deepEqual(after(answered.model, idle()).commands, [command]);
    });

    it("is dropped for another folder, another machine or both, however the list is read after it", () => {
      for (const place of [{ root: "/elsewhere" }, { on: "remote-1" }, { root: "/elsewhere", on: "remote-1" }]) {
        const run = after(started(), busy(), picked(item, place), idle(), busy(), idle());
        assert.deepEqual(ranOnly(run.commands), []);
        assert.equal(run.model.working, undefined);
      }
    });
  });
}

describe("the end of a flow the commit menu started", () => {
  const settled = (extra: object = {}): ChangesMsg => ({
    type: "opSettled",
    context: AT.context,
    reload: true,
    ...extra,
  });

  it("shows its note for the repository shown, and reads the repository again", () => {
    const run = after(after(started(), picked("checkout")).model, settled({ note: "Check out failed: boom" }));
    assert.equal(run.model.note, "Check out failed: boom");
    assert.equal(run.model.working, undefined);
    assert.deepEqual(typesOf(run.commands), ["read"]);
  });

  it("keeps no note for a place the list no longer shows", () => {
    const run = after(after(started(), picked("checkout")).model, {
      type: "opSettled",
      context: "another",
      note: "Check out failed: boom",
      reload: true,
    });
    assert.equal(run.model.note, null);
  });

  it("frees the list and shows the failure when its command failed", () => {
    const running = after(started(), picked("cherry-pick"));
    const failed = after(running.model, { type: "commandFailed", command: running.model.working!, error: "boom" });
    assert.equal(failed.model.working, undefined);
    assert.equal(failed.model.note, "boom");
  });
});

describe("branch here, once git said whether the branch can start at the commit", () => {
  const checked = (reason: string | undefined, extra: object = {}): ChangesMsg => ({
    type: "branchHereRead",
    context: AT.context!,
    sha: FULL,
    reason,
    ...extra,
  });
  const running = () => after(started(), picked("branch-here")).model;
  /** A model whose name row is open at `sha`, as a check that found no reason leaves it. */
  const openAt = (sha: string) =>
    after(running(), { type: "branchHereRead", context: AT.context!, sha, reason: undefined }).model;

  it("opens the name row at the commit, takes the keyboard and reads the repository again", () => {
    const run = after(running(), checked(undefined));
    assert.equal(run.model.nameRow?.start, FULL);
    assert.equal(run.model.nameRow?.from, undefined);
    assert.equal(run.model.working, undefined);
    assert.deepEqual(typesOf(run.commands), ["focusRow", "read"]);
  });

  it("says why when tracked files have changes, and leaves the row closed", () => {
    const run = after(running(), checked("Commit or stash 1 change first"));
    assert.equal(run.model.nameRow, undefined);
    assert.equal(run.model.note, "Commit or stash 1 change first");
  });

  it("closes a name row open at another commit, so the row never names a commit the note does not", () => {
    const open = openAt("e".repeat(40));
    assert.equal(open.nameRow?.start, "e".repeat(40));
    const again = after(workingOf(open), checked("Commit or stash 1 change first"));
    assert.equal(again.model.nameRow, undefined);
  });

  it("keeps a name row open at the same commit when the reason comes", () => {
    const open = openAt(FULL);
    const again = after(workingOf(open), checked("Commit or stash 1 change first"));
    assert.equal(again.model.nameRow?.start, FULL);
  });

  it("opens nothing and keeps no note for a place the list no longer shows", () => {
    const run = after(running(), checked(undefined, { context: "another" }));
    assert.equal(run.model.nameRow, undefined);
    const refused = after(running(), checked("reason", { context: "another" }));
    assert.equal(refused.model.note, null);
  });
});

describe("opening the input rows", () => {
  const header = (id: string, item: string) => onItem({ kind: "header", id }, item);

  it("opens the name row for the Branches header, empty and asking for the keyboard", () => {
    const run = after(started(), header("branches", "new-branch"));
    assert.deepEqual(run.model.nameRow, { start: undefined, from: undefined, text: "", focused: false, queued: false });
    assert.deepEqual(run.commands, [{ type: "focusRow", row: "name" }]);
    assert.equal(run.model.working, undefined, "an input row holds nothing");
  });

  it("opens the name row for a branch's Rename with the branch's name in it", () => {
    const run = after(started(), onItem({ kind: "branch", name: "topic" }, "rename"));
    assert.equal(run.model.nameRow?.from, "topic");
    assert.equal(run.model.nameRow?.text, "topic");
    assert.deepEqual(run.commands, [
      { type: "setRowText", row: "name", text: "topic" },
      { type: "focusRow", row: "name" },
    ]);
  });

  it("opens the stash row for the Stashes header while there are changes to stash", () => {
    const run = after(started(), header("stashes", "stash"));
    assert.deepEqual(run.model.stashRow, { text: "", focused: false, queued: false });
    assert.deepEqual(run.commands, [{ type: "focusRow", row: "stash" }]);
  });

  it("says there is nothing to stash, and opens no row, when nothing changed", () => {
    const clean = after(START, read({ branches: [main] }), { type: "pickedRead", value: { seq: 1, pick: {} } }).model;
    const run = after(clean, header("stashes", "stash"));
    assert.equal(run.model.stashRow, undefined);
    assert.equal(run.model.note, "No changes to stash");
  });

  it("unfolds the section the row belongs to", () => {
    const folded = after(started(), { type: "foldedRead", value: { branches: true, stashes: true } }).model;
    assert.deepEqual(typesOf(after(folded, header("branches", "new-branch")).commands), ["unfold", "focusRow"]);
    assert.deepEqual(after(folded, header("stashes", "stash")).commands[0], { type: "unfold", id: "stashes" });
  });

  it("keeps what was typed when the row opens again for a new branch", () => {
    const open = after(started(), header("branches", "new-branch"), { type: "rowChanged", row: "name", text: "feat" });
    assert.equal(after(open.model, header("branches", "new-branch")).model.nameRow?.text, "feat");
  });
});

describe("the keys of an open row", () => {
  const opened = () =>
    after(
      started(),
      onItem({ kind: "header", id: "branches" }, "new-branch"),
      { type: "rowFocused", row: "name", focused: true },
      { type: "rowChanged", row: "name", text: "feat/x" },
    );
  const escape = { key: "escape", keystroke: "escape" };

  it("remembers what is typed and whether the row has the keyboard", () => {
    const { model } = opened();
    assert.equal(model.nameRow?.text, "feat/x");
    assert.equal(model.nameRow?.focused, true);
  });

  it("closes the row on Escape, empties its field and gives the keyboard back", () => {
    const run = after(opened().model, { type: "keyPressed", ...escape });
    assert.equal(run.model.nameRow, undefined);
    assert.deepEqual(run.commands, [{ type: "setRowText", row: "name", text: "" }, { type: "focusFrame" }]);
  });

  it("closes the stash row on Escape the same way", () => {
    const open = after(started(), onItem({ kind: "header", id: "stashes" }, "stash"), {
      type: "rowFocused",
      row: "stash",
      focused: true,
    });
    const stash = after(open.model, { type: "keyPressed", ...escape });
    assert.equal(stash.model.stashRow, undefined);
    assert.deepEqual(stash.commands, [{ type: "setRowText", row: "stash", text: "" }, { type: "focusFrame" }]);
  });

  it("claims Escape for the row and no other key, and leaves the other keys alone", () => {
    const { model } = opened();
    assert.equal(claimsKey(model, escape), true);
    assert.equal(claimsKey(model, { key: "down", keystroke: "down" }), false);
    assert.equal(claimsKey(model, { key: "space", keystroke: "space" }), false);
    const down = after(model, { type: "keyPressed", key: "down", keystroke: "down" });
    assert.deepEqual(down.commands, [], "an arrow in the row moves nothing in the list");
  });

  it("closes an empty row when it loses the keyboard, without taking the keyboard", () => {
    const open = after(started(), onItem({ kind: "header", id: "branches" }, "new-branch"), {
      type: "rowFocused",
      row: "name",
      focused: true,
    });
    const empty = after(open.model, { type: "rowFocused", row: "name", focused: false });
    assert.equal(empty.model.nameRow, undefined);
    assert.deepEqual(typesOf(empty.commands), ["setRowText"]);
  });

  it("keeps a row with text open when it loses the keyboard", () => {
    const run = after(opened().model, { type: "rowFocused", row: "name", focused: false });
    assert.equal(run.model.nameRow?.focused, false);
    assert.equal(run.model.nameRow?.text, "feat/x");
  });

  it("ignores an event of a row that is closed", () => {
    for (const msg of [
      { type: "rowChanged", row: "stash", text: "x" },
      { type: "rowFocused", row: "stash", focused: true },
      { type: "rowSubmitted", row: "stash" },
    ] as const) {
      const base = started();
      const run = after(base, msg);
      assert.equal(run.model, base, "nothing changes");
      assert.deepEqual(run.commands, []);
    }
  });
});

describe("Enter in a row", () => {
  const typed = (item: object, itemName: string, row: "name" | "stash", text: string) =>
    after(
      started(),
      onItem(item, itemName),
      { type: "rowFocused", row, focused: true },
      { type: "rowChanged", row, text },
    ).model;
  const newBranch = (text: string) => typed({ kind: "header", id: "branches" }, "new-branch", "name", text);
  const submit = (row: "name" | "stash"): ChangesMsg => ({ type: "rowSubmitted", row });

  it("creates the named branch from HEAD, holding the list", () => {
    const run = after(newBranch("feat/x"), submit("name"));
    assert.deepEqual(run.commands, [
      {
        type: "createBranch",
        name: "feat/x",
        steps: [
          ["check-ref-format", "--branch", "feat/x"],
          ["switch", "-c", "feat/x"],
        ],
        start: undefined,
        at: AT,
      },
    ]);
    assert.equal(run.model.working?.type, "createBranch");
    assert.notEqual(run.model.nameRow, undefined, "the row stays until the branch exists");
  });

  it("creates the branch at the commit the row was opened at", () => {
    const open = after(
      started(),
      picked("branch-here"),
      { type: "branchHereRead", context: AT.context!, sha: FULL, reason: undefined },
      idle(),
    );
    const run = after(open.model, { type: "rowChanged", row: "name", text: "fix" }, submit("name"));
    assert.equal(run.commands[0]?.type, "createBranch");
    assert.equal((run.commands[0] as { start?: string }).start, FULL);
  });

  it("closes the row for an empty name and gives the keyboard back", () => {
    const run = after(newBranch("  "), submit("name"));
    assert.equal(run.model.nameRow, undefined);
    assert.deepEqual(run.commands, [{ type: "setRowText", row: "name", text: "" }, { type: "focusFrame" }]);
  });

  it("says why a name git would refuse is refused, and keeps the row", () => {
    const run = after(newBranch("-x"), submit("name"));
    assert.deepEqual(run.commands, []);
    assert.equal(run.model.note, "A branch name cannot start with a dash");
    assert.equal(run.model.nameRow?.text, "-x");
  });

  it("renames the branch the row names", () => {
    const open = after(started(), onItem({ kind: "branch", name: "topic" }, "rename"));
    const run = after(open.model, { type: "rowChanged", row: "name", text: "topic2" }, submit("name"));
    assert.deepEqual(run.commands, [{ type: "renameBranch", from: "topic", name: "topic2", at: AT }]);
    assert.equal(run.model.working?.type, "renameBranch");
  });

  it("stashes the changes with the typed message", () => {
    const stashing = typed({ kind: "header", id: "stashes" }, "stash", "stash", "wip");
    const run = after(stashing, submit("stash"));
    assert.deepEqual(run.commands, [{ type: "stash", message: "wip", at: AT }]);
    assert.equal(run.model.working?.type, "stash");
  });

  const submissions: readonly (readonly [string, () => ReturnType<typeof newBranch>, "name" | "stash", string])[] = [
    ["create", () => newBranch("feat/x"), "name", "createBranch"],
    [
      "rename",
      () =>
        after(started(), onItem({ kind: "branch", name: "topic" }, "rename"), {
          type: "rowFocused",
          row: "name",
          focused: true,
        }).model,
      "name",
      "renameBranch",
    ],
    ["stash", () => typed({ kind: "header", id: "stashes" }, "stash", "stash", "wip"), "stash", "stash"],
  ];
  for (const [name, make, row, type] of submissions) {
    it(`waits for ${name} while a read runs, and runs it once the read ends`, () => {
      const waiting = after(loadingOf(make()), submit(row));
      assert.deepEqual(ranOnly(waiting.commands), []);
      const run = after(waiting.model, idle());
      assert.deepEqual(typesOf(ranOnly(run.commands)), [type]);
      assert.deepEqual(ranOnly(after(run.model, { type: "opSettled" }, idle(), idle()).commands), [], "it runs once");
    });

    it(`waits for ${name} while a command holds the list, and runs it once that command answered`, () => {
      const waiting = after(workingOf(make()), submit(row));
      assert.deepEqual(waiting.commands, []);
      const answered = after(waiting.model, { type: "opSettled", context: AT.context, reload: true });
      assert.deepEqual(typesOf(ranOnly(after(answered.model, idle()).commands)), [type]);
    });

    it(`drops a waiting ${name} when its row closes`, () => {
      const waiting = after(loadingOf(make()), submit(row));
      const closed = after(waiting.model, { type: "keyPressed", key: "escape", keystroke: "escape" });
      assert.deepEqual(ranOnly(after(closed.model, idle()).commands), []);
    });
  }
});

describe("the end of a row's flow", () => {
  const settled = (extra: object = {}): ChangesMsg => ({
    type: "opSettled",
    context: AT.context,
    reload: true,
    ...extra,
  });
  const open = () =>
    after(
      started(),
      onItem({ kind: "header", id: "branches" }, "new-branch"),
      onItem({ kind: "header", id: "stashes" }, "stash", 3),
      { type: "rowFocused", row: "name", focused: true },
    ).model;

  it("closes the row when the flow succeeded, empties its field and gives the keyboard back", () => {
    const run = after(open(), settled({ closeRow: "name" }));
    assert.equal(run.model.nameRow, undefined);
    assert.notEqual(run.model.stashRow, undefined, "the other row stays");
    assert.deepEqual(typesOf(run.commands), ["setRowText", "focusFrame", "read"]);
  });

  it("keeps the row, and shows the note, when the flow did not succeed", () => {
    const run = after(open(), settled({ note: "Cannot create the branch: boom" }));
    assert.notEqual(run.model.nameRow, undefined);
    assert.equal(run.model.note, "Cannot create the branch: boom");
  });

  it("closes the stash row the same way", () => {
    assert.equal(after(open(), settled({ closeRow: "stash" })).model.stashRow, undefined);
  });

  it("leaves the row of another place alone, and keeps no note for it", () => {
    const run = after(open(), { type: "opSettled", context: "another", closeRow: "name", note: "n", reload: true });
    assert.notEqual(run.model.nameRow, undefined);
    assert.equal(run.model.note, null);
  });
});

describe("the focus moves to another folder", () => {
  it("closes both rows, empties their fields and gives the keyboard back", () => {
    const open = after(
      started(),
      onItem({ kind: "header", id: "branches" }, "new-branch"),
      onItem({ kind: "header", id: "stashes" }, "stash", 3),
      { type: "rowFocused", row: "stash", focused: true },
    );
    const moved = after(open.model, read({ cwd: "/o", changes: [dirty] }));
    assert.equal(moved.model.nameRow, undefined);
    assert.equal(moved.model.stashRow, undefined);
    assert.deepEqual(typesOf(moved.commands), ["closeRows", "focusFrame", "read"]);
  });
});
