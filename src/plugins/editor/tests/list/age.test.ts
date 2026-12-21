import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { commitDate, commitTooltip, relativeAge, shortAge, subjectParts } from "../../src/list/age.ts";

const MIN = 60,
  HOUR = 3600,
  DAY = 86400;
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
    const env = {
      ...process.env,
      GIT_CONFIG_GLOBAL: "/dev/null",
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_COMMITTER_DATE: `${COMMITTED} +0000`,
      GIT_AUTHOR_DATE: `${COMMITTED} +0000`,
    };

    before(() => {
      repo = realpathSync(mkdtempSync(join(tmpdir(), "age-")));
      execFileSync("git", ["init", "-q", repo], { env });
      execFileSync(
        "git",
        ["-C", repo, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "--allow-empty", "-m", "x"],
        { env },
      );
    });
    after(() => rmSync(repo, { recursive: true, force: true }));

    for (const [label, seconds] of CASES) {
      it(`prints what git prints for ${label}`, () => {
        const now = COMMITTED + seconds;
        const printed = execFileSync("git", ["-C", repo, "log", "-1", "--format=%cr"], {
          env: { ...env, GIT_TEST_DATE_NOW: String(now) },
          encoding: "utf8",
        }).trim();
        assert.equal(relativeAge(COMMITTED, now), printed);
      });
    }
  });
});

describe("short age", () => {
  const NOW = COMMITTED;
  /** Each case: how long before now the commit was made, and the short text of its row. */
  const SHORT: [label: string, seconds: number, text: string][] = [
    ["0 seconds", 0, "0m"],
    ["59 seconds", 59, "0m"],
    ["60 seconds", 60, "1m"],
    ["56 minutes", 56 * MIN, "56m"],
    ["59 minutes 59 seconds", 59 * MIN + 59, "59m"],
    ["60 minutes", 60 * MIN, "1h"],
    ["2 hours", 2 * HOUR, "2h"],
    ["23 hours 59 minutes", 23 * HOUR + 59 * MIN, "23h"],
    ["24 hours", 24 * HOUR, "1d"],
    ["3 days", 3 * DAY, "3d"],
    ["6 days 23 hours", 6 * DAY + 23 * HOUR, "6d"],
    ["7 days", 7 * DAY, "1w"],
    ["35 days", 35 * DAY, "5w"],
    ["4 weeks", 28 * DAY, "4w"],
    ["364 days", 364 * DAY, "52w"],
    ["365 days", 365 * DAY, "1y"],
    ["729 days", 729 * DAY, "1y"],
    ["730 days", 730 * DAY, "2y"],
    ["10 seconds in the future", -10, "0m"],
    ["3 days in the future", -3 * DAY, "0m"],
  ];

  for (const [label, seconds, text] of SHORT) {
    it(`prints ${text} for ${label}`, () => {
      assert.equal(shortAge(NOW - seconds, NOW), text);
    });
  }
});

describe("the type prefix of a commit subject", () => {
  const CASES: [subject: string, prefix: string, rest: string][] = [
    ["feat: x", "feat:", " x"],
    ["fix(list): x", "fix(list):", " x"],
    ["feat!: x", "feat!:", " x"],
    ["refactor(kernel)!: drop it", "refactor(kernel)!:", " drop it"],
    ["docs:no space", "docs:", "no space"],
    ["Merge pull request #5", "", "Merge pull request #5"],
    ["Merge branch 'a: b'", "", "Merge branch 'a: b'"],
    ["Feat: capital", "", "Feat: capital"],
    ["a long sentence: with a colon", "", "a long sentence: with a colon"],
    ["fix(: broken scope", "", "fix(: broken scope"],
    ["", "", ""],
  ];

  for (const [subject, prefix, rest] of CASES) {
    it(`splits "${subject}" into "${prefix}" and "${rest}"`, () => {
      assert.deepEqual(subjectParts(subject), { prefix, rest });
    });
  }
});

describe("the full date of a commit", () => {
  it("prints the date and the minute in UTC", () => {
    assert.equal(commitDate(1_700_000_000), "2023-11-14 22:13 UTC");
    assert.equal(commitDate(0), "1970-01-01 00:00 UTC");
  });
});

describe("a commit row's tooltip", () => {
  const who = { author: "Ada Lovelace", time: COMMITTED };
  const byline = `Ada Lovelace · ${commitDate(COMMITTED)}`;
  const linesOf = (subject: string): string[] => commitTooltip({ subject, ...who }).split("\n");

  it("wraps a 120-character subject at word boundaries into lines of at most 36 characters, then the author and date", () => {
    const subject = Array.from({ length: 15 }, (_, i) => `word${i % 10}xyz`.padEnd(7, "_"))
      .join(" ")
      .padEnd(120, "!")
      .slice(0, 120);
    assert.equal(subject.length, 120);
    const lines = linesOf(subject);
    const wrapped = lines.slice(0, -1);
    assert.ok(wrapped.length >= 4);
    for (const line of wrapped) assert.ok(line.length <= 36, `${line.length}: ${line}`);
    assert.equal(wrapped.join(" "), subject);
    assert.equal(lines.at(-1), byline);
  });

  it("fills each line with as many whole words as fit in 36 characters", () => {
    const lines = linesOf("aaaa bbbb cccc dddd eeee ffff gggg hhhh iiii jjjj");
    assert.deepEqual(lines, ["aaaa bbbb cccc dddd eeee ffff gggg", "hhhh iiii jjjj", byline]);
  });

  it("cuts a 50-character word at 36 characters and carries the rest to the next line", () => {
    assert.deepEqual(linesOf("x".repeat(50)), ["x".repeat(36), "x".repeat(14), byline]);
    assert.deepEqual(linesOf(`fix ${"y".repeat(50)} end`), ["fix", "y".repeat(36), `${"y".repeat(14)} end`, byline]);
  });

  it("keeps a short subject on one line above the author and date", () => {
    assert.equal(commitTooltip({ subject: "fix: a bug", ...who }), `fix: a bug\n${byline}`);
  });

  it("keeps a subject of exactly 36 characters on one line", () => {
    assert.deepEqual(linesOf("a".repeat(36)), ["a".repeat(36), byline]);
  });

  it("cuts a word of 37 characters at 36", () => {
    assert.deepEqual(linesOf("a".repeat(37)), ["a".repeat(36), "a", byline]);
  });

  it("counts an emoji as one character, so a word of 21 characters stays whole and splits no surrogate pair", () => {
    const word = "a" + "😀".repeat(20);
    assert.deepEqual(linesOf(word), [word, byline]);
    assert.equal(word.length, 41);
  });

  it("cuts a word of emoji after 36 characters, never inside a surrogate pair", () => {
    const lines = linesOf("a" + "😀".repeat(40));
    assert.deepEqual(lines, ["a" + "😀".repeat(35), "😀".repeat(5), byline]);
    for (const line of lines)
      assert.doesNotMatch(line, /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/);
  });

  it("fits words on a line by their length in characters", () => {
    const wide = "😀".repeat(17);
    assert.deepEqual(linesOf(`${wide} ${wide}`), [`${wide} ${wide}`, byline]);
  });
});
