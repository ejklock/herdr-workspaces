import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { pressOutcome, type Press } from "../../src/chat/toggle-press.ts";

const NOW = 1_000_000;

describe("whether a press may start a toggle", () => {
  const cases: { title: string; steps: number; runningSince: number | undefined; expected: Press }[] = [
    { title: "starts when no toggle runs", steps: 3, runningSince: undefined, expected: { starts: true } },
    {
      title: "is ignored while a toggle has run 29 999 ms",
      steps: 3,
      runningSince: NOW - 29_999,
      expected: { starts: false },
    },
    {
      title: "starts and overrides a toggle that has run 30 000 ms",
      steps: 3,
      runningSince: NOW - 30_000,
      expected: { starts: true, overriddenAfter: 30_000 },
    },
    {
      title: "starts and overrides a toggle that has run 30 001 ms",
      steps: 3,
      runningSince: NOW - 30_001,
      expected: { starts: true, overriddenAfter: 30_001 },
    },
    {
      title: "is ignored when the clock went backwards since the running toggle started",
      steps: 3,
      runningSince: NOW + 1,
      expected: { starts: false },
    },
    {
      title: "is ignored when the clock went backwards by more than the limit",
      steps: 3,
      runningSince: NOW + 60_000,
      expected: { starts: false },
    },
    {
      title: "starts nothing when the decision has no steps and no toggle runs",
      steps: 0,
      runningSince: undefined,
      expected: { starts: false },
    },
    {
      title: "starts nothing when the decision has no steps and an old toggle runs",
      steps: 0,
      runningSince: NOW - 60_000,
      expected: { starts: false },
    },
  ];
  for (const { title, steps, runningSince, expected } of cases) {
    it(title, () => {
      assert.deepEqual(pressOutcome({ steps, runningSince, now: NOW }), expected);
    });
  }
});
