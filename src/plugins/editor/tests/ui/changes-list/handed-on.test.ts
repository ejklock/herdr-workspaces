// Test design: what the Changes list's upper column does not handle itself and hands on to the list's own handler, as the mod ships it,
// mounted on the loop's scripted host over a fake Herdr and a fake git repository: a confirmed action and a picked menu item that
// come back through the shared values. The scripted host refuses a notify made while the view draws, so a run that ends in one fails.
//
// | Case                | Level                  | Scenario                                                    | Asserts                                                       |
// | a confirmed action  | mounted, scripted host | a branch deletion confirmed; the same one drawn again; one for another folder | one git command; none for the repeat; none for the other folder |
// | a picked item       | mounted                | a soft reset picked on a commit row; the same pick drawn again; one for another folder | one git command; none for the repeat; none for the other folder |
// | a request that waits | mounted               | a confirmation that arrives while a commit runs             | it runs once the commit has ended, and only then              |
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
  repo.entries = [{ xy: "M ", path: "b.ts", add: 1, del: 0 }];
});

const deleteBranch = (root: string) => ({ kind: "branch-delete", root, on: null, name: "topic", force: false });

const softReset = (root: string) => ({
  root,
  on: null,
  target: { kind: "commit", sha: "abc1234" },
  item: "reset-soft",
});

describe("a confirmed action the column does not handle", () => {
  it("runs once, however often the list is drawn after it", async () => {
    const host = await mountChanges();
    fake.world.shared[CONFIRMED_KEY] = { seq: 1, action: deleteBranch(ROOT) };
    host.invalidate();
    await work(host);
    host.invalidate();
    await work(host);
    assert.deepEqual(repo.writes, [["branch", "-d", "--", "topic"]]);
  });

  it("is dropped for another folder", async () => {
    const host = await mountChanges();
    fake.world.shared[CONFIRMED_KEY] = { seq: 1, action: deleteBranch("/elsewhere") };
    host.invalidate();
    await work(host);
    assert.deepEqual(repo.writes, []);
  });

  it("waits while a commit runs and runs once it has ended", async () => {
    const host = await mountChanges();
    await type(host, "message");
    const release = repo.holdCommit();
    await click(host, "commit");
    fake.world.shared[CONFIRMED_KEY] = { seq: 1, action: deleteBranch(ROOT) };
    host.invalidate();
    await work(host);
    assert.deepEqual(repo.writes, [["commit", "-m", "message"]]);
    release();
    await work(host);
    assert.deepEqual(repo.writes, [
      ["commit", "-m", "message"],
      ["branch", "-d", "--", "topic"],
    ]);
  });
});

describe("a picked item the column does not handle", () => {
  it("runs once, however often the list is drawn after it", async () => {
    const host = await mountChanges();
    fake.world.shared[PICKED_KEY] = { seq: 1, pick: softReset(ROOT) };
    host.invalidate();
    await work(host);
    host.invalidate();
    await work(host);
    assert.deepEqual(repo.writes, [["reset", "--soft", "abc1234"]]);
  });

  it("is dropped for another folder", async () => {
    const host = await mountChanges();
    fake.world.shared[PICKED_KEY] = { seq: 1, pick: softReset("/elsewhere") };
    host.invalidate();
    await work(host);
    assert.deepEqual(repo.writes, []);
  });
});
