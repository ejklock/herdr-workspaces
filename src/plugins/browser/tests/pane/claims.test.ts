import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  claimPane,
  claimsEqual,
  focusProof,
  framesOf,
  jobKeyFor,
  parseClaims,
  parseJobRecords,
  parseStamps,
  withEntry,
  withoutEntry,
  reapToken,
  releaseClaim,
  stampDue,
  STAMP_INTERVAL_MS,
  sweepLeftovers,
  tokenOfJobKey,
} from "../../src/pane/claims.ts";
import type { LeftoverPorts, ReapPorts } from "../../src/pane/claims.ts";
import { serializeJob } from "../../src/kernel/process.ts";
import type { Job } from "../../src/kernel/process.ts";

describe("browser pane claims", () => {
  it("takes over the only open pane from a dead copy's claim and evicts that copy", () => {
    const result = claimPane({ open: ["p1"], claims: { p1: "old" }, token: "new" });
    assert.equal(result.paneId, "p1");
    assert.deepEqual(result.claims, { p1: "new" });
    assert.deepEqual(result.evicted, ["old"]);
  });

  it("learns no pane from several claimed panes without proof and leaves the claims alone", () => {
    const claims = { p1: "old1", p2: "old2" };
    const result = claimPane({ open: ["p1", "p2"], claims, token: "new" });
    assert.equal(result.paneId, undefined);
    assert.deepEqual(result.claims, claims);
    assert.deepEqual(result.evicted, []);
  });

  it("takes over exactly the proven pane and leaves other claims untouched", () => {
    const result = claimPane({ open: ["p1", "p2"], claims: { p1: "old1", p2: "old2" }, token: "new", proof: "p2" });
    assert.equal(result.paneId, "p2");
    assert.deepEqual(result.claims, { p1: "old1", p2: "new" });
    assert.deepEqual(result.evicted, ["old2"]);
  });

  it("claims nothing without proof when several panes are open and none is claimed, and claims the proven one", () => {
    assert.equal(claimPane({ open: ["p1", "p2"], claims: {}, token: "new" }).paneId, undefined);
    const proven = claimPane({ open: ["p1", "p2"], claims: {}, token: "new", proof: "p2" });
    assert.equal(proven.paneId, "p2");
    assert.deepEqual(proven.claims, { p2: "new" });
  });

  it("never guesses the free pane when another pane is claimed", () => {
    const result = claimPane({ open: ["p1", "p2"], claims: { p1: "old" }, token: "new" });
    assert.equal(result.paneId, undefined);
    assert.deepEqual(result.claims, { p1: "old" });
  });

  it("ignores a proof naming a pane that is not open", () => {
    const result = claimPane({ open: ["p1", "p2"], claims: {}, token: "new", proof: "gone" });
    assert.equal(result.paneId, undefined);
  });

  it("keeps its own claimed pane without proof and drops it, without evicting the taker, when another token claims it", () => {
    const kept = claimPane({ open: ["p1", "p2"], claims: { p1: "me" }, token: "me", current: "p1" });
    assert.equal(kept.paneId, "p1");
    assert.deepEqual(kept.claims, { p1: "me" });

    const lost = claimPane({ open: ["p1", "p2"], claims: { p1: "taker" }, token: "me", current: "p1" });
    assert.equal(lost.paneId, undefined);
    assert.deepEqual(lost.claims, { p1: "taker" });
    assert.deepEqual(lost.evicted, []);
  });

  it("ignores a focus reading that names another live copy's pane while it still owns its own pane", () => {
    const claims = { p1: "me", p2: "other" };
    const result = claimPane({ open: ["p1", "p2"], claims, token: "me", current: "p1", proof: "p2" });
    assert.equal(result.paneId, "p1");
    assert.deepEqual(result.claims, claims);
    assert.deepEqual(result.evicted, []);
    assert.equal(result.displaced, false);
  });

  it("moves to a proven unclaimed pane even while it owns another one", () => {
    const result = claimPane({ open: ["p1", "p2"], claims: { p1: "me" }, token: "me", current: "p1", proof: "p2" });
    assert.equal(result.paneId, "p2");
    assert.deepEqual(result.claims, { p2: "me" });
    assert.deepEqual(result.evicted, []);
  });

  it("prunes the claim of a closed pane and evicts its token", () => {
    const result = claimPane({ open: ["p2"], claims: { p1: "gone", p2: "live" }, token: "new", proof: "p2" });
    assert.deepEqual(result.claims, { p2: "new" });
    assert.deepEqual([...result.evicted].sort(), ["gone", "live"]);
  });

  it("gives every reloaded copy its own pane from proof over an unchanged claims map", () => {
    const claims = { p1: "old1", p2: "old2" };
    const first = claimPane({ open: ["p1", "p2"], claims, token: "n1", proof: "p1" });
    const second = claimPane({ open: ["p1", "p2"], claims: first.claims, token: "n2", proof: "p2" });
    assert.equal(first.paneId, "p1");
    assert.equal(second.paneId, "p2");
    assert.deepEqual(second.claims, { p1: "n1", p2: "n2" });
    assert.deepEqual([...first.evicted, ...second.evicted], ["old1", "old2"]);
  });

  it("keys the job record by the copy token only", () => {
    assert.equal(jobKeyFor("tok-1"), "browser.job:tok-1");
    assert.notEqual(jobKeyFor("tok-1"), jobKeyFor("tok-2"));
  });

  it("parses untrusted shared claim values safely, compares maps and releases own claims", () => {
    assert.deepEqual(parseClaims(undefined), {});
    assert.deepEqual(parseClaims(["p1"]), {});
    assert.deepEqual(parseClaims({ p1: "tok-1", p2: 42, p3: "", "": "tok-empty" }), { p1: "tok-1" });
    assert.equal(claimsEqual({ p1: "t1", p2: "t2" }, { p2: "t2", p1: "t1" }), true);
    assert.equal(claimsEqual({ p1: "t1" }, { p1: "t2" }), false);
    assert.deepEqual(releaseClaim({ p1: "a", p2: "b" }, "a"), { p2: "b" });
  });
});

describe("reaping a dead copy", () => {
  const job: Job = { pid: 9, profile: "/tmp/herdr-browser-OLD", grouped: true };

  function setup(stop: (job: Job) => Promise<void>) {
    const storage = new Map<string, string>([
      [jobKeyFor("old"), serializeJob(job)],
      [jobKeyFor("new"), "keep"],
    ]);
    const frames = new Set(["old-f1.jpg", "old-f2.jpg", "new-f1.jpg"]);
    const stamps = new Set(["old", "new"]);
    const stopped: Job[] = [];
    const ports: ReapPorts = {
      readJob: (token) => storage.get(jobKeyFor(token)),
      removeJob: (token) => void storage.delete(jobKeyFor(token)),
      removeStamp: (token) => void stamps.delete(token),
      stop: async (target) => {
        stopped.push(target);
        await stop(target);
      },
      removeFrames: async (token) => {
        for (const name of frames) if (name.startsWith(`${token}-`)) frames.delete(name);
      },
    };
    return { storage, frames, stamps, stopped, ports };
  }

  it("stops the dead copy's job and removes only its record and frames", async () => {
    const h = setup(async () => undefined);
    await reapToken("old", h.ports);
    assert.deepEqual(h.stopped, [job]);
    assert.deepEqual([...h.storage.keys()], [jobKeyFor("new")]);
    assert.deepEqual([...h.frames], ["new-f1.jpg"]);
    assert.deepEqual([...h.stamps], ["new"]);
  });

  it("still removes the record and frames when the stop rejects", async () => {
    const h = setup(async () => {
      throw new Error("gone");
    });
    await reapToken("old", h.ports);
    assert.equal(h.storage.has(jobKeyFor("old")), false);
    assert.deepEqual([...h.frames], ["new-f1.jpg"]);
  });

  it("removes frames when the dead copy left no job record", async () => {
    const h = setup(async () => undefined);
    h.storage.delete(jobKeyFor("old"));
    await reapToken("old", h.ports);
    assert.deepEqual(h.stopped, []);
    assert.deepEqual([...h.frames], ["new-f1.jpg"]);
  });
});

describe("focus proof", () => {
  const open = ["p1", "p2"];

  it("names the focused open browser pane after this copy's own focus", () => {
    assert.equal(focusProof(true, { pane: "p2" }, open), "p2");
  });

  it("gives no proof when nothing, a terminal block or a pane that is not an open browser pane is focused", () => {
    assert.equal(focusProof(true, null, open), undefined);
    assert.equal(focusProof(true, undefined, open), undefined);
    assert.equal(focusProof(true, { pane: null }, open), undefined);
    assert.equal(focusProof(true, { pane: "term" }, open), undefined);
  });

  it("gives no proof without a pending focus even when a browser pane is focused", () => {
    assert.equal(focusProof(false, { pane: "p2" }, open), undefined);
  });
});

describe("a copy that lost its pane", () => {
  const lost = { open: ["p1"], claims: { p1: "B" }, token: "A", current: "p1" };

  it("drops the pane without evicting the taker and never takes the single pane back without proof", () => {
    const first = claimPane(lost);
    assert.equal(first.paneId, undefined);
    assert.equal(first.displaced, true);
    assert.deepEqual(first.evicted, []);
    let displaced: boolean = first.displaced;
    for (let call = 0; call < 5; call++) {
      const next = claimPane({ open: ["p1"], claims: { p1: "B" }, token: "A", displaced });
      assert.equal(next.paneId, undefined);
      assert.deepEqual(next.claims, { p1: "B" });
      assert.deepEqual(next.evicted, []);
      displaced = next.displaced;
    }
  });

  it("takes the pane from a later real proof and evicts the taker", () => {
    const result = claimPane({ open: ["p1"], claims: { p1: "B" }, token: "A", displaced: true, proof: "p1" });
    assert.equal(result.paneId, "p1");
    assert.deepEqual(result.claims, { p1: "A" });
    assert.deepEqual(result.evicted, ["B"]);
    assert.equal(result.displaced, false);
  });

  it("still takes the only open pane when it was never displaced", () => {
    const result = claimPane({ open: ["p1"], claims: {}, token: "A" });
    assert.equal(result.paneId, "p1");
    assert.equal(result.displaced, false);
  });
});

describe("a pane held by a copy that is still alive", () => {
  const NOW = 1_000_000;
  const open = { open: ["p1"], claims: { p1: "holder" }, token: "newcomer" };

  it("takes nothing and evicts nothing while the holder's stamp is younger than 15 s", () => {
    const result = claimPane({ ...open, now: NOW, stamps: { holder: NOW - 14_999 } });
    assert.equal(result.paneId, undefined);
    assert.deepEqual(result.claims, { p1: "holder" });
    assert.deepEqual(result.evicted, []);
  });

  it("takes the pane and evicts the holder once its stamp is 15 s old", () => {
    const result = claimPane({ ...open, now: NOW, stamps: { holder: NOW - 15_000 } });
    assert.equal(result.paneId, "p1");
    assert.deepEqual(result.claims, { p1: "newcomer" });
    assert.deepEqual(result.evicted, ["holder"]);
  });

  it("takes the pane from a holder whose stamp is older than 15 s", () => {
    const result = claimPane({ ...open, now: NOW, stamps: { holder: NOW - 15_001 } });
    assert.equal(result.paneId, "p1");
    assert.deepEqual(result.evicted, ["holder"]);
  });

  it("counts a stamp more than 15 s in the future as dead and one less than 15 s in the future as alive", () => {
    const dead = claimPane({ ...open, now: NOW, stamps: { holder: NOW + 15_001 } });
    assert.equal(dead.paneId, "p1");
    assert.deepEqual(dead.evicted, ["holder"]);
    const alive = claimPane({ ...open, now: NOW, stamps: { holder: NOW + 14_999 } });
    assert.equal(alive.paneId, undefined);
    assert.deepEqual(alive.evicted, []);
  });

  it("takes the pane from a holder that has no stamp, and ignores another token's stamp", () => {
    const result = claimPane({ ...open, now: NOW, stamps: { someoneElse: NOW } });
    assert.equal(result.paneId, "p1");
    assert.deepEqual(result.evicted, ["holder"]);
  });

  it("still takes a live holder's pane from a focus proof", () => {
    const result = claimPane({ ...open, now: NOW, stamps: { holder: NOW }, proof: "p1" });
    assert.equal(result.paneId, "p1");
    assert.deepEqual(result.claims, { p1: "newcomer" });
    assert.deepEqual(result.evicted, ["holder"]);
  });

  it("does not mark a copy displaced for a pane it never owned", () => {
    const result = claimPane({ ...open, now: NOW, stamps: { holder: NOW } });
    assert.equal(result.displaced, false);
  });
});

describe("the shared per-token maps", () => {
  it("keeps only well-formed liveness stamps and counts a malformed entry as no stamp", () => {
    assert.deepEqual(parseStamps(undefined), {});
    assert.deepEqual(parseStamps(["a"]), {});
    assert.deepEqual(
      parseStamps({ a: 1_000, b: "1000", c: -5, d: 0, e: 1.5, f: null, g: Number.NaN, "": 7, h: 2_000 }),
      { a: 1_000, h: 2_000 },
    );
  });

  it("keeps only non-empty job records under a non-empty token", () => {
    assert.deepEqual(parseJobRecords(null), {});
    assert.deepEqual(parseJobRecords({ a: '{"pid":1}', b: "", c: 5, "": "x" }), { a: '{"pid":1}' });
  });

  it("sets and removes only the given token's entry and never changes the map it was given", () => {
    const stamps = { a: 1, b: 2 };
    assert.deepEqual(withEntry(stamps, "a", 9), { a: 9, b: 2 });
    assert.deepEqual(withEntry(stamps, "c", 3), { a: 1, b: 2, c: 3 });
    assert.deepEqual(withoutEntry(stamps, "a"), { b: 2 });
    assert.deepEqual(withoutEntry(stamps, "zzz"), stamps);
    assert.deepEqual(stamps, { a: 1, b: 2 });
  });
});

describe("frame names of one copy", () => {
  it("keeps only the frames named <token>-f<n>.jpg", () => {
    const entries = ["a-f1.jpg", "ab-f1.jpg", "a-f2.jpg", "xa-f1.jpg", "a-.jpg", "a-f1.jpg.tmp"];
    assert.deepEqual(framesOf(entries, "a"), ["a-f1.jpg", "a-f2.jpg"]);
  });

  it("reads the token of a job record key", () => {
    assert.equal(tokenOfJobKey(jobKeyFor("t-1")), "t-1");
    assert.equal(tokenOfJobKey("browser.job:"), undefined);
    assert.equal(tokenOfJobKey("other"), undefined);
  });
});

describe("when a copy stamps its liveness", () => {
  it("never stamps while it holds no pane, at any sync", () => {
    for (let now = 1_000; now < 1_000 + 3 * STAMP_INTERVAL_MS; now += 250) {
      assert.equal(stampDue({ holdsPane: false, now, lastStampAt: undefined }), false);
      assert.equal(stampDue({ holdsPane: false, now, lastStampAt: now - 2 * STAMP_INTERVAL_MS }), false);
    }
  });

  it("stamps once right after it takes a pane, before it has any stamp", () => {
    assert.equal(stampDue({ holdsPane: true, now: 1_000, lastStampAt: undefined }), true);
  });

  it("stamps a held pane at most every 5 s", () => {
    assert.equal(STAMP_INTERVAL_MS, 5_000);
    const last = 10_000;
    assert.equal(stampDue({ holdsPane: true, now: last, lastStampAt: last }), false);
    assert.equal(stampDue({ holdsPane: true, now: last + 4_999, lastStampAt: last }), false);
    assert.equal(stampDue({ holdsPane: true, now: last + 5_000, lastStampAt: last }), true);
  });

  it("writes one stamp per interval across a run of syncs every 500 ms", () => {
    let last: number | undefined;
    let writes = 0;
    for (let now = 1_000; now <= 1_000 + 20_000; now += 500) {
      if (!stampDue({ holdsPane: true, now, lastStampAt: last })) continue;
      last = now;
      writes += 1;
    }
    assert.equal(writes, 5);
  });
});

describe("sweeping what copies with no live browser left", () => {
  function setup(alive: (token: string) => boolean, claimed: readonly string[] = []) {
    const frames = new Set(["own-f1.jpg", "live-f1.jpg", "dead1-f1.jpg", "dead1-f2.jpg", "dead2-f1.jpg"]);
    const jobs = new Set(["own", "live", "dead1"]);
    const stamps = new Set(["own", "live", "dead1", "dead2"]);
    const ports: LeftoverPorts = {
      listFrames: async () => [...frames],
      jobTokens: () => [...jobs],
      stampTokens: () => [...stamps],
      claimedTokens: () => [...claimed],
      alive: async (token) => alive(token),
      removeJob: (token) => void jobs.delete(token),
      removeStamp: (token) => void stamps.delete(token),
      removeFrames: async (token) => {
        for (const name of framesOf([...frames], token)) frames.delete(name);
      },
    };
    return { frames, jobs, stamps, ports };
  }

  it("removes frames and records of dead tokens and never touches its own or a live copy's", async () => {
    const h = setup((token) => token === "live");
    await sweepLeftovers("own", h.ports);
    assert.deepEqual([...h.frames].sort(), ["live-f1.jpg", "own-f1.jpg"]);
    assert.deepEqual([...h.jobs].sort(), ["live", "own"]);
    assert.deepEqual([...h.stamps].sort(), ["live", "own"]);
  });

  it("drops the stamp of a token with no claim, no job record and no frames, and keeps the stamp of a claim holder", async () => {
    const h = setup((token) => token === "live", ["holder"]);
    h.stamps.add("ghost");
    h.stamps.add("holder");
    await sweepLeftovers("own", h.ports);
    assert.deepEqual([...h.stamps].sort(), ["holder", "live", "own"]);
  });

  it("drops no stamp when the claims cannot be read", async () => {
    const h = setup((token) => token === "live");
    h.stamps.add("ghost");
    await sweepLeftovers("own", {
      ...h.ports,
      claimedTokens: () => {
        throw new Error("claims unreadable");
      },
    });
    assert.equal(h.stamps.has("ghost"), true);
  });

  it("keeps the frames, job record and stamp of a claim holder whose browser is not alive, so no other copy takes its pane without proof", async () => {
    const h = setup(() => false, ["dead1"]);
    await sweepLeftovers("own", h.ports);
    assert.deepEqual(framesOf([...h.frames], "dead1"), ["dead1-f1.jpg", "dead1-f2.jpg"]);
    assert.equal(h.jobs.has("dead1"), true);
    assert.equal(h.stamps.has("dead1"), true);
    assert.equal(h.frames.has("dead2-f1.jpg"), false);
    assert.equal(h.stamps.has("dead2"), false);
    const taken = claimPane({
      open: ["p1"],
      claims: { p1: "dead1" },
      token: "newcomer",
      stamps: Object.fromEntries([...h.stamps].map((token) => [token, 1_000_000])),
      now: 1_000_000,
    });
    assert.equal(taken.paneId, undefined);
    assert.deepEqual(taken.claims, { p1: "dead1" });
    assert.deepEqual(taken.evicted, []);
  });

  it("keeps the frames, job record and stamp of a token another copy claims while its browser is being probed", async () => {
    const frames = new Set(["dead1-f1.jpg", "dead1-f2.jpg"]);
    const jobs = new Set(["dead1"]);
    const stamps = new Set(["dead1"]);
    let claimReads = 0;
    await sweepLeftovers("own", {
      listFrames: async () => [...frames],
      jobTokens: () => [...jobs],
      stampTokens: () => [...stamps],
      claimedTokens: () => (++claimReads === 1 ? [] : ["dead1"]),
      alive: async () => false,
      removeJob: (token) => void jobs.delete(token),
      removeStamp: (token) => void stamps.delete(token),
      removeFrames: async (token) => {
        for (const name of framesOf([...frames], token)) frames.delete(name);
      },
    });
    assert.deepEqual([...frames].sort(), ["dead1-f1.jpg", "dead1-f2.jpg"]);
    assert.deepEqual([...jobs], ["dead1"]);
    assert.deepEqual([...stamps], ["dead1"]);
  });

  it("keeps everything of a claim holder whose browser is alive", async () => {
    const h = setup((token) => token === "live" || token === "dead1", ["dead1"]);
    await sweepLeftovers("own", h.ports);
    assert.deepEqual(framesOf([...h.frames], "dead1"), ["dead1-f1.jpg", "dead1-f2.jpg"]);
    assert.equal(h.jobs.has("dead1"), true);
    assert.equal(h.stamps.has("dead1"), true);
  });

  it("removes nothing, by either pass, when the claims cannot be read", async () => {
    const h = setup(() => false);
    h.stamps.add("ghost");
    await sweepLeftovers("own", {
      ...h.ports,
      claimedTokens: () => {
        throw new Error("claims unreadable");
      },
    });
    assert.deepEqual([...h.frames].sort(), [
      "dead1-f1.jpg",
      "dead1-f2.jpg",
      "dead2-f1.jpg",
      "live-f1.jpg",
      "own-f1.jpg",
    ]);
    assert.deepEqual([...h.jobs].sort(), ["dead1", "live", "own"]);
    assert.deepEqual([...h.stamps].sort(), ["dead1", "dead2", "ghost", "live", "own"]);
  });

  it("drops no stamp when the job records cannot be read", async () => {
    const h = setup(() => false);
    h.frames.clear();
    h.stamps.add("ghost");
    await sweepLeftovers("own", {
      ...h.ports,
      jobTokens: () => {
        throw new Error("records unreadable");
      },
    });
    assert.deepEqual([...h.stamps].sort(), ["dead1", "dead2", "ghost", "live", "own"]);
  });

  it("keeps the stamp of a token that has a job record while its browser is alive", async () => {
    const h = setup((token) => token === "recorded");
    h.stamps.add("recorded");
    h.jobs.add("recorded");
    await sweepLeftovers("own", h.ports);
    assert.equal(h.stamps.has("recorded"), true);
    assert.equal(h.jobs.has("recorded"), true);
  });

  it("leaves the files of a token whose liveness check throws and still cleans the others", async () => {
    const h = setup((token) => {
      if (token === "dead1") throw new Error("probe failed");
      return token === "live";
    });
    await sweepLeftovers("own", h.ports);
    assert.deepEqual([...h.frames].sort(), ["dead1-f1.jpg", "dead1-f2.jpg", "live-f1.jpg", "own-f1.jpg"]);
    assert.deepEqual([...h.jobs].sort(), ["dead1", "live", "own"]);
  });
});
