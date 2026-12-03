import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { claimPane, claimsEqual, focusProof, framesOf, jobKeyFor, parseClaims, reapToken, releaseClaim, sweepLeftovers, tokenOfJobKey } from "../../src/pane/claims.ts";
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
    const stopped: Job[] = [];
    const ports: ReapPorts = {
      readJob: (token) => storage.get(jobKeyFor(token)),
      removeJob: (token) => void storage.delete(jobKeyFor(token)),
      stop: async (target) => {
        stopped.push(target);
        await stop(target);
      },
      removeFrames: async (token) => {
        for (const name of [...frames]) if (name.startsWith(`${token}-`)) frames.delete(name);
      },
    };
    return { storage, frames, stopped, ports };
  }

  it("stops the dead copy's job and removes only its record and frames", async () => {
    const h = setup(async () => undefined);
    await reapToken("old", h.ports);
    assert.deepEqual(h.stopped, [job]);
    assert.deepEqual([...h.storage.keys()], [jobKeyFor("new")]);
    assert.deepEqual([...h.frames], ["new-f1.jpg"]);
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

describe("sweeping what copies with no live browser left", () => {
  function setup(alive: (token: string) => boolean) {
    const frames = new Set(["own-f1.jpg", "live-f1.jpg", "dead1-f1.jpg", "dead1-f2.jpg", "dead2-f1.jpg"]);
    const jobs = new Set(["own", "live", "dead1"]);
    const ports: LeftoverPorts = {
      listFrames: async () => [...frames],
      jobTokens: () => [...jobs],
      alive: async (token) => alive(token),
      removeJob: (token) => void jobs.delete(token),
      removeFrames: async (token) => {
        for (const name of framesOf([...frames], token)) frames.delete(name);
      },
    };
    return { frames, jobs, ports };
  }

  it("removes frames and records of dead tokens and never touches its own or a live copy's", async () => {
    const h = setup((token) => token === "live");
    await sweepLeftovers("own", h.ports);
    assert.deepEqual([...h.frames].sort(), ["live-f1.jpg", "own-f1.jpg"]);
    assert.deepEqual([...h.jobs].sort(), ["live", "own"]);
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
