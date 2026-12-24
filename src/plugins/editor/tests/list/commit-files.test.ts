import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  commitHeading,
  commitInfoArgs,
  diffTreeArgs,
  isCommitId,
  parseCommitFiles,
  parseCommitInfo,
} from "../../src/list/commit-files.ts";

const A = "a".repeat(40),
  B = "b".repeat(40),
  C = "c".repeat(40);

describe("the commit id check", () => {
  it("accepts 7 and 64 hex characters in either case", () => {
    assert.equal(isCommitId("abcdef0"), true);
    assert.equal(isCommitId("0".repeat(64)), true);
    assert.equal(isCommitId("ABCDEF0123"), true);
  });

  it("refuses 6 characters, 65 characters, a non-hex character, a leading dash, an empty text and a non-string", () => {
    for (const value of [
      "abcdef",
      "a".repeat(65),
      "abcdefg",
      "-abcdef0",
      "--output=x",
      "",
      " abcdef0",
      "abcdef0\n",
      undefined,
      7,
      null,
    ])
      assert.equal(isCommitId(value), false, String(value));
  });
});

describe("the commit info and diff-tree arguments", () => {
  it("reads the full id, the parents and the subject of a commit", () => {
    assert.deepEqual(commitInfoArgs(A), ["log", "-n", "1", "--no-show-signature", "--format=%H%n%P%n%s", A]);
  });

  it("gives no arguments for an id that could be read as an option", () => {
    assert.equal(commitInfoArgs("-abcdef0"), undefined);
    assert.equal(commitInfoArgs("abc"), undefined);
  });

  it("compares an ordinary commit and a merge with the first parent", () => {
    assert.deepEqual(diffTreeArgs(A, B), ["diff-tree", "-r", "-z", "--name-status", "-M", "--no-commit-id", B, A]);
  });

  it("compares the root commit with nothing through --root", () => {
    assert.deepEqual(diffTreeArgs(A, undefined), [
      "diff-tree",
      "-r",
      "-z",
      "--name-status",
      "-M",
      "--no-commit-id",
      "--root",
      A,
    ]);
  });
});

describe("parsing the commit info", () => {
  it("reads one parent, no parent and two parents", () => {
    assert.deepEqual(parseCommitInfo(`${A}\n${B}\nfeat: x\n`), { id: A, parents: [B], subject: "feat: x" });
    assert.deepEqual(parseCommitInfo(`${A}\n\nroot\n`), { id: A, parents: [], subject: "root" });
    assert.deepEqual(parseCommitInfo(`${A}\n${B} ${C}\nMerge\n`), { id: A, parents: [B, C], subject: "Merge" });
  });

  it("keeps an empty subject and refuses output that is not ids", () => {
    assert.deepEqual(parseCommitInfo(`${A}\n${B}\n\n`), { id: A, parents: [B], subject: "" });
    assert.equal(parseCommitInfo("gpg: Signature made\n"), undefined);
    assert.equal(parseCommitInfo(`${A}\nnot-an-id\nx\n`), undefined);
    assert.equal(parseCommitInfo(""), undefined);
  });
});

describe("parsing the changed files", () => {
  it("reads added, modified and deleted files with a path that holds spaces", () => {
    const out = "A\0new file.txt\0M\0src/a.ts\0D\0gone.txt\0T\0link\0";
    assert.deepEqual(parseCommitFiles(out), {
      files: [
        { status: "A", path: "new file.txt" },
        { status: "M", path: "src/a.ts" },
        { status: "D", path: "gone.txt" },
        { status: "T", path: "link" },
      ],
      total: 4,
    });
  });

  it("reads a rename with its old path and a copy the same way", () => {
    assert.deepEqual(parseCommitFiles("R100\0old.txt\0new.txt\0C75\0a\0b\0M\0z\0"), {
      files: [
        { status: "R", path: "new.txt", oldPath: "old.txt" },
        { status: "C", path: "b", oldPath: "a" },
        { status: "M", path: "z" },
      ],
      total: 3,
    });
  });

  it("keeps quotes and tabs in a path as they are", () => {
    assert.deepEqual(
      parseCommitFiles('M\0say "hi".txt\0A\0tab\there\0').files.map((f) => f.path),
      ['say "hi".txt', "tab\there"],
    );
  });

  it("reads no files from empty output and drops a truncated last record", () => {
    assert.deepEqual(parseCommitFiles(""), { files: [], total: 0 });
    assert.deepEqual(parseCommitFiles("M\0a\0R100\0old\0"), { files: [{ status: "M", path: "a" }], total: 1 });
  });

  it("lists the first 1,000 of 1,001 files and keeps the total", () => {
    const out = Array.from({ length: 1001 }, (_, i) => `A\0f${i}\0`).join("");
    const parsed = parseCommitFiles(out);
    assert.equal(parsed.files.length, 1000);
    assert.equal(parsed.files.at(-1)?.path, "f999");
    assert.equal(parsed.total, 1001);
  });

  it("lists all 1,000 of 1,000 files", () => {
    const parsed = parseCommitFiles(Array.from({ length: 1000 }, (_, i) => `A\0f${i}\0`).join(""));
    assert.deepEqual([parsed.files.length, parsed.total], [1000, 1000]);
  });
});

describe("the heading of a commit's files", () => {
  it("names the short id and the subject", () => {
    assert.deepEqual(commitHeading({ id: A, subject: "feat: x", merge: false }), { title: "Commit aaaaaaa · feat: x" });
  });

  it("names only the short id while the subject is not known", () => {
    assert.deepEqual(commitHeading({ id: A, subject: "", merge: false }), { title: "Commit aaaaaaa" });
  });

  it("says a merge is compared with its first parent", () => {
    assert.deepEqual(commitHeading({ id: A, subject: "Merge x", merge: true }), {
      title: "Commit aaaaaaa · Merge x",
      note: "Merge: compared with its first parent",
    });
  });
});
