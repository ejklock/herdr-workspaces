import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { historyArgs, incomingArgs, moreNotShown, outgoingArgs, parseCommits } from "../../src/list/commits.ts";

describe("commits not shown", () => {
  it("names how many commits of a group are past the listed rows", () => {
    assert.equal(moreNotShown(120, 50), "70 more not shown");
    assert.equal(moreNotShown(51, 50), "1 more not shown");
  });
  it("says nothing when every commit is listed or the count is not above the rows", () => {
    assert.equal(moreNotShown(50, 50), undefined);
    assert.equal(moreNotShown(3, 3), undefined);
    assert.equal(moreNotShown(2, 5), undefined);
    assert.equal(moreNotShown(0, 0), undefined);
  });
});

const record = (...fields: string[]): string => `${fields.join("\x1f")}\0`;
const SHA = (n: number): string => n.toString(16).padStart(40, "0");
const window = (args: string[]): string[] => args.slice(args.indexOf("-n"), args.indexOf("-n") + 2);

describe("branch commits parsing", () => {
  it("reads NUL-separated records of five fields into objects in order", () => {
    const text = record(SHA(1), "aaaaaaa", "first", "Ann", "2 days ago") + record(SHA(2), "bbbbbbb", "second", "Bob", "3 hours ago");
    assert.deepEqual(parseCommits(text), [
      { sha: SHA(1), short: "aaaaaaa", subject: "first", author: "Ann", age: "2 days ago" },
      { sha: SHA(2), short: "bbbbbbb", subject: "second", author: "Bob", age: "3 hours ago" },
    ]);
  });

  it("keeps a subject with tabs or pipes whole", () => {
    const [commit] = parseCommits(record(SHA(1), "aaaaaaa", "fix\ta | b|c", "Ann", "now"));
    assert.equal(commit?.subject, "fix\ta | b|c");
  });

  it("returns nothing for an empty text", () => {
    assert.deepEqual(parseCommits(""), []);
  });

  it("adds nothing for the trailing NUL", () => {
    assert.equal(parseCommits(record(SHA(1), "aaaaaaa", "s", "Ann", "now")).length, 1);
  });

  it("skips a record with fewer than five fields", () => {
    const text = record(SHA(1), "aaaaaaa", "s", "Ann") + record(SHA(2), "bbbbbbb", "t", "Bob", "now");
    assert.deepEqual(parseCommits(text).map(c => c.sha), [SHA(2)]);
  });
});

describe("branch commits arguments", () => {
  it("asks the history for 50 per page, ending in HEAD and the path separator", () => {
    assert.deepEqual(window(historyArgs(1)), ["-n", "50"]);
    assert.deepEqual(window(historyArgs(3)), ["-n", "150"]);
    for (const pages of [1, 3]) assert.deepEqual(historyArgs(pages).slice(-2), ["HEAD", "--"]);
  });

  it("reads Outgoing and Incoming as upstream ranges limited to 50 commits", () => {
    const out = outgoingArgs(), inc = incomingArgs();
    assert.deepEqual([out.slice(-2), inc.slice(-2)], [["@{upstream}..HEAD", "--"], ["HEAD..@{upstream}", "--"]]);
    assert.deepEqual([window(out), window(inc)], [["-n", "50"], ["-n", "50"]]);
  });
});
