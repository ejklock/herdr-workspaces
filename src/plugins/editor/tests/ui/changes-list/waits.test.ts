// Test design: when the Changes list starts a command that writes, as the mod ships it, mounted on the loop's scripted host over a
// fake Herdr and a fake git repository. The program holds the list for each command from the moment it decides, so a confirmed action
// or a picked item that arrives while a read or another command runs waits and runs once when the list is idle again, with no tick
// and though the lists read are the same as before.
//
// | Case                | Level                  | Scenario                                                               | Asserts                                                          |
// | a read runs         | mounted, scripted host | a confirmed action and a pick arrive while a read of the repository runs | nothing runs; each runs once when the read ends, with no tick      |
// | another machine     | mounted                | an action and a pick for the folder shown but another machine           | nothing runs; the same pick for this machine runs                  |
// | a change runs       | mounted                | a pick and a confirmed delete arrive while a stage runs                  | each starts when the one before it ended, with no tick             |
// | a commit runs       | mounted                | a confirmed branch delete arrives while a commit runs                    | it runs once, after the commit                                     |
// | one pass            | mounted                | a branch delete and a soft reset arrive while a read runs               | the reset starts only after the delete ended                       |
import { beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { CONFIRMED_KEY } from "#list/confirm.ts";
import { PICKED_KEY } from "#list/menus.ts";
import { FakeRepo, ROOT, fake, focusTerminalIn, mountChanges, type, work, click } from "./rig.ts";

let repo: FakeRepo;

beforeEach(() => {
  fake.resetWorld();
  focusTerminalIn(ROOT);
  repo = new FakeRepo();
  repo.install();
  repo.entries = [{ xy: " M", path: "a.ts", add: 1, del: 0 }];
});

const deleteBranch = (root: string) =>
  ({ kind: "branch-delete", root, on: null, name: "topic", force: false }) as const;
const softReset = { root: ROOT, on: null, target: { kind: "commit", sha: "abc1234" }, item: "reset-soft" } as const;
const resetSoft = { kind: "reset", root: ROOT, on: null, sha: "abc1234", mode: "soft" } as const;
const stageA = { root: ROOT, on: null, target: { kind: "file", section: "changes", path: "a.ts" }, item: "stage" };
const DELETE_WRITE = ["branch", "-d", "--", "topic"];
const RESET_WRITE = ["reset", "--soft", "abc1234"];
const STAGE_WRITE = ["--literal-pathspecs", "add", "-A", "--", "a.ts"];

type Host = Awaited<ReturnType<typeof mountChanges>>;

/** Starts a read of the repository that stays held, as the ten-second tick does; returns what lets it end. */
async function readRunning(host: Host): Promise<() => void> {
  const release = repo.holdReads();
  host.advance(10000);
  await work(host);
  return release;
}

describe("a request or a pick that arrives while a read runs", () => {
  it("runs a confirmed action once the read ended, and only once", async () => {
    const host = await mountChanges();
    const release = await readRunning(host);
    fake.world.shared[CONFIRMED_KEY] = { seq: 1, action: resetSoft };
    host.invalidate();
    await work(host);
    assert.deepEqual(repo.writes, []);
    release();
    await work(host);
    assert.deepEqual(repo.writes, [RESET_WRITE]);
    host.invalidate();
    await work(host);
    assert.deepEqual(repo.writes, [RESET_WRITE], "it ran once");
  });

  it("runs a picked item once the read ended, with no tick, though the list is the same", async () => {
    const host = await mountChanges();
    const release = await readRunning(host);
    fake.world.shared[PICKED_KEY] = { seq: 1, pick: stageA };
    host.invalidate();
    await work(host);
    assert.deepEqual(repo.writes, []);
    release();
    await work(host);
    assert.deepEqual(repo.writes, [STAGE_WRITE]);
  });

  it("runs a confirmed branch delete once the read ended, with no tick", async () => {
    const host = await mountChanges();
    const release = await readRunning(host);
    fake.world.shared[CONFIRMED_KEY] = { seq: 1, action: deleteBranch(ROOT) };
    host.invalidate();
    await work(host);
    assert.deepEqual(repo.writes, []);
    release();
    await work(host);
    assert.deepEqual(repo.writes, [DELETE_WRITE]);
  });
});

describe("an action and a pick for another folder or machine", () => {
  it("run nothing for another folder, however idle the list is", async () => {
    const host = await mountChanges();
    fake.world.shared[CONFIRMED_KEY] = { seq: 1, action: { ...resetSoft, root: "/elsewhere" } };
    fake.world.shared[PICKED_KEY] = { seq: 1, pick: { ...softReset, root: "/elsewhere" } };
    host.invalidate();
    await work(host);
    assert.deepEqual(repo.writes, []);
  });

  it("run nothing for another machine, though the folder is the one shown, and the same pick for this machine runs", async () => {
    const host = await mountChanges();
    fake.world.shared[CONFIRMED_KEY] = { seq: 1, action: { ...resetSoft, on: "remote-1" } };
    fake.world.shared[PICKED_KEY] = { seq: 1, pick: { ...softReset, on: "remote-1" } };
    host.invalidate();
    await work(host);
    assert.deepEqual(repo.writes, []);
    fake.world.shared[PICKED_KEY] = { seq: 2, pick: softReset };
    host.invalidate();
    await work(host);
    assert.deepEqual(repo.writes, [RESET_WRITE]);
  });
});

describe("a request or a pick that arrives while a change runs", () => {
  it("starts when the change ended, with no tick", async () => {
    const host = await mountChanges();
    const stageEnds = repo.holdWrites();
    fake.world.shared[PICKED_KEY] = { seq: 1, pick: stageA };
    host.invalidate();
    await work(host);
    assert.deepEqual(repo.writes, [STAGE_WRITE], "the stage runs and is held");
    fake.world.shared[CONFIRMED_KEY] = { seq: 1, action: deleteBranch(ROOT) };
    host.invalidate();
    await work(host);
    assert.deepEqual(repo.writes, [STAGE_WRITE], "the delete waits while the stage runs");
    stageEnds();
    await work(host);
    assert.deepEqual(repo.writes, [STAGE_WRITE, DELETE_WRITE]);
    host.invalidate();
    await work(host);
    assert.deepEqual(repo.writes, [STAGE_WRITE, DELETE_WRITE], "each ran once");
  });

  it("waits while a commit runs and runs once it has ended", async () => {
    const host = await mountChanges();
    repo.entries = [{ xy: "M ", path: "b.ts", add: 1, del: 0 }];
    host.advance(10000);
    await work(host);
    await type(host, "message");
    const release = repo.holdCommit();
    await click(host, "commit");
    fake.world.shared[CONFIRMED_KEY] = { seq: 1, action: deleteBranch(ROOT) };
    host.invalidate();
    await work(host);
    assert.deepEqual(repo.writes, [["commit", "-m", "message"]]);
    release();
    await work(host);
    assert.deepEqual(repo.writes, [["commit", "-m", "message"], DELETE_WRITE]);
  });
});

describe("a confirmed action and a pick that arrive in one pass", () => {
  it("run one after the other: the pick starts only once the action ended and the list is idle", async () => {
    const host = await mountChanges();
    const readEnds = await readRunning(host);
    fake.world.shared[CONFIRMED_KEY] = { seq: 1, action: deleteBranch(ROOT) };
    fake.world.shared[PICKED_KEY] = { seq: 1, pick: softReset };
    host.invalidate();
    await work(host);
    assert.deepEqual(repo.writes, [], "both wait for the read");
    const deleteEnds = repo.holdWrites();
    readEnds();
    await work(host);
    assert.deepEqual(repo.writes, [DELETE_WRITE], "the action runs and the pick waits behind it");
    host.invalidate();
    await work(host);
    assert.deepEqual(repo.writes, [DELETE_WRITE], "the pick still waits while the action runs");
    deleteEnds();
    await work(host);
    assert.deepEqual(repo.writes, [DELETE_WRITE, RESET_WRITE]);
  });
});
