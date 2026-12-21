// Test design: when the Changes list's column starts a command that writes, as the mod ships it, mounted on the loop's scripted host
// over a fake Herdr and a fake git repository. The column decides from a copy of the list's state taken at the last draw, so the
// command is checked again when it runs, and what the list refuses waits for the list instead of being lost. A test stands in for
// another job that takes the list's busy mark between the decision and the command by wrapping the seam the list lends its column.
//
// | Case                | Level                  | Scenario                                                               | Asserts                                                          |
// | the old handler     | mounted, scripted host | a confirmed action or a pick handed to the seam while a read runs, for another folder, while idle | refused while a read runs and for another folder; run once while idle |
// | a refused claim     | mounted                | a picked stage and a confirmed commit whose claim another job took      | nothing runs at first; each runs once when that job ends          |
// | a claim given back  | mounted                | a picked stage whose claim another job took and gave back before the next draw, the list unchanged | it runs on a later tick, once                          |
// | another machine     | mounted                | an action and a pick for the folder shown but another machine           | refused, nothing runs; the same pick for this machine runs        |
// | a refused hand-on   | mounted                | a confirmed soft reset the old handler finds the list busy for          | it runs once when the list is idle again                         |
// | a refused delete    | mounted                | a confirmed branch delete whose claim another job took                  | it runs once when that job ends                                  |
// | one pass            | mounted                | a branch delete and a soft reset arrive while a read runs               | the reset starts only after the delete ended                     |
import { beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { CONFIRMED_KEY } from "#list/confirm.ts";
import { PICKED_KEY } from "#list/menus.ts";
import type { Seam } from "#ui/changes-list/ports.ts";
import { FakeRepo, ROOT, fake, focusTerminalIn, mountChangesOver, work } from "./rig.ts";

let repo: FakeRepo;
let lent: Seam | undefined;
let takenBefore: "claim" | "claimAndGivenBack" | "runLegacy" | undefined;

/**
 * The seam as the column gets it, except that the call named in `takenBefore` finds the list's busy mark taken by another job; for
 * "claimAndGivenBack" the other job has also ended before the column's next draw, so the list is as it was.
 */
const lend = (seam: Seam): Seam => {
  lent = seam;
  return {
    ...seam,
    claim: () => {
      if (takenBefore !== "claim" && takenBefore !== "claimAndGivenBack") return seam.claim();
      const givenBack = takenBefore === "claimAndGivenBack";
      takenBefore = undefined;
      seam.claim();
      if (givenBack) seam.release(false);
      return undefined;
    },
    runLegacy: (run) => {
      if (takenBefore === "runLegacy") {
        takenBefore = undefined;
        seam.claim();
      }
      return seam.runLegacy(run);
    },
  };
};

/** The seam the list lent the column. */
const seam = (): Seam => {
  if (lent === undefined) throw new Error("the list lent no seam");
  return lent;
};

beforeEach(() => {
  fake.resetWorld();
  focusTerminalIn(ROOT);
  repo = new FakeRepo();
  repo.install();
  repo.entries = [{ xy: " M", path: "a.ts", add: 1, del: 0 }];
  lent = undefined;
  takenBefore = undefined;
});

const deleteBranch = (root: string) =>
  ({ kind: "branch-delete", root, on: null, name: "topic", force: false }) as const;
const softReset = { root: ROOT, on: null, target: { kind: "commit", sha: "abc1234" }, item: "reset-soft" } as const;
const resetSoft = { kind: "reset", root: ROOT, on: null, sha: "abc1234", mode: "soft" } as const;
const stageA = { root: ROOT, on: null, target: { kind: "file", section: "changes", path: "a.ts" }, item: "stage" };
const commitAll = { kind: "commit-all", root: ROOT, on: null, message: "m", remember: false };
const DELETE_WRITE = ["branch", "-d", "--", "topic"];
const RESET_WRITE = ["reset", "--soft", "abc1234"];
const STAGE_WRITE = ["--literal-pathspecs", "add", "-A", "--", "a.ts"];

type Host = Awaited<ReturnType<typeof mountChangesOver>>;

/** Starts a read of the repository that stays held, as the ten-second tick does; returns what lets it end. */
async function readRunning(host: Host): Promise<() => void> {
  const release = repo.holdReads();
  host.advance(10000);
  await work(host);
  return release;
}

describe("the old handler is handed an action", () => {
  it("refuses it while a read runs, and runs it once the read ended", async () => {
    const host = await mountChangesOver(lend);
    const release = await readRunning(host);
    assert.equal(seam().runLegacy({ kind: "action", action: resetSoft }), false);
    assert.deepEqual(repo.writes, []);
    release();
    await work(host);
    assert.equal(seam().runLegacy({ kind: "action", action: resetSoft }), true);
    await work(host);
    assert.deepEqual(repo.writes, [RESET_WRITE]);
  });

  it("refuses an action and a pick for another folder, however idle the list is", async () => {
    await mountChangesOver(lend);
    assert.equal(seam().runLegacy({ kind: "action", action: { ...resetSoft, root: "/elsewhere" } }), false);
    assert.equal(seam().runLegacy({ kind: "pick", pick: { ...softReset, root: "/elsewhere" } }), false);
    assert.deepEqual(repo.writes, []);
  });

  it("refuses an action and a pick for another machine, though the folder is the one shown", async () => {
    await mountChangesOver(lend);
    assert.equal(seam().runLegacy({ kind: "action", action: { ...resetSoft, on: "remote-1" } }), false);
    assert.equal(seam().runLegacy({ kind: "pick", pick: { ...softReset, on: "remote-1" } }), false);
    assert.deepEqual(repo.writes, []);
    assert.equal(seam().runLegacy({ kind: "pick", pick: softReset }), true, "the same pick for this machine runs");
  });

  it("refuses a pick while a read runs, and runs it once the read ended", async () => {
    const host = await mountChangesOver(lend);
    const release = await readRunning(host);
    assert.equal(seam().runLegacy({ kind: "pick", pick: softReset }), false);
    assert.deepEqual(repo.writes, []);
    release();
    await work(host);
    assert.equal(seam().runLegacy({ kind: "pick", pick: softReset }), true);
    await work(host);
    assert.deepEqual(repo.writes, [["reset", "--soft", "abc1234"]]);
  });
});

describe("a pick the list refused to claim", () => {
  it("waits, and runs once when the job that held the list ends", async () => {
    const host = await mountChangesOver(lend);
    takenBefore = "claim";
    fake.world.shared[PICKED_KEY] = { seq: 1, pick: stageA };
    host.invalidate();
    await work(host);
    assert.deepEqual(repo.writes, []);
    seam().release(true);
    await work(host);
    assert.deepEqual(repo.writes, [STAGE_WRITE]);
    host.invalidate();
    await work(host);
    host.advance(10000);
    await work(host);
    assert.deepEqual(repo.writes, [STAGE_WRITE], "it ran once");
  });
});

describe("a pick the list refused to claim because another job held it only until the next draw", () => {
  it("runs on a later tick, once, though the list has not changed", async () => {
    const host = await mountChangesOver(lend);
    takenBefore = "claimAndGivenBack";
    fake.world.shared[PICKED_KEY] = { seq: 1, pick: stageA };
    host.invalidate();
    await work(host);
    host.advance(10000);
    await work(host);
    assert.deepEqual(repo.writes, [STAGE_WRITE]);
    for (let tick = 0; tick < 2; tick += 1) {
      host.advance(10000);
      await work(host);
    }
    assert.deepEqual(repo.writes, [STAGE_WRITE], "it ran once");
  });
});

describe("a confirmed branch delete the list refused to claim", () => {
  it("waits, and runs once when the job that held the list ends", async () => {
    const host = await mountChangesOver(lend);
    takenBefore = "claim";
    fake.world.shared[CONFIRMED_KEY] = { seq: 1, action: deleteBranch(ROOT) };
    host.invalidate();
    await work(host);
    assert.deepEqual(repo.writes, []);
    seam().release(true);
    await work(host);
    assert.deepEqual(repo.writes, [DELETE_WRITE]);
    host.invalidate();
    await work(host);
    assert.deepEqual(repo.writes, [DELETE_WRITE], "it ran once");
  });
});

describe("a confirmed commit the list refused to claim", () => {
  it("waits, and commits once when the job that held the list ends", async () => {
    const host = await mountChangesOver(lend);
    takenBefore = "claim";
    fake.world.shared[CONFIRMED_KEY] = { seq: 1, action: commitAll };
    host.invalidate();
    await work(host);
    assert.deepEqual(repo.commits, []);
    seam().release(true);
    await work(host);
    assert.deepEqual(repo.commits, ["m"]);
    host.invalidate();
    await work(host);
    assert.deepEqual(repo.commits, ["m"], "it ran once");
  });
});

describe("a confirmed action the old handler found the list busy for", () => {
  it("waits, and runs once when the job that held the list ends", async () => {
    const host = await mountChangesOver(lend);
    takenBefore = "runLegacy";
    fake.world.shared[CONFIRMED_KEY] = { seq: 1, action: resetSoft };
    host.invalidate();
    await work(host);
    assert.deepEqual(repo.writes, []);
    seam().release(true);
    await work(host);
    assert.deepEqual(repo.writes, [RESET_WRITE]);
    host.invalidate();
    await work(host);
    assert.deepEqual(repo.writes, [RESET_WRITE], "it ran once");
  });
});

describe("a confirmed action and a pick that arrive in one pass", () => {
  it("run one after the other: the pick starts only once the action ended and the list is idle", async () => {
    const host = await mountChangesOver(lend);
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
    assert.deepEqual(repo.writes, [DELETE_WRITE, ["reset", "--soft", "abc1234"]]);
  });
});
