// Test design: a folder watch that fails, as the mod ships it, mounted on the loop's scripted host over a fake Herdr whose watch can
// reject, and a fake git repository. A local repository's folder is watched while it is shown; a watch that fails stops, and the next
// read that finds the repository starts a new one.
//
// | Case              | Level                  | Scenario                                                    | Asserts                                                       |
// | the watch fails   | mounted, scripted host | the first watch rejects                                     | no new watch at once; the failed one is cancelled; no read   |
// | the next read     | mounted                | the ten-second tick after the failure                       | a read, then one new watch of the same folder                 |
// | the new watch     | mounted                | the new watch wakes                                         | a read, as the first watch's wake did                         |
// | not a repository  | mounted                | the watch fails, and the next read finds no repository      | no watch until a read finds one                               |
import { beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { FakeRepo, ROOT, fake, focusTerminalIn, mountChanges, work } from "./rig.ts";

let repo: FakeRepo;

beforeEach(() => {
  fake.resetWorld();
  focusTerminalIn(ROOT);
  repo = new FakeRepo();
  repo.install();
  repo.entries = [{ xy: " M", path: "a.ts", add: 1, del: 0 }];
});

type Host = Awaited<ReturnType<typeof mountChanges>>;

/** Moves the clock on and lets the answers of what that started arrive. */
async function elapse(host: Host, ms: number): Promise<void> {
  host.advance(ms);
  await work(host);
}

describe("a folder watch that fails", () => {
  it("stops, and starts no other watch until a read finds the repository again", async () => {
    const host = await mountChanges();
    assert.equal(fake.watches.length, 1);
    fake.watches[0]?.fail(new Error("the watcher died"));
    await work(host);
    assert.equal(fake.watches.length, 1, "no new watch at once");
    assert.equal(fake.watches[0]?.cancelled, true);
    await elapse(host, 9999);
    assert.equal(fake.watches.length, 1, "none before the next read");
    assert.equal(repo.reads, 1);
  });

  it("starts a new watch of the same folder with the next read that finds the repository", async () => {
    const host = await mountChanges();
    fake.watches[0]?.fail(new Error("the watcher died"));
    await work(host);
    await elapse(host, 10000);
    assert.equal(repo.reads, 2);
    assert.deepEqual(
      fake.watches.map((watch) => watch.path),
      [ROOT, ROOT],
    );
    assert.equal(fake.watches[1]?.cancelled, false);
  });

  it("reads again when the new watch sees a change", async () => {
    const host = await mountChanges();
    fake.watches[0]?.fail(new Error("the watcher died"));
    await work(host);
    await elapse(host, 10000);
    fake.watches[1]?.wake(["a.ts"]);
    await work(host);
    await elapse(host, 200);
    assert.equal(repo.reads, 3);
  });

  it("starts no watch while the folder holds no repository, and one when a read finds it", async () => {
    const host = await mountChanges();
    fake.watches[0]?.fail(new Error("the watcher died"));
    await work(host);
    repo.isRepository = false;
    await elapse(host, 10000);
    assert.equal(fake.watches.length, 1);
    repo.isRepository = true;
    await elapse(host, 10000);
    assert.equal(fake.watches.length, 2);
  });
});
