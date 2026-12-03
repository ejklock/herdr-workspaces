import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { relativeAge } from "../../src/list/age.ts";

const MIN = 60, HOUR = 3600, DAY = 86400;
const COMMITTED = 1_700_000_000;

/** Each case: how long before now the commit was made, and the text git prints for it. */
const CASES: [label: string, seconds: number, text: string][] = [
  ["0 seconds", 0, "0 seconds ago"],
  ["1 second", 1, "1 second ago"],
  ["89 seconds", 89, "89 seconds ago"],
  ["90 seconds", 90, "2 minutes ago"],
  ["89 minutes 29 seconds", 89 * MIN + 29, "89 minutes ago"],
  ["90 minutes", 90 * MIN, "2 hours ago"],
  ["35 hours 59 minutes", 35 * HOUR + 59 * MIN, "2 days ago"],
  ["35 hours 29 minutes", 35 * HOUR + 29 * MIN, "35 hours ago"],
  ["36 hours", 36 * HOUR, "2 days ago"],
  ["1 day", DAY, "24 hours ago"],
  ["13 days", 13 * DAY, "13 days ago"],
  ["14 days", 14 * DAY, "2 weeks ago"],
  ["69 days", 69 * DAY, "10 weeks ago"],
  ["70 days", 70 * DAY, "2 months ago"],
  ["364 days", 364 * DAY, "12 months ago"],
  ["365 days", 365 * DAY, "1 year ago"],
  ["400 days", 400 * DAY, "1 year, 1 month ago"],
  ["4 years 11 months", 1790 * DAY, "4 years, 11 months ago"],
  ["5 years", 1825 * DAY, "5 years ago"],
  ["10 years", 3650 * DAY, "10 years ago"],
  ["10 seconds in the future", -10, "in the future"],
];

describe("relative age", () => {
  for (const [label, seconds, text] of CASES) {
    it(`prints ${text} for ${label}`, () => {
      assert.equal(relativeAge(COMMITTED, COMMITTED + seconds), text);
    });
  }

  describe("against git", () => {
    let repo = "";
    const env = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", GIT_COMMITTER_DATE: `${COMMITTED} +0000`, GIT_AUTHOR_DATE: `${COMMITTED} +0000` };

    before(() => {
      repo = realpathSync(mkdtempSync(join(tmpdir(), "age-")));
      execFileSync("git", ["init", "-q", repo], { env });
      execFileSync("git", ["-C", repo, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "--allow-empty", "-m", "x"], { env });
    });
    after(() => rmSync(repo, { recursive: true, force: true }));

    for (const [label, seconds] of CASES) {
      it(`prints what git prints for ${label}`, () => {
        const now = COMMITTED + seconds;
        const printed = execFileSync("git", ["-C", repo, "log", "-1", "--format=%cr"], { env: { ...env, GIT_TEST_DATE_NOW: String(now) }, encoding: "utf8" }).trim();
        assert.equal(relativeAge(COMMITTED, now), printed);
      });
    }
  });
});
