// Test design: when the Changes list reads its repository again, as the mod ships it, mounted on the loop's scripted host over a fake
// Herdr and a fake git repository: its first read, the tick, the folder watch with its quiet window, a read that is
// still running, and a focus that moves to another folder. These pin today's behavior.
//
// | Case               | Level                  | Scenario                                              | Asserts                                                         |
// | the first read     | mounted, scripted host | the view starts                                       | one read; one watch of the repository's folder                  |
// | the tick           | mounted                | 29.999 s, 30 s, 60 s, with the folder watched         | a read each full thirty seconds, drawing what changed           |
// | the window         | mounted                | ticks and a change while it is not on screen          | no command runs; one read once it is back, none when none was asked |
// | a linked worktree  | mounted                | twenty seconds on macOS, then on Linux                | a read every ten seconds; none, since Herdr watches its git folder |
// | no repository      | mounted                | ticks in a folder that holds none, then holds one     | one git command a tick; then the whole read                     |
// | the watch          | mounted                | one wake, a burst of wakes, wakes spread apart        | a read 200 ms after the last wake: none before, one per burst   |
// | a read that runs   | mounted                | a tick, or two, while a read is held                  | no second read starts; one more starts when the first ends      |
// | another folder     | mounted                | the focus moves to a terminal in another folder       | the list reads that folder and forgets the first's files        |
// | a chat pane        | mounted                | the chat of a terminal in another folder gets the focus, then a pane of another mod | the list reads the terminal's folder and stays there |
// | the view closes    | mounted                | the view is closed, then sixty seconds and a wake pass | the watch is cancelled; no read starts                          |
import { beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { FakeRepo, ROOT, fake, fileRows, focusTerminalIn, mountChanges, work } from "./rig.ts";

let repo: FakeRepo;

beforeEach(() => {
  fake.resetWorld();
  focusTerminalIn(ROOT);
  repo = new FakeRepo();
  repo.install();
  repo.entries = [{ xy: " M", path: "a.ts", add: 1, del: 0 }];
});

const keys = (host: Awaited<ReturnType<typeof mountChanges>>) => fileRows(host).map((row) => row.key);

/** Moves the clock on and lets the answers of what that started arrive. */
async function elapse(host: Awaited<ReturnType<typeof mountChanges>>, ms: number): Promise<void> {
  host.advance(ms);
  await work(host);
}

/** The programs the list ran since the call `from`, in order. */
const ranSince = (from: number): string[] => fake.execCalls.slice(from).map((call) => call.command);

describe("the window leaves the screen", () => {
  it("runs no command for a tick or a change, and reads once when it is back", async () => {
    const host = await mountChanges();
    const from = fake.execCalls.length;
    fake.world.window.visible = false;
    await elapse(host, 30000);
    fake.watches[0]?.wake(["a.ts"]);
    await work(host);
    await elapse(host, 200);
    await elapse(host, 30000);
    assert.deepEqual(ranSince(from), []);
    repo.entries = [{ xy: " M", path: "later.ts", add: 1, del: 0 }];
    fake.world.window.visible = true;
    host.invalidate();
    await work(host);
    assert.equal(repo.reads, 2);
    assert.deepEqual(keys(host), ["header:changes", "changes:later.ts"]);
    host.invalidate();
    await work(host);
    assert.equal(repo.reads, 2, "nothing is owed any more");
  });

  it("reads nothing when it is back and nothing was asked meanwhile", async () => {
    const host = await mountChanges();
    for (const visible of [false, true]) {
      fake.world.window.visible = visible;
      host.invalidate();
      await work(host);
    }
    assert.equal(repo.reads, 1);
  });
});

describe("a git folder outside the repository's folder, as a linked worktree's", () => {
  beforeEach(() => {
    repo.gitFolder = "/main/.git/worktrees/w";
  });

  it("is read every ten seconds where the folder watch does not see it", async () => {
    fake.world.window.platform = "macos";
    const host = await mountChanges();
    await elapse(host, 10000);
    await elapse(host, 10000);
    assert.equal(repo.reads, 3);
  });

  it("is left to the folder watch on Linux, where Herdr watches it too", async () => {
    const host = await mountChanges();
    await elapse(host, 10000);
    await elapse(host, 10000);
    assert.equal(repo.reads, 1);
  });
});

describe("a folder in no repository", () => {
  it("costs one git command every ten seconds, and is read whole once it holds one", async () => {
    repo.isRepository = false;
    const host = await mountChanges();
    const from = fake.execCalls.length;
    await elapse(host, 10000);
    await elapse(host, 10000);
    assert.deepEqual(ranSince(from), ["git", "git"]);
    repo.isRepository = true;
    await elapse(host, 10000);
    assert.deepEqual(keys(host), ["header:changes", "changes:a.ts"]);
  });
});

describe("the first read", () => {
  it("reads the repository once and watches its folder", async () => {
    await mountChanges();
    assert.equal(repo.reads, 1);
    assert.deepEqual(
      fake.watches.map((watch) => watch.path),
      [ROOT],
    );
  });
});

describe("the tick of a watched folder", () => {
  it("reads again when thirty seconds have passed, and not before", async () => {
    const host = await mountChanges();
    await elapse(host, 29999);
    assert.equal(repo.reads, 1);
    await elapse(host, 1);
    assert.equal(repo.reads, 2);
  });

  it("reads again at every thirty seconds", async () => {
    const host = await mountChanges();
    await elapse(host, 30000);
    await elapse(host, 30000);
    await elapse(host, 30000);
    assert.equal(repo.reads, 4);
  });

  it("draws what the repository holds at the read", async () => {
    const host = await mountChanges();
    repo.entries = [
      { xy: " M", path: "a.ts", add: 1, del: 0 },
      { xy: "??", path: "z.ts", add: 3 },
    ];
    assert.deepEqual(keys(host), ["header:changes", "changes:a.ts"]);
    await elapse(host, 30000);
    assert.deepEqual(keys(host), ["header:changes", "changes:a.ts", "changes:z.ts"]);
  });
});

describe("the folder watch", () => {
  it("reads again 200 ms after the folder changed, and not at once", async () => {
    const host = await mountChanges();
    fake.watches[0]?.wake(["a.ts"]);
    await work(host);
    assert.equal(repo.reads, 1);
    await elapse(host, 199);
    assert.equal(repo.reads, 1);
    await elapse(host, 1);
    assert.equal(repo.reads, 2);
  });

  it("draws what changed in the folder", async () => {
    const host = await mountChanges();
    repo.entries = [{ xy: "M ", path: "a.ts", add: 1, del: 0 }];
    fake.watches[0]?.wake(["a.ts"]);
    await work(host);
    await elapse(host, 200);
    assert.deepEqual(keys(host), ["header:staged", "staged:a.ts", "header:changes", "empty:changes"]);
  });

  it("reads once for a burst of changes inside the window", async () => {
    const host = await mountChanges();
    fake.watches[0]?.wake(["a.ts"]);
    await work(host);
    await elapse(host, 100);
    fake.watches[1]?.wake(["b.ts"]);
    await work(host);
    await elapse(host, 100);
    assert.equal(repo.reads, 1, "the second change moved the window");
    await elapse(host, 100);
    assert.equal(repo.reads, 2);
  });

  it("goes on watching after a change, one watch at a time, and reads for each change that follows", async () => {
    const host = await mountChanges();
    fake.watches[0]?.wake(["a.ts"]);
    await work(host);
    await elapse(host, 200);
    assert.equal(fake.watches.length, 2);
    fake.watches[1]?.wake(["a.ts"]);
    await work(host);
    await elapse(host, 200);
    assert.equal(repo.reads, 3);
    assert.equal(fake.watches.length, 3);
  });

  it("watches the repository's folder, not the focused folder, when the repository is above it", async () => {
    focusTerminalIn("/w/src");
    await mountChanges();
    assert.deepEqual(
      fake.watches.map((watch) => watch.path),
      [ROOT],
    );
  });

  it("watches no folder outside a repository", async () => {
    repo.isRepository = false;
    await mountChanges();
    assert.deepEqual(fake.watches, []);
  });
});

describe("a read that is still running", () => {
  it("starts no second read for the tick, and reads once more when the first ends", async () => {
    const host = await mountChanges();
    const release = repo.holdReads();
    await elapse(host, 30000);
    assert.equal(repo.reads, 2);
    await elapse(host, 30000);
    assert.equal(repo.reads, 2, "the tick starts nothing while a read runs");
    release();
    await work(host);
    assert.equal(repo.reads, 3, "the refresh asked meanwhile runs once the read ends");
    await work(host);
    assert.equal(repo.reads, 3);
  });

  it("asks for one more read, however many ticks and changes come meanwhile", async () => {
    const host = await mountChanges();
    const release = repo.holdReads();
    await elapse(host, 30000);
    fake.watches[0]?.wake(["a.ts"]);
    await work(host);
    await elapse(host, 200);
    await elapse(host, 30000);
    assert.equal(repo.reads, 2);
    release();
    await work(host);
    assert.equal(repo.reads, 3);
  });

  it("shows the files of the first read when it ends, then those of the one that followed", async () => {
    const host = await mountChanges();
    const releaseFirst = repo.holdReads();
    await elapse(host, 30000);
    await elapse(host, 30000);
    const releaseFollowing = repo.holdReads();
    releaseFirst();
    await work(host);
    assert.equal(repo.reads, 3, "the follow-up read has started and is held");
    assert.deepEqual(keys(host), ["header:changes", "changes:a.ts"]);
    repo.entries = [{ xy: " M", path: "later.ts", add: 1, del: 0 }];
    releaseFollowing();
    await work(host);
    assert.deepEqual(keys(host), ["header:changes", "changes:later.ts"]);
  });
});

describe("the view is closed", () => {
  it("cancels the folder watch and starts no read for the tick or a change that comes after", async () => {
    const host = await mountChanges();
    const watch = fake.watches[0];
    host.close();
    assert.equal(watch?.cancelled, true);
    await elapse(host, 30000);
    await elapse(host, 30000);
    watch?.wake(["a.ts"]);
    await elapse(host, 200);
    assert.equal(repo.reads, 1);
  });
});

describe("the focus moves to another folder", () => {
  it("reads the other folder and draws its files, not the first one's", async () => {
    const host = await mountChanges();
    assert.deepEqual(keys(host), ["header:changes", "changes:a.ts"]);
    repo.entries = [{ xy: " M", path: "other.ts", add: 1, del: 0 }];
    focusTerminalIn("/elsewhere");
    host.invalidate();
    await work(host);
    assert.equal(repo.reads, 2);
    assert.deepEqual(keys(host), ["header:changes", "changes:other.ts"]);
  });

  it("reads the folder and the machine of the terminal behind a chat pane, and stays there for another mod's pane", async () => {
    const host = await mountChanges();
    const lastRead = () => fake.execCalls.filter((call) => call.command === "git").at(-1)?.options;
    const focusMod = async (pane: string, mod: string) => {
      fake.world.spaces = [
        { id: "space-2", folder: "/opened-from", machine: "box", active: true, tabs: [{ id: "tab-2" }] },
      ];
      fake.world.focused = { space: "space-2", tab: "tab-2", pane, terminal: null, cwd: null };
      fake.world.panes = [{ pane, mod, tab: "tab-2", cwd: null }];
      fake.world.terminals = [{ address: "box/7", cwd: "/project" }];
      fake.world.shared["chat.panes"] = [["chat-1", "box/7"]];
      host.invalidate();
      await work(host);
    };
    const first = fake.execCalls.length;
    await focusMod("chat-1", "chat-view");
    assert.deepEqual(fake.execCalls[first]?.options, { cwd: "/project", on: "box" });
    const read = repo.reads;
    await focusMod("editor-1", "editor");
    assert.equal(repo.reads, read);
    assert.deepEqual(lastRead(), { cwd: ROOT, on: "box" });
  });
});
