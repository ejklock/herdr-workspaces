import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  claim,
  FREE_LOCK,
  isHeld,
  progressed,
  released,
  type Press,
  type ToggleLock,
} from "../../src/chat/toggle-lock.ts";

const T0 = 1_000_000;

/** The lock as one block goes through it: each call takes the lock the call before gave. */
class Locked {
  now: ToggleLock = FREE_LOCK;
  claim(steps: number, at: number): Press {
    const [next, press] = claim(this.now, steps, at);
    this.now = next;
    return press;
  }
  progress(id: number, at: number): void {
    this.now = progressed(this.now, id, at);
  }
  release(id: number): void {
    this.now = released(this.now, id);
  }
  held(): boolean {
    return isHeld(this.now);
  }
}

/** A lock held by its first claim, made at T0. */
function held(): Locked {
  const lock = new Locked();
  assert.deepEqual(lock.claim(3, T0), { starts: true, id: 1 });
  return lock;
}

describe("the lock a toggle holds", () => {
  it("gives a claim an id when nothing is held", () => {
    assert.deepEqual(new Locked().claim(3, T0), { starts: true, id: 1 });
  });

  it("gives each claim its own id", () => {
    const lock = held();
    lock.release(1);
    assert.deepEqual(lock.claim(3, T0 + 5), { starts: true, id: 2 });
  });

  it("holds the lock for the claim that got an id", () => {
    const lock = new Locked();
    assert.equal(lock.held(), false);
    lock.claim(3, T0);
    assert.equal(lock.held(), true);
  });

  it("refuses a claim 29 999 ms after the holder's start", () => {
    assert.deepEqual(held().claim(3, T0 + 29_999), { starts: false });
  });

  it("overrides a holder idle for 30 000 ms and says how long it was idle", () => {
    assert.deepEqual(held().claim(3, T0 + 30_000), { starts: true, id: 2, overriddenAfter: 30_000 });
  });

  it("overrides a holder idle for 30 001 ms", () => {
    assert.deepEqual(held().claim(3, T0 + 30_001), { starts: true, id: 2, overriddenAfter: 30_001 });
  });

  it("counts the last progress, not the start: refused at 49 999 ms, taken at 50 000 ms", () => {
    const lock = held();
    lock.progress(1, T0 + 20_000);
    assert.deepEqual(lock.claim(3, T0 + 49_999), { starts: false });
    assert.deepEqual(lock.claim(3, T0 + 50_000), { starts: true, id: 2, overriddenAfter: 30_000 });
  });

  it("lets a toggle that keeps reporting progress hold the lock past 30 000 ms from its start", () => {
    const lock = held();
    for (let at = 10_000; at <= 90_000; at += 10_000) {
      lock.progress(1, T0 + at);
      assert.deepEqual(lock.claim(3, T0 + at + 1), { starts: false }, `refused at ${at}`);
    }
  });

  it("ignores progress from an overridden toggle", () => {
    const lock = held();
    assert.deepEqual(lock.claim(3, T0 + 30_000), { starts: true, id: 2, overriddenAfter: 30_000 });
    lock.progress(1, T0 + 40_000);
    assert.deepEqual(lock.claim(3, T0 + 59_999), { starts: false });
    assert.deepEqual(lock.claim(3, T0 + 60_000), { starts: true, id: 3, overriddenAfter: 30_000 });
  });

  it("keeps the new claim when an overridden toggle releases", () => {
    const lock = held();
    lock.claim(3, T0 + 30_000);
    lock.release(1);
    assert.equal(lock.held(), true);
    assert.deepEqual(lock.claim(3, T0 + 30_001), { starts: false });
  });

  it("frees the lock when the holder releases", () => {
    const lock = held();
    lock.release(1);
    assert.equal(lock.held(), false);
    assert.deepEqual(lock.claim(3, T0 + 1), { starts: true, id: 2 });
  });

  it("starts the idle time over at a clock earlier than the last progress", () => {
    const lock = held();
    lock.progress(1, T0 + 10_000);
    const earlier = T0 - 50_000;
    assert.deepEqual(lock.claim(3, earlier), { starts: false });
    assert.deepEqual(lock.claim(3, earlier + 29_999), { starts: false });
    assert.deepEqual(lock.claim(3, earlier + 30_000), { starts: true, id: 2, overriddenAfter: 30_000 });
  });

  it("claims nothing for a decision with no steps when nothing is held", () => {
    const lock = new Locked();
    assert.deepEqual(lock.claim(0, T0), { starts: false });
    assert.equal(lock.held(), false);
  });

  it("claims nothing for a decision with no steps when a holder is long idle", () => {
    const lock = held();
    assert.deepEqual(lock.claim(0, T0 + 60_000), { starts: false });
    assert.deepEqual(lock.claim(3, T0 + 60_001), { starts: true, id: 2, overriddenAfter: 60_001 });
  });

  it("is the same lock after a call that changes nothing, so nothing is drawn for it", () => {
    const { now: lock } = held();
    assert.equal(claim(lock, 0, T0 + 60_000)[0], lock);
    assert.equal(claim(lock, 3, T0 + 5)[0], lock);
    assert.equal(progressed(lock, 9, T0 + 5), lock);
    assert.equal(released(lock, 9), lock);
  });
});
