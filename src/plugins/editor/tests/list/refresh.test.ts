import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { coalesce, readsLogs, refsFingerprint, type Known } from "../../src/list/refresh.ts";

/** A fake clock: `schedule` queues a timer, `advance` moves time and fires the timers that fall due in order, each with the context the timer gives its handler. */
function clock() {
  let now = 0;
  const timers: { at: number; fire: (cx: string) => void }[] = [];
  const schedule = (ms: number, fire: (cx: string) => void): void => {
    timers.push({ at: now + ms, fire });
  };
  const advance = (ms: number): void => {
    const end = now + ms;
    for (;;) {
      const due = timers.filter((t) => t.at <= end).sort((a, b) => a.at - b.at)[0];
      if (!due) break;
      timers.splice(timers.indexOf(due), 1);
      now = due.at;
      due.fire("timer");
    }
    now = end;
  };
  return { schedule, advance, at: () => now };
}

describe("coalesce", () => {
  function setup() {
    const time = clock();
    const ran: number[] = [];
    const poke = coalesce(time.schedule, () => ran.push(time.at()), 200);
    return { time, ran, poke };
  }

  it("runs once, 200 ms after a single poke", () => {
    const { time, ran, poke } = setup();
    poke();
    time.advance(199);
    assert.deepEqual(ran, []);
    time.advance(1);
    assert.deepEqual(ran, [200]);
  });

  it("runs once, 200 ms after the fifth of five pokes 50 ms apart", () => {
    const { time, ran, poke } = setup();
    for (let i = 0; i < 5; i++) {
      poke();
      if (i < 4) time.advance(50);
    }
    time.advance(500);
    assert.deepEqual(ran, [400]);
  });

  it("runs twice for pokes 250 ms apart", () => {
    const { time, ran, poke } = setup();
    poke();
    time.advance(250);
    poke();
    time.advance(250);
    assert.deepEqual(ran, [200, 450]);
  });

  it("opens a new window for a poke made after the run came due", () => {
    const { time, ran, poke } = setup();
    poke();
    time.advance(200);
    poke();
    time.advance(199);
    assert.deepEqual(ran, [200]);
    time.advance(1);
    assert.deepEqual(ran, [200, 400]);
  });

  it("runs with the context the timer gives its handler", () => {
    const time = clock();
    const given: string[] = [];
    const poke = coalesce(time.schedule, (cx) => given.push(cx), 200);
    poke();
    time.advance(200);
    assert.deepEqual(given, ["timer"]);
  });

  it("never runs inside the poke", () => {
    const { ran, poke } = setup();
    poke();
    assert.deepEqual(ran, []);
  });
});

describe("refs fingerprint", () => {
  const base = ["abc", "refs", "objects", "stashes"] as const;

  it("is equal for equal inputs", () => {
    assert.equal(refsFingerprint(...base), refsFingerprint(...base));
  });

  it("differs when any one of head, refs, objects or stashes changes", () => {
    const seen = new Set([refsFingerprint(...base)]);
    for (let i = 0; i < 4; i++) {
      const changed = [...base] as [string, string, string, string];
      changed[i] += "x";
      seen.add(refsFingerprint(...changed));
    }
    assert.equal(seen.size, 5);
  });

  it("differs when text moves between fields", () => {
    assert.notEqual(refsFingerprint("a", "bc", "", ""), refsFingerprint("ab", "c", "", ""));
  });
});

describe("reads logs", () => {
  const known: Known = { fingerprint: "f", context: "/repo", graphPages: 1, commitPages: 0 };

  it("is true without a previous read", () => {
    assert.equal(readsLogs(undefined, known), true);
  });

  it("is false for the same fingerprint, context and pages", () => {
    assert.equal(readsLogs(known, { ...known }), false);
  });

  it("is true for another context", () => {
    assert.equal(readsLogs(known, { ...known, context: "/other" }), true);
  });

  it("is true when the graph pages grow", () => {
    assert.equal(readsLogs(known, { ...known, graphPages: 2 }), true);
  });

  it("is true when the commits section is unfolded", () => {
    assert.equal(readsLogs(known, { ...known, commitPages: 1 }), true);
  });

  it("is true for another fingerprint", () => {
    assert.equal(readsLogs(known, { ...known, fingerprint: "g" }), true);
  });
});
