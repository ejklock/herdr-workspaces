// Test design: the guards of every flow that destroys work in the Branches, Stashes and Worktrees sections, as the program's `update`
// run as tables of messages with no loop and no host through `driveUpdate`. A dialog only asks; what it confirmed comes back through
// the shared value, and `update` alone decides whether the command that runs it starts.
//
// | Case                   | Scenario                                                                   | Asserts                                                              |
// | confirmed while idle   | each of the six confirmed actions; the same request read again             | one command that runs it; none for the repeat                        |
// | not confirmed          | a request stored before the view started, a request already taken, a pick that only asks | no command that runs anything                                  |
// | while busy or reading  | each action confirmed while a command or a read runs                       | nothing at first; one command once a read shows the list idle        |
// | another folder or machine | each action for another folder, for another machine                     | nothing, now or on any later read                                    |
// | refused by the list    | each action whose command the list refused because it was busy again      | nothing by itself; one command once a read shows the list idle      |
// | what asks              | a picked Delete, Remove and Drop for a listed row, a row no longer listed, the current branch, the main checkout, a locked worktree, while busy, for another folder | one dialog command and no run; none for the rest; a pick that arrives while busy waits for an idle list |
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { driveUpdate } from "../diff-pane/loop.ts";
import type { Branch } from "#list/branches.ts";
import type { Stash } from "#list/stashes.ts";
import type { Worktree } from "#list/worktrees.ts";
import { EMPTY_SNAPSHOT, init, type ChangesCommand, type ChangesMsg, type Snapshot } from "#ui/changes-list/model.ts";
import { update } from "#ui/changes-list/update.ts";

const [START] = init(undefined);
const after = (model: typeof START, ...msgs: ChangesMsg[]) => driveUpdate(update, model, msgs);

const main: Branch = { name: "main", short: "main", current: true, gone: false };
const topic: Branch = { name: "topic", short: "topic", current: false, gone: false };
const stash: Stash = { ref: "stash@{0}", sha: "def5678", message: "wip", age: "1 hour ago" };
const linked: Worktree = {
  path: "/w-topic",
  branch: "topic",
  main: false,
  locked: false,
  prunable: false,
  current: false,
};
const checkout: Worktree = { path: "/w", branch: "main", main: true, locked: false, prunable: false, current: true };
const locked: Worktree = { ...linked, path: "/w-locked", locked: true };

const snapshot = (extra: Partial<Snapshot> = {}): Snapshot => ({
  ...EMPTY_SNAPSHOT,
  context: "ctx",
  root: "/w",
  on: null,
  idle: true,
  branches: [main, topic],
  stashes: [stash],
  worktrees: [checkout, linked, locked],
  ...extra,
});

const idle = (): ChangesMsg => ({ type: "snapshotRead", snapshot: snapshot() });
const busy = (): ChangesMsg => ({ type: "snapshotRead", snapshot: snapshot({ busy: true, idle: false }) });
const reading = (): ChangesMsg => ({ type: "snapshotRead", snapshot: snapshot({ loading: true, idle: false }) });

const request = (action: object, seq = 2): ChangesMsg => ({ type: "confirmedRead", value: { seq, action } });
const picked = (target: object, item: string, seq = 2): ChangesMsg => ({
  type: "pickedRead",
  value: { seq, pick: { root: "/w", on: null, target, item } },
});

/** A model that read an idle list and the shared values as they were at the start, with request 1 and pick 1 already stored. */
const started = () =>
  after(
    START,
    idle(),
    { type: "confirmedRead", value: { seq: 1, action: {} } },
    { type: "pickedRead", value: { seq: 1, pick: {} } },
  ).model;

const at = { root: "/w", on: null };
const flows: readonly (readonly [string, object])[] = [
  ["a branch delete", { kind: "branch-delete", ...at, name: "topic", force: false }],
  ["a branch force delete", { kind: "branch-delete", ...at, name: "topic", force: true }],
  ["a worktree remove", { kind: "worktree-remove", ...at, path: "/w-topic", force: false }],
  ["a worktree force remove", { kind: "worktree-remove", ...at, path: "/w-topic", force: true }],
  ["a stash drop", { kind: "stash-drop", ...at, ref: "stash@{0}", sha: "def5678" }],
  ["a stash pop over a conflict", { kind: "stash-restore", ...at, ref: "stash@{0}", sha: "def5678", pop: true }],
];

const runs = (action: object): ChangesCommand[] => [{ type: "runAction", action, current: "main" } as ChangesCommand];
const runsOf = (commands: readonly ChangesCommand[]) => commands.filter((command) => command.type === "runAction");

for (const [name, action] of flows) {
  describe(`${name} confirmed`, () => {
    it("runs once while the list is idle, and not again however often the list is read after it", () => {
      const run = after(started(), request(action));
      assert.deepEqual(run.commands, runs(action));
      assert.equal(run.model.working, true);
      const later = after(run.model, request(action), { type: "opSettled" }, idle(), idle());
      assert.deepEqual(runsOf(later.commands), []);
    });

    it("runs nothing when it was stored before the view started or has been taken already", () => {
      const before = after(START, idle(), request(action, 1));
      assert.deepEqual(runsOf(before.commands), []);
      assert.deepEqual(runsOf(after(before.model, idle()).commands), []);
      const taken = after(started(), request(action), { type: "opSettled" });
      assert.deepEqual(runsOf(after(taken.model, request(action), idle()).commands), []);
    });

    it("waits while a command or a read runs, and runs once when a read shows the list idle", () => {
      for (const running of [busy(), reading()]) {
        const waiting = after(started(), running, request(action));
        assert.deepEqual(waiting.commands, []);
        assert.deepEqual(after(waiting.model, running).commands, [], "still waiting while it runs");
        const run = after(waiting.model, idle());
        assert.deepEqual(run.commands, runs(action));
        assert.deepEqual(runsOf(after(run.model, { type: "opSettled" }, idle(), idle()).commands), []);
      }
    });

    it("is dropped for another folder or another machine, however the list is read after it", () => {
      for (const other of [{ root: "/elsewhere" }, { on: "remote-1" }]) {
        const run = after(started(), request({ ...action, ...other }), idle(), busy(), idle());
        assert.deepEqual(runsOf(run.commands), []);
        assert.equal(run.model.working, false);
      }
    });

    it("is put back once when the list refused the command, and runs when a read shows the list idle", () => {
      const run = after(started(), request(action));
      const refused = after(run.model, { type: "commandRefused" });
      assert.deepEqual(refused.commands, [], "a refusal starts nothing by itself");
      assert.equal(refused.model.working, false);
      assert.deepEqual(after(refused.model, busy()).commands, []);
      const again = after(refused.model, idle());
      assert.deepEqual(again.commands, runs(action));
      assert.deepEqual(runsOf(after(again.model, { type: "opSettled" }, idle(), idle()).commands), [], "it runs once");
    });
  });
}

describe("a pick that asks before a destructive flow", () => {
  const delete_ = (name: string) => picked({ kind: "branch", name }, "delete");
  const remove = (path: string) => picked({ kind: "worktree", path }, "remove");
  const drop = (sha: string) => picked({ kind: "stash", sha }, "drop");

  it("asks for a branch that is not checked out and runs nothing", () => {
    const run = after(started(), delete_("topic"));
    assert.deepEqual(run.commands, [{ type: "askDeleteBranch", root: "/w", on: null, name: "topic" }]);
    assert.equal(run.model.working, false, "a dialog holds nothing");
  });

  it("asks for a linked worktree that is not locked, naming its branch", () => {
    assert.deepEqual(after(started(), remove("/w-topic")).commands, [
      { type: "askRemoveWorktree", root: "/w", on: null, path: "/w-topic", branch: "topic" },
    ]);
  });

  it("asks for a listed stash once the list is idle, and holds the list while it counts the files", () => {
    const run = after(started(), drop("def5678"));
    assert.deepEqual(run.commands, [{ type: "askDropStash", stash }]);
    assert.equal(run.model.working, true);
  });

  it("asks nothing for the branch that is checked out, the main checkout or a locked worktree", () => {
    assert.deepEqual(after(started(), delete_("main")).commands, []);
    assert.deepEqual(after(started(), remove("/w")).commands, []);
    assert.deepEqual(after(started(), remove("/w-locked")).commands, []);
  });

  it("asks nothing for a row that is no longer listed", () => {
    assert.deepEqual(after(started(), delete_("gone")).commands, []);
    assert.deepEqual(after(started(), remove("/w-gone")).commands, []);
    assert.deepEqual(after(started(), drop("0ldd0ld")).commands, []);
  });

  it("waits while a command or a read runs, then asks once", () => {
    const waiting = after(started(), busy(), drop("def5678"));
    assert.deepEqual(waiting.commands, []);
    assert.deepEqual(after(waiting.model, idle()).commands, [{ type: "askDropStash", stash }]);
  });

  it("asks nothing for another folder", () => {
    const other = (target: object, item: string): ChangesMsg => ({
      type: "pickedRead",
      value: { seq: 2, pick: { root: "/elsewhere", on: null, target, item } },
    });
    const run = after(started(), other({ kind: "branch", name: "topic" }, "delete"), idle(), idle());
    assert.deepEqual(run.commands, []);
  });
});
